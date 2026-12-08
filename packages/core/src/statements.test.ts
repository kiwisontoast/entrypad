import { describe, expect, it } from "vitest";
import { effectiveGroup } from "./groups.js";
import { parse } from "./parse/parse.js";
import { balanceSheet, incomeStatement, retainedEarnings, trialBalance } from "./statements.js";
import { equation } from "./views.js";

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, undefined, { today }).book;

const shop = read(`book "Shop" period 2026-01-01..2026-01-31
account "Delivery Vans" asset group property-plant-equipment
account "Accumulated Depreciation, Vans" asset contra "Delivery Vans"
account "Sales Returns" revenue contra "Sales Revenue"
open Cash 5,000
open Retained Earnings 5,000

Jan 2 Buy a van: Delivery Vans 12,000 / Cash 2,000, Notes Payable 10,000

Jan 5 Sales
  Cash                 9,000
  Cost of Goods Sold   4,000
      Sales Revenue          9,000
      Inventory              4,000

Jan 6 Stock on account: Inventory 6,000 / Accounts Payable 6,000

Jan 8 A customer returns goods: Sales Returns 500 / Cash 500

Jan 15 Pay wages: Wages Expense 1,500 / Cash 1,500

Jan 20 Pay a dividend: Dividends 700 / Cash 700

Jan 31 Interest on the note   [adjusting]
  Interest Expense    50
      Interest Payable     50

Jan 31 Depreciate the van   [adjusting]
  Depreciation Expense   200
      Accumulated Depreciation, Vans   200

Jan 31 Income tax   [adjusting]
  Income Tax Expense   600
      Income Taxes Payable   600

Jan 31 Interest earned: Cash 30 / Interest Revenue 30
`);

const amounts = (lines: { account: { id: string }; amount: number }[]) => lines.map((l) => [l.account.id, l.amount]);

describe("effectiveGroup", () => {
  it("uses the account's own group, then the group of the account a contra offsets, then the type's default", () => {
    const chart = shop.chart;
    const byId = (id: string) => chart.find((a) => a.id === id)!;
    expect(effectiveGroup(byId("accumulated-depreciation-vans"), chart)).toBe("property-plant-equipment");
    expect(effectiveGroup(byId("sales-returns"), chart)).toBe("revenue");
    expect(effectiveGroup({ id: "x", name: "X", type: "liability", normal: "credit" }, chart)).toBe("current-liabilities");
    expect(effectiveGroup({ id: "x", name: "X", type: "liability", normal: "credit", group: "cash" }, chart)).toBe("current-liabilities");
  });
});

describe("trialBalance", () => {
  it("puts each balance in its column, leaves out accounts that net to zero, and totals both", () => {
    const tb = trialBalance(shop);
    expect(tb.balanced).toBe(true);
    expect(tb.debits).toBe(tb.credits);
    const cash = tb.rows.find((r) => r.account.id === "cash")!;
    expect(cash).toMatchObject({ debit: 9_330_00, credit: 0 });
    expect(tb.rows.find((r) => r.account.id === "accumulated-depreciation-vans")).toMatchObject({ debit: 0, credit: 200_00 });
    expect(tb.rows.some((r) => r.account.id === "land")).toBe(false);
  });

  it("lists the accounts by type, with declared accounts in their type's place", () => {
    const book = read(`book "B" period 2026-01-01..2026-12-31
account "Delivery Vans" asset group property-plant-equipment
account "Term Loan" liability group long-term-liabilities
open Cash 1,000
open Delivery Vans 30,000
open Term Loan 25,000
open Common Stock 6,000

Jan 5 Sales: Cash 3,000 / Sales Revenue 3,000
`);
    expect(trialBalance(book).rows.map((r) => r.account.name)).toEqual(["Cash", "Delivery Vans", "Term Loan", "Common Stock", "Sales Revenue"]);
  });

  it("puts each contra account straight after the account it offsets, and keeps chart order within a type", () => {
    expect(trialBalance(shop).rows.map((r) => r.account.id)).toEqual([
      "cash",
      "inventory",
      "delivery-vans",
      "accumulated-depreciation-vans",
      "accounts-payable",
      "notes-payable",
      "interest-payable",
      "income-taxes-payable",
      "retained-earnings",
      "dividends",
      "sales-revenue",
      "sales-returns",
      "interest-revenue",
      "cost-of-goods-sold",
      "wages-expense",
      "depreciation-expense",
      "interest-expense",
      "income-tax-expense",
    ]);
    const book = read(`account "Accumulated Depreciation, Buildings Wing" asset contra "Buildings"
open Buildings 50,000
open Equipment 8,000
open Accumulated Depreciation, Buildings Wing 1,000
open Accumulated Depreciation, Buildings 2,000
open Accumulated Depreciation, Equipment 500
open Common Stock 54,500
`);
    expect(trialBalance(book).rows.map((r) => r.account.name)).toEqual([
      "Buildings",
      "Accumulated Depreciation, Buildings",
      "Accumulated Depreciation, Buildings Wing",
      "Equipment",
      "Accumulated Depreciation, Equipment",
      "Common Stock",
    ]);
  });

  it("covers only the first entries when given at, and memoises", () => {
    expect(trialBalance(shop, 1).rows.map((r) => r.account.id)).toEqual(["cash", "retained-earnings"]);
    expect(trialBalance(shop)).toBe(trialBalance(shop));
    expect(trialBalance(shop, 99)).toBe(trialBalance(shop));
  });
});

describe("incomeStatement", () => {
  const is = incomeStatement(shop);

  it("builds a multi-step statement by group, with contra revenue as a negative line", () => {
    expect(amounts(is.revenue.lines)).toEqual([
      ["sales-revenue", 9_000_00],
      ["sales-returns", -500_00],
    ]);
    expect(is.revenue.total).toBe(8_500_00);
    expect(is.costOfSales.total).toBe(4_000_00);
    expect(is.grossProfit).toBe(4_500_00);
    expect(amounts(is.operatingExpenses.lines)).toEqual([
      ["wages-expense", 1_500_00],
      ["depreciation-expense", 200_00],
    ]);
    expect(is.operatingIncome).toBe(2_800_00);
    expect(is.otherRevenue.total).toBe(30_00);
    expect(is.otherExpenses.total).toBe(50_00);
    expect(is.incomeBeforeTaxes).toBe(2_780_00);
    expect(is.incomeTaxes.total).toBe(600_00);
    expect(is.netIncome).toBe(2_180_00);
    expect(is.revenues - is.expenses).toBe(is.netIncome);
    expect(is.netIncome).toBe(equation(shop).netIncome);
  });
});

describe("retainedEarnings and balanceSheet", () => {
  it("rolls net income and dividends into retained earnings before closing", () => {
    expect(retainedEarnings(shop)).toEqual({ beginning: 5_000_00, netIncome: 2_180_00, dividends: 700_00, ending: 6_480_00 });
  });

  it("classifies the balance sheet by group and balances with the equation", () => {
    const bs = balanceSheet(shop);
    expect(bs.assets.map((s) => [s.id, s.total])).toEqual([
      ["current-assets", 9_330_00 + 2_000_00],
      ["property-plant-equipment", 12_000_00 - 200_00],
    ]);
    expect(amounts(bs.assets[1]!.lines)).toEqual([
      ["delivery-vans", 12_000_00],
      ["accumulated-depreciation-vans", -200_00],
    ]);
    expect(bs.liabilities.map((s) => [s.id, amounts(s.lines)])).toEqual([
      [
        "current-liabilities",
        [
          ["accounts-payable", 6_000_00],
          ["interest-payable", 50_00],
          ["income-taxes-payable", 600_00],
          ["notes-payable", 10_000_00],
        ],
      ],
    ]);
    expect(bs.contributedCapital.total).toBe(0);
    expect(bs.retainedEarnings).toBe(6_480_00);
    expect(bs.balanced).toBe(true);
    const eq = equation(shop);
    expect([bs.totalAssets, bs.totalLiabilities, bs.totalEquity]).toEqual([eq.assets, eq.liabilities, eq.equity]);
  });

  it("gives investments, intangible assets, other assets and long-term liabilities their own sections, each on its normal side", () => {
    const bs = balanceSheet(
      read(`book "B" period 2026-01-01..2026-12-31
account "Term Loan" liability group long-term-liabilities
account "Patents" asset group intangible-assets
account "Bond Investment" asset group investments
account "Deposits" asset group other-assets

Jan 2 Borrow long term: Cash 50,000 / Term Loan 50,000
Jan 3 Buy a patent: Patents 8,000 / Cash 8,000
Jan 4 Buy bonds: Bond Investment 12,000 / Cash 12,000
Jan 5 Issue stock: Cash 20,000 / Common Stock 20,000
Jan 6 Pay a lease deposit: Deposits 1,000 / Cash 1,000
Jan 7 Convert part of the loan to stock: Term Loan 10,000 / Common Stock 10,000
`),
    );
    expect(bs.assets.map((s) => [s.id, s.total])).toEqual([
      ["current-assets", 49_000_00],
      ["investments", 12_000_00],
      ["intangible-assets", 8_000_00],
      ["other-assets", 1_000_00],
    ]);
    expect(bs.liabilities.map((s) => [s.id, amounts(s.lines)])).toEqual([["long-term-liabilities", [["term-loan", 40_000_00]]]]);
    expect([bs.totalAssets, bs.totalLiabilities, bs.contributedCapital.total, bs.balanced]).toEqual([70_000_00, 40_000_00, 30_000_00, true]);
  });

  it("shows an overdrawn cash account as a bank overdraft under current liabilities, not as negative cash", () => {
    const bs = balanceSheet(
      read(`book "B" period 2026-01-01..2026-12-31
open Cash 1,000
open Common Stock 1,000

Jan 7 Rent: Rent Expense 6,000 / Cash 6,000
`),
    );
    expect(bs.assets).toEqual([]);
    expect(bs.totalAssets).toBe(0);
    expect(bs.liabilities.map((s) => [s.id, s.lines.map((l) => [l.account.id, l.label, l.amount])])).toEqual([
      ["current-liabilities", [["cash", "Bank overdraft", 5_000_00]]],
    ]);
    expect(bs.totalLiabilities).toBe(5_000_00);
    expect(bs.totalEquity).toBe(-5_000_00);
    expect(bs.balanced).toBe(true);
  });

  // Cash opens at 10,000; wages are paid from the payroll account, rent from Cash.
  const twoAccounts = (wages: string, rent: string, set = "") =>
    read(`${set}account "Payroll Account" asset group cash
open Cash 10,000
open Common Stock 10,000

Jan 7 Payroll: Wages Expense ${wages} / Payroll Account ${wages}

Jan 9 Rent: Rent Expense ${rent} / Cash ${rent}
`);
  const shape = (bs: ReturnType<typeof balanceSheet>) => ({
    assets: bs.assets.map((s) => [s.id, s.lines.map((l) => [l.account.id, l.amount])]),
    liabilities: bs.liabilities.map((s) => [s.id, s.lines.map((l) => [l.label ?? l.account.name, l.amount, ...(l.accounts ? [l.accounts.map((a) => a.id)] : [])])]),
    balanced: bs.balanced,
  });

  it("takes each overdrawn cash account out of assets on its own by default, naming each when there are several", () => {
    expect(shape(balanceSheet(twoAccounts("3,500", "2,000")))).toEqual({
      assets: [["current-assets", [["cash", 8_000_00]]]],
      liabilities: [["current-liabilities", [["Bank overdraft", 3_500_00]]]],
      balanced: true,
    });
    expect(shape(balanceSheet(twoAccounts("3,500", "10,050", "set balanceSheet.overdrafts per-account\n")))).toEqual({
      assets: [],
      liabilities: [
        [
          "current-liabilities",
          [
            ["Bank overdraft, Cash", 50_00],
            ["Bank overdraft, Payroll Account", 3_500_00],
          ],
        ],
      ],
      balanced: true,
    });
  });

  it("nets the cash accounts against each other with balanceSheet.overdrafts net, showing an overdraft only when their total is negative", () => {
    const net = "set balanceSheet.overdrafts net\n";
    expect(shape(balanceSheet(twoAccounts("3,500", "2,000", net)))).toEqual({
      assets: [
        [
          "current-assets",
          [
            ["cash", 8_000_00],
            ["payroll-account", -3_500_00],
          ],
        ],
      ],
      liabilities: [],
      balanced: true,
    });
    expect(shape(balanceSheet(twoAccounts("3,500", "7,000", net)))).toEqual({
      assets: [],
      liabilities: [["current-liabilities", [["Bank overdraft", 500_00, ["cash", "payroll-account"]]]]],
      balanced: true,
    });
  });

  it("balances after every entry", () => {
    for (let at = 0; at <= shop.entries.length; at++) expect(balanceSheet(shop, at).balanced, `after ${at}`).toBe(true);
  });

  const dividendToRetainedEarnings = read(`book "B" period 2026-01-01..2026-12-31
open Cash 10,000
open Common Stock 5,000
open Retained Earnings 5,000

Mar 20 Cash dividend
  Retained Earnings   1,000
      Cash                1,000
`);

  it("keeps beginning retained earnings at the opening balance when a dividend is debited straight to Retained Earnings", () => {
    expect(retainedEarnings(dividendToRetainedEarnings)).toEqual({ beginning: 5_000_00, netIncome: 0, dividends: 1_000_00, ending: 4_000_00 });
    expect(balanceSheet(dividendToRetainedEarnings)).toMatchObject({ retainedEarnings: 4_000_00, balanced: true });
  });

  it("counts a credit to Retained Earnings outside closing entries, such as a correction of an earlier year, in the beginning balance", () => {
    const book = read(`open Cash 1,000
open Equipment 3,000
open Accumulated Depreciation, Equipment 1,000
open Retained Earnings 3,000

Jan 4 Last year's depreciation was overstated: Accumulated Depreciation, Equipment 200 / Retained Earnings 200

Jan 9 Fees: Cash 500 / Service Revenue 500
`);
    expect(retainedEarnings(book)).toEqual({ beginning: 3_200_00, netIncome: 500_00, dividends: 0, ending: 3_700_00 });
    expect(balanceSheet(book).balanced).toBe(true);
  });

  const closing = (via: string) =>
    read(`open Cash 1,000
open Common Stock 600
open Retained Earnings 400

Jan 1 Fees: Cash 1,000 / Service Revenue 1,000

Jan 2 Rent: Rent Expense 400 / Cash 400

Jan 3 Dividend: Dividends 100 / Cash 100

${via}`);

  it.each([
    [
      "straight to retained earnings",
      `Jan 31 Close [closing]
  Service Revenue 1,000
    Rent Expense 400
    Retained Earnings 600

Jan 31 Close dividends [closing]: Retained Earnings 100 / Dividends 100
`,
    ],
    [
      "through income summary",
      `Jan 31 Close revenue [closing]: Service Revenue 1,000 / Income Summary 1,000

Jan 31 Close expenses [closing]: Income Summary 400 / Rent Expense 400

Jan 31 Close income summary [closing]: Income Summary 600 / Retained Earnings 600

Jan 31 Close dividends [closing]: Retained Earnings 100 / Dividends 100
`,
    ],
  ])("gives the same statements before and after closing %s", (_, via) => {
    const book = closing(via);
    const before = book.entries.findIndex((e) => e.tags?.includes("closing"));
    for (let at = before; at <= book.entries.length; at++) {
      expect(incomeStatement(book, at).netIncome, `after ${at}`).toBe(600_00);
      expect(retainedEarnings(book, at), `after ${at}`).toEqual({ beginning: 400_00, netIncome: 600_00, dividends: 100_00, ending: 900_00 });
      expect(balanceSheet(book, at)).toMatchObject({ totalAssets: 1_500_00, totalEquity: 1_500_00, retainedEarnings: 900_00, balanced: true });
    }
    // After closing only the permanent accounts are left on the trial balance.
    expect(trialBalance(book).rows.map((r) => r.account.id)).toEqual(["cash", "common-stock", "retained-earnings"]);
  });
});
