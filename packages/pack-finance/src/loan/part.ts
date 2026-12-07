import type { PackPart } from "../part.js";
import { loanMismatch } from "./check.js";
import { loanReader } from "./loan.js";

/** Loans in books: the `loan` directive, its schedule, the `loan-mismatch` check, and `show loan`. */
export const loanPart: PackPart = {
  checks: [{ code: "loan-mismatch", severity: "hint", label: "A loan payment's interest or principal differs from the loan's schedule" }],
  directives: [loanReader],
  visuals: ["loan"],
  bookRules: [loanMismatch],
};
