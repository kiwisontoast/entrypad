import type { PackPart } from "../part.js";
import { budgetRules } from "./checks.js";
import { flexibleBudgetReader } from "./flexible-read.js";
import { budgetReader } from "./read.js";
import { budgetChecks, budgetSettingSpecs } from "./settings.js";

/** Budgets: the `budget` block (the master budget) and the `flexible-budget` block, their checks and settings, and `show budget` and `show flexible-budget`. */
export const budgetPart: PackPart = {
  settings: budgetSettingSpecs,
  checks: budgetChecks,
  blocks: [budgetReader, flexibleBudgetReader],
  visuals: ["budget", "flexible-budget"],
  modelRules: budgetRules,
};
