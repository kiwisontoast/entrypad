import { defaultSettings, diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fraction, toRate } from "../exact.js";
import { managerialPack } from "../index.js";
import { lineOfCredit } from "./financing.js";
import type { CreditTerms } from "./financing.js";
import { expand } from "./read.js";
import type { BudgetInputs } from "./read.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const read = (text: string) => parse(text, defaultSettings(), { today: new Date(2027, 0, 1) });
const budgets = (text: string) => read(text).models.filter((m): m is Model<BudgetInputs> => m.kind === "budget");
const problems = (text: string) => read(text).diagnostics.map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)]);
const findings = (text: string) => {
  const r = read(text);
  expect(r.diagnostics).toEqual([]);
  return diagnoseModels(r.models, r.book, r.resolved).map((d) => [d.code, d.severity, d.message, text.slice(d.target.source!.from, d.target.source!.to)]);
};

/** A small budget, with lines to add or replace. */
function budget(...lines: string[]): string {
  const base: Record<string, string> = {
    sales: "sales 100 120 140 160 next 100",
    price: "price 10",
  };
  const extra: string[] = [];
  for (const l of lines) {
    const word = l.trim().split(/\s+/)[0]!;
    if (word in base) base[word] = l.trim();
    else extra.push(l.trim());
  }
  return ['budget "Test" 2027 by quarter', ...[...Object.values(base), ...extra].map((l) => `  ${l}`)].join("\n") + "\n";
}

describe("the budget keyword", () => {
  it("starts a block only before a quoted name, so a posting at the first column stays a posting", () => {
    const text = "Jan 2 Set aside\nBudget Reserve 1,000\n    Cash 1,000\n";
    const r = read(`account "Budget Reserve" asset\n\n${text}`);
    expect(r.models).toEqual([]);
    expect(r.diagnostics).toEqual([]);
    expect(r.book.entries[0]!.lines.map((l) => l.account)).toEqual(["budget-reserve", "cash"]);
  });

  it("still flags a budget line that forgets the quotes", () => {
    expect(problems("budget Hilltop 2027 by quarter\n  sales 100\n  price 10\n")[0]!.slice(0, 2)).toEqual([
      "unreadable-line",
      'Write the budget line as: budget "Hilltop Trainers 2027" 2027 by quarter (or by month)',
    ]);
  });

  it("reads a monthly budget's twelve periods", () => {
    const [b] = budgets('budget "Monthly" 2027 by month\n  sales 10 20\n  price 5\n');
    expect(b!.data).toMatchObject({ year: 2027, grain: "month", sales: [10, 20] });
    expect(expand(b!.data.sales, 12, 0)).toEqual([10, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20]);
  });
});

describe("reading a budget's lines", () => {
  it("reads every line of a full example", () => {
    const text = budget(
      "finished-goods ending 20% of next sales opening 200 cost 7,000",
      'material "Steel" 4 lb per unit at $2.5 ending 10% of next needs opening 440 closing 460',
      'material "Laces" 2 per unit at 0.0125 ending 30 40 opening 25',
      "labor 0.5 hours per unit at 24",
      "overhead 6 per labor-hour fixed 15,000 16,000 depreciation 4,000",
      "selling 5% of sales fixed 12,000 depreciation 1,000",
      "collections 60% 38%",
      "purchases-paid 50% 50%",
      "opening cash 20,000 receivables 30,000 payables 6,000 equipment 150,000 loan 5,000 tax-payable 1,200",
      "minimum-cash 15,000",
      "borrow 12% multiple 1,000",
      "capex 0 70,000 0 0",
      "dividends 0 0 0 10,000",
      "tax-payments 0 0 0 5,000",
      "tax 25%",
    );
    const [b] = budgets(text);
    const d = b!.data;
    expect(d.finishedGoods).toEqual({ ending: { rate: 2000 }, opening: 200, cost: 700_000 });
    expect(d.materials.map((x) => [x.name, x.unitWord, x.perUnit, x.price, x.ending, x.opening, x.closing])).toEqual([
      ["Steel", "lb", fraction(4), fraction(250), { rate: 1000 }, fraction(440), fraction(460)],
      ["Laces", "", fraction(2), fraction(5, 4), { quantities: [fraction(30), fraction(40)] }, fraction(25), undefined],
    ]);
    expect(d.labor).toEqual({ hours: fraction(1, 2), rate: fraction(2400) });
    expect(d.overhead).toEqual({ rate: fraction(600), per: "labor-hour", fixed: [1_500_000, 1_600_000], depreciation: [400_000] });
    expect(d.selling).toEqual({ ofSales: 500, fixed: [1_200_000], depreciation: [100_000] });
    expect([d.collections, d.purchasesPaid, d.tax]).toEqual([[6000, 3800], [5000, 5000], 250_000]);
    expect(d.opening).toEqual({ cash: 2_000_000, receivables: 3_000_000, payables: 600_000, equipment: 15_000_000, loan: 500_000, taxPayable: 120_000 });
    expect([d.minimumCash, d.borrow, d.capex, d.dividends, d.taxPayments]).toEqual([1_500_000, { rate: 120_000, multiple: 100_000 }, [0, 7_000_000, 0, 0], [0, 0, 0, 1_000_000], [0, 0, 0, 500_000]]);
    expect(text.slice(d.sources["sales.2"]!.from, d.sources["sales.2"]!.to)).toBe("140");
    expect(text.slice(d.sources.next!.from, d.sources.next!.to)).toBe("100");
    expect(text.slice(d.sources["minimum-cash"]!.from, d.sources["minimum-cash"]!.to)).toBe("15,000");
  });

  it("defaults what a budget leaves out", () => {
    const [b] = budgets(budget());
    expect(b!.data).toMatchObject({ finishedGoods: { opening: 0 }, materials: [], capex: [], dividends: [], taxPayments: [], tax: 0 });
    expect(b!.data.opening).toEqual({ cash: 0, receivables: 0, payables: 0, equipment: 0, loan: 0, taxPayable: 0 });
  });

  const errors: [string, string[], [string, string, string]][] = [
    ["a missing price line", ['budget "Test" 2027 by quarter', "  sales 100"], ["unreadable-line", "This budget needs a price line", 'budget "Test" 2027 by quarter']],
    ["an unknown line", [budget("forecast 12")], ["unreadable-line", expect.stringContaining("This line isn't part of a budget") as unknown as string, "forecast 12"]],
    ["a repeated line", [budget("tax 25%", "tax 30%")], ["unreadable-line", "The budget already has a tax line above", "tax 30%"]],
    ["too many figures", [budget("capex 1 2 3 4 5")], ["unreadable-line", "The budget has 4 quarters, so give at most 4 figures", "5"]],
    ["a fractional sale", [budget("sales 100.5")], ["invalid-amount", '"100.5" must be a whole number', "100.5"]],
    ["a negative amount", [budget("dividends -5")], ["invalid-amount", '"-5" can\'t be negative here', "-5"]],
    ["a tax rate of 100%", [budget("tax 100%")], ["invalid-amount", "A tax rate must be below 100%", "100%"]],
    [
      "an ending share without the words after it",
      [budget("finished-goods ending 20% opening 10")],
      ["unreadable-line", "Write it as: finished-goods ending 20% of next sales opening 200, or ending with units for each quarter", "finished-goods ending 20% opening 10"],
    ],
    [
      "a material's share of next needs without a closing quantity",
      [budget('material "Steel" 4 lb per unit at 2.50 ending 10% of next needs')],
      ["unreadable-line", "The last quarter's ending needs a closing quantity, since there's no later quarter to take a share of, such as closing 460", 'material "Steel" 4 lb per unit at 2.50 ending 10% of next needs'],
    ],
    [
      "an ending share of next sales with no next sales or closing",
      [budget("sales 100 120", "finished-goods ending 20% of next sales")],
      ["unreadable-line", "The last quarter's ending finished goods need next sales (such as sales ... next 1,100) or a closing quantity", "finished-goods ending 20% of next sales"],
    ],
    [
      "overhead per labor-hour with no labor line",
      [budget("overhead 6 per labor-hour fixed 1,000")],
      ["unreadable-line", "Overhead per labor-hour needs a labor line, such as labor 0.5 hours per unit at 24", "overhead 6 per labor-hour fixed 1,000"],
    ],
    [
      "depreciation above the fixed amount",
      [budget("selling 1 per unit fixed 500 depreciation 600")],
      ["unreadable-line", "Depreciation is part of the fixed amount, so it can't be more than the fixed amount in any quarter", "selling 1 per unit fixed 500 depreciation 600"],
    ],
    [
      "an opening loan with no borrow line",
      [budget("opening cash 1,000 loan 5,000")],
      ["unreadable-line", "An opening loan needs a borrow line, which gives its rate, such as borrow 12% multiple 1,000", "opening cash 1,000 loan 5,000"],
    ],
    ["a zero multiple", [budget("borrow 12% multiple 0")], ["invalid-amount", "The multiple must be more than zero", "0"]],
    [
      "a material named twice",
      [budget('material "Steel" 1 per unit at 1', 'material "steel" 2 per unit at 1')],
      ["unreadable-line", 'The budget already has a material named "steel"', '"steel"'],
    ],
  ];
  for (const [what, lines, expected] of errors) {
    it(`flags ${what}`, () => {
      const text = lines.join("\n");
      expect(problems(text)).toEqual([expected]);
      expect(budgets(text)).toEqual([]);
    });
  }
});

describe("edge cases", () => {
  it("refuses a line of credit rate a period can't carry", () => {
    for (const rate of ["400%", "500%"]) {
      expect(problems(budget(`borrow ${rate} multiple 1,000`))).toEqual([
        ["invalid-amount", "A line of credit's rate must be below 400% a year in a budget by quarter, so that a quarter's interest is less than what is borrowed", rate],
      ]);
    }
    expect(problems(['budget "Test" 2027 by month', "  sales 1", "  price 1", "  borrow 1200% multiple 1,000"].join("\n"))[0]!.slice(0, 2)).toEqual([
      "invalid-amount",
      "A line of credit's rate must be below 1200% a year in a budget by month, so that a month's interest is less than what is borrowed",
    ]);
    expect(problems(budget("borrow 399.99% multiple 1,000"))).toEqual([]);
  });

  it("warns that cash ends below zero when a borrow line has no minimum to draw it", () => {
    expect(findings(budget("capex 0 200,000 0", "borrow 12% multiple 1,000"))).toEqual([
      [
        "budget-below-minimum",
        "warning",
        "Cash ends Q2 at (197,800), Q3 at (196,400) and Q4 at (194,800), below zero. Add a minimum-cash line, such as minimum-cash 15,000, so the line of credit is drawn to keep it.",
        'budget "Test" 2027 by quarter',
      ],
    ]);
  });

  it("finds the largest repayment in multiples without counting down one multiple at a time", () => {
    // A $400 million balance repaid in $1 multiples from $300 million of room: counting down would take nearly nine million steps.
    const credit = lineOfCredit({ rate: toRate(120_000), multiple: 100, periods: 4, minimum: 0, convention: "with-repayment", repayInMultiples: true, unit: "dollar", opening: 40_000_000_000 });
    // 29,126,213,600 cents costs 873,786,408 of interest, 873,786,400 to the dollar: 30,000,000,000 in all, exactly the room; a dollar more doesn't fit.
    expect(credit.step(0, 30_000_000_000)).toEqual({ borrowing: 0, repayment: 29_126_213_600, interest: 873_786_400 });
  });
});

describe("the line of credit", () => {
  const terms = (over: Partial<CreditTerms> = {}): CreditTerms => ({
    rate: toRate(120_000),
    multiple: 100_000,
    periods: 4,
    minimum: 1_500_000,
    convention: "each-period",
    repayInMultiples: true,
    unit: "dollar",
    opening: 0,
    ...over,
  });

  it("borrows the smallest multiple that covers the minimum and the period's interest on it", () => {
    const credit = lineOfCredit(terms());
    // 8,180 short of 15,000: 7,000 leaves 14,970 after 210 of interest, so 8,000.
    expect(credit.step(0, 818_000)).toEqual({ borrowing: 800_000, repayment: 0, interest: 24_000 });
    expect(credit.balance()).toBe(800_000);
  });

  it("repays in multiples, or any amount with repayInMultiples off, and always the whole balance when it fits", () => {
    const a = lineOfCredit(terms({ opening: 800_000 }));
    // 15,240 + 2,500: interest 240, room 2,500, so 2,000 in multiples.
    expect(a.step(0, 1_774_000)).toEqual({ borrowing: 0, repayment: 200_000, interest: 24_000 });
    const b = lineOfCredit(terms({ opening: 800_000, repayInMultiples: false }));
    expect(b.step(0, 1_774_000)).toEqual({ borrowing: 0, repayment: 250_000, interest: 24_000 });
    const c = lineOfCredit(terms({ opening: 250_000 }));
    expect(c.step(0, 5_000_000)).toEqual({ borrowing: 0, repayment: 250_000, interest: 7_500 });
    expect(c.balance()).toBe(0);
  });

  it("charges interest on an opening loan with no minimum, and plans nothing else", () => {
    const credit = lineOfCredit(terms({ opening: 1_000_000, minimum: undefined }));
    expect(credit.step(0, -500_000)).toEqual({ borrowing: 0, repayment: 0, interest: 30_000 });
  });

  it("with repayment: charges interest from the start of the borrowing period to the end of the repayment period, oldest first", () => {
    const credit = lineOfCredit(terms({ convention: "with-repayment" }));
    expect(credit.step(0, 1_000_000)).toEqual({ borrowing: 500_000, repayment: 0, interest: 0 });
    expect(credit.step(1, 1_400_000)).toEqual({ borrowing: 100_000, repayment: 0, interest: 0 });
    // Room of 5,450: 5,000 from Q1 costs 450 over three quarters, which fits exactly; all 6,000 would cost 6,510.
    expect(credit.step(2, 2_045_000)).toEqual({ borrowing: 0, repayment: 500_000, interest: 45_000 });
    // 1,000 from Q2 accrues 90 over Q2 to Q4.
    expect(credit.accrued()).toBe(9_000);
    expect(credit.balance()).toBe(100_000);
  });

  it("with repayment and any amount: finds the largest repayment whose interest fits", () => {
    const credit = lineOfCredit(terms({ convention: "with-repayment", repayInMultiples: false, opening: 1_000_000 }));
    // Room 1,000 at the end of Q1: R + 3% of R fits for R up to 970 (970 + 29 = 999; 971 + 29 = 1,000; 972 + 29 = 1,001).
    expect(credit.step(0, 1_600_000)).toEqual({ borrowing: 0, repayment: 97_100, interest: 2_900 });
  });
});

describe("the budget checks", () => {
  it("flags collection and payment rates that don't add up to 100%", () => {
    expect(findings(budget("collections 60% 38%", "purchases-paid 50% 60%"))).toEqual([
      ["budget-collections-total", "warning", "Collections add up to 98%, not 100%, so 2% of each quarter's sales is never collected and stays in receivables", "collections 60% 38%"],
      ["budget-payments-total", "warning", "Purchases paid add up to 110%, not 100%", "purchases-paid 50% 60%"],
    ]);
  });

  it("flags negative production and negative purchases", () => {
    expect(findings(budget("finished-goods ending 0 opening 300", 'material "Pine" 2 board-ft per unit at 3 opening 500'))).toEqual([
      ["budget-negative-production", "warning", "Production comes out negative in Q1 (-200), since opening finished goods exceed what sales and the ending target need", "finished-goods ending 0 opening 300"],
      ["budget-negative-production", "warning", "Purchases of Pine come out negative in Q1 (-900), since opening inventory exceeds what production and the ending target need", 'material "Pine" 2 board-ft per unit at 3 opening 500'],
    ]);
  });

  it("flags cash below the minimum with no line of credit, and below zero with no minimum", () => {
    // A short capex list repeats its last figure: 2,000 in each of Q2 to Q4.
    expect(findings(budget("opening cash 500", "minimum-cash 1,000", "capex 0 2,000"))).toEqual([
      ["budget-below-minimum", "warning", "Cash ends Q2 at 700, Q3 at 100 and Q4 at (300), below the minimum of 1,000. Add a borrow line, such as borrow 12% multiple 1,000, to plan a line of credit.", "minimum-cash 1,000"],
    ]);
    expect(findings(budget("capex 0 2,000"))).toEqual([
      ["budget-below-minimum", "warning", "Cash ends Q3 at (400) and Q4 at (800), below zero. Add minimum-cash and borrow lines to plan a line of credit.", 'budget "Test" 2027 by quarter'],
    ]);
  });

  it("hints that the line of credit is still owed at year end", () => {
    // Borrows 5,200 in Q1, then repays 1,000, 1,300 and 1,500 from what is above the minimum.
    expect(findings(budget("minimum-cash 1,000", "borrow 12% multiple 100", "capex 5,000 0"))).toEqual([
      ["budget-loan-outstanding", "hint", "The line of credit still has 1,400 outstanding at the end of 2027", "borrow 12% multiple 100"],
    ]);
  });
});
