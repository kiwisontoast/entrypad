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
export type { DcfBase, DcfGrid, DcfOverrides, DcfResult, DcfTerminal, DcfTooLarge, DcfValuation, DcfYear, ExactYear, Projection, TerminalMethod } from "./dcf/dcf.js";
export { editModel, modelChanges, withYearRate } from "./dcf/edit.js";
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
  footCentsIfSafe,
  formatPercent,
  fraction,
  growthFactor,
  halfGrowthBounds,
  halfGrowthFactor,
  isqrt,
  MAX_CENTS,
  midYearDiscountFactor,
  mul,
  neg,
  ONE,
  parsePercent,
  presentValue,
  rate,
  roundHalfUp,
  roundIfSafe,
  sign,
  sub,
  sum,
  ZERO,
} from "./rates.js";
export type { Fraction, PercentResult } from "./rates.js";

export {
  discountedPayback,
  formatIrr,
  formatYears,
  IRR_HIGH,
  IRR_LOW,
  formatIrrs,
  irrs,
  npv,
  npvExact,
  npvProfile,
  payback,
  paybackOf,
  projectFigures,
  signChanges,
  timedFlows,
} from "./project/figures.js";
export type { ProjectFigures, TimedFlow } from "./project/figures.js";
export { projectChanges } from "./project/edit.js";
export { MAX_PROJECT_YEARS, projectReader } from "./project/read.js";
export type { ProjectFlow, ProjectInputs } from "./project/read.js";
export { projectSettings } from "./project/settings.js";
export { projectForShow } from "./project/show.js";
export { CURRENT_PORTION, LONG_TERM_PORTION, loanBalanceSheetParts } from "./loan/balanceSheet.js";
export { formatLoan, formatTerm, loanKeywords, loanLineChanges, loansOf, loanValueSpans, withLoan } from "./loan/loan.js";
export type { Loan, LoanPayments } from "./loan/loan.js";
export { exactPayment, loanPortions, loanSchedule, loanYears, paymentDate, periodsOf } from "./loan/schedule.js";
export type { LoanPortions, LoanRow, LoanSchedule, LoanYear } from "./loan/schedule.js";
export { loanMismatch } from "./loan/check.js";
