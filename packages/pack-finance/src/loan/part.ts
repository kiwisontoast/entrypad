import type { PackPart } from "../part.js";
import { loanBalanceSheetParts } from "./balanceSheet.js";
import { GRACE_DAYS, loanMismatch } from "./check.js";
import { loanReader } from "./loan.js";

/**
 * Loans in books: the `loan` directive, its schedule, the `loan-mismatch`
 * check, `show loan`, and the split of a loan's account between current and
 * long-term liabilities on the balance sheet.
 */
export const loanPart: PackPart = {
  settings: [
    {
      key: "loan.graceDays",
      group: "Loans",
      label: "Days a loan payment can be recorded late",
      description: "An entry up to this many days after a payment's due date counts toward that payment, unless the next payment falls due first.",
      scope: "file",
      type: "number",
      min: 0,
      max: 31,
      step: 1,
      default: GRACE_DAYS,
    },
  ],
  checks: [
    { code: "loan-mismatch", severity: "hint", label: "A loan payment's interest or principal differs from the loan's schedule" },
    { code: "loan-too-large", severity: "error", label: "A loan's payments are too large to show" },
  ],
  directives: [loanReader],
  visuals: ["loan"],
  bookRules: [loanMismatch],
  balanceSheetParts: loanBalanceSheetParts,
};
