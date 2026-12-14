import { revenueAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";
import { revenueRules } from "./check.js";
import { contractReader } from "./read.js";
import { revenueChecks, revenueSettingSpecs } from "./settings.js";

/** Revenue from contracts with customers (ASC 606): the `contract` block, allocation, recognition, contract balances, and `show contract`. */
export const revenuePart: PackPart = {
  accounts: revenueAccounts,
  settings: revenueSettingSpecs,
  checks: revenueChecks,
  blocks: [contractReader],
  visuals: ["contract"],
  modelRules: revenueRules,
};
