import { balanceSheet, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { BalanceSheet } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { BONDS_CURRENT } from "./balanceSheet.js";

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const today = new Date(2026, 5, 1);
/** Five-year bonds dated 1 January 2026, in a book for `year`, carried at the balances given. */
const book = (year: number, discount: string, extra = "") =>
  parse(
    `book "T10" period ${year}-01-01..${year}-12-31
bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01
${extra}open Cash 150,000
open Bonds Payable 100,000
open Discount on Bonds Payable ${discount}
open Common Stock 51,859.40
`.replace("51,859.40", (150_000 - 100_000 + Number(discount.replace(/,/g, ""))).toFixed(2)),
    undefined,
    { today },
  ).book;
const liabilities = (bs: BalanceSheet) => bs.liabilities.map((s) => [s.id, s.lines.map((l) => [l.label ?? l.account.name, l.amount])]);

describe("bonds on the balance sheet", () => {
  it("are a current liability at their carrying amount when they mature within 12 months", () => {
    // ASC 210-10-45-9: serial maturities of long-term debt due within a year are current liabilities. They mature on 1 January 2031.
    const bs = balanceSheet(book(2030, "907.03"));
    expect(liabilities(bs)).toEqual([["current-liabilities", [[BONDS_CURRENT, 99_092_97]]]]);
    expect(bs.balanced).toBe(true);
  });

  it("stay long-term when they mature later", () => {
    expect(liabilities(balanceSheet(book(2029, "3,632.40")))).toEqual([
      [
        "long-term-liabilities",
        [
          ["Bonds Payable", 100_000_00],
          ["Discount on Bonds Payable", -3_632_40],
        ],
      ],
    ]);
  });

  it("stay where they are when another bond shares their accounts, which can't tell the two apart", () => {
    const other = 'bond "Series B notes" face 50,000 coupon 6% yield 6% term 10 years payments semiannually from 2026-01-01\n';
    expect(liabilities(balanceSheet(book(2030, "907.03", other)))[0]![0]).toBe("long-term-liabilities");
  });
});
