import { taxAccounts } from "../accounts.js";
import { notReadYet } from "../part.js";
import type { PackPart } from "../part.js";
import { taxKeyword } from "./keyword.js";

/** Deferred tax (ASC 740): the `deferred-tax` block, temporary differences, enacted rates, the tax checks, and `show deferred-tax`. */
export const taxPart: PackPart = {
  accounts: taxAccounts,
  // Milestone 4 replaces `read` with the block reader, keeping `taxKeyword`.
  blocks: [{ ...taxKeyword, read: notReadYet(taxKeyword, "Deferred tax blocks") }],
};
