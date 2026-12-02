import type { Pack } from "@entrypad/core";
import { dcfPart } from "./dcf/part.js";
import { loanPart } from "./loan/part.js";
import { joinParts } from "./part.js";
import { projectPart } from "./project/part.js";

/**
 * The corporate finance pack. Register it once, before reading any text:
 *
 *     registerPack(financePack);
 */
export const financePack: Pack = joinParts("finance", [dcfPart, projectPart, loanPart]);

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
