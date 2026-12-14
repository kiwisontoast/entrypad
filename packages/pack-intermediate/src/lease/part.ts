import { leaseAccounts } from "../accounts.js";
import { notReadYet } from "../part.js";
import type { PackPart } from "../part.js";
import { leaseKeyword } from "./keyword.js";

/** Leases in books, lessee side (ASC 842): the `lease` directive, its schedules, classification, the lease checks, and `show lease`. */
export const leasePart: PackPart = {
  accounts: leaseAccounts,
  // Milestone 2 replaces `read` with the lease reader, keeping `leaseKeyword`.
  directives: [{ ...leaseKeyword, read: notReadYet(leaseKeyword, "Lease lines") }],
};
