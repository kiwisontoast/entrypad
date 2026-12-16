/**
 * The exact arithmetic the managerial pack works with: BigInt fractions,
 * rounding once half up, footing by largest remainder and reading
 * percentages into basis points, from core's `@entrypad/core/exact`. Every
 * area imports it from here, so the pack names that dependency in one place.
 */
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
  roundHalfUp,
  sign,
  sub,
  sum,
  ZERO,
} from "@entrypad/core/exact";
export type { Fraction, PercentResult } from "@entrypad/core/exact";
