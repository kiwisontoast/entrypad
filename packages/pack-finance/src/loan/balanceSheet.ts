import type { BalanceSheetAt, BalanceSheetPart, Book } from "@entrypad/core";
import { loansOf } from "./loan.js";
import { loanPortions, loanSchedule } from "./schedule.js";

/** The balance sheet lines a loan's account is split into, as US GAAP balance sheets usually name them. */
export const CURRENT_PORTION = "Current portion of long-term debt";
export const LONG_TERM_PORTION = "Long-term debt, less current portion";

/**
 * Splits each loan's account on the balance sheet as a classified balance
 * sheet presents it at its date: the principal of the payments due within
 * the next 12 months as the current portion of long-term debt, under
 * current liabilities, and the rest under long-term liabilities. Both come
 * from the loans' schedules (see `loanPortions`), added up for loans that
 * share an account.
 *
 * The split is taken from the account's balance in the book, current
 * portion first. A balance above the schedule's, as when payments are
 * overdue, keeps the difference on the account's own line, in its own
 * group; a balance below it, as after principal repaid early, takes the
 * difference off the long-term portion.
 */
export function loanBalanceSheetParts(book: Book, { date, balance }: BalanceSheetAt): BalanceSheetPart[] {
  const loans = loansOf(book);
  if (date === undefined || !loans.length) return [];
  const byAccount = new Map<string, { current: number; longTerm: number }>();
  for (const loan of loans) {
    const { current, longTerm } = loanPortions(loanSchedule(loan), date);
    const sum = byAccount.get(loan.account) ?? { current: 0, longTerm: 0 };
    byAccount.set(loan.account, { current: sum.current + current, longTerm: sum.longTerm + longTerm });
  }
  const parts: BalanceSheetPart[] = [];
  for (const [account, { current, longTerm }] of byAccount) {
    const owed = Math.max(0, balance(account));
    const due = Math.min(current, owed);
    const later = Math.min(longTerm, owed - due);
    if (due > 0) parts.push({ account, amount: due, group: "short-term-debt", label: CURRENT_PORTION });
    if (later > 0) parts.push({ account, amount: later, group: "long-term-liabilities", label: LONG_TERM_PORTION });
  }
  return parts;
}
