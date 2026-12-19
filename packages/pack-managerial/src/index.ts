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
export { cvpFigures, formatUnits } from "./cvp/cvp.js";
export type { CvpFigures, CvpLevel, CvpPart, CvpPoint, CvpProductFigures, CvpStatementColumn } from "./cvp/cvp.js";
export { cvpChanges } from "./cvp/edit.js";
export type { CvpInputs, CvpProduct, CvpSales, MixBasis } from "./cvp/read.js";
export { cvpSettings } from "./cvp/settings.js";
export type { CvpChartKind, CvpSettings, UnitRounding } from "./cvp/settings.js";

// Budgets: the master budget and flexible budgets.
export { budgetChanges, flexibleBudgetChanges } from "./budget/edit.js";
export { flexibleBudget } from "./budget/flexible.js";
export type { FlexibleBudget, FlexibleColumn, FlexibleRow, ShownVariance } from "./budget/flexible.js";
export type { FlexibleCost, FlexibleInputs } from "./budget/flexible-read.js";
export type { CreditTerms, FinancingStep } from "./budget/financing.js";
export { masterBudget } from "./budget/master.js";
export type { BudgetLine, BudgetSchedule, MasterBudget, UnitCost } from "./budget/master.js";
export type { BudgetGrain, BudgetInputs, CostLine, MaterialInputs } from "./budget/read.js";
export { budgetSettings } from "./budget/settings.js";
export type { BudgetSettings } from "./budget/settings.js";
export type { BudgetStatements, StatementLine } from "./budget/statements.js";

// Job costing.
export { controlTotals, jobAt, jobCosts } from "./job/costs.js";
export type { AppliedLine, ControlTotals, JobAt, JobCosts, JobSheet, JobStatus, OverheadDisposal } from "./job/costs.js";
export { jobChanges } from "./job/edit.js";
export { jobEntries } from "./job/entries.js";
export type { JobEntry, JobEntryKind } from "./job/entries.js";
export type { JobAccountKey, JobAccounts, OverheadBase, OverheadRateInputs, RateForm } from "./job/rate.js";
export type { JobInputs, JobLine, JobLineKind, OpeningCost } from "./job/read.js";
export type { Disposal, JobSettings, ProrateBasis } from "./job/settings.js";
export { jobSetOf } from "./job/show.js";
export type { JobSet } from "./job/show.js";

// Standard costs and variances.
export { standardCostChanges } from "./variance/edit.js";
export { standardCostEntries } from "./variance/entries.js";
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
export { formatVariance, variances } from "./variance/variances.js";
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
