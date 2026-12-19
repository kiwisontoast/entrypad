import type { BalanceSheetAt, BalanceSheetPart, Book } from "@entrypad/core";
import { addMonths } from "../dates.js";
import { bondAccountIds, bondsOf } from "./read.js";
import { maturityOf } from "./schedule.js";

/** The balance sheet line for bonds due within a year: the line a loan's current portion is on too. */
export const BONDS_CURRENT = "Current portion of long-term debt";

/**
 * Bonds that mature within 12 months after the balance sheet date are a
 * current liability, as serial maturities of long-term debt due within a
 * year are (ASC 210-10-45-9), and as Regulation S-X 5-02.20 lists the
 * current portion of long-term debt: their carrying amount, the face less
 * the discount or plus the premium still on the books, is shown under
 * current liabilities, on the line a loan's current portion uses. One
 * account can't tell two issues apart, so a bond is moved only when no other
 * bond posts to its bond, discount or premium account, and then those
 * accounts' balances move whole. Refinancing on a long-term basis, which
 * keeps maturing debt noncurrent, isn't modelled.
 */
export function bondBalanceSheetParts(book: Book, { date, balance }: BalanceSheetAt): BalanceSheetPart[] {
  const bonds = bondsOf(book);
  if (date === undefined || !bonds.length) return [];
  const ids = bonds.map((b) => bondAccountIds(b));
  const shared = (account: string) => ids.filter((x) => x.account === account || x.discount === account || x.premium === account).length > 1;
  const end = addMonths(date, 12);
  const parts: BalanceSheetPart[] = [];
  bonds.forEach((bond, i) => {
    if (maturityOf(bond) > end) return;
    const { account, discount, premium } = ids[i]!;
    if ([account, discount, premium].some(shared)) return;
    for (const a of [account, discount, premium]) {
      const amount = balance(a);
      if (amount > 0) parts.push({ account: a, amount, group: "short-term-debt", label: BONDS_CURRENT });
    }
  });
  return parts;
}
