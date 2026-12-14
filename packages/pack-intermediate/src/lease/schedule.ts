/**
 * Lease schedules, lessee side (ASC 842), worked out exactly.
 *
 * With m payments a year and n over the term, the periodic rate r is the
 * annual rate over m (decision 38), held as an exact fraction. Payment k
 * (1 to n) is the first year's payment grown by the escalation once each
 * lease year, rounded half up to the cent (decision 39). In advance it falls
 * at the start of its period (time k - 1, the first at commencement); in
 * arrears at the end (time k). Payment dates follow decision 32.
 *
 * - The liability at commencement is the present value of the payments
 *   after commencement and of any purchase option (at time n), one exact
 *   fraction rounded once.
 * - The right-of-use asset is the liability, plus the payment made at
 *   commencement, plus initial direct costs, less the incentive.
 * - Each period's interest is the opening liability times r, rounded half
 *   up; the payment at the period's end comes off. The last period's
 *   interest is whatever brings the liability to exactly zero, so it
 *   absorbs the rounding of the periods before it (decision 40).
 * - A finance lease amortizes the asset straight-line by period over the
 *   term, or over the asset's life when ownership transfers or a purchase
 *   option is reasonably certain (decision 41): each period takes the amount
 *   rounded down to the cent and the last takes the rest.
 * - An operating lease has one straight-line cost (decision 42): the
 *   payments and any purchase option, plus initial direct costs, less the
 *   incentive, spread the same way over the term. The liability accretes by
 *   the interest method, and the asset is amortized by the cost less that
 *   accretion, so it reaches zero exactly at the end of the term.
 * - A short-term lease, with `lease.shortTerm` on (decision 43), has no
 *   liability or asset: the payments are a straight-line cost.
 *
 * To cross-check in Excel or Google Sheets, with the payment in B1, the
 * annual rate in B2, the payments a year in B3 and the number of payments
 * in B4:
 *
 *     Liability, in arrears:    =ROUND(PV(B2/B3, B4, -B1), 2)
 *     Liability, in advance:    =ROUND(PV(B2/B3, B4, -B1, 0, 1) - B1, 2)
 *     Interest in a period:     =ROUND(opening * B2/B3, 2)
 *     Straight-line amounts:    =ROUNDDOWN(total / periods, 2), the last period taking the rest
 */
import { addMonths, periodDate } from "../dates.js";
import { fraction, roundHalfUp } from "../rates.js";
import type { Fraction } from "../rates.js";
import { classifyLease } from "./classify.js";
import type { ClassifyOptions, LeaseClassification } from "./classify.js";
import type { Lease, LeaseFrequency, LeaseType } from "./read.js";

export const MONTHS_PER_PERIOD: Record<LeaseFrequency, number> = { monthly: 1, quarterly: 3, annually: 12 };
export const PERIODS_PER_YEAR: Record<LeaseFrequency, number> = { monthly: 12, quarterly: 4, annually: 1 };

/** Basis points in a whole. */
const WHOLE = 10_000n;

/** The number of payments over the term. */
export const periodsOf = (lease: Pick<Lease, "term" | "frequency">) => lease.term / MONTHS_PER_PERIOD[lease.frequency];

/** The periodic rate as an exact fraction: 6% paid monthly is 1/200. */
export const periodicRate = (lease: Pick<Lease, "rate" | "frequency">): Fraction => fraction(lease.rate, WHOLE * BigInt(PERIODS_PER_YEAR[lease.frequency]));

/** Each lease year's payment, the first as written and each later one grown by the escalation, rounded once (decision 39). */
export function yearPayments(lease: Pick<Lease, "payment" | "escalation" | "term" | "frequency">): number[] {
  const years = Math.ceil(periodsOf(lease) / PERIODS_PER_YEAR[lease.frequency]);
  const e = BigInt(lease.escalation ?? 0);
  return Array.from({ length: years }, (_, y) =>
    e === 0n ? lease.payment : roundHalfUp(fraction(BigInt(lease.payment) * (WHOLE + e) ** BigInt(y), WHOLE ** BigInt(y))),
  );
}

/** Every payment, the first to the n-th, in cents. */
export function leasePayments(lease: Pick<Lease, "payment" | "escalation" | "term" | "frequency">): number[] {
  const m = PERIODS_PER_YEAR[lease.frequency];
  const yearly = yearPayments(lease);
  return Array.from({ length: periodsOf(lease) }, (_, i) => yearly[Math.floor(i / m)]!);
}

/** When payment k (from 1) falls, in periods from commencement. */
const timeOf = (k: number, lease: Pick<Lease, "timing">) => (lease.timing === "advance" ? k - 1 : k);

/**
 * The exact present value at commencement of every payment (the one made at
 * commencement included) and of the purchase option: step 4 of the plan,
 * the figure the classification test compares with the fair value. Every
 * term goes over one common denominator, (1 + r)^n, so there is a single
 * division at the end.
 */
export function leasePresentValue(lease: Lease, payments: readonly number[] = leasePayments(lease)): Fraction {
  const n = payments.length;
  const d = WHOLE * BigInt(PERIODS_PER_YEAR[lease.frequency]);
  const u = d + BigInt(lease.rate);
  const dPow = [1n];
  const uPow = [1n];
  for (let t = 1; t <= n; t++) {
    dPow.push(dPow[t - 1]! * d);
    uPow.push(uPow[t - 1]! * u);
  }
  // An amount at time t is worth amount × (d / u)^t, which over u^n is amount × d^t × u^(n - t).
  let num = 0n;
  payments.forEach((p, i) => {
    const t = timeOf(i + 1, lease);
    num += BigInt(p) * dPow[t]! * uPow[n - t]!;
  });
  num += BigInt(lease.purchaseOption ?? 0) * dPow[n]!;
  return fraction(num, uPow[n]!);
}

/** The figures at commencement, before any short-term election: steps 2 and 3. */
export interface CommencementFigures {
  payments: number[];
  presentValue: Fraction;
  /** The payment made at commencement: the first, in advance; nothing in arrears. */
  atCommencement: number;
  liability: number;
  rightOfUse: number;
}

export function commencementFigures(lease: Lease): CommencementFigures {
  const payments = leasePayments(lease);
  const presentValue = leasePresentValue(lease, payments);
  const atCommencement = lease.timing === "advance" ? payments[0]! : 0;
  // The payment at commencement is whole cents, so taking it off before rounding changes nothing.
  const liability = roundHalfUp(fraction(presentValue.num - BigInt(atCommencement) * presentValue.den, presentValue.den));
  const rightOfUse = liability + atCommencement + (lease.initialDirectCosts ?? 0) - (lease.incentive ?? 0);
  return { payments, presentValue, atCommencement, liability, rightOfUse };
}

/** One period of a lease. Amounts are integer cents. */
export interface LeaseRow {
  /** 1 for the first period. */
  period: number;
  /** ISO dates the period starts and ends; a payment at its end falls on `date`. */
  start: string;
  date: string;
  /** The liability at the start of the period. */
  opening: number;
  /** Interest on a finance lease, accretion on an operating one. */
  interest: number;
  /** Paid on `date`, at the end of the period (the next period's payment, in advance), with the purchase option at the end of the term. */
  payment: number;
  /** The payment less the interest: what the payment takes off the liability. */
  principal: number;
  /** The liability at the end of the period. */
  closing: number;
  /** What comes off the right-of-use asset. */
  amortization: number;
  /** The right-of-use asset at the end of the period. */
  asset: number;
  /** A finance lease's interest plus amortization, or the single straight-line cost of an operating or short-term lease. */
  expense: number;
}

/**
 * A lease's liability split as a balance sheet would split it at a date
 * (decision 22's rule for loans): the principal of the payments due within
 * the next 12 months, and the rest. A view only.
 */
export interface LeasePortions {
  asOf: string;
  balance: number;
  current: number;
  longTerm: number;
}

export interface LeaseSchedule {
  lease: Lease;
  classification: LeaseClassification;
  /** The classification the schedule follows: the one in force, unless the caller asked for the other. */
  type: LeaseType;
  /** True when the short-term election applies, so there is no liability or asset. */
  shortTerm: boolean;
  periodsPerYear: number;
  monthsPerPeriod: number;
  /** The number of payments, n. */
  periods: number;
  /** The periods the asset is amortized over: n, or the life in periods for a finance lease that transfers ownership or has a purchase option. */
  amortizationPeriods: number;
  periodicRate: Fraction;
  payments: number[];
  yearPayments: number[];
  purchaseOption: number;
  /** The exact present value of every payment and the purchase option, for classification. */
  presentValue: Fraction;
  atCommencement: number;
  liability: number;
  rightOfUse: number;
  /** Every payment and the purchase option. */
  totalPayments: number;
  totalInterest: number;
  /** Every period's expense: a finance lease's interest and amortization, or an operating lease's single cost. */
  totalExpense: number;
  rows: LeaseRow[];
  portions?: LeasePortions;
}

export interface ScheduleOptions extends Partial<ClassifyOptions> {
  /** The short-term election (`lease.shortTerm`). */
  shortTerm?: boolean;
  /** Split the liability into its current and long-term portions at this date. */
  asOf?: string;
  /** Work the schedule out as this classification instead of the one in force, to draw the other profile. */
  as?: LeaseType;
}

/** Straight-line over a number of periods: each period rounded down to the cent, the last taking the rest. */
export function spread(total: number, periods: number): (period: number) => number {
  // Integer division in BigInt, so a large total never meets a floating point quotient.
  const t = BigInt(total);
  const p = BigInt(periods);
  const each = Number(t / p - (t % p < 0n ? 1n : 0n));
  return (j) => (j < periods ? each : j === periods ? total - each * (periods - 1) : 0);
}

/** Whether the short-term election takes a lease off the balance sheet: 12 months or less, with no purchase option. */
export const isShortTerm = (lease: Pick<Lease, "term" | "purchaseOption">, election: boolean) => election && lease.term <= 12 && lease.purchaseOption === undefined;

/**
 * The lease's schedule, every period from commencement to the end of the
 * term (or of the life, for a finance lease amortized over it). A view: it
 * posts nothing.
 */
export function leaseSchedule(lease: Lease, options: ScheduleOptions = {}): LeaseSchedule {
  const m = PERIODS_PER_YEAR[lease.frequency];
  const months = MONTHS_PER_PERIOD[lease.frequency];
  const n = periodsOf(lease);
  const r = periodicRate(lease);
  const { payments, presentValue, atCommencement, liability: fullLiability, rightOfUse: fullAsset } = commencementFigures(lease);
  const classification = classifyLease(lease, presentValue, { majorPart: options.majorPart ?? 7_500, substantiallyAll: options.substantiallyAll ?? 9_000 });
  const type = options.as ?? classification.type;
  const shortTerm = isShortTerm(lease, options.shortTerm ?? false);
  const option = lease.purchaseOption ?? 0;
  const totalPayments = payments.reduce((s, p) => s + p, 0) + option;
  const lifePeriods = lease.life !== undefined ? lease.life / months : n;
  const amortizationPeriods = type === "finance" && !shortTerm && (lease.transfersOwnership || lease.purchaseOption !== undefined) ? lifePeriods : n;

  const liability = shortTerm ? 0 : fullLiability;
  const rightOfUse = shortTerm ? 0 : fullAsset;
  // The last period with a payment due at its end: in advance the last payment is at time n - 1, unless a purchase option falls at n.
  const last = shortTerm ? 0 : lease.timing === "advance" && lease.purchaseOption === undefined ? n - 1 : n;
  const paymentAt = (j: number) => (lease.timing === "advance" ? (j < n ? payments[j]! : 0) : payments[j - 1]!) + (j === n ? option : 0);
  const straight = shortTerm
    ? spread(payments.reduce((s, p) => s + p, 0), n)
    : type === "finance"
      ? spread(rightOfUse, amortizationPeriods)
      : spread(totalPayments + (lease.initialDirectCosts ?? 0) - (lease.incentive ?? 0), n);

  const rows: LeaseRow[] = [];
  let balance = liability;
  let asset = rightOfUse;
  const count = type === "finance" && !shortTerm ? amortizationPeriods : n;
  for (let j = 1; j <= count; j++) {
    const opening = balance;
    let interest = 0;
    let payment = 0;
    if (j <= last) {
      payment = paymentAt(j);
      interest = j === last ? payment - opening : roundHalfUp(fraction(BigInt(opening) * r.num, r.den));
    } else if (shortTerm) payment = payments[j - 1]!;
    const closing = opening + interest - (j <= last ? payment : 0);
    const line = straight(j);
    const amortization = shortTerm ? 0 : type === "finance" ? line : line - interest;
    asset -= amortization;
    rows.push({
      period: j,
      start: periodDate(lease.from, j - 1, months),
      date: periodDate(lease.from, j, months),
      opening,
      interest,
      payment,
      principal: j <= last ? payment - interest : 0,
      closing,
      amortization,
      asset,
      expense: type === "finance" && !shortTerm ? interest + amortization : line,
    });
    balance = closing;
  }

  const schedule: LeaseSchedule = {
    lease,
    classification,
    type,
    shortTerm,
    periodsPerYear: m,
    monthsPerPeriod: months,
    periods: n,
    amortizationPeriods,
    periodicRate: r,
    payments,
    yearPayments: yearPayments(lease),
    purchaseOption: option,
    presentValue,
    atCommencement,
    liability,
    rightOfUse,
    totalPayments,
    totalInterest: rows.reduce((s, x) => s + x.interest, 0),
    totalExpense: rows.reduce((s, x) => s + x.expense, 0),
    rows,
  };
  if (options.asOf !== undefined) schedule.portions = leasePortions(schedule, options.asOf);
  return schedule;
}

/**
 * The current and long-term portions of the liability at a date: what is
 * owed after the payments due on or before it, and the principal of the
 * payments due in the 12 months after it. Before commencement nothing is
 * owed.
 */
export function leasePortions(schedule: Pick<LeaseSchedule, "lease" | "rows" | "liability">, asOf: string): LeasePortions {
  if (asOf < schedule.lease.from) return { asOf, balance: 0, current: 0, longTerm: 0 };
  const until = addMonths(asOf, 12);
  const paid = schedule.rows.filter((r) => r.date <= asOf).reduce((s, r) => s + r.principal, 0);
  const balance = schedule.liability - paid;
  const current = schedule.rows.filter((r) => r.date > asOf && r.date <= until).reduce((s, r) => s + r.principal, 0);
  return { asOf, balance, current, longTerm: balance - current };
}

/** A lease year: m periods from the commencement date or an anniversary of it. */
export interface LeaseYear {
  /** 1 for the first lease year. */
  year: number;
  start: string;
  end: string;
  /** How many periods fall in it. */
  count: number;
  opening: number;
  closing: number;
  payments: number;
  interest: number;
  principal: number;
  amortization: number;
  /** The right-of-use asset at the year's end. */
  asset: number;
  expense: number;
}

/** The schedule's periods grouped into lease years. */
export function leaseYears(schedule: Pick<LeaseSchedule, "rows" | "periodsPerYear">): LeaseYear[] {
  const years: LeaseYear[] = [];
  for (const r of schedule.rows) {
    const index = Math.floor((r.period - 1) / schedule.periodsPerYear);
    let y = years[index];
    if (!y) {
      y = { year: index + 1, start: r.start, end: r.date, count: 0, opening: r.opening, closing: r.opening, payments: 0, interest: 0, principal: 0, amortization: 0, asset: 0, expense: 0 };
      years[index] = y;
    }
    y.end = r.date;
    y.count++;
    y.closing = r.closing;
    y.payments += r.payment;
    y.interest += r.interest;
    y.principal += r.principal;
    y.amortization += r.amortization;
    y.asset = r.asset;
    y.expense += r.expense;
  }
  return years;
}
