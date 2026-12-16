import type { PackPart } from "../part.js";
import { budgetRules } from "./checks.js";
import { budgetReader } from "./read.js";
import { budgetChecks, budgetSettingSpecs } from "./settings.js";

/** Budgets: the `budget` block (the master budget), its checks and settings, and `show budget`. */
export const budgetPart: PackPart = {
  settings: budgetSettingSpecs,
  checks: budgetChecks,
  blocks: [budgetReader],
  visuals: ["budget"],
  modelRules: budgetRules,
};
