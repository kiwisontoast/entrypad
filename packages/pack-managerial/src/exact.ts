/**
 * The exact arithmetic the managerial pack shares with the finance pack:
 * BigInt fractions, rounding once half up, footing by largest remainder and
 * reading percentages into basis points. Every area imports it from here,
 * so the pack has one place that names its dependency on the finance pack.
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
} from "@entrypad/pack-finance";
export type { Fraction, PercentResult } from "@entrypad/pack-finance";
