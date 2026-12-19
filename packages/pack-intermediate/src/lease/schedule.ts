/**
 * Lease schedules, lessee side (ASC 842), worked out exactly.
 *
 * With m payments a year and n over the term, the periodic rate r is the
 * annual rate over m, held as an exact fraction. Payment k
 * (1 to n) is the first year's payment grown by the escalation once each
 * lease year, rounded half up to the cent. In advance it falls
 * at the start of its period (time k - 1, the first at commencement); in
 * arrears at the end (time k). Payment dates are always counted from the
 * commencement date, so a lease from the 31st pays on each month's last day
 * when the month is shorter (see `periodDate`).
 *
 * - The liability at commencement is the present value of the payments
 *   after commencement and of any purchase option (at time n), one exact
 *   fraction rounded once.
 * - The right-of-use asset is the liability, plus the payment made at
 *   commencement, plus initial direct costs, less the incentive.
 * - Each period's interest is the opening liability times r, rounded half
 *   up; the payment at the period's end comes off. The last period's
 *   interest is whatever brings the liability to exactly zero, so it
 *   absorbs the rounding of the periods before it.
 * - A finance lease amortizes the asset straight-line by period over the
 *   term, or over the asset's life when ownership transfers or a purchase
 *   option is reasonably certain: each period takes the amount
 *   rounded down to the cent and the last takes the rest.
 * - An operating lease has one straight-line cost: the
 *   payments and any purchase option, plus initial direct costs, less the
 *   incentive, spread the same way over the term. The liability accretes by
 *   the interest method, and the asset is amortized by the cost less that
 *   accretion, so it reaches zero exactly at the end of the term.
 * - A short-term lease, with `lease.shortTerm` on, has no
 *   liability or asset: the payments less the incentive are a straight-line
 *   cost (lease payments are net of incentives).
 * - The present value the classification test uses is every payment, the
 *   one at commencement included, and the purchase option, less the
 *   incentive, for the same reason.
 * - The liability at a date includes the interest accrued since the last
 *   payment, pro rata by calendar days (`leasePortions`).
 *
 * Every figure is bounded by the payments, purchase option and initial
 * direct costs together, so a lease whose total exceeds `MAX_CENTS` is
 * refused (`fitsLease`) rather than shown wrongly. Big fractions are never
 * reduced: they are rounded by BigInt division alone, which keeps a 50-year
 * monthly lease to a few milliseconds.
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
import { actualDays, addMonths, periodDate } from "../dates.js";
import { fraction } from "../rates.js";
import type { Fraction } from "../rates.js";
import { classifyLease } from "./classify.js";
import type { ClassifyOptions, LeaseClassification } from "./classify.js";
import type { Lease, LeaseFrequency, LeaseType } from "./read.js";

export const MONTHS_PER_PERIOD: Record<LeaseFrequency, number> = { monthly: 1, quarterly: 3, annually: 12 };
export const PERIODS_PER_YEAR: Record<LeaseFrequency, number> = { monthly: 12, quarterly: 4, annually: 1 };

/** Basis points in a whole. */
/** Millionths in a whole: a rate is a whole number of them. */
const WHOLE = 1_000_000n;

/** The number of payments over the term. */
export const periodsOf = (lease: Pick<Lease, "term" | "frequency">) => lease.term / MONTHS_PER_PERIOD[lease.frequency];

/** The periodic rate as an exact fraction: 6% paid monthly is 1/200. */
export const periodicRate = (lease: Pick<Lease, "rate" | "frequency">): Fraction => fraction(lease.rate, WHOLE * BigInt(PERIODS_PER_YEAR[lease.frequency]));

/**
 * num / den rounded to a whole number, half up on the absolute value, as
 * `roundHalfUp` rounds, but by BigInt division alone: no common factor is
 * looked for, which on a long monthly lease (numbers of thousands of digits)
 * is most of the work (`roundHalfUp(fraction(...))` reduces first).
 */
export function roundDiv(num: bigint, den: bigint): bigint {
  const abs = num < 0n ? -num : num;
  const q = (2n * abs + den) / (2n * den);
  return num < 0n ? -q : q;
}

/** The most cents a lease's figures can come to: what a JavaScript number holds exactly ($90,071,992,547,409.91). */
export const MAX_CENTS = Number.MAX_SAFE_INTEGER;

/** Each lease year's payment, exactly as rounded, as BigInts, so a payment too large to show can be found before anything else is worked out. */
function yearPaymentsExact(lease: Pick<Lease, "payment" | "escalation" | "term" | "frequency">): bigint[] {
  const years = Math.ceil(periodsOf(lease) / PERIODS_PER_YEAR[lease.frequency]);
  const e = BigInt(lease.escalation ?? 0);
  return Array.from({ length: years }, (_, y) => (e === 0n ? BigInt(lease.payment) : roundDiv(BigInt(lease.payment) * (WHOLE + e) ** BigInt(y), WHOLE ** BigInt(y))));
}

/**
 * Whether every figure of a lease can be shown exactly. They are all bounded
 * by the payments over the term, the purchase option and the initial direct
 * costs together (the liability and asset at commencement, the interest, the
 * single cost and every total), so that sum must fit in `MAX_CENTS`.
 */
export function fitsLease(lease: Pick<Lease, "payment" | "escalation" | "term" | "frequency" | "purchaseOption" | "initialDirectCosts">): boolean {
  const m = PERIODS_PER_YEAR[lease.frequency];
  const n = periodsOf(lease);
  const total = yearPaymentsExact(lease).reduce((t, p, y) => t + p * BigInt(Math.min(m, n - y * m)), 0n);
  return total + BigInt(lease.purchaseOption ?? 0) + BigInt(lease.initialDirectCosts ?? 0) <= BigInt(MAX_CENTS);
}

/** Each lease year's payment, the first as written and each later one grown by the escalation, rounded once. */
export function yearPayments(lease: Pick<Lease, "payment" | "escalation" | "term" | "frequency">): number[] {
  return yearPaymentsExact(lease).map(Number);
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
 * commencement included) and of the purchase option, before any incentive.
 * Every term goes over one common denominator, (1 + r)^n, so there is a
 * single division at the end. The fraction is left unreduced: reducing it
 * would cost more than everything else in the schedule.
 */
function paymentsPresentValue(lease: Lease, payments: readonly number[]): Fraction {
  const n = payments.length;
  const d = WHOLE * BigInt(PERIODS_PER_YEAR[lease.frequency]);
  const u = d + BigInt(lease.rate);
  // What falls due at each time, 0 to n: the payments, and the purchase option at the end.
  const due = new Array<bigint>(n + 1).fill(0n);
  payments.forEach((p, i) => (due[timeOf(i + 1, lease)]! += BigInt(p)));
  due[n]! += BigInt(lease.purchaseOption ?? 0);
  // An amount a at time t is worth a × (d / u)^t, which over u^n is a × d^t × u^(n - t). Summed by
  // Horner's rule, acc = Σ (s ≤ t) a_s × d^s × u^(t - s), so each step multiplies a long number by a short one.
  let acc = 0n;
  let dPow = 1n;
  for (let t = 0; t <= n; t++) {
    acc = acc * u + due[t]! * dPow;
    dPow *= d;
  }
  return { num: acc, den: u ** BigInt(n) };
}

/**
 * The present value the classification test compares with the fair value:
 * every payment, the one at commencement included, and the purchase
 * option, less the incentive, since lease
 * payments net of incentives paid or payable to the lessee. The incentive
 * is received at or before commencement, so it isn't discounted. Exact,
 * and unreduced.
 */
export function leasePresentValue(lease: Lease, payments: readonly number[] = leasePayments(lease)): Fraction {
  const pv = paymentsPresentValue(lease, payments);
  return { num: pv.num - BigInt(lease.incentive ?? 0) * pv.den, den: pv.den };
}

/** The figures at commencement, before any short-term election: the payments, their present value, the liability and the right-of-use asset. */
export interface CommencementFigures {
  payments: number[];
  /** The present value for classification, net of the incentive (see `leasePresentValue`). */
  presentValue: Fraction;
  /** The payment made at commencement: the first, in advance; nothing in arrears. */
  atCommencement: number;
  liability: number;
  rightOfUse: number;
}

export function commencementFigures(lease: Lease): CommencementFigures {
  const payments = leasePayments(lease);
  const gross = paymentsPresentValue(lease, payments);
  const incentive = BigInt(lease.incentive ?? 0);
  const presentValue = { num: gross.num - incentive * gross.den, den: gross.den };
  const atCommencement = lease.timing === "advance" ? payments[0]! : 0;
  // The payment at commencement is whole cents, so taking it off before rounding changes nothing.
  const liability = Number(roundDiv(gross.num - BigInt(atCommencement) * gross.den, gross.den));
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
 * (the rule the loan schedule uses): the principal of the payments due within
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
  if (!fitsLease(lease)) throw new RangeError(`The ${lease.name} lease's payments are too large to show`);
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
    ? // Lease payments are net of incentives; initial direct costs aren't lease payments.
      spread(payments.reduce((s, p) => s + p, 0) - (lease.incentive ?? 0), n)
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
      interest = j === last ? payment - opening : Number(roundDiv(BigInt(opening) * r.num, r.den));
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
 * Days of a period gone by the end of `date`, and the days in it: a period
 * runs from its start to the day before its end date, so on that last day
 * it has all gone, and before its start none of it has.
 */
export function daysGone(row: Pick<LeaseRow, "start" | "date">, date: string): { gone: number; days: number } {
  const days = actualDays(row.start, row.date);
  return { gone: Math.max(0, Math.min(days, actualDays(row.start, date) + 1)), days };
}

/**
 * The part of a period's amount accrued by the end of a date, pro rata by
 * the calendar days gone, rounded once (half up): all of it from the
 * period's last day on.
 */
export function accrued(row: Pick<LeaseRow, "start" | "date">, amount: number, date: string): number {
  const { gone, days } = daysGone(row, date);
  if (gone >= days) return amount;
  return Number(roundDiv(BigInt(amount) * BigInt(gone), BigInt(days)));
}

/**
 * The period in progress at a date, which started on or before it and whose
 * payment falls due after it, with the interest it has accrued by the end of
 * the date (see `accrued`). Undefined when no period is in progress.
 */
export function accruedAt(schedule: Pick<LeaseSchedule, "rows">, asOf: string): { row: LeaseRow; interest: number } | undefined {
  const row = schedule.rows.find((r) => r.start <= asOf && asOf < r.date);
  return row && { row, interest: accrued(row, row.interest, asOf) };
}

/**
 * The current and long-term portions of the liability at a date. The
 * balance is what is owed after the payments due on or before the date,
 * plus the interest accrued since the last of them (the period in
 * progress's interest, pro rata by days, all of it on the period's last
 * day). The current portion is the principal of the payments due in the 12
 * months after the date, and the accrued interest when the next payment,
 * which settles it, falls in those 12 months. Before commencement nothing
 * is owed.
 */
export function leasePortions(schedule: Pick<LeaseSchedule, "lease" | "rows" | "liability">, asOf: string): LeasePortions {
  if (asOf < schedule.lease.from) return { asOf, balance: 0, current: 0, longTerm: 0 };
  const until = addMonths(asOf, 12);
  const paid = schedule.rows.filter((r) => r.date <= asOf).reduce((s, r) => s + r.principal, 0);
  const running = accruedAt(schedule, asOf);
  const interest = running?.interest ?? 0;
  const balance = schedule.liability - paid + interest;
  const due = schedule.rows.filter((r) => r.date > asOf && r.date <= until).reduce((s, r) => s + r.principal, 0);
  const current = due + (running && running.row.date <= until ? interest : 0);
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
