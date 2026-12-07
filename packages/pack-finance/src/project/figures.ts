/**
 * NPV, IRR, payback and discounted payback for a `project` block, worked
 * out exactly (decisions 5 and 11): cash flows are integer cents, rates
 * basis points, every discount factor an exact fraction of BigInts, and
 * each figure is rounded once at the end. Floating point decides nothing.
 */
import { add, discountFactor, div, formatDecimal, fraction, mul, neg, roundHalfUp, ZERO } from "../rates.js";
import type { Fraction } from "../rates.js";
import type { ProjectInputs } from "./read.js";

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

/**
 * The sign of the NPV at a rate given as a fraction of one: 1 + r = n / d.
 * Multiplying the NPV by n^T (T the last time) leaves its sign alone and
 * clears every denominator, so this is a sum of BigInts:
 * the sum of CF_t * n^(T - t) * d^t.
 */
function npvSign(flows: readonly TimedFlow[], n: bigint, d: bigint): -1 | 0 | 1 {
  const last = flows.reduce((m, f) => Math.max(m, f.t), 0);
  let total = 0n;
  for (const f of flows) total += BigInt(f.amount) * n ** BigInt(last - f.t) * d ** BigInt(f.t);
  return total < 0n ? -1 : total > 0n ? 1 : 0;
}

/** The sign of the NPV at a whole number of basis points. */
const signAt = (flows: readonly TimedFlow[], bp: number) => npvSign(flows, BigInt(10_000 + bp), 10_000n);
/** The sign of the NPV at a half basis point above `bp`: 1 + r = (20000 + 2bp + 1) / 20000. */
const signAtHalf = (flows: readonly TimedFlow[], bp: number) => npvSign(flows, BigInt(20_000 + 2 * bp + 1), 20_000n);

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
 * IRR in basis points (decision 11), or undefined when there is none.
 *
 * Bisection on the exact NPV over whole basis points between -99.99% and
 * 1,000%, which brackets the rate where NPV changes sign between two
 * neighbouring basis points k and k + 1. The NPV's sign at k + 0.5 then
 * says which side of the half the zero lies, so the IRR is rounded to the
 * nearest basis point without ever being written as a decimal. A zero that
 * falls exactly on the half rounds away from zero, as `roundHalfUp` does.
 *
 * When the NPV has the same sign at both ends of the range, there is no
 * IRR, even if the NPV crosses zero twice in between (as it can when the
 * flows change sign more than once; the `project-sign-changes` hint says
 * so). Flows that never change sign have no IRR.
 */
export function irr(flows: readonly TimedFlow[]): number | undefined {
  if (signChanges(flows) === 0) return undefined;
  let lo = IRR_LOW;
  let hi = IRR_HIGH;
  const sLo = signAt(flows, lo);
  const sHi = signAt(flows, hi);
  if (sLo === 0) return lo;
  if (sHi === 0) return hi;
  if (sLo === sHi) return undefined;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const s = signAt(flows, mid);
    if (s === 0) return mid;
    if (s === sLo) lo = mid;
    else hi = mid;
  }
  const half = signAtHalf(flows, lo);
  if (half === 0) return lo + 0.5 > 0 ? hi : lo;
  // Still on the low end's side at the half: the zero lies above it.
  return half === sLo ? hi : lo;
}

/**
 * Payback, interpolated within the year it is reached (decision 11): with
 * C the cumulative flow, k the first time C turns non-negative, it is
 * (k - 1) + (-C before k) / (flow at k), as an exact fraction of years.
 * A missing year adds nothing to C. Undefined when C never turns
 * non-negative; 0 when it never goes negative.
 */
export function paybackOf(values: readonly { t: number; value: Fraction }[]): Fraction | undefined {
  if (!values.length) return undefined;
  const byTime = new Map<number, Fraction>();
  for (const v of values) byTime.set(v.t, add(byTime.get(v.t) ?? ZERO, v.value));
  const last = Math.max(0, ...values.map((v) => v.t));
  let before = ZERO;
  for (let k = 0; k <= last; k++) {
    const flow = byTime.get(k) ?? ZERO;
    const after = add(before, flow);
    if (after.num >= 0n) {
      if (k === 0) return ZERO;
      return add(fraction(k - 1), div(neg(before), flow));
    }
    before = after;
  }
  return undefined;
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
  /** Basis points, or undefined when there is no IRR. */
  irr: number | undefined;
  /** Years, exact. */
  payback: Fraction | undefined;
  discountedPayback: Fraction | undefined;
  /** Present value of each flow, in cents, each rounded on its own. */
  presentValues: number[];
  /** How often the flows change sign. */
  signChanges: number;
}

export function projectFigures(inputs: ProjectInputs, bp: number = inputs.rate): ProjectFigures {
  const flows = timedFlows(inputs);
  return {
    npv: npv(flows, bp),
    irr: irr(flows),
    payback: payback(flows),
    discountedPayback: discountedPayback(flows, bp),
    presentValues: flows.map((f) => roundHalfUp(mul(fraction(f.amount), discountFactor(bp, f.t)))),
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

/** An IRR in basis points to two places: 1723 is "17.23%". */
export function formatIrr(bp: number): string {
  return `${formatDecimal(fraction(bp, 100), 2)}%`;
}
