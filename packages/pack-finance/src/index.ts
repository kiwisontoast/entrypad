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

export { dcf, dcfGrid } from "./dcf/dcf.js";
export type { DcfBase, DcfGrid, DcfOverrides, DcfResult, DcfTerminal, DcfTooLarge, DcfValuation, DcfYear, ExactYear, Projection, TerminalMethod } from "./dcf/dcf.js";
export { modelChanges } from "./dcf/edit.js";
export type { DcfInputs } from "./dcf/read.js";
export type { DcfSettings } from "./dcf/settings.js";
export { discountedPayback, formatIrr, formatYears, formatIrrs, irrs, npv, npvProfile, payback, projectFigures, timedFlows } from "./project/figures.js";
export type { ProjectFigures, TimedFlow } from "./project/figures.js";
export { projectChanges } from "./project/edit.js";
export type { ProjectFlow, ProjectInputs } from "./project/read.js";
export { loansOf } from "./loan/loan.js";
export type { Loan, LoanPayments } from "./loan/loan.js";
export { fitsLoan, loanPortions, loanSchedule, loanYears } from "./loan/schedule.js";
export type { LoanPortions, LoanRow, LoanSchedule, LoanYear } from "./loan/schedule.js";
