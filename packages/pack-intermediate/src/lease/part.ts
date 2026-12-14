import { leaseAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";
import { leaseClassificationRule, leaseMismatch } from "./check.js";
import { leaseReader } from "./read.js";
import { leaseChecks, leaseSettingSpecs } from "./settings.js";

/** Leases in books, lessee side (ASC 842): the `lease` directive, its schedules, classification, the lease checks, and `show lease`. */
export const leasePart: PackPart = {
  accounts: leaseAccounts,
  settings: leaseSettingSpecs,
  checks: leaseChecks,
  directives: [leaseReader],
  visuals: ["lease"],
  bookRules: [leaseClassificationRule, leaseMismatch],
};
