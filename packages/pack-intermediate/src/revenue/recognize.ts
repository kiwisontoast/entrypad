/**
 * Step 5 of ASC 606: revenue recognised as each obligation is satisfied
 * (decision 64). Revenue to a date is worked out on the cumulative amount
 * and rounded once, so each period's revenue (the change in it) always adds
 * up to the allocation in the end.
 */
import { actualDays, addMonths } from "../dates.js";
import { fraction, mul, ONE, roundHalfUp, ZERO } from "../rates.js";
import type { Fraction } from "../rates.js";
import type { Obligation } from "./read.js";
import type { RevenueOptions } from "./settings.js";

/**
 * The months of a range for `revenue.overTimeBasis months` that have
 * started by `date`: month k starts k - 1 whole months after the range's
 * start (decision 32's rule, so a range from 31 January has months from 28
 * February and 31 March), and a month counts once it has started. With no
 * `date`, every month of the range.
 */
export function monthsStarted(start: string, end: string, date: string = end): number {
  const upTo = date < end ? date : end;
  if (upTo < start) return 0;
  let n = 0;
  while (addMonths(start, n) <= upTo) n++;
  return n;
}

/** The share of an obligation satisfied by a date, exactly: 0 to 1. */
export function satisfiedShare(o: Pick<Obligation, "satisfied">, date: string, basis: RevenueOptions["overTimeBasis"]): Fraction {
  const s = o.satisfied;
  switch (s.kind) {
    case "at":
      return date >= s.date ? ONE : ZERO;
    case "over": {
      if (date < s.start) return ZERO;
      if (date >= s.end) return ONE;
      if (basis === "months") return fraction(monthsStarted(s.start, s.end, date), monthsStarted(s.start, s.end));
      // Days from the start to the date, both included, over the days of the range, both included.
      return fraction(actualDays(s.start, date) + 1, actualDays(s.start, s.end) + 1);
    }
    case "progress": {
      let bp = 0;
      for (const p of s.points) if (p.date <= date) bp = p.bp;
      return fraction(bp, 10_000);
    }
  }
}

/** Revenue recognized for an obligation by a date: its allocation times the share satisfied, rounded once. */
export function recognizedBy(o: Pick<Obligation, "satisfied">, allocated: number, date: string, basis: RevenueOptions["overTimeBasis"]): number {
  return roundHalfUp(mul(fraction(allocated), satisfiedShare(o, date, basis)));
}

/** The last date on which an obligation's revenue changes. */
export function lastDateOf(o: Pick<Obligation, "satisfied">): string {
  const s = o.satisfied;
  return s.kind === "at" ? s.date : s.kind === "over" ? s.end : s.points[s.points.length - 1]!.date;
}

/** The first date on which an obligation's revenue can change. */
export function firstDateOf(o: Pick<Obligation, "satisfied">): string {
  const s = o.satisfied;
  return s.kind === "at" ? s.date : s.kind === "over" ? s.start : s.points[0]!.date;
}
