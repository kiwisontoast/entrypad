import { balanceSheet, cashFlow, parse, registerPack, setSetting, defaultSettings, trialBalance, unregisterPack } from "@entrypad/core";
import type { BalanceSheet } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { NET_DEFERRED_TAX_ASSET, NET_DEFERRED_TAX_LIABILITY } from "./balanceSheet.js";

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const today = new Date(2026, 5, 1);
/** A book whose income taxes leave a deferred tax asset and a deferred tax liability. */
const book = (asset: string, liability: string, allowance?: string, settings = defaultSettings()) =>
  parse(
    `book "T5" period 2026-01-01..2026-12-31
open Cash 200,000
open Common Stock 200,000

Dec 31 Jobs billed for the year: Accounts Receivable 100,000 / Sales Revenue 100,000

Dec 31 Income taxes   [adjusting]
  Income Tax Expense 30,000
  Deferred Tax Asset ${asset}
    Income Taxes Payable
    Deferred Tax Liability ${liability}
${allowance ? `\nDec 31 Valuation allowance   [adjusting]: Income Tax Expense ${allowance} / Valuation Allowance for Deferred Tax Assets ${allowance}\n` : ""}`,
    settings,
    { today },
  ).book;

/** Every line on the balance sheet's two sides, by section: its name and amount. */
const sides = (bs: BalanceSheet) => [...bs.assets, ...bs.liabilities].map((s) => [s.id, s.lines.map((l) => [l.label ?? l.account.name, l.amount])]);

describe("deferred tax on the balance sheet", () => {
  it("is one net noncurrent liability when the book holds both an asset and a larger liability", () => {
    // ASU 2015-17: deferred tax assets and liabilities, with any valuation allowance, are offset and shown as one noncurrent figure.
    const b = book("2,100", "4,200");
    const bs = balanceSheet(b);
    expect(sides(bs)).toEqual([
      ["current-assets", [["Cash", 200_000_00], ["Accounts Receivable", 100_000_00]]],
      ["current-liabilities", [["Income Taxes Payable", 27_900_00]]],
      ["long-term-liabilities", [[NET_DEFERRED_TAX_LIABILITY, 2_100_00]]],
    ]);
    expect(bs.balanced).toBe(true);
    // Presentation only: the trial balance and the cash flow statement keep the gross accounts.
    expect(trialBalance(b).rows.map((r) => r.account.id)).toContain("deferred-tax-asset");
    expect(cashFlow(b, "indirect").operating.total).toBe(cashFlow(book("2,100", "4,200", undefined, setSetting(defaultSettings(), "balanceSheet.splitBalances", false)), "indirect").operating.total);
  });

  it("is one net noncurrent asset when the asset, less its allowance, is the larger", () => {
    const bs = balanceSheet(book("6,000", "2,500", "1,000"));
    expect(sides(bs)).toEqual([
      ["current-assets", [["Cash", 200_000_00], ["Accounts Receivable", 100_000_00]]],
      ["other-assets", [[NET_DEFERRED_TAX_ASSET, 2_500_00]]],
      ["current-liabilities", [["Income Taxes Payable", 33_500_00]]],
    ]);
    expect(bs.balanced).toBe(true);
  });

  it("is left gross when the book keeps only one of the accounts, or when balanceSheet.splitBalances is off", () => {
    expect(sides(balanceSheet(book("0", "4,200")))).toContainEqual(["long-term-liabilities", [["Deferred Tax Liability", 4_200_00]]]);
    const gross = balanceSheet(book("2,100", "4,200", undefined, setSetting(defaultSettings(), "balanceSheet.splitBalances", false)));
    expect(sides(gross)).toContainEqual(["other-assets", [["Deferred Tax Asset", 2_100_00]]]);
    expect(sides(gross)).toContainEqual(["long-term-liabilities", [["Deferred Tax Liability", 4_200_00]]]);
  });
});
