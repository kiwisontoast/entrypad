/**
 * NPV, IRR, payback and discounted payback for a `project` block, worked
 * out exactly: cash flows are integer cents, rates `Rate`s (millionths of
 * one), every discount factor an exact fraction of BigInts, and each figure
 * is rounded once at the end. Floating point decides nothing.
 */
import { add, discountFactor, div, footCentsIfSafe, formatDecimal, fraction, mul, neg, RATE_SCALE, roundIfSafe, toRate, ZERO } from "@entrypad/core/exact";
import type { Fraction, Rate } from "@entrypad/core/exact";
import type { ProjectInputs } from "./read.js";
import { allRoots } from "./roots.js";

/** A cash flow at a time: `t` whole years after the first listed year. */
export interface TimedFlow {
  t: number;
  /** Integer cents; negative for an outflow. */
  amount: number;
}

/** The lowest and highest rates IRR is searched between: -99.99% and 1,000%. */
export const IRR_LOW = toRate(-999_900);
export const IRR_HIGH = toRate(10_000_000);

/** Millionths in one, as the BigInt the sums below work in. */
const WHOLE = BigInt(RATE_SCALE);

/** The cash flows of a project on its time line: the first listed year is time 0. */
export function timedFlows(inputs: Pick<ProjectInputs, "flows">): TimedFlow[] {
  const first = inputs.flows[0]?.year ?? 0;
  return inputs.flows.map((f) => ({ t: f.year - first, amount: f.amount }));
}

/**
 * NPV over one common denominator, not reduced: with W = 1,000,000 (one, in
 * millionths), a = W + r and n the last time, the sum of CF_t W^t a^(n - t),
 * by Horner's rule, over a^n. It is the same number as the sum of each flow
 * over (1 + r)^t, without reducing a fraction at every step, which on a long
 * project is most of the work.
 */
function npvUnreduced(flows: readonly TimedFlow[], r: Rate): Fraction {
  if (flows.some((f) => !Number.isSafeInteger(f.t) || f.t < 0)) {
    let total = ZERO;
    for (const f of flows) total = add(total, mul(fraction(f.amount), discountFactor(r, f.t)));
    return total;
  }
  discountFactor(r, 0); // Refuses a rate of -100% or less, as each factor would.
  const last = Math.max(0, ...flows.map((f) => f.t));
  const byTime: bigint[] = Array.from({ length: last + 1 }, () => 0n);
  for (const f of flows) byTime[f.t]! += BigInt(f.amount);
  const a = WHOLE + BigInt(r);
  let total = byTime[last]!;
  let power = 1n;
  for (let t = last - 1; t >= 0; t--) {
    power *= a;
    total = byTime[t]! * power + WHOLE * total;
  }
  return { num: total, den: power };
}

/** The exact NPV at a rate: the sum of each flow over (1 + r)^t. */
export function npvExact(flows: readonly TimedFlow[], r: Rate): Fraction {
  const v = npvUnreduced(flows, r);
  return fraction(v.num, v.den);
}

/**
 * Each flow's present value, exactly, over the common denominator a^n that
 * `npvUnreduced` uses: CF_t W^t a^(n - t) / a^n.
 */
function presentValuesOf(flows: readonly TimedFlow[], r: Rate): Fraction[] {
  if (flows.some((f) => !Number.isSafeInteger(f.t) || f.t < 0)) return flows.map((f) => mul(fraction(f.amount), discountFactor(r, f.t)));
  discountFactor(r, 0);
  const last = Math.max(0, ...flows.map((f) => f.t));
  const a = WHOLE + BigInt(r);
  const ups = [1n];
  const downs = [1n];
  for (let t = 1; t <= last; t++) {
    ups.push(ups[t - 1]! * WHOLE);
    downs.push(downs[t - 1]! * a);
  }
  return flows.map((f) => ({ num: BigInt(f.amount) * ups[f.t]! * downs[last - f.t]!, den: downs[last]! }));
}

/**
 * NPV at a rate, in cents, rounded once, half up. Undefined
 * when it is too large to show (more than `MAX_CENTS` either way), as a long
 * project at a rate well below zero can be.
 */
export function npv(flows: readonly TimedFlow[], r: Rate): number | undefined {
  return roundIfSafe(npvUnreduced(flows, r));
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
 * Every IRR, ascending: each distinct rate from -99.99% to 1,000% at which
 * NPV is exactly zero, to the nearest hundredth of a percent (half away
 * from zero). Empty when there is none. See roots.ts for how Descartes'
 * rule of signs finds them all, a repeated root included, working in basis
 * points. They are worked out once for a set of cash flows and kept, so a
 * project's checks and its visual don't search again.
 */
export function irrs(flows: readonly TimedFlow[]): Rate[] {
  return allRoots(flows, IRR_LOW / 100, IRR_HIGH / 100).map((bp) => toRate(bp * 100));
}

/**
 * Payback, interpolated within the year it is reached: with C the
 * cumulative flow, k is the last time C turns non-negative,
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
export function discountedPayback(flows: readonly TimedFlow[], r: Rate): Fraction | undefined {
  return paybackOf(flows.map((f) => ({ t: f.t, value: mul(fraction(f.amount), discountFactor(r, f.t)) })));
}

/** Everything the `project` block reports. */
export interface ProjectFigures {
  /** Cents, rounded once, half up; undefined when too large to show (see `npv`). */
  npv: number | undefined;
  /** Every IRR, ascending, to a hundredth of a percent; empty when there is none. */
  irrs: Rate[];
  /** Years, exact. */
  payback: Fraction | undefined;
  discountedPayback: Fraction | undefined;
  /**
   * Present value of each flow, in cents, footed so the column adds up to
   * NPV as shown, which is rounded once (see `footCents`). Undefined when
   * any of them, or NPV, is too large to show.
   */
  presentValues: number[] | undefined;
  /** How often the flows change sign. */
  signChanges: number;
}

export function projectFigures(inputs: ProjectInputs, r: Rate = inputs.rate): ProjectFigures {
  const flows = timedFlows(inputs);
  return {
    npv: npv(flows, r),
    irrs: irrs(flows),
    payback: payback(flows),
    discountedPayback: discountedPayback(flows, r),
    presentValues: footCentsIfSafe(presentValuesOf(flows, r))?.parts,
    signChanges: signChanges(flows),
  };
}

/**
 * NPV in cents at each rate given, for the NPV profile chart. Where it is
 * too large to show it is Infinity or -Infinity: off any chart, on the side
 * it lies.
 */
export function npvProfile(flows: readonly TimedFlow[], rates: readonly Rate[]): { rate: Rate; npv: number }[] {
  return rates.map((rate) => {
    const exact = npvUnreduced(flows, rate);
    return { rate, npv: roundIfSafe(exact) ?? (exact.num < 0n ? -Infinity : Infinity) };
  });
}

/** A payback in years to a number of decimal places, rounded half up: "2.4". */
export function formatYears(years: Fraction, places: number): string {
  return formatDecimal(years, places);
}

/** IRRs to two places, joined: "-58.32%, 18.98%", or "None". */
export function formatIrrs(rates: readonly Rate[]): string {
  return rates.length ? rates.map(formatIrr).join(", ") : "None";
}

/** An IRR to two places: 17.23% (172,300 millionths) is "17.23%". */
export function formatIrr(r: Rate): string {
  return `${formatDecimal(fraction(r, 10_000), 2)}%`;
}
