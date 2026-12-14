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
  // The part of income tax expense that is deferred is noncash; statements show it as one line.
  cashFlowAdjustments: [{ label: "Deferred income taxes", accounts: () => DEFERRED_TAX_ACCOUNTS }],
};

/** The accounts deferred tax moves, by default: its balances, and the expense the deferred part is recorded in. */
const DEFERRED_TAX_ACCOUNTS = ["income-tax-expense", "deferred-tax-liability", "deferred-tax-asset", "valuation-allowance-for-deferred-tax-assets"];
