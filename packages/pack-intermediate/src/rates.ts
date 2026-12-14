/**
 * The exact arithmetic every area of this pack uses: rates in basis points,
 * BigInt fractions, each figure rounded to the cent once (half up on the
 * absolute value), and footing by largest remainder.
 *
 * It is core's (`@entrypad/core/exact`), re-exported here so the areas
 * import it from one place.
 */
export {
  add,
  applyRate,
  cents,
  compare,
  discountFactor,
  div,
  footCents,
  formatDecimal,
  formatPercent,
  fraction,
  growthFactor,
  mul,
  neg,
  ONE,
  parsePercent,
  presentValue,
  rate,
  roundHalfUp,
  sign,
  sub,
  sum,
  ZERO,
} from "@entrypad/core/exact";
export type { Fraction, PercentResult } from "@entrypad/core/exact";
