/**
 * NPV, IRR, payback and discounted payback for a `project` block, worked
 * out exactly (decisions 5 and 11): cash flows are integer cents, rates
 * basis points, every discount factor an exact fraction of BigInts, and
 * each figure is rounded once at the end. Floating point decides nothing.
 */
import { add, discountFactor, div, footCents, formatDecimal, fraction, mul, neg, roundHalfUp, sum, ZERO } from "../rates.js";
import type { Fraction } from "../rates.js";
import type { ProjectInputs } from "./read.js";
import { allRoots } from "./roots.js";

/** A cash flow at a time: `t` whole years after the first listed year. */
export interface TimedFlow {
  t: number;
  /** Integer cents; negative for an outflow. */
  amount: number;
}

/** The lowest and highest rates IRR is searched between, in basis points: -99.99% and 1,000%. */
export const IRR_LOW = -9_999;
export const IRR_HIGH = 100_000;

/** The cash flows of a project on its time line: the first listed year is time 0. */
export function timedFlows(inputs: Pick<ProjectInputs, "flows">): TimedFlow[] {
  const first = inputs.flows[0]?.year ?? 0;
  return inputs.flows.map((f) => ({ t: f.year - first, amount: f.amount }));
}

/** The exact NPV at a rate in basis points: the sum of each flow over (1 + r)^t. */
export function npvExact(flows: readonly TimedFlow[], bp: number): Fraction {
  let total = ZERO;
  for (const f of flows) total = add(total, mul(fraction(f.amount), discountFactor(bp, f.t)));
  return total;
}

/** NPV at a rate in basis points, in cents, rounded once, half up. */
export function npv(flows: readonly TimedFlow[], bp: number): number {
  return roundHalfUp(npvExact(flows, bp));
}

/** How often the cash flows change sign, in time order, skipping zeros. */
export function signChanges(flows: readonly TimedFlow[]): number {
  let changes = 0;
  let last = 0;
  for (const f of [...flows].sort((a, b) => a.t - b.t)) {
    const s = Math.sign(f.amount);
    if (s === 0) continue;
    if (last !== 0 && s !== last) changes++;
    last = s;
  }
  return changes;
}

/**
 * Every IRR in basis points (decision 19), ascending: each distinct rate from
 * -99.99% to 1,000% at which NPV is exactly zero, to the nearest basis point
 * (half away from zero). Empty when there is none. See roots.ts for how
 * Sturm's theorem finds them all, a repeated root included.
 */
export function irrs(flows: readonly TimedFlow[]): number[] {
  return allRoots(flows, IRR_LOW, IRR_HIGH);
}

/**
 * Payback, interpolated within the year it is reached (decisions 11 and
 * 20): with C the cumulative flow, k is the last time C turns non-negative,
 * after which it stays non-negative to the end. Payback is
 * (k - 1) + (-C before k) / (flow at k), as an exact fraction of years. A
 * missing year adds nothing to C. It is 0 when C is never negative, and
 * undefined when C ends negative.
 */
export function paybackOf(values: readonly { t: number; value: Fraction }[]): Fraction | undefined {
  if (!values.length) return undefined;
  const byTime = new Map<number, Fraction>();
  for (const v of values) byTime.set(v.t, add(byTime.get(v.t) ?? ZERO, v.value));
  const last = Math.max(0, ...values.map((v) => v.t));
  let before = ZERO;
  let crossing: Fraction | undefined;
  let negative = false;
  for (let k = 0; k <= last; k++) {
    const flow = byTime.get(k) ?? ZERO;
    const after = add(before, flow);
    // Before the first year C is 0, not negative, so a crossing needs C negative first.
    if (before.num < 0n && after.num >= 0n) crossing = add(fraction(k - 1), div(neg(before), flow));
    if (after.num < 0n) {
      negative = true;
      crossing = undefined;
    }
    before = after;
  }
  return negative ? crossing : ZERO;
}

/** Payback in years, as an exact fraction. See `paybackOf`. */
export function payback(flows: readonly TimedFlow[]): Fraction | undefined {
  return paybackOf(flows.map((f) => ({ t: f.t, value: fraction(f.amount) })));
}

/** Discounted payback: payback on each flow's present value at the rate. */
export function discountedPayback(flows: readonly TimedFlow[], bp: number): Fraction | undefined {
  return paybackOf(flows.map((f) => ({ t: f.t, value: mul(fraction(f.amount), discountFactor(bp, f.t)) })));
}

/** Everything the `project` block reports. */
export interface ProjectFigures {
  /** Cents, rounded once, half up. */
  npv: number;
  /** Every IRR in basis points, ascending; empty when there is none. */
  irrs: number[];
  /** Years, exact. */
  payback: Fraction | undefined;
  discountedPayback: Fraction | undefined;
  /**
   * Present value of each flow, in cents, footed so the column adds up to
   * NPV as shown (decision 5; see `footCents`).
   */
  presentValues: number[];
  /** How often the flows change sign. */
  signChanges: number;
}

export function projectFigures(inputs: ProjectInputs, bp: number = inputs.rate): ProjectFigures {
  const flows = timedFlows(inputs);
  return {
    npv: npv(flows, bp),
    irrs: irrs(flows),
    payback: payback(flows),
    discountedPayback: discountedPayback(flows, bp),
    presentValues: footCents(flows.map((f) => mul(fraction(f.amount), discountFactor(bp, f.t)))).parts,
    signChanges: signChanges(flows),
  };
}

/** NPV in cents at each rate given (basis points), for the NPV profile chart. */
export function npvProfile(flows: readonly TimedFlow[], rates: readonly number[]): { rate: number; npv: number }[] {
  return rates.map((rate) => ({ rate, npv: npv(flows, rate) }));
}

/** A payback in years to a number of decimal places, rounded half up: "2.4". */
export function formatYears(years: Fraction, places: number): string {
  return formatDecimal(years, places);
}

/** IRRs to two places, joined: "-58.32%, 18.98%", or "None". */
export function formatIrrs(bps: readonly number[]): string {
  return bps.length ? bps.map(formatIrr).join(", ") : "None";
}

/** An IRR in basis points to two places: 1723 is "17.23%". */
export function formatIrr(bp: number): string {
  return `${formatDecimal(fraction(bp, 100), 2)}%`;
}
