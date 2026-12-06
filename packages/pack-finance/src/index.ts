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

export { bookBase, dcf, dcfGrid, project, valueProjection } from "./dcf/dcf.js";
export type { DcfBase, DcfGrid, DcfOverrides, DcfResult, DcfTerminal, DcfValuation, DcfYear, ExactYear, Projection, TerminalMethod } from "./dcf/dcf.js";
export { formatMultiple, parseMultiple } from "./dcf/read.js";
export type { DcfInputs } from "./dcf/read.js";
export { dcfSettings } from "./dcf/settings.js";
export type { DcfSettings } from "./dcf/settings.js";
export {
  add,
  applyRate,
  cents,
  compare,
  discountFactor,
  div,
  formatDecimal,
  footCents,
  formatPercent,
  fraction,
  growthFactor,
  halfGrowthFactor,
  isqrt,
  midYearDiscountFactor,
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
