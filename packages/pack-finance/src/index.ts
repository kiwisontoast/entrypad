import type { Pack } from "@entrypad/core";

/**
 * The corporate finance pack. Register it once, before reading any text:
 *
 *     registerPack(financePack);
 *
 * Its blocks, directives, checks, settings and visuals arrive milestone by
 * milestone; for now it registers only its id.
 */
export const financePack: Pack = {
  id: "finance",
};

export {
  add,
  applyRate,
  cents,
  compare,
  discountFactor,
  div,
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
} from "./rates.js";
export type { Fraction, PercentResult } from "./rates.js";
