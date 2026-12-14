import { revenueAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";

/** Revenue from contracts with customers (ASC 606): the `contract` block, allocation, recognition, contract balances, and `show contract`. */
export const revenuePart: PackPart = {
  accounts: revenueAccounts,
};
