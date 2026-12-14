import type { Book } from "@entrypad/core";
import { leaseAccounts } from "../accounts.js";
import { leaseBalanceSheetParts } from "./balanceSheet.js";
import type { PackPart } from "../part.js";
import { leaseAccountIds, leaseClassificationRule, leaseMismatch } from "./check.js";
import { classifyLease } from "./classify.js";
import { leasesOf } from "./read.js";
import { commencementFigures, fitsLease } from "./schedule.js";
import { leaseReader } from "./read.js";
import { leaseChecks, leaseSettings, leaseSettingSpecs } from "./settings.js";

/** Leases in books, lessee side (ASC 842): the `lease` directive, its schedules, classification, the lease checks, and `show lease`. */
export const leasePart: PackPart = {
  accounts: leaseAccounts,
  settings: leaseSettingSpecs,
  checks: leaseChecks,
  directives: [leaseReader],
  visuals: ["lease"],
  bookRules: [leaseClassificationRule, leaseMismatch],
  // An operating lease's single cost less the cash paid for it: one line rather than its asset, its liability and its cost.
  cashFlowAdjustments: [{ label: "Noncash lease expense", accounts: operatingLeaseAccounts }],
  // What the next 12 months' payments repay, under current liabilities.
  balanceSheetParts: leaseBalanceSheetParts,
};

/**
 * The accounts of the book's operating leases: the right-of-use asset, the
 * liability and the cost. A lease without a stated type is classified with
 * the default thresholds, since the hook sees only the book.
 */
function operatingLeaseAccounts(book: Book): string[] {
  const ls = leaseSettings();
  return leasesOf(book)
    .filter(fitsLease)
    .filter((l) => (l.type ?? classifyLease(l, commencementFigures(l).presentValue, ls).type) === "operating")
    .flatMap((l) => {
      const ids = leaseAccountIds(l, "operating");
      return [ids.asset, ids.liability, ids.expense];
    });
}
