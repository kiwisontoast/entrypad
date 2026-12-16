import type { PackPart } from "../part.js";
import { varianceAccounts } from "./accounts.js";
import { varianceRules } from "./checks.js";
import { standardCostReader } from "./read.js";
import { varianceChecks, varianceSettingSpecs } from "./settings.js";

/** Standard costs and variances: the `standard-cost` block, its checks and settings, the variance accounts, and `show variances`. */
export const variancePart: PackPart = {
  settings: varianceSettingSpecs,
  checks: varianceChecks,
  blocks: [standardCostReader],
  visuals: ["variances"],
  accounts: varianceAccounts,
  modelRules: varianceRules,
};
