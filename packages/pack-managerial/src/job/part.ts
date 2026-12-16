import type { PackPart } from "../part.js";
import { jobAccounts } from "./accounts.js";
import { overheadRateReader } from "./rate.js";
import { jobReader } from "./read.js";
import { jobRules } from "./reconcile.js";
import { jobChecks, jobSettingSpecs } from "./settings.js";

/** Job costing: the `overhead-rate` and `job` blocks, the checks that reconcile them with the book, their settings, the manufacturing accounts, and `show job-costs`. */
export const jobPart: PackPart = {
  settings: jobSettingSpecs,
  checks: jobChecks,
  blocks: [overheadRateReader, jobReader],
  visuals: ["job-costs"],
  accounts: jobAccounts,
  modelRules: jobRules,
};
