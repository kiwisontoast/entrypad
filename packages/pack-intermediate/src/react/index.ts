/**
 * The intermediate pack's visuals, for React: `@entrypad/pack-intermediate/react`.
 * Kept apart from the main entry so the calculations work without React.
 */
export { LeaseSchedule, nudgeLease } from "./LeaseSchedule.js";
export type { LeaseGrain, LeaseScheduleProps } from "./LeaseSchedule.js";
export { BondSchedule, bondCaptions, nudgeBond } from "./BondSchedule.js";
export type { BondHandle, BondScheduleProps } from "./BondSchedule.js";
export { DeferredTax } from "./DeferredTax.js";
export type { DeferredTaxProps } from "./DeferredTax.js";
export { ContractRevenue } from "./ContractRevenue.js";
export type { ContractRevenueProps } from "./ContractRevenue.js";
/** The four visuals by show name, for the editor, the embed player, Markdown and the Obsidian plugin. */
export { intermediateVisuals } from "./visuals.js";
