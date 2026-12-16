/**
 * The managerial pack's visuals, for React: `@entrypad/pack-managerial/react`.
 * Kept apart from the main entry so the calculations work without React.
 * Each area's visual is exported here as it lands.
 */

// Cost-volume-profit.
export { CvpChart } from "./CvpChart.js";
export type { CvpChartProps } from "./CvpChart.js";

// Budgets.
export { FlexibleBudget } from "./FlexibleBudget.js";
export type { FlexibleBudgetProps } from "./FlexibleBudget.js";
export { MasterBudget } from "./MasterBudget.js";
export type { MasterBudgetParts, MasterBudgetProps } from "./MasterBudget.js";

// Job costing.
export { JobCostFlow } from "./JobCostFlow.js";
export type { JobCostFlowProps } from "./JobCostFlow.js";

// Standard costs and variances.
export { nudgeStandardCost, VarianceAnalysis, withCorner } from "./VarianceAnalysis.js";
export type { CornerHandle, VarianceAnalysisProps } from "./VarianceAnalysis.js";

// Every visual by its show name, for the editor, embeds, Markdown and Obsidian.
export { managerialVisuals } from "./visuals.js";
