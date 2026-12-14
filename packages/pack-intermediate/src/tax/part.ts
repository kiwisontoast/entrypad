import { taxAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";

/** Deferred tax (ASC 740): the `deferred-tax` block, temporary differences, enacted rates, the tax checks, and `show deferred-tax`. */
export const taxPart: PackPart = {
  accounts: taxAccounts,
};
