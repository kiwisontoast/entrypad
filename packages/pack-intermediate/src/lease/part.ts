import type { Book } from "@entrypad/core";
import { leaseAccounts } from "../accounts.js";
import { leaseBalanceSheetParts } from "./balanceSheet.js";
import type { PackPart } from "../part.js";
import { leaseAccountIds, leaseClassificationRule, leaseMismatch } from "./check.js";
import { classifyLease } from "./classify.js";
import { leasesOf } from "./read.js";
import type { Lease } from "./read.js";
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
  // By the direct method, the interest paid on a finance lease liability is interest paid: ASC 842-20-45-5(b)
  // classifies it "in accordance with the requirements relating to interest paid in Topic 230". An operating
  // lease's payments are operating activities (842-20-45-5(c)); they are shown on a line of their own, a
  // further breakdown of other operating cash payments.
  cashFlowClasses: [
    { nature: "interest-and-dividends", accounts: financeLeaseLiabilities },
    // Cash against the liability or the right-of-use asset is operating whatever their statement groups (core
    // reads a line's accounts so), and so is the cost in the same entry, as when one entry records the period's
    // cost and its payment. Cost paid on its own, such as a short-term or variable payment, keeps its class.
    { line: { id: "operating-leases", label: "Cash paid for operating leases" }, accounts: operatingLeasePayments, alongside: operatingLeaseCosts },
  ],
  // What the next 12 months' payments repay, under current liabilities.
  balanceSheetParts: leaseBalanceSheetParts,
};

/**
 * The accounts of the book's operating leases: the right-of-use asset, the
 * liability and the cost. A lease without a stated type is classified with
 * the default thresholds, since the hook sees only the book.
 */
function operatingLeaseAccounts(book: Book): string[] {
  return leasesOf(book)
    .filter(fitsLease)
    .filter((l) => typeOf(l) === "operating")
    .flatMap((l) => {
      const ids = leaseAccountIds(l, "operating");
      return [ids.asset, ids.liability, ids.expense];
    });
}

/**
 * The accounts an operating lease's payments go through: its liability, and
 * its right-of-use asset, which a payment at commencement is part of. Short-term
 * and variable payments, which touch neither, keep the class core gives them.
 */
function operatingLeasePayments(book: Book): string[] {
  return leasesOf(book)
    .filter(fitsLease)
    .filter((l) => typeOf(l) === "operating")
    .flatMap((l) => {
      const ids = leaseAccountIds(l, "operating");
      return [ids.liability, ids.asset];
    });
}

/** The cost accounts of the book's operating leases. */
function operatingLeaseCosts(book: Book): string[] {
  return leasesOf(book)
    .filter(fitsLease)
    .filter((l) => typeOf(l) === "operating")
    .map((l) => leaseAccountIds(l, "operating").expense);
}

/**
 * The liabilities of the book's finance leases. Operating cash paid against
 * one is the interest on it, since its principal is a financing activity.
 */
function financeLeaseLiabilities(book: Book): string[] {
  return leasesOf(book)
    .filter(fitsLease)
    .filter((l) => typeOf(l) === "finance")
    .map((l) => leaseAccountIds(l, "finance").liability);
}

/** A lease's type, as stated or classified with the default thresholds, since the hooks see only the book. */
function typeOf(lease: Lease) {
  return lease.type ?? classifyLease(lease, commencementFigures(lease).presentValue, leaseSettings()).type;
}
