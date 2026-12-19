import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { cashFlow, cashSections } from "./cashflow.js";
import { diagnose } from "./diagnose.js";
import { applyChanges, bookChanges } from "./edit.js";
import { parse } from "./parse/parse.js";
import type { Pack } from "./packs.js";
import { unregisterPack } from "./packs.js";
import { registerPack } from "./register.js";
import { defaultSettings, setSetting } from "./settings.js";
import type { DirectCashFlow } from "./cashflow.js";
import type { Book } from "./types.js";
import { ledger } from "./views.js";

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, undefined, { today }).book;
const amounts = (lines: { account: { id: string }; amount: number }[]) => lines.map((l) => [l.account.id, l.amount]);
const tagsOff = setSetting(defaultSettings(), "cashFlow.inferSections", false);

const text = `book "Shop" period 2026-01-01..2026-01-31
account "Gain on Sale of Equipment" revenue group other-revenue
open Cash 5,000
open Equipment 3,000
open Accumulated Depreciation, Equipment 1,000
open Retained Earnings 7,000

Jan 2 Buy a van, part on a note
  Equipment 12,000
      Cash 2,000
      Notes Payable 10,000

Jan 3 Stock on account: Inventory 6,000 / Accounts Payable 6,000

Jan 5 Sales
  Cash                 9,000
  Cost of Goods Sold   4,000
      Sales Revenue          9,000
      Inventory              4,000

Jan 9 Sell the old oven   [investing]
  Cash 2,500
  Accumulated Depreciation, Equipment 1,000
      Equipment 3,000
      Gain on Sale of Equipment 500

Jan 12 Pay the supplier: Accounts Payable 4,000 / Cash 4,000

Jan 15 Pay wages: Wages Expense 1,500 / Cash 1,500

Jan 20 Pay a dividend: Dividends 700 / Cash 700

Jan 22 Issue stock for land: Land 8,000 / Common Stock 8,000

Jan 25 Repay part of the note: Notes Payable 1,000 / Cash 1,000

Jan 31 Depreciate the van   [adjusting]
  Depreciation Expense   200
      Accumulated Depreciation, Equipment   200

Jan 31 Wages owed   [adjusting]
  Wages Expense   300
      Wages Payable   300

Jan 31 Close [closing]
  Sales Revenue 9,000
  Gain on Sale of Equipment 500
      Cost of Goods Sold 4,000
      Wages Expense 1,800
      Depreciation Expense 200
      Retained Earnings 3,500
`;
const book = read(text);

describe("cashSections", () => {
  it("uses the tag, or infers the section from the other side of the entry", () => {
    expect([...cashSections(book)].map(([id, c]) => [id, c.section, c.inferred, c.basis?.id])).toEqual([
      ["e1", "investing", true, "equipment"],
      ["e3", "operating", true, undefined],
      ["e4", "investing", false, undefined],
      ["e5", "operating", true, undefined],
      ["e6", "operating", true, undefined],
      ["e7", "financing", true, "dividends"],
      ["e9", "financing", true, "notes-payable"],
    ]);
  });

  it("puts untagged entries under operating when inference is off", () => {
    expect([...cashSections(book, tagsOff)].map(([id, c]) => [id, c.section])).toEqual([
      ["e1", "operating"],
      ["e3", "operating"],
      ["e4", "investing"],
      ["e5", "operating"],
      ["e6", "operating"],
      ["e7", "operating"],
      ["e9", "operating"],
    ]);
  });

  it("leaves out transfers between cash accounts", () => {
    expect(cashSections(read("Jan 1 x: Petty Cash 100 / Cash 100\n")).size).toBe(0);
  });
});

describe("cashFlow, direct method", () => {
  const cf = cashFlow(book, "direct");

  it("lists each entry's cash by section, with beginning and ending cash", () => {
    expect(cf.operating.items.map((i) => [i.entryId, i.amount])).toEqual([
      ["e3", 9_000_00],
      ["e5", -4_000_00],
      ["e6", -1_500_00],
    ]);
    expect(cf.operating.items[0]).toMatchObject({ date: "2026-01-05", memo: "Sales", section: "operating", inferred: true });
    expect(cf.investing.items.map((i) => [i.entryId, i.amount])).toEqual([
      ["e1", -2_000_00],
      ["e4", 2_500_00],
    ]);
    expect(cf.financing.items.map((i) => [i.entryId, i.amount])).toEqual([
      ["e7", -700_00],
      ["e9", -1_000_00],
    ]);
    expect([cf.operating.total, cf.investing.total, cf.financing.total]).toEqual([3_500_00, 500_00, -1_700_00]);
    expect(cf).toMatchObject({ netChange: 2_300_00, beginningCash: 5_000_00, endingCash: 7_300_00 });
    expect(cf.endingCash).toBe(ledger(book).get("cash")!.balance);
  });

  it("lists the part of each investing or financing activity settled without cash, with its amount", () => {
    expect(cf.nonCashActivities).toEqual([
      { entryId: "e1", date: "2026-01-02", memo: "Buy a van, part on a note", amount: 10_000_00 },
      { entryId: "e8", date: "2026-01-22", memo: "Issue stock for land", amount: 8_000_00 },
    ]);
  });
});

describe("the direct method's classes of operating cash", () => {
  // Each entry's class is worked out by hand in its memo.
  const classesText = `book "Classes" period 2026-03-01..2026-03-31
account "Accrued Liabilities" liability
account "Dividend Revenue" revenue group other-revenue
account "Gain on Insurance Settlement" revenue group other-revenue
account "Lawsuit Settlement Expense" expense group other-expenses
open Cash 20,000
open Accounts Receivable 3,000
open Inventory 2,000
open Accounts Payable 1,500
open Interest Payable 200
open Income Taxes Payable 900
open Notes Payable 10,000
open Common Stock 12,400

Mar 2 Cash sales, from customers: Cash 4,000 / Sales Revenue 4,000

Mar 3 Sales on account, no cash: Accounts Receivable 2,500 / Sales Revenue 2,500

Mar 5 Collect the opening receivables, from customers: Cash 3,000 / Accounts Receivable 3,000

Mar 6 Stock on account, no cash: Inventory 1,800 / Accounts Payable 1,800

Mar 8 Pay suppliers: Accounts Payable 2,000 / Cash 2,000

Mar 10 Deposit from a customer: Cash 600 / Unearned Revenue 600

Mar 12 Insurance paid ahead, to a supplier: Prepaid Insurance 1,200 / Cash 1,200

Mar 15 Wages, part owed, to employees: Wages Expense 2,400 / Cash 2,000, Accrued Liabilities 400

Mar 16 Interest received: Cash 50 / Interest Revenue 50

Mar 17 Dividend received: Cash 120 / Dividend Revenue 120

Mar 20 Last year's income tax: Income Taxes Payable 900 / Cash 900

Mar 22 Loan payment, interest and principal: Notes Payable 500, Interest Payable 200, Interest Expense 50 / Cash 750

Mar 25 The wages owed, to employees: Accrued Liabilities 400 / Cash 400

Mar 26 Insurance proceeds, other cash received: Cash 700 / Gain on Insurance Settlement 700

Mar 27 Settle a lawsuit, other cash paid: Lawsuit Settlement Expense 300 / Cash 300

Mar 28 Borrowing tagged as operating, other cash received [operating]: Cash 1,000 / Notes Payable 1,000

Mar 30 Cash sales with their cost, from customers: Cash 1,500, Cost of Goods Sold 900 / Sales Revenue 1,500, Inventory 900
`;
  const classes = read(classesText);
  const separate = setSetting(defaultSettings(), "cashFlow.suppliersAndEmployees", "separate");
  const lines = (flow: DirectCashFlow) => flow.operating.classes.map((c) => [c.class, c.total, c.items.map((i) => [i.entryId, i.amount])]);

  it("reads the book without an error", () => {
    expect(parse(classesText, undefined, { today }).diagnostics).toEqual([]);
    expect(diagnose(classes).filter((d) => d.severity === "error")).toEqual([]);
    // Seventeen entries and the opening balances.
    expect(classes.entries).toHaveLength(18);
  });

  it("lists the operating cash by class, in the order US GAAP gives them, each with its entries", () => {
    const flow = cashFlow(classes, "direct");
    expect(lines(flow)).toEqual([
      // 4,000 + 3,000 + 600 + 1,500: the sale's cost and the inventory it used move no cash.
      ["customers", 9_100_00, [["e1", 4_000_00], ["e3", 3_000_00], ["e6", 600_00], ["e17", 1_500_00]]],
      ["interest-and-dividends-received", 170_00, [["e9", 50_00], ["e10", 120_00]]],
      ["other-receipts", 1_700_00, [["e14", 700_00], ["e16", 1_000_00]]],
      // 2,000 to suppliers, 1,200 of insurance, 2,000 and then 400 of wages.
      ["suppliers-and-employees", -5_600_00, [["e5", -2_000_00], ["e7", -1_200_00], ["e8", -2_000_00], ["e13", -400_00]]],
      // The loan payment's 200 of interest owed and 50 more; its 500 of principal is financing.
      ["interest-paid", -250_00, [["e12", -250_00]]],
      ["income-taxes-paid", -900_00, [["e11", -900_00]]],
      ["other-payments", -300_00, [["e15", -300_00]]],
    ]);
    expect(flow.operating.total).toBe(9_100_00 + 170_00 + 1_700_00 - 5_600_00 - 250_00 - 900_00 - 300_00);
    expect(flow.financing.items.map((i) => [i.entryId, i.amount])).toEqual([["e12", -500_00]]);
    // Every operating item, in entry order, names its class.
    expect(flow.operating.items.map((i) => [i.entryId, i.class])).toEqual([
      ["e1", "customers"],
      ["e3", "customers"],
      ["e5", "suppliers-and-employees"],
      ["e6", "customers"],
      ["e7", "suppliers-and-employees"],
      ["e8", "suppliers-and-employees"],
      ["e9", "interest-and-dividends-received"],
      ["e10", "interest-and-dividends-received"],
      ["e11", "income-taxes-paid"],
      ["e12", "interest-paid"],
      ["e13", "suppliers-and-employees"],
      ["e14", "other-receipts"],
      ["e15", "other-payments"],
      ["e16", "other-receipts"],
      ["e17", "customers"],
    ]);
  });

  it("shows cash paid to suppliers and to employees on separate lines when the setting asks", () => {
    const flow = cashFlow(classes, "direct", undefined, separate);
    expect(flow.operating.classes.map((c) => c.class)).toEqual([
      "customers",
      "interest-and-dividends-received",
      "other-receipts",
      "suppliers",
      "employees",
      "interest-paid",
      "income-taxes-paid",
      "other-payments",
    ]);
    // The wages owed went to Accrued Liabilities, so paying them is traced back to the wages.
    expect(lines(flow).filter(([c]) => c === "suppliers" || c === "employees")).toEqual([
      ["suppliers", -3_200_00, [["e5", -2_000_00], ["e7", -1_200_00]]],
      ["employees", -2_400_00, [["e8", -2_000_00], ["e13", -400_00]]],
    ]);
    expect(flow.operating.total).toBe(cashFlow(classes, "direct").operating.total);
  });

  it("classes a payment of a current balance by its account when tracing is off", () => {
    const flow = cashFlow(classes, "direct", undefined, setSetting(separate, "cashFlow.traceBalances", false));
    expect(lines(flow).filter(([c]) => c === "suppliers" || c === "employees")).toEqual([
      ["suppliers", -3_600_00, [["e5", -2_000_00], ["e7", -1_200_00], ["e13", -400_00]]],
      ["employees", -2_000_00, [["e8", -2_000_00]]],
    ]);
  });

  it("puts an entry tagged for another section outside the classes, and an untagged borrowing under financing", () => {
    const tagged = read("open Cash 1,000\n\nMar 2 Cash sales [financing]: Cash 400 / Sales Revenue 400\n\nMar 3 Borrow: Cash 1,000 / Notes Payable 1,000\n");
    const flow = cashFlow(tagged, "direct");
    expect(flow.operating.classes).toEqual([]);
    expect(flow.financing.items.map((i) => [i.entryId, i.amount, i.class])).toEqual([
      ["e1", 400_00, undefined],
      ["e2", 1_000_00, undefined],
    ]);
  });

  it("nets a fee taken out of a collection into the cash received, so every class has the entry's sign", () => {
    const fee = read('account "Bank Fees" expense\nopen Cash 1,000\nopen Accounts Receivable 1,000\nopen Common Stock 2,000\n\nMar 2 Card payment less the fee: Cash 970, Bank Fees 30 / Accounts Receivable 1,000\n');
    expect(lines(cashFlow(fee, "direct"))).toEqual([["customers", 970_00, [["e1", 970_00]]]]);
  });

  it("puts operating cash its lines don't account for under other cash received or paid", () => {
    const loose = read("open Cash 1,000\nopen Common Stock 1,000\n\nMar 2 Half an entry\n  Cash 250\n");
    expect(lines(cashFlow(loose, "direct"))).toEqual([["other-receipts", 250_00, [["e1", 250_00]]]]);
  });

  it("counts rent, lease and licence income as cash received from customers, in whichever revenue group", () => {
    const income = read(`account "Rent Revenue" revenue group other-revenue
account "License Fees Earned" revenue group other-revenue
account "Miscellaneous Revenue" revenue group other-revenue
open Cash 1,000
open Common Stock 1,000

Mar 1 Rent from the tenant upstairs: Cash 900 / Rent Revenue 900

Mar 2 A licensee's fee: Cash 300 / License Fees Earned 300

Mar 3 Scrap sold: Cash 40 / Miscellaneous Revenue 40
`);
    expect(lines(cashFlow(income, "direct"))).toEqual([
      ["customers", 1_200_00, [["e1", 900_00], ["e2", 300_00]]],
      ["other-receipts", 40_00, [["e3", 40_00]]],
    ]);
  });

  it("gives the reconciliation of net income to net cash from operating activities with it", () => {
    const direct = cashFlow(classes, "direct");
    expect(direct.reconciliation).toBe(cashFlow(classes, "indirect").operating);
    expect(direct.reconciliation.total).toBe(direct.operating.total);
  });
});

describe("long-term accounts", () => {
  const { book: longTerm, diagnostics } = parse(
    `book "B" period 2026-01-01..2026-12-31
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
`,
    undefined,
    { today },
  );
  const cf = cashFlow(longTerm, "direct");

  it("reads the book without a finding", () => {
    expect(diagnostics).toEqual([]);
  });

  it("infers financing for long-term borrowing and stock, investing for investments and intangible assets, and operating for other assets", () => {
    expect(cf.financing.items.map((i) => [i.memo, i.amount, i.inferred, i.basis?.id])).toEqual([
      ["Borrow long term", 50_000_00, true, "term-loan"],
      ["Issue stock", 20_000_00, true, "common-stock"],
    ]);
    expect(cf.investing.items.map((i) => [i.memo, i.amount, i.inferred, i.basis?.id])).toEqual([
      ["Buy a patent", -8_000_00, true, "patents"],
      ["Buy bonds", -12_000_00, true, "bond-investment"],
    ]);
    expect(cf.operating.items.map((i) => [i.memo, i.amount])).toEqual([["Pay a lease deposit", -1_000_00]]);
  });

  it("discloses long-term debt converted to stock as a noncash financing activity", () => {
    expect(cf.nonCashActivities.map((a) => [a.memo, a.amount])).toEqual([["Convert part of the loan to stock", 10_000_00]]);
  });
});

describe("cashFlow, indirect method", () => {
  const cf = cashFlow(book, "indirect");

  it("adjusts net income to the operating cash the direct method finds", () => {
    expect(cf.operating.netIncome).toBe(9_000_00 + 500_00 - 4_000_00 - 1_800_00 - 200_00);
    // Depreciation is added back; the gain on the oven came in under investing.
    expect(amounts(cf.operating.adjustments)).toEqual([
      ["depreciation-expense", 200_00],
      ["gain-on-sale-of-equipment", -500_00],
    ]);
    expect(amounts(cf.operating.currentAssets)).toEqual([["inventory", -2_000_00]]);
    expect(amounts(cf.operating.currentLiabilities)).toEqual([
      ["accounts-payable", 2_000_00],
      ["wages-payable", 300_00],
    ]);
    expect(cf.operating.total).toBe(cashFlow(book, "direct").operating.total);
    expect(cf.netChange).toBe(cashFlow(book, "direct").netChange);
  });

  it("agrees with the direct method after every entry, with or without inference", () => {
    for (const settings of [defaultSettings(), tagsOff]) {
      for (let at = 0; at <= book.entries.length; at++) {
        const direct = cashFlow(book, "direct", at, settings);
        const indirect = cashFlow(book, "indirect", at, settings);
        expect(indirect.operating.total, `after ${at}`).toBe(direct.operating.total);
        expect(indirect.netChange, `after ${at}`).toBe(direct.netChange);
        expect(direct.endingCash, `after ${at}`).toBe(ledger(book, at).get("cash")!.balance);
      }
    }
  });

  it("keeps a liability taken on for equipment out of the working capital changes", () => {
    const b = read("open Cash 1,000\nopen Common Stock 1,000\n\nJan 1 Oven on account: Equipment 600 / Accounts Payable 600\n\nJan 2 Pay for the oven [investing]: Accounts Payable 600 / Cash 600\n");
    const cf = cashFlow(b, "indirect");
    expect(cf.operating.currentLiabilities).toEqual([]);
    expect(cf.investing.total).toBe(-600_00);
    // Paid for within the period, so it isn't a noncash activity.
    expect(cf.nonCashActivities).toEqual([]);
    expect(cashFlow(b, "direct", 2).nonCashActivities).toEqual([{ entryId: "e1", date: "2026-01-01", memo: "Oven on account", amount: 600_00 }]);
  });

  it("shows a dividend debited straight to Retained Earnings under financing activities", () => {
    const b = read("open Cash 10,000\nopen Common Stock 5,000\nopen Retained Earnings 5,000\n\nMar 20 Cash dividend: Retained Earnings 1,000 / Cash 1,000\n");
    expect(cashSections(b).get("e1")).toMatchObject({ section: "financing", inferred: true, basis: { id: "retained-earnings" } });
    const cf = cashFlow(b, "indirect");
    expect([cf.operating.total, cf.financing.total]).toEqual([0, -1_000_00]);
    expect(cf.operating.adjustments).toEqual([]);
  });

  it("takes revenue in the opening balances off net income, since it brought in no cash this period", () => {
    const b = read("open Cash 500\nopen Service Revenue 500\n\nJan 3 Fees: Cash 200 / Service Revenue 200\n");
    const cf = cashFlow(b, "indirect");
    expect(cf.operating.netIncome).toBe(700_00);
    expect(amounts(cf.operating.adjustments)).toEqual([["service-revenue", -500_00]]);
    expect(cf.operating.total).toBe(200_00);
  });

  it("returns the same object for the same book, method, at and setting", () => {
    expect(cashFlow(book, "direct")).toBe(cashFlow(book, "direct"));
    expect(cashFlow(book, "direct", 99)).toBe(cashFlow(book, "direct"));
    expect(cashFlow(book, "direct", 3)).not.toBe(cashFlow(book, "direct"));
    expect(cashFlow(book, "direct", undefined, tagsOff)).not.toBe(cashFlow(book, "direct"));
  });
});

const sections = (flow: { operating: { total: number }; investing: { total: number }; financing: { total: number } }) => [
  flow.operating.total,
  flow.investing.total,
  flow.financing.total,
];
const settingsWith = (changes: Record<string, boolean | string>) => Object.entries(changes).reduce((s, [k, v]) => setSetting(s, k, v), defaultSettings());
const everySetting = [true, false].flatMap((infer) =>
  [true, false].flatMap((split) =>
    [true, false].flatMap((trace) =>
      ["combined", "separate"].map((payees) =>
        settingsWith({ "cashFlow.inferSections": infer, "cashFlow.splitEntries": split, "cashFlow.traceBalances": trace, "cashFlow.suppliersAndEmployees": payees }),
      ),
    ),
  ),
);
const hintsFor = (b: Book, settings = defaultSettings()) =>
  diagnose(b, settings)
    .filter((d) => d.code === "inferred-cash-section")
    .map((d) => [d.target.entry, d.message]);

describe("entries whose cash belongs to more than one section", () => {
  const loan = read(`book "B" period 2026-01-01..2026-12-31
open Cash 10,000
open Notes Payable 10,000

Mar 31 Loan payment
  Notes Payable      900
  Interest Expense   100
      Cash               1,000
`);

  it("puts the interest in a loan payment under operating activities and the principal under financing", () => {
    const flow = cashFlow(loan, "direct");
    expect(sections(flow)).toEqual([-100_00, 0, -900_00]);
    expect(flow.operating.items).toEqual([expect.objectContaining({ entryId: "e1", amount: -100_00, inferred: true, split: true })]);
    expect(flow.financing.items).toEqual([expect.objectContaining({ entryId: "e1", amount: -900_00, basis: expect.objectContaining({ id: "notes-payable" }) })]);
    expect(cashSections(loan).get("e1")).toMatchObject({ section: "financing", inferred: true, shares: [{ section: "operating", amount: -100_00 }, { section: "financing", amount: -900_00 }] });
    const indirect = cashFlow(loan, "indirect").operating;
    expect([indirect.netIncome, indirect.adjustments, indirect.total]).toEqual([-100_00, [], -100_00]);
  });

  it("says how a split entry's cash was divided, and offers the largest share's tag first", () => {
    const [hint] = diagnose(loan).filter((d) => d.code === "inferred-cash-section");
    expect(hint!.message).toBe("This entry has no cash flow tag, so its cash is split by its lines: $100 under operating activities and $900 under financing activities");
    expect(hint!.fixes!.map((f) => f.label)).toEqual(["Tag it [financing]", "Tag it [operating]", "Tag it [investing]"]);
  });

  it("puts all of the cash in one section when the entry is tagged, or when splitting is off", () => {
    const tagged = read("open Cash 10,000\nopen Notes Payable 10,000\n\nMar 31 Loan payment [operating]: Notes Payable 900, Interest Expense 100 / Cash 1,000\n");
    expect(sections(cashFlow(tagged, "direct"))).toEqual([-1_000_00, 0, 0]);
    expect(cashFlow(tagged, "indirect").operating.adjustments.map((l) => [l.account.id, l.amount])).toEqual([["notes-payable", -900_00]]);
    const whole = settingsWith({ "cashFlow.splitEntries": false });
    expect(sections(cashFlow(loan, "direct", undefined, whole))).toEqual([0, 0, -1_000_00]);
    expect(cashSections(loan, whole).get("e1")).toMatchObject({ section: "financing", basis: { id: "notes-payable" }, shares: [{ section: "financing", amount: -1_000_00 }] });
    expect(hintsFor(loan, whole)).toEqual([["e1", "This entry has no cash flow tag, so it's shown under financing activities because of Notes Payable"]]);
  });

  it("puts bond interest paid under operating activities when the entry amortises a discount", () => {
    const book = read(`book "B" period 2026-01-01..2026-12-31
account "Discount on Bonds Payable" liability contra "Bonds Payable"
open Cash 10,000
open Equipment 100,000
open Discount on Bonds Payable 5,000
open Bonds Payable 100,000
open Common Stock 15,000

Jun 30 Semiannual bond interest
  Interest Expense   4,200
      Cash                         4,000
      Discount on Bonds Payable      200
`);
    expect(sections(cashFlow(book, "direct"))).toEqual([-4_000_00, 0, 0]);
    const indirect = cashFlow(book, "indirect").operating;
    // The amortisation is added back, as the textbooks show it.
    expect(amounts(indirect.adjustments)).toEqual([["discount-on-bonds-payable", 200_00]]);
    expect(indirect.total).toBe(-4_000_00);
    expect(hintsFor(book)).toEqual([["e1", "This entry has no cash flow tag, so it's shown under operating activities"]]);
  });

  it("treats a premium's amortisation like a discount's, so the whole coupon is operating", () => {
    const book = read(`account "Premium on Bonds Payable" liability group long-term-liabilities
open Cash 10,000
open Equipment 93,000
open Premium on Bonds Payable 3,000
open Bonds Payable 100,000

Jun 30 Semiannual bond interest
  Interest Expense           3,800
  Premium on Bonds Payable     200
      Cash                         4,000
`);
    expect(sections(cashFlow(book, "direct"))).toEqual([-4_000_00, 0, 0]);
    expect(amounts(cashFlow(book, "indirect").operating.adjustments)).toEqual([["premium-on-bonds-payable", -200_00]]);
  });

  it("keeps the principal of a payment that also amortises a discount on the note apart from the interest", () => {
    const book = read(`account "Discount on Notes Payable" liability contra "Notes Payable"
open Cash 5,000
open Notes Payable 5,000

Mar 31 Pay the note's first instalment
  Notes Payable                900
  Interest Expense             120
      Discount on Notes Payable       20
      Cash                         1,000
`);
    expect(sections(cashFlow(book, "direct"))).toEqual([-100_00, 0, -900_00]);
  });

  it("keeps a gain or a loss on a sale with the investing proceeds, without a tag", () => {
    const book = read(`account "Gain on Sale of Equipment" revenue group other-revenue
account "Loss on Sale of Equipment" expense group other-expenses
open Cash 1,000
open Equipment 6,000
open Accumulated Depreciation, Equipment 2,000
open Common Stock 5,000

Mar 1 Sell the old oven
  Cash 2,500
  Accumulated Depreciation, Equipment 1,000
      Equipment 3,000
      Gain on Sale of Equipment 500

Mar 2 Sell the old mixer
  Cash 1,500
  Accumulated Depreciation, Equipment 1,000
  Loss on Sale of Equipment 500
      Equipment 3,000
`);
    expect(sections(cashFlow(book, "direct"))).toEqual([0, 4_000_00, 0]);
    const indirect = cashFlow(book, "indirect").operating;
    expect(amounts(indirect.adjustments)).toEqual([
      ["gain-on-sale-of-equipment", -500_00],
      ["loss-on-sale-of-equipment", 500_00],
    ]);
    expect(indirect.total).toBe(0);
  });

  it("keeps the cash from a sale with the investing proceeds when a selling cost is taken out of it", () => {
    const book = read(`account "Commission Expense" expense
open Cash 1,000
open Equipment 3,000
open Common Stock 4,000

Mar 1 Sell the old oven, less the dealer's fee
  Cash 2,900
  Commission Expense 100
      Equipment 3,000
`);
    expect(sections(cashFlow(book, "direct"))).toEqual([0, 2_900_00, 0]);
    expect(amounts(cashFlow(book, "indirect").operating.adjustments)).toEqual([["commission-expense", 100_00]]);
  });
});

describe("payments and collections of current balances", () => {
  it("classifies paying a declared dividend as financing, with no change in Dividends Payable", () => {
    const book = read(`book "B" period 2026-01-01..2026-12-31
account "Dividends Payable" liability
open Cash 10,000
open Common Stock 10,000

Mar 1 Declare a dividend
  Dividends    1,000
      Dividends Payable   1,000

Mar 20 Pay the dividend
  Dividends Payable   1,000
      Cash                1,000
`);
    const flow = cashFlow(book, "indirect");
    expect(sections(flow)).toEqual([0, 0, -1_000_00]);
    expect(flow.operating.currentLiabilities).toEqual([]);
    expect(hintsFor(book)).toEqual([["e2", "This entry has no cash flow tag, so it's shown under financing activities because the Dividends Payable it settles was for Dividends"]]);
  });

  it("classifies paying for equipment bought on account as investing", () => {
    const book = read(`book "B" period 2026-01-01..2026-12-31
open Cash 10,000
open Common Stock 10,000

Mar 1 Buy equipment on account
  Equipment    4,000
      Accounts Payable   4,000

Mar 20 Pay for the equipment
  Accounts Payable   4,000
      Cash               4,000
`);
    const flow = cashFlow(book, "indirect");
    expect(sections(flow)).toEqual([0, -4_000_00, 0]);
    expect(flow.operating.currentLiabilities).toEqual([]);
    expect(cashSections(book).get("e2")).toMatchObject({ section: "investing", basis: { id: "equipment" }, via: { id: "accounts-payable" } });
  });

  it("settles the amount one entry added when a payment matches it, and otherwise the oldest amounts first", () => {
    const book = read(`open Cash 20,000
open Common Stock 20,000

Mar 1 Flour on account: Supplies 2,000 / Accounts Payable 2,000

Mar 2 Oven on account: Equipment 4,000 / Accounts Payable 4,000

Mar 3 Sugar on account: Supplies 1,000 / Accounts Payable 1,000

Mar 10 Pay for the oven: Accounts Payable 4,000 / Cash 4,000

Mar 12 Pay for the flour: Accounts Payable 1,500 / Cash 1,500

Mar 14 Mixer on account: Equipment 3,000 / Accounts Payable 3,000

Mar 20 Pay the rest: Accounts Payable 4,500 / Cash 4,500
`);
    const placed = cashSections(book);
    expect(placed.get("e4")!.shares).toEqual([expect.objectContaining({ section: "investing", amount: -4_000_00 })]);
    expect(placed.get("e5")!.shares).toEqual([{ section: "operating", amount: -1_500_00 }]);
    // The 500 of flour and the 1,000 of sugar are older than the mixer.
    expect(placed.get("e7")!.shares.map((s) => [s.section, s.amount])).toEqual([
      ["operating", -1_500_00],
      ["investing", -3_000_00],
    ]);
    const flow = cashFlow(book, "indirect");
    expect(sections(flow)).toEqual([-3_000_00, -7_000_00, 0]);
    expect(amounts(flow.operating.currentAssets)).toEqual([["supplies", -3_000_00]]);
    expect(flow.operating.currentLiabilities).toEqual([]);
  });

  it("treats an opening balance of dividends payable as financing, and other opening balances as operating", () => {
    const book = read(`account "Dividends Payable" liability
open Cash 5,000
open Dividends Payable 800
open Accounts Payable 300
open Common Stock 3,900

Jan 5 Pay last year's dividend: Dividends Payable 800 / Cash 800

Jan 6 Pay the supplier: Accounts Payable 300 / Cash 300
`);
    expect(sections(cashFlow(book, "direct"))).toEqual([-300_00, 0, -800_00]);
    expect(hintsFor(book)[0]).toEqual(["e1", "This entry has no cash flow tag, so it's shown under financing activities because of Dividends Payable"]);
    expect(amounts(cashFlow(book, "indirect").operating.currentLiabilities)).toEqual([["accounts-payable", -300_00]]);
  });

  it("classifies collecting a note taken for equipment sold as investing", () => {
    const book = read(`open Cash 1,000
open Equipment 3,000
open Accumulated Depreciation, Equipment 1,000
open Common Stock 3,000

Mar 1 Sell the old van for a note: Notes Receivable 2,000, Accumulated Depreciation, Equipment 1,000 / Equipment 3,000

Jun 1 Collect the note: Cash 2,000 / Notes Receivable 2,000
`);
    const flow = cashFlow(book, "indirect");
    expect(sections(flow)).toEqual([0, 2_000_00, 0]);
    expect(flow.operating.currentAssets).toEqual([]);
  });

  it("keeps inventory bought with a note to the supplier operating, and its sale too", () => {
    const book = read(`open Cash 5,000
open Common Stock 5,000

Mar 1 Stock bought partly with a note: Inventory 5,000 / Cash 2,000, Notes Payable 3,000

Mar 9 Sales: Cash 8,000, Cost of Goods Sold 5,000 / Sales Revenue 8,000, Inventory 5,000
`);
    const flow = cashFlow(book, "indirect");
    expect(sections(flow)).toEqual([6_000_00, 0, 0]);
    // The note is the supplier's credit, an operating item: its increase is listed with the payables, not as an adjustment.
    expect(flow.operating.adjustments).toEqual([]);
    expect(amounts(flow.operating.currentLiabilities)).toEqual([["notes-payable", 3_000_00]]);
    expect(flow.operating.currentAssets).toEqual([]);
    expect(flow.nonCashActivities).toEqual([]);
  });

  it("repays a note given to a supplier for inventory as an operating activity, and a bank loan on the same account as a financing one", () => {
    // ASC 230-10-45-17(a): principal payments on notes payable to suppliers for goods are operating cash outflows.
    const book = read(`open Cash 20,000
open Notes Payable 5,000
open Common Stock 15,000

Jan 4 Stock on a 90-day note to the supplier: Inventory 6,000 / Notes Payable 6,000

Feb 1 Borrow from the bank: Cash 4,000 / Notes Payable 4,000

Apr 4 Pay the supplier's note: Notes Payable 6,000 / Cash 6,000

Apr 30 Repay the bank: Notes Payable 4,000 / Cash 4,000
`);
    const direct = cashFlow(book, "direct");
    expect(direct.operating.classes.map((c) => [c.class, c.total, c.items.map((i) => i.memo)])).toEqual([["suppliers-and-employees", -6_000_00, ["Pay the supplier's note"]]]);
    expect(direct.financing.items.map((i) => [i.memo, i.amount])).toEqual([
      ["Borrow from the bank", 4_000_00],
      ["Repay the bank", -4_000_00],
    ]);
    const indirect = cashFlow(book, "indirect").operating;
    // The note's increase and its repayment net to nothing; the inventory bought with it is still held.
    expect(indirect.adjustments).toEqual([]);
    expect(amounts(indirect.currentAssets)).toEqual([["inventory", -6_000_00]]);
    expect(indirect.currentLiabilities).toEqual([]);
    expect(indirect.total).toBe(direct.operating.total);
    // Before the repayment, the note shows as an increase in an operating liability.
    expect(amounts(cashFlow(book, "indirect", 2).operating.currentLiabilities)).toEqual([["notes-payable", 6_000_00]]);
    // With tracing off, repaying any note is financing.
    expect(sections(cashFlow(book, "direct", undefined, settingsWith({ "cashFlow.traceBalances": false })))).toEqual([0, 0, -6_000_00]);
  });

  it("classifies these payments as operating when tracing is off", () => {
    const book = read("open Cash 9,000\nopen Common Stock 9,000\n\nMar 1 Oven on account: Equipment 4,000 / Accounts Payable 4,000\n\nMar 20 Pay for the oven: Accounts Payable 4,000 / Cash 4,000\n");
    const off = settingsWith({ "cashFlow.traceBalances": false });
    const flow = cashFlow(book, "indirect", undefined, off);
    expect(sections(flow)).toEqual([-4_000_00, 0, 0]);
    expect(amounts(flow.operating.currentLiabilities)).toEqual([["accounts-payable", -4_000_00]]);
  });
});

describe("depreciation charged to a current balance", () => {
  const head = `book "Shop" period 2027-03-01..2027-03-31
account "Manufacturing Overhead" asset
account "Work in Process" asset
open Cash 10,000
open Equipment 120,000
open Common Stock 130,000
`;
  const adjusted = (b: Book) => cashFlow(b, "indirect").operating.adjustments.map((l) => [l.account.id, l.label, l.amount]);
  const changes = (b: Book) => amounts(cashFlow(b, "indirect").operating.currentAssets);

  it("is a noncash operating item, not an asset bought on credit, and the indirect method adds it back", () => {
    const book = read(`${head}
Mar 31 Depreciation of shop equipment
  Manufacturing Overhead  1,000
      Accumulated Depreciation, Equipment  1,000

Mar 31 Apply overhead
  Work in Process  1,000
      Manufacturing Overhead  1,000
`);
    expect(cashFlow(book, "direct").nonCashActivities).toEqual([]);
    expect(adjusted(book)).toEqual([["accumulated-depreciation-equipment", "Depreciation, Equipment", 1_000_00]]);
    // Overhead is back at nothing, so only work in process changed.
    expect(changes(book)).toEqual([["work-in-process", -1_000_00]]);
    expect(cashFlow(book, "indirect").operating.total).toBe(0);
  });

  it("does the same when the depreciation settles overhead already applied, or is part expensed", () => {
    const applied = read(`${head}
Mar 20 Apply overhead
  Work in Process  1,000
      Manufacturing Overhead  1,000

Mar 31 Depreciation of shop equipment
  Manufacturing Overhead  1,000
      Accumulated Depreciation, Equipment  1,000
`);
    expect(cashFlow(applied, "direct").nonCashActivities).toEqual([]);
    expect(adjusted(applied)).toEqual([["accumulated-depreciation-equipment", "Depreciation, Equipment", 1_000_00]]);
    expect(changes(applied)).toEqual([["work-in-process", -1_000_00]]);

    const split = read(`${head}
Mar 31 Depreciation, the office's share expensed
  Depreciation Expense    300
  Manufacturing Overhead  700
      Accumulated Depreciation, Equipment  1,000
`);
    expect(cashFlow(split, "direct").nonCashActivities).toEqual([]);
    // In chart order: the accumulated depreciation comes before the expense.
    expect(adjusted(split)).toEqual([
      ["accumulated-depreciation-equipment", "Depreciation, Equipment", 700_00],
      ["depreciation-expense", undefined, 300_00],
    ]);
    expect(changes(split)).toEqual([["manufacturing-overhead", -700_00]]);
    expect(cashFlow(split, "indirect").operating.total).toBe(0);
  });

  it("leaves equipment bought on account as a noncash investing activity", () => {
    const bought = read(`${head}
Mar 5 Drill press on account: Equipment 2,000 / Accounts Payable 2,000
`);
    expect(cashFlow(bought, "direct").nonCashActivities.map((a) => a.amount)).toEqual([2_000_00]);
  });
});

describe("noncash investing and financing activities", () => {
  const noncash = (text: string, at?: number) => cashFlow(read(text), "direct", at).nonCashActivities.map((a) => [a.memo, a.amount]);

  it("discloses the note given for half of the ovens in the year book", () => {
    const year = read(readFileSync(new URL("../../../examples/sunrise-bakery-2026.entrypad", import.meta.url), "utf8"));
    expect(cashFlow(year, "direct").nonCashActivities.map((a) => [a.memo, a.amount])).toEqual([["Buy ovens, half cash, half note", 6_000_00]]);
  });

  it("doesn't list a reclassification or a retirement", () => {
    const text = `book "B" period 2026-01-01..2026-12-31
account "Long-term Notes Payable" liability group long-term-liabilities
open Cash 10,000
open Equipment 3,000
open Accumulated Depreciation, Equipment 3,000
open Long-term Notes Payable 6,000
open Common Stock 4,000

Dec 31 Current portion of the note
  Long-term Notes Payable 2,000
      Notes Payable 2,000

Dec 31 Scrap a fully depreciated oven
  Accumulated Depreciation, Equipment 3,000
      Equipment 3,000
`;
    expect(noncash(text)).toEqual([]);
  });

  it("lists equipment bought on account only while some of it is still owed, and only that part", () => {
    const text = `open Cash 9,000
open Common Stock 9,000

Mar 1 Oven on account: Equipment 4,000 / Accounts Payable 4,000

Mar 20 Pay part of the bill: Accounts Payable 1,500 / Cash 1,500

Apr 20 Pay the rest: Accounts Payable 2,500 / Cash 2,500
`;
    // The opening balances are the first entry.
    expect(noncash(text, 2)).toEqual([["Oven on account", 4_000_00]]);
    expect(noncash(text, 3)).toEqual([["Oven on account", 2_500_00]]);
    expect(noncash(text)).toEqual([]);
  });

  it("lists a dividend declared and not yet paid", () => {
    const text = `account "Dividends Payable" liability
open Cash 5,000
open Retained Earnings 5,000

Dec 15 Declare a dividend: Dividends 1,000 / Dividends Payable 1,000
`;
    expect(noncash(text)).toEqual([["Declare a dividend", 1_000_00]]);
  });

  it("lists bonds converted to stock and a payable settled with a note, but not a stock dividend", () => {
    const text = `open Cash 1,000
open Accounts Payable 500
open Bonds Payable 10,000
open Retained Earnings -9,500

Jun 30 Convert bonds to stock: Bonds Payable 10,000 / Common Stock 10,000

Jul 1 Give the supplier a note: Accounts Payable 500 / Notes Payable 500

Jul 2 Stock dividend: Retained Earnings 2,000 / Common Stock 2,000
`;
    expect(noncash(text)).toEqual([
      ["Convert bonds to stock", 10_000_00],
      ["Give the supplier a note", 500_00],
    ]);
  });

  it("doesn't list depreciation, a gain on a sale for cash, or a loan's interest", () => {
    const text = `account "Gain on Sale of Equipment" revenue group other-revenue
open Cash 5,000
open Equipment 6,000
open Notes Payable 3,000
open Common Stock 8,000

Jan 31 Depreciation: Depreciation Expense 100 / Accumulated Depreciation, Equipment 100

Feb 1 Sell the old oven: Cash 2,500 / Equipment 2,000, Gain on Sale of Equipment 500

Feb 2 Loan payment: Notes Payable 900, Interest Expense 100 / Cash 1,000
`;
    expect(noncash(text)).toEqual([]);
  });
});

describe("the direct and indirect methods", () => {
  const mixed = read(`account "Discount on Bonds Payable" liability contra "Bonds Payable"
account "Dividends Payable" liability
account "Gain on Sale of Equipment" revenue group other-revenue
open Cash 50,000
open Equipment 20,000
open Accumulated Depreciation, Equipment 4,000
open Discount on Bonds Payable 2,000
open Bonds Payable 40,000
open Notes Payable 10,000
open Accounts Payable 1,000
open Dividends Payable 500
open Retained Earnings 16,500

Jan 3 Loan payment: Notes Payable 900, Interest Expense 100 / Cash 1,000

Jan 4 Oven, part cash, part on account and part on a note: Equipment 9,000 / Cash 3,000, Accounts Payable 2,000, Notes Payable 4,000

Jan 5 Supplies on account: Supplies 700 / Accounts Payable 700

Jan 6 Flour, partly with a note to the miller: Inventory 600 / Cash 200, Notes Payable 400

Jan 9 Pay the supplier: Accounts Payable 3,000 / Cash 3,000

Jan 12 Sales: Cash 6,000, Accounts Receivable 1,000 / Sales Revenue 7,000

Jan 15 Bond interest: Interest Expense 2,100 / Cash 2,000, Discount on Bonds Payable 100

Jan 18 Declare a dividend: Retained Earnings 1,200 / Dividends Payable 1,200

Jan 20 Pay the dividends: Dividends Payable 1,700 / Cash 1,700

Jan 25 Sell a truck: Cash 3,500, Accumulated Depreciation, Equipment 2,000 / Equipment 5,000, Gain on Sale of Equipment 500

Jan 31 Depreciation: Depreciation Expense 300 / Accumulated Depreciation, Equipment 300

Jan 31 Wages: Wages Expense 2,000 / Cash 1,600, Wages Payable 400
`);

  it("agree after every entry, whatever the settings", () => {
    for (const settings of everySetting) {
      for (let at = 0; at <= mixed.entries.length; at++) {
        const direct = cashFlow(mixed, "direct", at, settings);
        const indirect = cashFlow(mixed, "indirect", at, settings);
        expect(indirect.operating.total, `after ${at}`).toBe(direct.operating.total);
        expect(direct.endingCash, `after ${at}`).toBe(ledger(mixed, at).get("cash")!.balance);
        expect(direct.reconciliation, `after ${at}`).toBe(indirect.operating);
        // The classes add up to the operating total, and each class to its items, each with the class's sign.
        expect(direct.operating.classes.reduce((s, c) => s + c.total, 0), `after ${at}`).toBe(direct.operating.total);
        expect(direct.operating.classes.flatMap((c) => c.items)).toHaveLength(direct.operating.items.length);
        for (const c of direct.operating.classes) {
          expect(c.items.reduce((s, i) => s + i.amount, 0), c.class).toBe(c.total);
          for (const i of c.items) expect(i.class, c.class).toBe(c.class);
          if (c.class !== "customers" && c.class !== "suppliers-and-employees" && c.class !== "suppliers" && c.class !== "employees" && c.class !== "income-taxes-paid") {
            for (const i of c.items) expect(Math.sign(i.amount), c.class).toBe(c.class.endsWith("received") || c.class === "other-receipts" ? 1 : -1);
          }
        }
        for (const [id, placed] of cashSections(mixed, settings, at)) {
          const entry = mixed.entries.find((e) => e.id === id)!;
          const cash = entry.lines.filter((l) => l.account === "cash").reduce((s, l) => s + (l.side === "dr" ? l.amount : -l.amount), 0);
          expect(placed.shares.reduce((s, share) => s + share.amount, 0), id).toBe(cash);
          for (const share of placed.shares) expect(Math.sign(share.amount), id).toBe(Math.sign(cash));
        }
      }
    }
  });

  it("split this book's entries as an accountant would", () => {
    const flow = cashFlow(mixed, "indirect");
    expect(sections(flow)).toEqual([
      // 6,000 of sales, less 100 and 2,000 of interest, the 1,000 owed to the supplier at the start, 200 for flour, and
      // 1,600 of wages.
      6_000_00 - 100_00 - 2_000_00 - 1_000_00 - 200_00 - 1_600_00,
      // The oven's 3,000 in cash and the 2,000 owed for it, which the supplier's payment settles after the 1,000, less the truck's 3,500.
      -3_000_00 - 2_000_00 + 3_500_00,
      // The note's 900, and 1,700 of dividends.
      -900_00 - 1_700_00,
    ]);
  });
});

describe("inferred-cash-section", () => {
  const src = "Jan 2 Buy a van: Equipment 12,000 / Cash 12,000\n\nJan 3 Pay rent [operating]: Rent Expense 500 / Cash 500\n\nJan 4 Wages: Wages Expense 300 / Cash 300\n";
  const b = read(src);
  const hints = (book: Book, settings = defaultSettings()) => diagnose(book, settings).filter((d) => d.code === "inferred-cash-section");

  it("hints at each untagged cash entry, naming the section and the account that decided it", () => {
    expect(hints(b).map((d) => [d.severity, d.target.entry, d.message])).toEqual([
      ["hint", "e1", "This entry has no cash flow tag, so it's shown under investing activities because of Equipment"],
      ["hint", "e3", "This entry has no cash flow tag, so it's shown under operating activities"],
    ]);
    expect(hints(b, tagsOff).map((d) => d.message)).toEqual([
      "This entry has no cash flow tag, so it's shown under operating activities",
      "This entry has no cash flow tag, so it's shown under operating activities",
    ]);
  });

  it("offers to add the tag, the inferred section first, and the fix writes it into the header", () => {
    const d = hints(b)[0]!;
    expect(d.fixes!.map((f) => f.label)).toEqual(["Tag it [investing]", "Tag it [operating]", "Tag it [financing]"]);
    const fixed = d.fixes![0]!.apply(b);
    expect(fixed.entries[0]!.tags).toEqual(["investing"]);
    expect(b.entries[0]!.tags).toBeUndefined();
    const out = applyChanges(src, bookChanges(src, b, fixed, undefined, { today }));
    // Only the tag is written; the one-line entry stays on one line.
    expect(out.split("\n")[0]).toBe("Jan 2 Buy a van [investing]: Equipment 12,000 / Cash 12,000");
    expect(hints(read(out)).map((h) => h.target.entry)).toEqual(["e3"]);
  });

  it("can be turned off", () => {
    expect(hints(b, setSetting(defaultSettings(), "diagnostics.inferred-cash-section", "off"))).toEqual([]);
  });
});

describe("classes of operating cash a pack names", () => {
  // No interest is added to the liability here, so nothing but a pack says what the cash paid against it is for.
  const lease = read(`account "Finance Lease Liability" liability group long-term-liabilities
open Cash 5,000
open Equipment 4,000
open Finance Lease Liability 4,000
open Common Stock 5,000

Apr 1 Pay the lease's interest   [operating]: Finance Lease Liability 30 / Cash 30

Apr 1 Pay down the lease   [financing]: Finance Lease Liability 300 / Cash 300
`);
  const byClass = (b: Book) => cashFlow(b, "direct").operating.classes.map((c) => [c.class, c.total, c.items.map((i) => i.entryId)]);
  const named: Pack = { id: "named-classes", cashFlowClasses: [{ nature: "interest-and-dividends", accounts: () => ["finance-lease-liability"] }] };
  const other: Pack = { id: "other-classes", cashFlowClasses: [{ nature: "suppliers", accounts: () => ["finance-lease-liability"] }] };
  afterEach(() => {
    unregisterPack(named.id);
    unregisterPack(other.id);
  });

  it("puts operating cash against an account no rule names under other operating cash", () => {
    expect(byClass(lease)).toEqual([["other-payments", -30_00, ["e1"]]]);
  });

  it("counts a payment of interest added to the liability as interest paid, without a pack", () => {
    const accrued = read(`account "Finance Lease Liability" liability group long-term-liabilities
open Cash 5,000
open Equipment 4,000
open Finance Lease Liability 4,000
open Common Stock 5,000

Mar 31 Interest on the lease   [adjusting]: Interest Expense 30 / Finance Lease Liability 30

Apr 1 Pay the lease's interest   [operating]: Finance Lease Liability 30 / Cash 30
`);
    expect(byClass(accrued)).toEqual([["interest-paid", -30_00, ["e2"]]]);
  });

  it("follows a pack that says what the cash against its accounts is for, changing no total", () => {
    registerPack(named);
    expect(byClass(lease)).toEqual([["interest-paid", -30_00, ["e1"]]]);
    expect(cashFlow(lease, "direct").operating.total).toBe(cashFlow(lease, "indirect").operating.total);
    // The principal stays under financing activities, where its tag puts it.
    expect(cashFlow(lease, "direct").financing.items.map((i) => [i.entryId, i.amount])).toEqual([["e2", -300_00]]);
  });

  it("lets the first pack to name an account decide", () => {
    registerPack(named);
    registerPack(other);
    expect(byClass(lease)).toEqual([["interest-paid", -30_00, ["e1"]]]);
    unregisterPack(named.id);
    registerPack(named);
    expect(byClass(lease)).toEqual([["suppliers-and-employees", -30_00, ["e1"]]]);
  });

  const rent = read(`account "Shop Lease Liability" liability group long-term-liabilities
account "Shop Right of Use" asset group other-assets
account "Fines Expense" expense group other-expenses
open Cash 20,000
open Common Stock 20,000

Jan 1 Shop lease commences, first month paid   [operating]
  Shop Right of Use       10,000
      Shop Lease Liability          9,000
      Cash                          1,000

Jan 9 A parking fine: Fines Expense 50 / Cash 50

Jan 12 Wages: Wages Expense 2,000 / Cash 2,000

Feb 1 Pay the shop's rent   [operating]: Shop Lease Liability 1,000 / Cash 1,000
`);
  const shop: Pack = { id: "shop-line", cashFlowClasses: [{ line: { id: "shop-leases", label: "Cash paid for shop leases" }, accounts: () => ["shop-lease-liability", "shop-right-of-use"] }] };
  const clash: Pack = { id: "clash-line", cashFlowClasses: [{ line: { id: "customers", label: "Clashing" }, nature: "suppliers", accounts: () => ["fines-expense"] }] };
  afterEach(() => {
    unregisterPack(shop.id);
    unregisterPack(clash.id);
  });

  it("puts cash against a pack's accounts on a line of its own, just before other operating cash paid", () => {
    expect(byClass(rent)).toEqual([
      ["suppliers-and-employees", -2_000_00, ["e3"]],
      ["other-payments", -2_050_00, ["e1", "e2", "e4"]],
    ]);
    registerPack(shop);
    const flow = cashFlow(rent, "direct");
    expect(flow.operating.classes.map((c) => [c.class, c.label, c.total, c.items.map((i) => i.entryId)])).toEqual([
      ["suppliers-and-employees", "Cash paid to suppliers and employees", -2_000_00, ["e3"]],
      // The first month paid at commencement, and the rent paid against the liability.
      ["shop-leases", "Cash paid for shop leases", -2_000_00, ["e1", "e4"]],
      ["other-payments", "Other operating cash paid", -50_00, ["e2"]],
    ]);
    expect(flow.operating.total).toBe(cashFlow(rent, "indirect").operating.total);
  });

  it("puts untagged cash against a line's account under operating activities, whatever its statement group", () => {
    const untagged = read(`account "Shop Lease Liability" liability group long-term-liabilities
open Cash 5,000
open Shop Lease Liability 4,000
open Common Stock 1,000

Feb 1 Pay the shop's rent: Shop Lease Liability 1,000 / Cash 1,000
`);
    expect(sections(cashFlow(untagged, "direct"))).toEqual([0, 0, -1_000_00]);
    registerPack(shop);
    expect(sections(cashFlow(untagged, "direct"))).toEqual([-1_000_00, 0, 0]);
    expect(byClass(untagged)).toEqual([["shop-leases", -1_000_00, ["e1"]]]);
    expect(cashFlow(untagged, "indirect").operating.total).toBe(-1_000_00);
    expect(cashSections(untagged).get("e1")).toMatchObject({ section: "operating", inferred: true });
  });

  it("puts the cash of a line's alongside accounts on the line only in an entry that posts to the line's own accounts", () => {
    const cost = read(`account "Shop Lease Liability" liability group long-term-liabilities
account "Shop Right of Use" asset group other-assets
account "Shop Rent" expense
open Cash 5,000
open Shop Right of Use 4,000
open Shop Lease Liability 4,000
open Common Stock 5,000

Feb 1 The shop's cost and rent for the month
  Shop Rent              1,000
  Shop Lease Liability     800
      Cash                         1,000
      Shop Right of Use              800

Feb 9 A storage unit for a week: Shop Rent 300 / Cash 300
`);
    const along: Pack = { id: "shop-along", cashFlowClasses: [{ ...shop.cashFlowClasses![0]!, alongside: () => ["shop-rent"] }] };
    registerPack(along);
    try {
      expect(byClass(cost)).toEqual([
        ["suppliers-and-employees", -300_00, ["e2"]],
        ["shop-leases", -1_000_00, ["e1"]],
      ]);
      expect(sections(cashFlow(cost, "direct"))).toEqual([-1_300_00, 0, 0]);
    } finally {
      unregisterPack(along.id);
    }
  });

  it("ignores a line named like one of US GAAP's classes, and the nature that goes with it", () => {
    registerPack(clash);
    expect(byClass(rent)).toEqual([
      ["suppliers-and-employees", -2_000_00, ["e3"]],
      ["other-payments", -2_050_00, ["e1", "e2", "e4"]],
    ]);
  });
});

describe("noncash adjustments a pack names", () => {
  const book = read(`account "Discount on Bonds Payable" liability contra "Bonds Payable"
account "Deferred Tax Liability" liability group long-term-liabilities
open Cash 20,000
open Equipment 100,000
open Discount on Bonds Payable 5,000
open Bonds Payable 100,000
open Common Stock 25,000

Jun 30 Semiannual bond interest
  Interest Expense   4,200
      Cash                         4,000
      Discount on Bonds Payable      200

Jul 5 Sales: Cash 30,000 / Sales Revenue 30,000

Dec 31 Depreciation: Depreciation Expense 2,000 / Accumulated Depreciation, Equipment 2,000

Dec 31 Income taxes   [adjusting]
  Income Tax Expense   5,000
      Income Taxes Payable          4,400
      Deferred Tax Liability          600
`);
  const pack: Pack = {
    id: "named",
    cashFlowAdjustments: [
      { label: "Deferred income taxes", accounts: () => ["income-tax-expense", "deferred-tax-liability"] },
      { label: "Amortization of bond discount", accounts: (b) => b.chart.filter((a) => a.id.startsWith("discount-on-")).map((a) => a.id) },
    ],
  };
  afterEach(() => unregisterPack(pack.id));

  it("lists each adjustment under its account until a pack names it", () => {
    // In chart order: the declared discount account comes after core's.
    expect(amounts(cashFlow(book, "indirect").operating.adjustments)).toEqual([
      ["depreciation-expense", 2_000_00],
      ["income-tax-expense", 600_00],
      ["discount-on-bonds-payable", 200_00],
    ]);
  });

  it("nets a pack's accounts into one line with its label, in the place of the first, and changes no total", () => {
    const before = cashFlow(book, "indirect").operating;
    registerPack(pack);
    const after = cashFlow(book, "indirect").operating;
    expect(after.adjustments.map((l) => [l.label ?? l.account.name, l.amount])).toEqual([
      ["Depreciation Expense", 2_000_00],
      ["Deferred income taxes", 600_00],
      ["Amortization of bond discount", 200_00],
    ]);
    expect(after.total).toBe(before.total);
    expect(after.adjustments.reduce((s, l) => s + l.amount, 0)).toBe(before.adjustments.reduce((s, l) => s + l.amount, 0));
    for (let at = 0; at <= book.entries.length; at++) {
      expect(cashFlow(book, "indirect", at).operating.total, `after ${at}`).toBe(cashFlow(book, "direct", at).operating.total);
      expect(cashFlow(book, "indirect", at).netChange, `after ${at}`).toBe(cashFlow(book, "direct", at).netChange);
    }
    unregisterPack(pack.id);
    // Core names a discount's amortisation itself.
    expect(cashFlow(book, "indirect").operating.adjustments.map((l) => l.label)).toEqual([undefined, undefined, "Amortization of Discount on Bonds Payable"]);
  });

  it("lists every account a named line nets together when there are several, and drops a line that nets to nothing", () => {
    registerPack({ id: "named", cashFlowAdjustments: [{ label: "Bonds and taxes", accounts: () => ["discount-on-bonds-payable", "income-tax-expense"] }] });
    const lines = cashFlow(book, "indirect").operating.adjustments;
    expect(lines.map((l) => [l.label ?? l.account.name, l.amount, l.accounts?.map((a) => a.id)])).toEqual([
      ["Depreciation Expense", 2_000_00, undefined],
      ["Bonds and taxes", 800_00, ["income-tax-expense", "discount-on-bonds-payable"]],
    ]);
    unregisterPack("named");
    const even = read(`open Cash 1,000
open Equipment 1,000
open Common Stock 2,000

Jan 9 Depreciation: Depreciation Expense 100 / Accumulated Depreciation, Equipment 100

Jan 10 Reverse it: Accumulated Depreciation, Equipment 100 / Depreciation Expense 100
`);
    registerPack({ id: "named", cashFlowAdjustments: [{ label: "Nothing", accounts: () => ["depreciation-expense"] }] });
    expect(cashFlow(even, "indirect").operating.adjustments).toEqual([]);
  });
});

describe("interest added to a debt and paid later", () => {
  const truck = `account "Finance Lease Liability" liability group long-term-liabilities
account "Finance Lease Right-of-Use Asset" asset group property-plant-equipment
open Cash 50,000
open Common Stock 50,000

Jan 1 Commence the truck lease: Finance Lease Right-of-Use Asset 60,552.29 / Finance Lease Liability 60,552.29

Jan 31 Interest on the truck lease   [adjusting]: Interest Expense 353.22 / Finance Lease Liability 353.22

Feb 1 Pay the truck lease: Finance Lease Liability 1,450 / Cash 1,450
`;

  it("puts the part of an untagged payment that settles the interest under operating activities, and the rest under financing", () => {
    // ASC 842-20-45-5(b): the interest on a finance lease liability is interest paid; the principal is financing.
    const book = read(truck);
    expect(sections(cashFlow(book, "direct"))).toEqual([-353_22, 0, -1_096_78]);
    expect(cashFlow(book, "direct").operating.classes.map((c) => [c.class, c.total])).toEqual([["interest-paid", -353_22]]);
    expect(hintsFor(book).map(([, message]) => message)).toEqual([
      "This entry has no cash flow tag, so its cash is split by its lines: $353.22 under operating activities and $1,096.78 under financing activities",
    ]);
  });

  it("lists the interest added and the interest paid apart, under the liability, by the indirect method", () => {
    const op = cashFlow(read(truck), "indirect").operating;
    expect(op.adjustments.map((l) => [l.key, l.label, l.amount])).toEqual([
      ["finance-lease-liability:interest-added", "Interest added to Finance Lease Liability", 353_22],
      ["finance-lease-liability:interest-paid", "Interest paid on Finance Lease Liability", -353_22],
    ]);
    expect(op.total).toBe(-353_22);
  });

  it("settles the interest first even when the payment is tagged, so a later untagged payment is all principal", () => {
    const book = read(`${truck.replace("Feb 1 Pay the truck lease:", "Feb 1 Pay the truck lease   [financing]:")}
Mar 1 Pay the truck lease again: Finance Lease Liability 1,450 / Cash 1,450
`);
    expect(sections(cashFlow(book, "direct"))).toEqual([0, 0, -2_900_00]);
  });

  it("is all financing with tracing off", () => {
    expect(sections(cashFlow(read(truck), "direct", undefined, settingsWith({ "cashFlow.traceBalances": false })))).toEqual([0, 0, -1_450_00]);
  });
});

describe("zero-coupon debt", () => {
  const zero = `book "Zero" period 2027-01-01..2028-12-31
account "Discount on Bonds Payable" liability contra "Bonds Payable"
open Cash 50,000
open Common Stock 50,000

2027-01-01 Issue the zero notes   [financing]
  Cash 89,000
  Discount on Bonds Payable 11,000
      Bonds Payable 100,000

2027-12-31 Accrete the discount   [adjusting]: Interest Expense 5,340 / Discount on Bonds Payable 5,340

2028-12-31 Accrete the discount   [adjusting]: Interest Expense 5,660 / Discount on Bonds Payable 5,660

2028-12-31 Repay the zero notes at maturity: Bonds Payable 100,000 / Cash 100,000
`;
  const pack: Pack = { id: "zero", cashFlowAccretingDebt: () => [{ liability: "bonds-payable", discount: "discount-on-bonds-payable" }] };
  afterEach(() => unregisterPack(pack.id));

  it("repays all of a bond issued at a discount as financing, since ASC 230 forbids splitting it", () => {
    expect(sections(cashFlow(read(zero), "direct"))).toEqual([0, 0, -11_000_00]);
  });

  it("splits the payment for debt a pack names into the accreted interest, operating, and the proceeds, financing", () => {
    // ASC 230-10-45-17(d) and 45-15(b): 11,000 of accreted interest paid, and the 89,000 the notes raised repaid.
    registerPack(pack);
    const book = read(zero);
    const direct = cashFlow(book, "direct");
    expect(sections(direct)).toEqual([-11_000_00, 0, 0]);
    expect(direct.financing.items.map((i) => [i.memo, i.amount])).toEqual([
      ["Issue the zero notes", 89_000_00],
      ["Repay the zero notes at maturity", -89_000_00],
    ]);
    expect(direct.operating.classes.map((c) => [c.class, c.total])).toEqual([["interest-paid", -11_000_00]]);
    const indirect = cashFlow(book, "indirect");
    expect(indirect.operating.adjustments.map((l) => [l.key, l.amount])).toEqual([
      ["bonds-payable:interest-added", 11_000_00],
      ["bonds-payable:interest-paid", -11_000_00],
    ]);
    expect(indirect.operating.total).toBe(-11_000_00);
    expect(indirect.supplemental.interestPaid).toBe(11_000_00);
    // In the first year nothing is paid: the accreted interest is added back.
    expect(cashFlow(book, "indirect", 3).operating.adjustments.map((l) => [l.key, l.amount])).toEqual([["bonds-payable:interest-added", 5_340_00]]);
  });
});

describe("retiring bonds with the interest owed", () => {
  const retire = `account "Discount on Bonds Payable" liability contra "Bonds Payable"
account "Loss on Extinguishment of Debt" expense group other-expenses
open Cash 200,000
open Bonds Payable 100,000
open Discount on Bonds Payable 4,329.47
open Common Stock 104,329.47

Sep 1 Retire the notes with two months' interest
  Bonds Payable 100,000
  Interest Expense 1,594.51
  Loss on Extinguishment of Debt 2,068.29
      Discount on Bonds Payable 4,329.47
      Cash 99,333.33
`;

  it("puts the interest under operating activities and the rest under financing, with no noncash activity", () => {
    const book = read(retire);
    const direct = cashFlow(book, "direct");
    // The discount written off goes with the bonds it belongs to, so the interest in the entry is the interest paid.
    expect(sections(direct)).toEqual([-1_594_51, 0, -97_738_82]);
    expect(direct.nonCashActivities).toEqual([]);
    const op = cashFlow(book, "indirect").operating;
    expect(amounts(op.adjustments)).toEqual([["loss-on-extinguishment-of-debt", 2_068_29]]);
    expect(op.total).toBe(-1_594_51);
  });
});

describe("cash the packs say is investing", () => {
  const text = `account "Shop Right of Use" asset group other-assets
account "Shop Lease Liability" liability group long-term-liabilities
open Cash 20,000
open Common Stock 20,000

Jan 1 Shop lease commences, first month and the broker's fee paid
  Shop Right of Use       11,500
      Shop Lease Liability          9,000
      Cash                          2,500

Jan 2 Shop lease commences, tagged   [operating]
  Shop Right of Use       11,500
      Shop Lease Liability          9,000
      Cash                          2,500
`;
  const shop: Pack = {
    id: "shop",
    cashFlowClasses: [{ line: { id: "shop-leases", label: "Cash paid for shop leases" }, accounts: () => ["shop-lease-liability", "shop-right-of-use"] }],
    cashFlowInvesting: () => [
      { entryId: "e1", account: "shop-right-of-use", amount: 1_500_00 },
      { entryId: "e2", account: "shop-right-of-use", amount: 1_500_00 },
    ],
  };
  afterEach(() => unregisterPack(shop.id));

  it("sets the amount apart as investing before the entry's other lines are matched, unless a tag decides", () => {
    registerPack(shop);
    const book = read(text);
    const direct = cashFlow(book, "direct");
    expect(direct.investing.items.map((i) => [i.entryId, i.amount])).toEqual([["e1", -1_500_00]]);
    expect(direct.operating.classes.map((c) => [c.class, c.items.map((i) => [i.entryId, i.amount])])).toEqual([
      [
        "shop-leases",
        [
          ["e1", -1_000_00],
          ["e2", -2_500_00],
        ],
      ],
    ]);
    // The liability is still exchanged for the rest of the asset.
    expect(direct.nonCashActivities.map((a) => [a.entryId, a.amount])).toEqual([
      ["e1", 9_000_00],
      ["e2", 9_000_00],
    ]);
    expect(cashFlow(book, "indirect").operating.total).toBe(direct.operating.total);
  });
});

describe("the supplemental information by the indirect method", () => {
  it("gives the interest and the income taxes paid, as the direct method's classes have them", () => {
    const book = read(`open Cash 10,000
open Interest Payable 200
open Income Taxes Payable 900
open Notes Payable 5,000
open Common Stock 3,900

Mar 20 Last year's income tax: Income Taxes Payable 900 / Cash 900

Mar 22 Loan payment: Notes Payable 500, Interest Payable 200, Interest Expense 50 / Cash 750

Mar 25 A tax refund: Cash 100 / Income Tax Expense 100
`);
    expect(cashFlow(book, "indirect").supplemental).toEqual({ interestPaid: 250_00, incomeTaxesPaid: 800_00 });
    expect(cashFlow(book, "indirect", 1).supplemental).toEqual({ interestPaid: 0, incomeTaxesPaid: 0 });
    expect(cashFlow(book, "indirect", 2).supplemental).toEqual({ interestPaid: 0, incomeTaxesPaid: 900_00 });
    // A refund larger than the payments makes the figure negative.
    const refund = read(`open Cash 100
open Common Stock 100

Mar 25 A tax refund: Cash 100 / Income Tax Expense 100
`);
    expect(cashFlow(refund, "indirect").supplemental).toEqual({ interestPaid: 0, incomeTaxesPaid: -100_00 });
  });
});

describe("depreciation and amortisation among the adjustments", () => {
  it("counts depreciation, amortisation written off an asset and depreciation through overhead, but not a gain or a selling cost", () => {
    const book = read(`account "Gain on Sale of Equipment" revenue group other-revenue
account "Commission Expense" expense
account "Patent" asset group intangible-assets
account "Manufacturing Overhead" asset group current-assets
account "Amortization Expense" expense
open Cash 10,000
open Equipment 20,000
open Patent 5,000
open Common Stock 35,000

Jan 31 Depreciation: Depreciation Expense 300 / Accumulated Depreciation, Equipment 300

Jan 31 Amortize the patent: Amortization Expense 100 / Patent 100

Jan 31 Factory depreciation: Manufacturing Overhead 200 / Accumulated Depreciation, Equipment 200

Feb 1 Sell a mixer, less the dealer's fee: Cash 2,900, Commission Expense 100 / Equipment 2,500, Gain on Sale of Equipment 500
`);
    const op = cashFlow(book, "indirect").operating;
    expect(op.depreciationAndAmortization).toBe(600_00);
    // The lines it is on are marked, as the DCF's base year lights them.
    expect(op.adjustments.filter((l) => l.depreciation).map((l) => [l.label ?? l.account.name, l.amount])).toEqual([
      ["Depreciation, Equipment", 200_00],
      ["Depreciation Expense", 300_00],
      ["Amortization Expense", 100_00],
    ]);
    expect(op.adjustments.reduce((s, l) => s + l.amount, 0)).toBe(600_00 + 100_00 - 500_00);
  });
});

describe("cash the indirect method can't see", () => {
  it("lists cash on an account outside the chart as an adjustment of its own, so both methods agree", () => {
    const book = read(`open Cash 1,000
open Common Stock 1,000

Mar 1 Mystery receipt: Cash 400 / Mystery Revenue 400

Mar 2 Tagged mystery   [investing]: Mystery Asset 100 / Cash 100
`);
    const direct = cashFlow(book, "direct");
    const indirect = cashFlow(book, "indirect");
    expect(sections(direct)).toEqual([400_00, -100_00, 0]);
    expect(indirect.operating.adjustments.map((l) => [l.key, l.label, l.amount])).toEqual([["cash:unexplained", "Cash not explained by the entries' other lines", 400_00]]);
    expect(indirect.operating.total).toBe(direct.operating.total);
  });
});

describe("classes the name of an account decides", () => {
  it("puts taxes other than income taxes under other operating cash paid", () => {
    const book = read(`account "Property Tax Expense" expense
open Cash 1,000
open Common Stock 1,000

Mar 1 Property tax: Property Tax Expense 300 / Cash 300
`);
    expect(cashFlow(book, "direct").operating.classes.map((c) => [c.class, c.total])).toEqual([["other-payments", -300_00]]);
  });

  it("puts a payment of a liability named for dividends under other operating cash paid when it is operating", () => {
    const book = read(`account "Dividends Payable" liability
open Cash 1,000
open Dividends Payable 400
open Common Stock 600

Mar 1 Pay the dividend: Dividends Payable 400 / Cash 400
`);
    const off = settingsWith({ "cashFlow.traceBalances": false });
    expect(cashFlow(book, "direct", undefined, off).operating.classes.map((c) => [c.class, c.total])).toEqual([["other-payments", -400_00]]);
  });

  it("nets a fee against what the entry collects from a balance before revenue of another class", () => {
    // The fee isn't interest or a receivable's: it is set against the receivable collected, not the interest received with it.
    const book = read(`open Cash 1,000
open Accounts Receivable 900
open Common Stock 1,900

Mar 1 Collect with interest, less a fee: Cash 970, Bank Fee Expense 30 / Interest Revenue 100, Accounts Receivable 900
`);
    expect(cashFlow(book, "direct").operating.classes.map((c) => [c.class, c.total])).toEqual([
      ["customers", 870_00],
      ["interest-and-dividends-received", 100_00],
    ]);
  });
});
