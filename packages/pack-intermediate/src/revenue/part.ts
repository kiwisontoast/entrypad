import { revenueAccounts } from "../accounts.js";
import { notReadYet } from "../part.js";
import type { PackPart } from "../part.js";
import { revenueKeyword } from "./keyword.js";

/** Revenue from contracts with customers (ASC 606): the `contract` block, allocation, recognition, contract balances, and `show contract`. */
export const revenuePart: PackPart = {
  accounts: revenueAccounts,
  // Milestone 5 replaces `read` with the block reader, keeping `revenueKeyword`.
  blocks: [{ ...revenueKeyword, read: notReadYet(revenueKeyword, "Contract blocks") }],
};
