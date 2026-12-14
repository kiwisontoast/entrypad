import { taxAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";
import { taxRules } from "./check.js";
import { deferredTaxReader } from "./read.js";
import { taxChecks, taxSettingSpecs } from "./settings.js";

/** Deferred tax (ASC 740): the `deferred-tax` block, temporary differences, enacted rates, the tax checks, and `show deferred-tax`. */
export const taxPart: PackPart = {
  accounts: taxAccounts,
  settings: taxSettingSpecs,
  checks: taxChecks,
  blocks: [deferredTaxReader],
  visuals: ["deferred-tax"],
  modelRules: taxRules,
};
