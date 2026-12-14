import type { BalanceSheetAt, BalanceSheetPart, Book } from "@entrypad/core";
import { addMonths } from "../dates.js";
import { leaseAccountIds } from "./check.js";
import { leasesOf } from "./read.js";
import { accruedAt, fitsLease, leasePortions, leaseSchedule } from "./schedule.js";
import { leaseSettings } from "./settings.js";

/** The balance sheet lines for the current portions of lease liabilities, operating and finance leases apart. */
export const OPERATING_CURRENT = "Operating lease liabilities, current";
export const FINANCE_CURRENT = "Finance lease liabilities, current";

/**
 * Splits each lease's liability on the balance sheet at its date: what the
 * payments due in the next 12 months repay (see `leasePortions`) is shown
 * under current liabilities, an operating lease's and a finance lease's on
 * lines of their own, and the rest stays on the liability's own account
 * under long-term liabilities. Leases that share an account are added
 * together, and each line takes no more than the account's balance, current
 * portion first.
 *
 * The current portion counts the interest the period in progress has
 * accrued only as far as the book has put it into the liability: the net
 * credits to the liability, after the period's start and up to the date, in
 * entries that also post to the lease's interest account (a finance lease)
 * or its cost account (an operating lease's accretion). Interest a book
 * accrues to Interest Payable instead is a current liability there already.
 *
 * The hook sees only the book, so a lease without a stated type is
 * classified with the default thresholds, as the cash flow hook does.
 */
export function leaseBalanceSheetParts(book: Book, { date, balance }: BalanceSheetAt): BalanceSheetPart[] {
  const leases = leasesOf(book).filter(fitsLease);
  if (date === undefined || !leases.length) return [];
  const settings = leaseSettings();
  const byLine = new Map<string, { account: string; label: string; amount: number }>();
  for (const lease of leases) {
    const s = leaseSchedule(lease, settings);
    if (s.shortTerm) continue;
    const ids = leaseAccountIds(lease, s.type);
    let amount = leasePortions(s, date).current;
    const running = accruedAt(s, date);
    if (running && running.interest > 0 && running.row.date <= addMonths(date, 12)) {
      const held = accruedInto(book, ids.liability, s.type === "finance" ? ids.interest : ids.expense, running.row.start, date);
      amount -= running.interest - Math.min(running.interest, Math.max(0, held));
    }
    const label = s.type === "finance" ? FINANCE_CURRENT : OPERATING_CURRENT;
    const key = `${ids.liability}\n${label}`;
    const line = byLine.get(key) ?? { account: ids.liability, label, amount: 0 };
    line.amount += amount;
    byLine.set(key, line);
  }
  const left = new Map<string, number>();
  const parts: BalanceSheetPart[] = [];
  for (const { account, label, amount } of byLine.values()) {
    const room = left.get(account) ?? Math.max(0, balance(account));
    const shown = Math.min(amount, room);
    left.set(account, room - shown);
    if (shown > 0) parts.push({ account, amount: shown, group: "current-liabilities", label });
  }
  return parts;
}

/**
 * The net credits to a liability in the entries dated after `after` and up
 * to `upTo` that also post to `alongside`: the interest a book has accrued
 * into the liability, with the interest or cost it is accrued to.
 */
function accruedInto(book: Book, liability: string, alongside: string, after: string, upTo: string): number {
  let net = 0;
  for (const entry of book.entries) {
    if (entry.date === undefined || entry.date <= after || entry.date > upTo) continue;
    if (!entry.lines.some((l) => l.account === alongside)) continue;
    for (const line of entry.lines) if (line.account === liability) net += line.side === "cr" ? line.amount : -line.amount;
  }
  return net;
}
