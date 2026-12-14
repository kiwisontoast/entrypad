/**
 * Contract balances (decision 65, as amended by proposed decision 252) and
 * everything else a contract's visual and checks need, worked out from its
 * inputs and the revenue settings.
 *
 * A contract liability arises when the customer pays, or the payment is
 * due, before the entity performs, whichever is earlier (ASC 606-10-45-2).
 * So the consideration set against revenue is the larger of the amount
 * billed (due) and the amount collected (paid): cash received before a bill
 * is still consideration received, and the receivable never goes below nil.
 */
import { daysInMonth } from "../dates.js";
import { allocate } from "./allocate.js";
import type { ObligationAllocation } from "./allocate.js";
import { transactionPrice } from "./price.js";
import type { TransactionPrice } from "./price.js";
import type { ContractInputs } from "./read.js";
import { firstDateOf, lastDateOf, recognizedBy } from "./recognize.js";
import type { RevenueOptions } from "./settings.js";

/** Where a contract stands at the end of a date. Amounts in cents. */
export interface ContractPosition {
  date: string;
  /** Revenue recognised to date for each obligation, in line order. */
  byObligation: number[];
  revenue: number;
  billed: number;
  collected: number;
  /** The larger of billed and collected: consideration paid or due to date. */
  consideration: number;
  /** Billed less collected, never below nil: the unconditional right to payment still owed. */
  receivable: number;
  /** Revenue less consideration paid or due: positive is a contract asset, negative a contract liability (ASC 606-10-45-1 to 45-3). */
  net: number;
  contractAsset: number;
  contractLiability: number;
}

export interface ContractFigures {
  tp: TransactionPrice;
  allocation: ObligationAllocation[];
  /** The earliest and latest dates the contract names, its inception included. */
  first: string;
  last: string;
  /** Every date the contract names, inception included, sorted, each once. */
  dates: string[];
  /** The position at the end of a date: bills, collections and points in time on that date count. */
  at: (date: string) => ContractPosition;
}

/** Every date a contract's lines name, with its inception, sorted and each once. */
export function contractDates(inputs: ContractInputs): string[] {
  const dates = [
    inputs.inception,
    ...inputs.obligations.flatMap((o) => {
      const s = o.satisfied;
      return s.kind === "at" ? [s.date] : s.kind === "over" ? [s.start, s.end] : s.points.map((p) => p.date);
    }),
    ...inputs.bills.map((b) => b.date),
    ...inputs.collections.map((c) => c.date),
  ];
  return [...new Set(dates)].sort();
}

/** The last day of each month from `first`'s month to `last`'s. */
export function monthEnds(first: string, last: string): string[] {
  const out: string[] = [];
  for (let k = +first.slice(0, 4) * 12 + +first.slice(5, 7) - 1; ; k++) {
    const y = Math.floor(k / 12);
    const m = (k % 12) + 1;
    const start = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
    if (start > last) return out;
    out.push(`${start.slice(0, 8)}${String(daysInMonth(y, m)).padStart(2, "0")}`);
  }
}

export function contractFigures(inputs: ContractInputs, options: RevenueOptions): ContractFigures {
  const tp = transactionPrice(inputs, options);
  const allocation = allocate(inputs, tp);
  const dates = contractDates(inputs);
  const upTo = (list: readonly { amount: number; date: string }[], date: string) => list.reduce((t, m) => (m.date <= date ? t + m.amount : t), 0);
  const at = (date: string): ContractPosition => {
    const byObligation = inputs.obligations.map((o, i) => recognizedBy(o, allocation[i]!.allocated, date, options.overTimeBasis));
    const revenue = byObligation.reduce((a, b) => a + b, 0);
    const billed = upTo(inputs.bills, date);
    const collected = upTo(inputs.collections, date);
    const consideration = Math.max(billed, collected);
    const net = revenue - consideration;
    return {
      date,
      byObligation,
      revenue,
      billed,
      collected,
      consideration,
      receivable: Math.max(0, billed - collected),
      net,
      contractAsset: Math.max(0, net),
      contractLiability: Math.max(0, -net),
    };
  };
  return { tp, allocation, first: dates[0]!, last: dates[dates.length - 1]!, dates, at };
}

/** Each obligation's first and last dates, for drawing. */
export function obligationSpan(o: ContractInputs["obligations"][number]): { first: string; last: string } {
  return { first: firstDateOf(o), last: lastDateOf(o) };
}
