import type { Pack } from "@entrypad/core";
import { budgetPart } from "./budget/part.js";
import { cvpPart } from "./cvp/part.js";
import { jobPart } from "./job/part.js";
import { joinParts } from "./part.js";
import { variancePart } from "./variance/part.js";

/**
 * The managerial accounting pack. Register it once, before reading any text:
 *
 *     registerPack(managerialPack);
 *
 * It can be registered beside the finance pack; the two use different
 * keywords, settings, checks and visuals.
 */
export const managerialPack: Pack = joinParts("managerial", [cvpPart, budgetPart, jobPart, variancePart]);

// Cost-volume-profit.
export { approx, cvpFigures, formatUnits, roundNumberAbove, shownUnits, unitPlaces } from "./cvp/cvp.js";
export type { CvpFigures, CvpLevel, CvpPart, CvpPoint, CvpProductFigures, CvpStatementColumn } from "./cvp/cvp.js";
export { cvpChanges, writeMix, writeUnitAmount } from "./cvp/edit.js";
export { cvpReader, mixBasisOf } from "./cvp/read.js";
export type { CvpInputs, CvpProduct, CvpSales, MixBasis } from "./cvp/read.js";
export { cvpSettings } from "./cvp/settings.js";
export type { CvpChartKind, CvpSettings, UnitRounding } from "./cvp/settings.js";
export { cvpForShow } from "./cvp/show.js";

// Budgets: the master budget and flexible budgets.
export { budgetRules } from "./budget/checks.js";
export { budgetChanges, flexibleBudgetChanges, withActualUnits, withMinimumCash, withPeriodSales } from "./budget/edit.js";
export { flexibleBudget, operatingIncomeAt } from "./budget/flexible.js";
export type { FlexibleBudget, FlexibleColumn, FlexibleRow, ShownVariance } from "./budget/flexible.js";
export { flexibleBudgetReader, MAX_LEVELS } from "./budget/flexible-read.js";
export type { FlexibleCost, FlexibleInputs } from "./budget/flexible-read.js";
export { lineOfCredit } from "./budget/financing.js";
export type { CreditTerms, FinancingStep } from "./budget/financing.js";
export { budgetLines, masterBudget, shownLine } from "./budget/master.js";
export type { BudgetLine, BudgetSchedule, MasterBudget, UnitCost } from "./budget/master.js";
export { budgetReader, expand, periodCount, periodLabels } from "./budget/read.js";
export type { BudgetGrain, BudgetInputs, CostLine, MaterialInputs } from "./budget/read.js";
export { budgetSettings } from "./budget/settings.js";
export type { BudgetSettings } from "./budget/settings.js";
export { budgetForShow, flexibleBudgetForShow } from "./budget/show.js";
export { budgetStatements } from "./budget/statements.js";
export type { BudgetStatements, StatementLine } from "./budget/statements.js";

// Job costing.
export { actualOverhead, bookApplied, controlBalance, isDisposal } from "./job/book.js";
export { appliedOn, controlTotals, disposeOf, jobAt, jobCosts, jobSheet } from "./job/costs.js";
export type { AppliedLine, ControlTotals, JobAt, JobCosts, JobSheet, JobStatus, OverheadDisposal } from "./job/costs.js";
export { jobChanges, moveJob, nudgeRate, statusDate, writeJobDate } from "./job/edit.js";
export { disposalEntry, jobEntries, jobEntryKinds } from "./job/entries.js";
export type { JobEntry, JobEntryKind } from "./job/entries.js";
export { baseUnit, defaultJobAccounts, formatRate, jobAccountKeys, overheadRateReader } from "./job/rate.js";
export type { JobAccountKey, JobAccounts, OverheadBase, OverheadRateInputs, RateForm } from "./job/rate.js";
export { jobReader } from "./job/read.js";
export type { JobInputs, JobLine, JobLineKind, OpeningCost } from "./job/read.js";
export { jobRules } from "./job/reconcile.js";
export { jobSettings } from "./job/settings.js";
export type { Disposal, JobSettings, ProrateBasis } from "./job/settings.js";
export { isComplete, isJob, isOverheadRate, jobSetOf } from "./job/show.js";
export type { JobSet } from "./job/show.js";

// Standard costs and variances.
export { flaggable, isStandardCost, varianceRules } from "./variance/checks.js";
export { amountText, decimalText, quantityText, standardCostChanges, unitAmountText } from "./variance/edit.js";
export { standardCostEntries, standardCostShorthand } from "./variance/entries.js";
export { actualFor, standardCostReader } from "./variance/read.js";
export type {
  ActualAmount,
  FixedOverheadStandard,
  LaborActual,
  LaborStandard,
  MachineStandard,
  MaterialActual,
  MaterialPurchase,
  MaterialStandard,
  OverheadBase as StandardOverheadBase,
  StandardCostInputs,
  VariableOverheadStandard,
} from "./variance/read.js";
export { varianceSettings } from "./variance/settings.js";
export type { MaterialsPriceBasis, OverheadAnalysis, VarianceSettings, VarianceStyle } from "./variance/settings.js";
export { standardCostForShow } from "./variance/show.js";
export { exceedsShare, fixedRate, formatVariance, standardCostCard, VARIANCE_LABELS, variances, wholeDollars } from "./variance/variances.js";
export type {
  CardLine,
  ElementTotal,
  FixedOverheadVariances,
  LaborVariances,
  MaterialVariances,
  MissingActual,
  OverheadVariances,
  StandardCostCard,
  Variance,
  VarianceFigures,
  VarianceKind,
  VariableOverheadVariances,
} from "./variance/variances.js";
