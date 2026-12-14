import { leaseAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";

/** Leases in books, lessee side (ASC 842): the `lease` directive, its schedules, classification, the lease checks, and `show lease`. */
export const leasePart: PackPart = {
  accounts: leaseAccounts,
};
