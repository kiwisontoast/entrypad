import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cashFlow } from "./cashflow.js";
import { unregisterPack } from "./packs.js";
import type { BalanceSheetAt, BalanceSheetPart, Pack } from "./packs.js";
import { parse } from "./parse/parse.js";
import { registerPack } from "./register.js";
import { defaultSettings, setSetting } from "./settings.js";
import { balanceSheet, statementDate, trialBalance } from "./statements.js";
import type { BalanceSheet } from "./statements.js";
import type { Book } from "./types.js";
import { equation } from "./views.js";

const today = new Date(2026, 5, 1);

/** What the test pack hands the balance sheet; each test sets it before reading its book, since statements are cached per book. */
let parts: (book: Book, at: BalanceSheetAt) => BalanceSheetPart[] = () => [];
const seen: BalanceSheetAt[] = [];
const testPack: Pack = {
  id: "split-test",
  balanceSheetParts: (book, at) => {
    seen.push(at);
    return parts(book, at);
  },
};
beforeAll(() => registerPack(testPack));
afterAll(() => unregisterPack(testPack.id));

const text = `book "B" period 2026-01-01..2026-12-31
account "Term Loan" liability group long-term-liabilities
open Cash 1,000
open Common Stock 1,000

Jan 2 Borrow from the bank: Cash 10,000 / Notes Payable 10,000

Jan 3 A term loan: Cash 5,000 / Term Loan 5,000

Jan 4 Stock on account: Inventory 600 / Accounts Payable 600

Mar 31 Repay part of the note   [financing]
  Notes Payable   1,000
      Cash              1,000
`;
const read = (split: typeof parts, settings = defaultSettings()) => {
  parts = split;
  seen.length = 0;
  return parse(text, settings, { today }).book;
};

const CURRENT = "Current portion of long-term debt";
const LONG_TERM = "Long-term debt, less current portion";
const part = (account: string, amount: number, group: BalanceSheetPart["group"], label: string): BalanceSheetPart => ({ account, amount, group, label });
/** The liabilities as section id, then each line's name and amount. */
const shape = (bs: BalanceSheet) => bs.liabilities.map((s) => [s.id, s.lines.map((l) => [l.label ?? l.account.name, l.amount])]);

describe("balance sheet parts", () => {
  it("shows part of an account's balance in the section a pack places it in, at the balance sheet date", () => {
    const book = read((_, at) => [part("notes-payable", 3_000_00, "short-term-debt", CURRENT), part("notes-payable", at.balance("notes-payable") - 3_000_00, "long-term-liabilities", LONG_TERM)]);
    const bs = balanceSheet(book);
    expect(seen.map((s) => s.date)).toEqual(["2026-12-31"]);
    // Notes Payable is 9,000 after the March repayment: 3,000 current and 6,000 long-term.
    expect(shape(bs)).toEqual([
      ["current-liabilities", [["Accounts Payable", 600_00], [CURRENT, 3_000_00]]],
      ["long-term-liabilities", [[LONG_TERM, 6_000_00], ["Term Loan", 5_000_00]]],
    ]);
    expect(bs.liabilities.map((s) => s.total)).toEqual([3_600_00, 11_000_00]);
    expect([bs.totalLiabilities, bs.balanced]).toEqual([14_600_00, true]);
    // Each part keeps its account, for highlighting, and a key of its own, since one account can now have several lines.
    const lines = bs.liabilities.flatMap((s) => s.lines);
    expect(lines.filter((l) => l.label).map((l) => l.account.id)).toEqual(["notes-payable", "notes-payable"]);
    const keys = lines.map((l) => l.key ?? l.account.id);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("leaves what the parts don't take on the account's own line, and never takes more than the balance", () => {
    const some = balanceSheet(read(() => [part("notes-payable", 4_000_00, "long-term-liabilities", LONG_TERM)]));
    expect(shape(some)).toEqual([
      ["current-liabilities", [["Accounts Payable", 600_00], ["Notes Payable", 5_000_00]]],
      ["long-term-liabilities", [[LONG_TERM, 4_000_00], ["Term Loan", 5_000_00]]],
    ]);
    const tooMuch = balanceSheet(read(() => [part("notes-payable", 7_000_00, "short-term-debt", CURRENT), part("notes-payable", 7_000_00, "long-term-liabilities", LONG_TERM)]));
    expect(shape(tooMuch)).toEqual([
      ["current-liabilities", [["Accounts Payable", 600_00], [CURRENT, 7_000_00]]],
      ["long-term-liabilities", [[LONG_TERM, 2_000_00], ["Term Loan", 5_000_00]]],
    ]);
    expect(tooMuch.totalLiabilities).toBe(14_600_00);
  });

  it("shows parts with the same name in one section as one line", () => {
    const book = read(() => [part("notes-payable", 2_000_00, "short-term-debt", CURRENT), part("term-loan", 1_000_00, "short-term-debt", CURRENT)]);
    const bs = balanceSheet(book);
    expect(shape(bs)).toEqual([
      ["current-liabilities", [["Accounts Payable", 600_00], ["Notes Payable", 7_000_00], [CURRENT, 3_000_00]]],
      ["long-term-liabilities", [["Term Loan", 4_000_00]]],
    ]);
    const joined = bs.liabilities[0]!.lines.find((l) => l.label === CURRENT)!;
    expect(joined.accounts?.map((a) => a.id)).toEqual(["notes-payable", "term-loan"]);
  });

  it("ignores parts it can't show", () => {
    const plain = shape(balanceSheet(read(() => [])));
    const book = read(() => [
      part("no-such-account", 100_00, "short-term-debt", CURRENT),
      // An equity account, or a group the balance sheet doesn't list assets and liabilities under.
      part("common-stock", 100_00, "contributed-capital" as BalanceSheetPart["group"], "Stock"),
      part("notes-payable", 100_00, "retained-earnings" as BalanceSheetPart["group"], "Stock"),
      part("notes-payable", 0, "long-term-liabilities", LONG_TERM),
      part("notes-payable", -100_00, "long-term-liabilities", LONG_TERM),
      part("notes-payable", 0.5, "long-term-liabilities", LONG_TERM),
      // Accounts Receivable has no balance to divide.
      part("accounts-receivable", 100_00, "other-assets", "Long-term receivables"),
    ]);
    expect(shape(balanceSheet(book))).toEqual(plain);
  });

  it("offsets a part shown in a group of the other type against that side, so both totals fall by it", () => {
    // Inventory of 600 offset against the 9,000 note, as a deferred tax asset is against a deferred tax liability.
    const plain = balanceSheet(read(() => []));
    const NET = "Note, net of the inventory pledged";
    const bs = balanceSheet(read((_, at) => [part("inventory", 600_00, "short-term-debt", NET), part("notes-payable", at.balance("notes-payable"), "short-term-debt", NET)]));
    expect(shape(bs)).toEqual([
      ["current-liabilities", [["Accounts Payable", 600_00], [NET, 8_400_00]]],
      ["long-term-liabilities", [["Term Loan", 5_000_00]]],
    ]);
    expect(bs.assets.flatMap((s) => s.lines).map((l) => l.account.id)).not.toContain("inventory");
    expect([bs.totalAssets, bs.totalLiabilities, bs.balanced]).toEqual([plain.totalAssets - 600_00, plain.totalLiabilities - 600_00, true]);
  });

  it("changes neither the trial balance, the equation nor the cash flow statement", () => {
    const split = (_: Book, at: BalanceSheetAt) => [part("notes-payable", at.balance("notes-payable") - 1_000_00, "long-term-liabilities", LONG_TERM)];
    const book = read(split);
    const whole = read(split, setSetting(defaultSettings(), "balanceSheet.splitBalances", false));
    expect(balanceSheet(book).liabilities).toHaveLength(2);
    expect(shape(balanceSheet(whole))).toEqual([
      ["current-liabilities", [["Accounts Payable", 600_00], ["Notes Payable", 9_000_00]]],
      ["long-term-liabilities", [["Term Loan", 5_000_00]]],
    ]);
    expect(trialBalance(book)).toEqual(trialBalance(whole));
    expect(equation(book)).toEqual(equation(whole));
    for (const method of ["direct", "indirect"] as const) {
      for (const at of [undefined, 3, 4]) expect(cashFlow(book, method, at), `${method} after ${at}`).toEqual(cashFlow(whole, method, at));
    }
    // Moving 8,000 of the note to long-term liabilities is no change in current liabilities, so no cash flow.
    expect(cashFlow(book, "indirect").operating.currentLiabilities.map((l) => [l.account.name, l.amount])).toEqual([["Accounts Payable", 600_00]]);
  });

  it("is turned off by balanceSheet.splitBalances, without asking the pack", () => {
    const book = read(() => [part("notes-payable", 1_000_00, "long-term-liabilities", LONG_TERM)], setSetting(defaultSettings(), "balanceSheet.splitBalances", false));
    expect(balanceSheet(book).liabilities.map((s) => s.id)).toEqual(["current-liabilities", "long-term-liabilities"]);
    expect(balanceSheet(book).liabilities[1]!.lines.map((l) => l.account.id)).toEqual(["term-loan"]);
    expect(seen).toEqual([]);
  });

  it("splits at the date and with the balances of the entries shown while stepping through", () => {
    const book = read((_, at) => [part("notes-payable", at.balance("notes-payable"), "long-term-liabilities", LONG_TERM)]);
    // After the opening balances and the 2 January loan, the whole note is long-term and current liabilities are empty.
    expect(shape(balanceSheet(book, 2))).toEqual([["long-term-liabilities", [[LONG_TERM, 10_000_00]]]]);
    expect(seen.at(-1)!.date).toBe("2026-01-02");
    expect(shape(balanceSheet(book, 1))).toEqual([]);
  });
});

describe("statementDate", () => {
  it("is the end of the book's period, or the latest dated entry shown while stepping through", () => {
    const book = parse(text, undefined, { today }).book;
    expect(statementDate(book)).toBe("2026-12-31");
    expect(statementDate(book, 3)).toBe("2026-01-03");
    // Before any dated entry: the start of the period.
    expect(statementDate(book, 1)).toBe("2026-01-01");
    const undated = parse(text.replace(/^book .*\n/, ""), undefined, { today }).book;
    expect(statementDate(undated)).toBe("2026-03-31");
    expect(statementDate(parse("open Cash 100\nopen Common Stock 100\n").book)).toBeUndefined();
  });
});
