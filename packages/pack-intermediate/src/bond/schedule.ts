/**
 * Bond schedules, issuer side: the carrying amount from issue to maturity,
 * period by period, by the effective interest method or straight-line
 * (ASC 835-30-35-2 and 35-4), worked out exactly.
 *
 * Each coupon date is the bond's date moved on by whole coupon periods (6
 * or 12 months), always counted from that date, on the same day of the
 * month or the month's last day when it is shorter. The coupon per period
 * is the face times the coupon rate over q, rounded once.
 * By the effective interest method, each period's interest expense is the
 * opening carrying amount times the effective rate per period, rounded half
 * up once (at the true rate when it is solved for, `interestAtSolvedRate`);
 * the amortisation is that less the coupon; the final period takes
 * whatever brings the carrying amount to face. Straight-line spreads the
 * discount or premium in whole cents, the last period taking the rest.
 *
 * Within a coupon period, interest accrues pro rata by day count: to a
 * fraction f of the period, the coupon interest is the coupon times f and
 * the amortisation the period's amortisation times f, each rounded once. A
 * settlement on a date, the sale of bonds between interest dates or a
 * retirement (see retire.ts), takes f up to that date; a position at the
 * end of a date (`bondAt`) includes the date itself. A retirement takes its
 * share of the carrying amount on its date; the bonds left carry on.
 *
 * To cross-check in Excel or Google Sheets (face B1, coupon rate B2, yield
 * B3, coupons a year B4, periods B5, carrying amount after costs B6):
 *
 *     Price:                  =ROUND(PV(B3/B4, B5, -B1*B2/B4, -B1), 2)
 *     Effective annual rate:  =RATE(B5, B1*B2/B4, -B6, B1) * B4
 *     Interest in a period:   =ROUND(opening * B3/B4, 2)
 *     Straight-line:          =ROUNDDOWN((B1 - B6)/B5, 2), the last period taking the rest
 *     30/360 days:            =DAYS360(start, end, FALSE)
 */
import { actualDays, dateParts, daysInMonth, days360, isoDate, periodDate } from "../dates.js";
import { cents, fraction, mul, roundHalfUp, sub, toRate } from "../rates.js";
import type { Fraction } from "../rates.js";
import type { Bond } from "./read.js";
import { couponPayment, interestAtSolvedRate, priceFromYield, rateBracket, RATE_SCALE, solveRate } from "./rate.js";
import { applyRetirements } from "./retire.js";

export type BondMethod = "effective-interest" | "straight-line";
export type DayCount = "30/360" | "actual/actual";

export interface BondOptions {
  method?: BondMethod;
  dayCount?: DayCount;
}

/** One coupon period. Amounts are integer cents; amortisation is positive when it raises the carrying amount (a discount). */
export interface BondRow {
  /** 1 for the first coupon period. */
  number: number;
  /** ISO date the period starts: the bond's date, or the previous coupon date. */
  start: string;
  /** ISO date of the coupon that ends it. */
  date: string;
  /** Face outstanding at the start of the period, and at its end, after any retirement in it. */
  openingFace: number;
  face: number;
  /** Carrying amount at the start of the period. */
  opening: number;
  /** Coupon interest for the period, on the bonds outstanding over it. */
  coupon: number;
  /** Interest expense: coupon interest plus amortisation, less any accrued interest buyers paid at issue. */
  interest: number;
  amortization: number;
  /** Carrying amount of the bonds retired in the period. */
  retired: number;
  /** Carrying amount at the coupon date. */
  closing: number;
  /** The period's whole amortisation on the face outstanding at its start, which a part of the period takes pro rata. */
  periodAmortization: number;
}

/** A retirement before maturity. */
export interface BondRetirement {
  /** Its place among the line's `retire` parts, as written. */
  index: number;
  /** The coupon period it falls in. */
  period: number;
  date: string;
  /** Face retired, and the price paid for it, excluding accrued interest. */
  face: number;
  price: number;
  /** The fraction of the coupon period gone by on the date: 1 on a coupon date. */
  at: Fraction;
  /** Face outstanding, and the carrying amount of all of it, on the date before the retirement. */
  outstanding: number;
  carrying: number;
  /** The carrying amount of the face retired. */
  retiredCarrying: number;
  /** Coupon interest, amortisation and interest expense from the start of the period to the date. */
  couponToDate: number;
  amortizationToDate: number;
  interestToDate: number;
  /** The carrying amount retired less the price: positive for a gain, negative for a loss. */
  gain: number;
}

/**
 * Something the book should record, in date order: the issue, a
 * retirement, a coupon. Each carries what is recognised from the event
 * before it, so the entries in its window can be compared with it.
 */
export interface BondEvent {
  kind: "issue" | "retirement" | "coupon";
  date: string;
  /** The coupon period it falls in; 0 for the issue. */
  period: number;
  /** Interest expense since the previous event (net of accrued interest received at issue). */
  interest: number;
  coupon: number;
  amortization: number;
  /** The change in carrying amount it records: the carrying amount at issue; the amortisation, less any carrying amount retired. */
  carryingChange: number;
  /** For a retirement, its place in `retirements`. */
  retirement?: number;
}

export interface BondSchedule {
  bond: Bond;
  method: BondMethod;
  dayCount: DayCount;
  /** Coupons a year, and months in a coupon period. */
  perYear: 1 | 2;
  monthsPerPeriod: 6 | 12;
  periods: number;
  /** The coupon per period on the whole face. */
  coupon: number;
  /** The issue price, excluding accrued interest: as written, or from the yield. */
  price: number;
  /** The carrying amount at issue: the price less issue costs. */
  carrying: number;
  /**
   * The effective rate per period: the yield over q exactly, or, when it
   * was solved for, m / 10^14, the lower end of the bracket on the true
   * rate. Each period's interest is rounded at the true rate itself.
   */
  rate: Fraction;
  /** When the rate was found by bisection, m in m / 10^14; absent when it is the yield over q exactly. */
  solved?: bigint;
  /** The sale date: `issued`, or the bond's date. */
  issueDate: string;
  maturity: string;
  /** Interest accrued from the bond's date to a later sale date, which buyers pay. */
  accrued: number;
  rows: BondRow[];
  retirements: BondRetirement[];
  events: BondEvent[];
  totalCoupons: number;
  totalInterest: number;
  totalAmortization: number;
}

/** The largest figure Entrypad shows exactly, in cents: $90,071,992,547,409.91. */
export const MAX_CENTS = Number.MAX_SAFE_INTEGER;

export const perYearOf = (bond: Pick<Bond, "payments">): 1 | 2 => (bond.payments === "semiannually" ? 2 : 1);
export const periodsOf = (bond: Pick<Bond, "payments" | "term">) => bond.term / (12 / perYearOf(bond));
/** The coupon date ending period k (k = 0 is the bond's date). */
export const couponDate = (bond: Pick<Bond, "from" | "payments">, k: number) => periodDate(bond.from, k, 12 / perYearOf(bond));
export const maturityOf = (bond: Pick<Bond, "from" | "payments" | "term">) => couponDate(bond, periodsOf(bond));

/**
 * The fraction of a coupon period from its start to a date in it, under a
 * day count: 30/360 counts the days as Excel's
 * `DAYS360(start, date, FALSE)` over 360 / q; actual/actual counts calendar
 * days over the calendar days in the period. The coupon date itself is the
 * whole period.
 */
export function periodFraction(start: string, end: string, date: string, perYear: number, dayCount: DayCount): Fraction {
  if (date >= end) return fraction(1);
  if (date <= start) return fraction(0);
  if (dayCount === "30/360") {
    const d = Math.min(days360(start, date), 360 / perYear);
    return fraction(Math.max(0, d), 360 / perYear);
  }
  return fraction(actualDays(start, date), actualDays(start, end));
}

/** The price: as written, or worked out from the yield. Throws a RangeError when it is beyond `MAX_CENTS`. */
export function bondPrice(bond: Bond): number {
  if (bond.price !== undefined) return bond.price;
  const perYear = perYearOf(bond);
  return priceFromYield(couponPayment(bond.face, bond.coupon, perYear), bond.face, periodsOf(bond), bond.yield ?? toRate(0), perYear);
}

export type BondRate = { ok: true; rate: Fraction; solved?: bigint } | { ok: false; problem: "negative" | "too-high" | "too-large" };

/**
 * The effective rate per period: the yield over q exactly when the line
 * gives a yield and no issue costs, otherwise the rate that makes the
 * payments worth the carrying amount. A price or coupon beyond `MAX_CENTS`
 * has none ("too-large").
 */
export function bondRate(bond: Bond, carrying?: number): BondRate {
  try {
    const perYear = perYearOf(bond);
    // The yield is in millionths a year.
    if (bond.yield !== undefined && !bond.costs) return { ok: true, rate: fraction(bond.yield, 1_000_000 * perYear) };
    const solved = solveRate(couponPayment(bond.face, bond.coupon, perYear), bond.face, periodsOf(bond), carrying ?? bondPrice(bond) - (bond.costs ?? 0));
    if (!solved.ok) return solved;
    return { ok: true, rate: fraction(solved.m, RATE_SCALE), solved: solved.m };
  } catch (e) {
    if (e instanceof RangeError) return { ok: false, problem: "too-large" };
    throw e;
  }
}

/** Interest accrued from the bond's date to a later sale date: face × coupon / q × the fraction of the first period, rounded once. */
export function accruedAtIssue(bond: Bond, dayCount: DayCount): number {
  if (!bond.issued) return 0;
  const perYear = perYearOf(bond);
  const f = periodFraction(bond.from, couponDate(bond, 1), bond.issued, perYear, dayCount);
  return roundHalfUp(mul(fraction(BigInt(bond.face) * BigInt(bond.coupon), 1_000_000n * BigInt(perYear)), f));
}

/**
 * Whole cents a period: the amount over n rounded down each period, the
 * last period taking what is left, on the absolute value with the sign
 * restored (as core's straight-line depreciation spreads a cost).
 */
export function spread(total: number, n: number): number[] {
  const sign = total < 0 ? -1 : 1;
  const a = Math.abs(total);
  const each = Math.floor(a / n);
  return Array.from({ length: n }, (_, i) => sign * (i === n - 1 ? a - each * (n - 1) : each) || 0);
}

/** Every figure of a schedule is a whole number of cents Entrypad can show exactly, totals included. */
function fits(s: BondSchedule): boolean {
  const safe = (v: unknown) => typeof v !== "number" || Number.isSafeInteger(v);
  const parts: object[] = [...s.rows, ...s.retirements, ...s.events];
  return (
    [s.coupon, s.price, s.carrying, s.accrued, s.totalCoupons, s.totalInterest, s.totalAmortization].every((v) => Number.isSafeInteger(v)) &&
    parts.every((p) => Object.values(p).every(safe))
  );
}

/** A total worked out exactly, as a number only when Entrypad can show it. */
function total(values: readonly number[]): number {
  const sum = values.reduce((a, v) => a + BigInt(v), 0n);
  return sum > BigInt(MAX_CENTS) || sum < -BigInt(MAX_CENTS) ? Infinity : Number(sum);
}

/**
 * The bond's schedule, from issue to maturity or to the retirement of the
 * last of its face. Returns undefined when the carrying amount at issue has
 * no effective rate from 0% to 100% a period, or when a figure (a price,
 * an interest charge, a total) would be beyond `MAX_CENTS`; the reader flags
 * such a line, and a visual keeps a change only when the schedule exists.
 */
export function bondSchedule(bond: Bond, options: BondOptions = {}): BondSchedule | undefined {
  try {
    const s = scheduleOf(bond, options);
    return s && fits(s) ? s : undefined;
  } catch (e) {
    if (e instanceof RangeError) return undefined;
    throw e;
  }
}

function scheduleOf(bond: Bond, options: BondOptions): BondSchedule | undefined {
  const method = options.method ?? "effective-interest";
  const dayCount = options.dayCount ?? "30/360";
  const perYear = perYearOf(bond);
  const months = (12 / perYear) as 6 | 12;
  const n = periodsOf(bond);
  const c = couponPayment(bond.face, bond.coupon, perYear);
  const price = bondPrice(bond);
  const carrying = price - (bond.costs ?? 0);
  const found = bondRate(bond, carrying);
  if (!found.ok) return undefined;
  const j = found.rate;
  // Each period's interest at the effective rate: rounded from the yield over q, exact, or at the true solved rate.
  // The carrying amount moves from its amount at issue towards face, so the larger of the two is about the largest
  // it reaches; it only sets how far the bracket is narrowed, and the rounding is exact whatever it is.
  const bracket = found.solved === undefined ? undefined : rateBracket(c, bond.face, n, carrying, found.solved, Math.max(carrying, bond.face));
  const interestOn = (opening: number) => (bracket ? interestAtSolvedRate(opening, bracket) : roundHalfUp(mul(cents(opening), j)));
  const accrued = accruedAtIssue(bond, dayCount);
  const issueDate = bond.issued ?? bond.from;

  const rows: BondRow[] = [];
  const retirements: BondRetirement[] = [];
  const events: BondEvent[] = [{ kind: "issue", date: issueDate, period: 0, interest: 0, coupon: 0, amortization: 0, carryingChange: carrying }];
  const pending = (bond.retire ?? [])
    .map((r, index) => ({ ...r, index }))
    .filter((r) => r.on > issueDate)
    .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : a.index - b.index));

  let face = bond.face;
  let C = carrying;
  // Straight-line amortisation, spread afresh over the periods left after a retirement.
  let line = method === "straight-line" ? spread(face - C, n) : [];
  let lineFrom = 1;
  // Accrued interest buyers paid at issue comes off the first interest the schedule recognises.
  let unearned = accrued;

  for (let k = 1; k <= n && face > 0; k++) {
    const start = couponDate(bond, k - 1);
    const end = couponDate(bond, k);
    const openingFace = face;
    const ck = couponPayment(openingFace, bond.coupon, perYear);
    const ak = method === "effective-interest" ? (k === n ? openingFace - C : interestOn(C) - ck) : line[k - lineFrom]!;
    const row: BondRow = {
      number: k,
      start,
      date: end,
      openingFace,
      face,
      opening: C,
      coupon: 0,
      interest: 0,
      amortization: 0,
      retired: 0,
      closing: 0,
      periodAmortization: ak,
    };

    // Retirements in the period, each taking the stretch of the period since the last event.
    const inPeriod: typeof pending = [];
    while (pending.length && pending[0]!.on <= end && pending[0]!.on < maturityOf(bond)) inPeriod.push(pending.shift()!);
    const after = applyRetirements({ bond, row, perYear, dayCount, retirements: inPeriod, unearned });
    for (const r of after.retirements) {
      retirements.push(r);
      events.push({
        kind: "retirement",
        date: r.date,
        period: k,
        interest: r.stretch.coupon + r.stretch.amortization - r.stretch.unearned,
        coupon: r.stretch.coupon,
        amortization: r.stretch.amortization,
        carryingChange: r.stretch.amortization - r.retiredCarrying,
        retirement: retirements.length - 1,
      });
      unearned -= r.stretch.unearned;
    }
    face = after.face;
    C = after.carrying;
    let at = after.at;

    if (face > 0) {
      const rest = sub(fraction(1), at);
      const couponPart = roundHalfUp(mul(cents(couponPayment(face, bond.coupon, perYear)), rest));
      const amortPart = k === n ? face - C : roundHalfUp(mul(fraction(BigInt(ak) * BigInt(face), BigInt(openingFace)), rest));
      row.coupon += couponPart;
      row.amortization += amortPart;
      C += amortPart;
      at = fraction(1);
      events.push({
        kind: "coupon",
        date: end,
        period: k,
        interest: couponPart + amortPart - unearned,
        coupon: couponPart,
        amortization: amortPart,
        carryingChange: amortPart,
      });
      unearned = 0;
    }
    row.interest = row.coupon + row.amortization - (k === 1 ? accrued : 0);
    row.face = face;
    row.closing = C;
    rows.push(row);
    if (after.retirements.length && method === "straight-line" && face > 0 && k < n) {
      line = spread(face - C, n - k);
      lineFrom = k + 1;
    }
  }

  return {
    bond,
    method,
    dayCount,
    perYear,
    monthsPerPeriod: months,
    periods: n,
    coupon: c,
    price,
    carrying,
    rate: j,
    ...(found.solved !== undefined && { solved: found.solved }),
    issueDate,
    maturity: maturityOf(bond),
    accrued,
    rows,
    retirements,
    events,
    totalCoupons: total(rows.map((r) => r.coupon)),
    totalInterest: total(rows.map((r) => r.interest)),
    totalAmortization: total(rows.map((r) => r.amortization)),
  };
}

/** Where a bond stands on a date between coupons: the face and carrying amount, and what has accrued since the period began. */
export interface BondPosition {
  date: string;
  /** The coupon period the date falls in; 0 before issue, and the last period's number after maturity or the last retirement. */
  period: number;
  face: number;
  carrying: number;
  couponToDate: number;
  amortizationToDate: number;
  interestToDate: number;
}

export interface BondAtOptions {
  /**
   * Where a sale or retirement settling on the date takes the bonds: with
   * interest accrued up to the date but not for the date itself, as the
   * accrued interest buyers pay at issue and a retirement's carrying amount
   * are worked out. Without it, the bonds at the end of the date, with that
   * day's interest earned.
   */
  settlement?: boolean;
}

/** The ISO date of the day after `iso`. */
function dayAfter(iso: string): string {
  const { year, month, day } = dateParts(iso);
  if (day < daysInMonth(year, month)) return isoDate(year, month, day + 1);
  return month < 12 ? isoDate(year, month + 1, 1) : isoDate(year + 1, 1, 1);
}

/**
 * The bond on a date: after every event dated on or before it, at the end
 * of the day. A coupon period runs from its first day, the previous coupon
 * date, to the day before its coupon date, so by the end of that last day
 * its whole coupon interest and amortisation have accrued, and by the end
 * of a coupon date the next period has accrued that day. In between they
 * accrue pro rata by day count, to the day after the date. With
 * `settlement`, the bonds as a sale or retirement settling on the date
 * takes them instead (see `BondAtOptions`): accrued to the date, and on a
 * coupon date nothing accrued. Before issue nothing is outstanding.
 */
export function bondAt(schedule: BondSchedule, date: string, options: BondAtOptions = {}): BondPosition {
  if (date < schedule.issueDate) return { date, period: 0, face: 0, carrying: 0, couponToDate: 0, amortizationToDate: 0, interestToDate: 0 };
  if (!options.settlement) {
    const row = schedule.rows.find((r) => date >= r.start && date < r.date);
    // On a coupon date the coupon has just been paid, so nothing of the next period has accrued yet.
    if (row && !(date === row.start && row.number > 1)) return accruedIn(schedule, row, date, dayAfter(date), true);
  }
  const row = schedule.rows.find((r) => date > r.start && date <= r.date) ?? (date <= schedule.issueDate ? schedule.rows[0] : undefined);
  if (!row || date === row.date) {
    // On a coupon date, or after the last (maturity, or the period the last of the face was retired in).
    const r = row ?? schedule.rows[schedule.rows.length - 1]!;
    return { date, period: r.number, face: r.face, carrying: r.closing, couponToDate: 0, amortizationToDate: 0, interestToDate: 0 };
  }
  return accruedIn(schedule, row, date, date, false);
}

/**
 * The bonds part way through a coupon period: after the period's
 * retirements dated on or before `through`, with the coupon interest and
 * amortisation accrued pro rata from the period's start to `to`, by the day
 * count. With `whole`, once all of the period has accrued and every
 * retirement in it is taken, the figures are the row's own before its
 * coupon, so the final period reaches face as the schedule does.
 */
function accruedIn(schedule: BondSchedule, row: BondRow, through: string, to: string, whole: boolean): BondPosition {
  const bond = schedule.bond;
  let face = row.openingFace;
  let carrying = row.opening;
  let coupon = 0;
  let amortization = 0;
  let at = fraction(0);
  let later = false;
  for (const r of schedule.retirements) {
    if (r.period !== row.number) continue;
    if (r.date > through) {
      later = true;
      continue;
    }
    coupon = r.couponToDate;
    amortization = r.amortizationToDate;
    carrying = r.carrying - r.retiredCarrying;
    face = r.outstanding - r.face;
    at = r.at;
  }
  if (face > 0) {
    const f = periodFraction(row.start, row.date, to, schedule.perYear, schedule.dayCount);
    if (whole && f.num === f.den && !later) {
      return { date: through, period: row.number, face, carrying: row.closing, couponToDate: row.coupon, amortizationToDate: row.amortization, interestToDate: row.interest };
    }
    const stretch = sub(f, at);
    const amortPart = roundHalfUp(mul(fraction(BigInt(row.periodAmortization) * BigInt(face), BigInt(row.openingFace)), stretch));
    coupon += roundHalfUp(mul(cents(couponPayment(face, bond.coupon, schedule.perYear)), stretch));
    amortization += amortPart;
    carrying += amortPart;
  }
  const unearned = row.number === 1 ? schedule.accrued : 0;
  return { date: through, period: row.number, face, carrying, couponToDate: coupon, amortizationToDate: amortization, interestToDate: coupon + amortization - unearned };
}

/** The effective rate a year as a fraction of one: the rate per period times q. */
export const annualRate = (schedule: Pick<BondSchedule, "rate" | "perYear">): Fraction => mul(schedule.rate, fraction(schedule.perYear));
