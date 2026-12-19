import { effectiveGroup } from "@entrypad/core";
import type { Book, InvestingCash } from "@entrypad/core";
import { leaseAccounts } from "../accounts.js";
import { leaseBalanceSheetParts } from "./balanceSheet.js";
import type { PackPart } from "../part.js";
import { leaseAccountIds, leaseClassificationRule, leaseEventDates, leaseMismatch, leaseWindows } from "./check.js";
import { classifyLease } from "./classify.js";
import { leasesOf } from "./read.js";
import type { Lease } from "./read.js";
import { commencementFigures, fitsLease, leaseSchedule } from "./schedule.js";
import { leaseReader } from "./read.js";
import { GRACE_DAYS, leaseChecks, leaseSettings, leaseSettingSpecs } from "./settings.js";

/** Leases in books, lessee side (ASC 842): the `lease` directive, its schedules, classification, the lease checks, and `show lease`. */
export const leasePart: PackPart = {
  accounts: leaseAccounts,
  settings: leaseSettingSpecs,
  checks: leaseChecks,
  directives: [leaseReader],
  visuals: ["lease"],
  bookRules: [leaseClassificationRule, leaseMismatch],
  cashFlowAdjustments: [
    // An operating lease's single cost less the cash paid for it: one line rather than its asset, its liability and its cost.
    { label: "Noncash lease expense", accounts: operatingLeaseAccounts },
    // A finance lease's interest accrues on its liability, and a payment settles it first.
    { label: "Interest added to the finance lease liability", kind: "interest-added", accounts: financeLeaseLiabilities },
    { label: "Finance lease interest paid", kind: "interest-paid", accounts: financeLeaseLiabilities },
  ],
  // Initial direct costs are part of the right-of-use asset's cost, so paying them is an investing activity (ASC
  // 842-20-30-5, ASC 230-10-45-13(c)), though an operating lease's other cash against the asset is on its line.
  cashFlowInvesting: initialDirectCosts,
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

/**
 * The initial direct costs of the book's operating leases, in the entries
 * without a section tag that pay them: in the commencement window (from the
 * commencement date to the default grace days after it, or the day before
 * the first payment if that is sooner), the cash paid against the
 * right-of-use asset goes first to the payment at commencement, less any
 * incentive, then to the initial direct costs. A finance lease's asset is
 * an investing account already.
 */
function initialDirectCosts(book: Book): InvestingCash[] {
  const out: InvestingCash[] = [];
  const isCash = (account: string) => {
    const a = book.chart.find((c) => c.id === account);
    return a !== undefined && effectiveGroup(a, book.chart) === "cash";
  };
  for (const lease of leasesOf(book).filter(fitsLease)) {
    let costs = lease.initialDirectCosts ?? 0;
    if (!costs || typeOf(lease) !== "operating") continue;
    const asset = leaseAccountIds(lease, "operating").asset;
    const s = leaseSchedule(lease, leaseSettings());
    const end = leaseWindows(leaseEventDates(s), GRACE_DAYS)[0]!;
    let payment = Math.max(0, commencementFigures(lease).atCommencement - (lease.incentive ?? 0));
    for (const e of book.entries) {
      if (!costs) break;
      if (e.date === undefined || e.date < lease.from || e.date > end) continue;
      if (e.tags?.some((t) => t === "operating" || t === "investing" || t === "financing")) continue;
      const net = (match: (account: string) => boolean) => e.lines.reduce((sum, l) => (match(l.account) ? sum + (l.side === "dr" ? l.amount : -l.amount) : sum), 0);
      const paid = Math.min(net((a) => a === asset), -net(isCash));
      if (paid <= 0) continue;
      const toPayment = Math.min(payment, paid);
      payment -= toPayment;
      const amount = Math.min(costs, paid - toPayment);
      if (amount > 0) out.push({ entryId: e.id, account: asset, amount });
      costs -= amount;
    }
  }
  return out;
}

/** A lease's type, as stated or classified with the default thresholds, since the hooks see only the book. */
function typeOf(lease: Lease) {
  return lease.type ?? classifyLease(lease, commencementFigures(lease).presentValue, leaseSettings()).type;
}
