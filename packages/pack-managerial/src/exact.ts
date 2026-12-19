/**
 * The exact arithmetic the managerial pack works with: BigInt fractions,
 * rounding once half up, footing by largest remainder, and rates as `Rate`s
 * (millionths of one, to four places of a percent), from core's
 * `@entrypad/core/exact`. Every area imports it from here, so the pack names
 * that dependency in one place. Shares such as collection rates and an
 * overhead rate on labour cost go to a hundredth of a percent and are kept
 * in whole basis points, with the two helpers below.
 */
import { formatPercent, parsePercent, toRate } from "@entrypad/core/exact";
export {
  add,
  applyRate,
  cents,
  compare,
  div,
  footCents,
  formatDecimal,
  formatPercent,
  fraction,
  mul,
  neg,
  ONE,
  parsePercent,
  rate,
  RATE_SCALE,
  roundHalfUp,
  sign,
  sub,
  sum,
  toRate,
  ZERO,
} from "@entrypad/core/exact";
export type { Fraction, PercentResult, Rate } from "@entrypad/core/exact";

/** A percentage read into whole basis points, for a share written to a hundredth of a percent at most. */
export type BpResult = { ok: true; bp: number } | { ok: false; problem: string };

/** Reads a percentage such as 92.5% into whole basis points (9,250). A share goes to a hundredth of a percent at most. */
export function parseBp(text: string): BpResult {
  const r = parsePercent(text);
  if (!r.ok) return r;
  if (r.rate % 100 !== 0) return { ok: false, problem: "goes beyond a hundredth of a percent; write it to two places at most, e.g. 92.5%" };
  return { ok: true, bp: r.rate / 100 };
}

/** Writes whole basis points as a percentage with no trailing zeros: 9,250 is "92.5%". */
export const formatBp = (bp: number): string => formatPercent(toRate(bp * 100));

/** Whole basis points as a `Rate`, for core's arithmetic. */
export const bpRate = (bp: number) => toRate(bp * 100);
