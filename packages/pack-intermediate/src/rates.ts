/**
 * The exact arithmetic every area of this pack uses: rates in basis points,
 * BigInt fractions, each figure rounded to the cent once (half up on the
 * absolute value), and footing by largest remainder.
 *
 * It is the finance pack's (`@entrypad/pack-finance`, `rates.ts`),
 * re-exported here so the areas import it from one place. If the
 * arithmetic moves into core later, only this file changes.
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
} from "@entrypad/pack-finance";
export type { Fraction, PercentResult } from "@entrypad/pack-finance";
