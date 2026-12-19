import type { AccretingDebt, Book } from "@entrypad/core";
import { bondAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";
import { bondBalanceSheetParts } from "./balanceSheet.js";
import { bondMismatch, bondStraightLine } from "./check.js";
import { bondAccountIds, bondReader, bondsOf } from "./read.js";
import { bondChecks, bondSettingSpecs } from "./settings.js";

/** Bonds in books, issuer side: the `bond` directive, effective interest schedules, retirement, the bond checks, and `show bond`. */
export const bondPart: PackPart = {
  accounts: bondAccounts,
  settings: bondSettingSpecs,
  checks: bondChecks,
  directives: [bondReader],
  visuals: ["bond"],
  bookRules: [bondMismatch, bondStraightLine],
  cashFlowAdjustments: [
    // A zero-coupon bond's discount accretes interest into the debt, paid only when the bond is settled.
    { label: "Interest accreted on zero-coupon bonds", kind: "interest-added", accounts: (book) => zeroCouponDebt(book).map((d) => d.liability) },
    { label: "Accreted interest paid on zero-coupon bonds", kind: "interest-paid", accounts: (book) => zeroCouponDebt(book).map((d) => d.liability) },
    { label: "Amortization of bond discount", accounts: (book) => carrying(book, "discount") },
    { label: "Amortization of bond premium", accounts: (book) => carrying(book, "premium") },
  ],
  cashFlowAccretingDebt: zeroCouponDebt,
  // Bonds due within 12 months are a current liability.
  balanceSheetParts: bondBalanceSheetParts,
};

/** The book's bonds' discount or premium accounts, and the pack's own. */
function carrying(book: Book, which: "discount" | "premium"): string[] {
  return [...new Set([`${which}-on-bonds-payable`, ...bondsOf(book).map((b) => bondAccountIds(b)[which])])];
}

/**
 * The book's zero-coupon bonds, whose discount accretes the interest paid at
 * settlement (ASC 230-10-45-17(d)). One account can't tell two bonds apart,
 * so a bond is left out when another bond posts to its bond or discount
 * account: ASC 230 forbids splitting the payment for a bond with a coupon.
 */
function zeroCouponDebt(book: Book): AccretingDebt[] {
  const bonds = bondsOf(book);
  const uses = (account: string) => bonds.filter((b) => Object.values(bondAccountIds(b)).includes(account)).length;
  return bonds
    .filter((b) => b.coupon === 0)
    .map((b) => bondAccountIds(b))
    .filter((ids) => uses(ids.account) === 1 && uses(ids.discount) === 1)
    .map((ids) => ({ liability: ids.account, discount: ids.discount }));
}
