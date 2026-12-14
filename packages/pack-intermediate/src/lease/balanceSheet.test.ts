import { readFileSync } from "node:fs";
import { balanceSheet, cashFlow, defaultSettings, equation, parse, registerPack, setSetting, trialBalance, unregisterPack } from "@entrypad/core";
import type { Book, EntrypadSettings } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";

registerPack(intermediatePack);
afterAll(() => unregisterPack(intermediatePack.id));

const OPERATING = "Operating lease liabilities, current";
const FINANCE = "Finance lease liabilities, current";
const today = new Date(2026, 5, 1);
const whole: EntrypadSettings = setSetting(defaultSettings(), "balanceSheet.splitBalances", false);
const read = (text: string, settings?: EntrypadSettings) => parse(text, settings, { today }).book;
/** The balance sheet's liabilities, as [section, [line, cents]] with each part by its name. */
const lines = (book: Book) => balanceSheet(book).liabilities.map((s) => [s.id, s.lines.map((l) => [l.label ?? l.account.name, l.amount])]);

/**
 * The delivery van from docs/intermediate.md, a finance lease: 3,725.93 owed
 * after the 1,100.00 paid at commencement. The year's interest is 260.82, and
 * the payment of 1,100.00 on 1 January 2027 settles it with 839.18 of
 * principal; the 2,886.75 left is repaid after 2027.
 */
const VAN = `book "Vans" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years

Jan 1 Owners invest   [financing]
  Cash   10,000
    Common Stock   10,000

Jan 1 Lease the delivery van, paying the first year's rent   [financing]
  Finance Lease Right-of-Use Asset   4,825.93
    Finance Lease Liability   3,725.93
    Cash   1,100

Dec 31 Amortize the van
  Amortization Expense   965.18
    Finance Lease Right-of-Use Asset   965.18
`;
/** The year's interest accrued into the liability, as the lease's schedule runs. */
const INTO_LIABILITY = `\nDec 31 Interest on the van lease\n  Interest Expense   260.82\n    Finance Lease Liability   260.82\n`;
/** The same interest accrued to Interest Payable instead, leaving the liability at 3,725.93. */
const TO_PAYABLE = `\nDec 31 Interest on the van lease\n  Interest Expense   260.82\n    Interest Payable   260.82\n`;

const copperline = readFileSync(new URL("../../../../examples/copperline-fabrication-2027.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("the lease on the balance sheet", () => {
  it("shows what the next 12 months' payments repay as current, and leaves the rest on the liability's own line", () => {
    expect(lines(read(VAN + INTO_LIABILITY))).toEqual([
      ["current-liabilities", [[FINANCE, 110_000]]],
      ["long-term-liabilities", [["Finance Lease Liability", 288_675]]],
    ]);
  });

  it("leaves interest the book accrues to Interest Payable out of the current part, since it is already a current liability there", () => {
    const book = read(VAN + TO_PAYABLE);
    expect(lines(book)).toEqual([
      ["current-liabilities", [["Interest Payable", 26_082], [FINANCE, 83_918]]],
      ["long-term-liabilities", [["Finance Lease Liability", 288_675]]],
    ]);
    // What is due within a year comes to the same 1,100.00 either way.
    expect(balanceSheet(book).liabilities[0]!.total).toBe(balanceSheet(read(VAN + INTO_LIABILITY)).liabilities[0]!.total);
  });

  it("leaves out interest the book hasn't accrued by the date", () => {
    // At 30 June 2026 the schedule has 129.34 of interest accrued; this book has recorded none.
    const june = read(VAN.replace("2026-12-31", "2026-06-30").replace(/\nDec 31 [\s\S]*$/, "\n"));
    expect(lines(june)).toEqual([
      ["current-liabilities", [[FINANCE, 83_918]]],
      ["long-term-liabilities", [["Finance Lease Liability", 288_675]]],
    ]);
  });

  it("takes no more than the liability account's balance", () => {
    const repaid = read(`${VAN}${INTO_LIABILITY}\nDec 31 Repay most of the van lease   [financing]\n  Finance Lease Liability   3,500\n    Cash   3,500\n`);
    expect(lines(repaid)).toEqual([["current-liabilities", [[FINANCE, 48_675]]]]);
  });

  it("shows the liability whole under long-term liabilities with balanceSheet.splitBalances off", () => {
    expect(lines(read(VAN + INTO_LIABILITY, whole))).toEqual([["long-term-liabilities", [["Finance Lease Liability", 398_675]]]]);
  });

  it("names an operating lease's current part apart from a finance lease's", () => {
    // Copperline at 31 December 2027: the workshop (operating) and the truck (finance).
    const parts = balanceSheet(read(copperline)).liabilities.flatMap((s) => s.lines.filter((l) => l.label).map((l) => [s.id, l.label, l.account.id]));
    expect(parts).toEqual([
      ["current-liabilities", OPERATING, "operating-lease-liability"],
      ["current-liabilities", FINANCE, "finance-lease-liability"],
    ]);
  });

  it("is presentation only: the trial balance, the cash flow statement by either method and the equation are as with the split off", () => {
    for (const [name, text] of [
      ["Copperline", copperline],
      ["the van, interest into the liability", VAN + INTO_LIABILITY],
      ["the van, interest to Interest Payable", VAN + TO_PAYABLE],
    ] as const) {
      const split = read(text);
      const unsplit = read(text, whole);
      expect(trialBalance(split), name).toEqual(trialBalance(unsplit));
      for (const method of ["direct", "indirect"] as const) expect(cashFlow(split, method), `${name}, ${method}`).toEqual(cashFlow(unsplit, method));
      expect(equation(split), name).toEqual(equation(unsplit));
      const [a, b] = [balanceSheet(split), balanceSheet(unsplit)];
      expect([a.totalAssets, a.totalLiabilities, a.totalLiabilitiesAndEquity, a.balanced], name).toEqual([b.totalAssets, b.totalLiabilities, b.totalLiabilitiesAndEquity, b.balanced]);
    }
  });
});
