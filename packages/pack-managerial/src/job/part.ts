import type { PackPart } from "../part.js";
import { jobAccounts } from "./accounts.js";

/** Job costing: the `overhead-rate` and `job` blocks, the checks that reconcile them with the book, their settings, the manufacturing accounts, and `show job-costs`. */
export const jobPart: PackPart = {
  accounts: jobAccounts,
};
