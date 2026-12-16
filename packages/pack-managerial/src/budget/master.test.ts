import { defaultSettings, diagnoseModels, parse, registerPack, setSetting, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { managerialPack } from "../index.js";
import { formatUnitAmount } from "../quantity.js";
import { budgetLines, masterBudget, shownLine } from "./master.js";
import type { MasterBudget } from "./master.js";
import type { BudgetInputs } from "./read.js";
import { budgetSettings } from "./settings.js";

// Registered as the file loads, since the describe blocks work the budgets out as they are collected.
registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

/** Case 1: Hilltop Trainers 2027, by quarter. */
const HILLTOP = [
  'budget "Hilltop Trainers 2027" 2027 by quarter',
  "  sales 1,000 1,200 1,800 1,400 next 1,100",
  "  price 80",
  "  finished-goods ending 20% of next sales opening 200",
  '  material "Steel" 4 lb per unit at 2.50 ending 10% of next needs opening 440 closing 460',
  "  labor 0.5 hours per unit at 24",
  "  overhead 6 per labor-hour fixed 15,000 depreciation 4,000",
  "  selling 3 per unit fixed 12,000 depreciation 1,000",
  "  collections 60% 40%",
  "  purchases-paid 50% 50%",
  "  opening cash 20,000 receivables 30,000 payables 6,000 equipment 150,000",
  "  minimum-cash 15,000",
  "  borrow 12% multiple 1,000",
  "  capex 0 70,000 0 0",
  "  dividends 0 0 0 10,000",
  "  tax 25%",
  "show budget",
].join("\n");

/** Reads a budget with extra `set` lines and works it out. */
function work(text: string, sets: Record<string, string | number | boolean> = {}): { budget: MasterBudget; model: Model<BudgetInputs> } {
  let settings = defaultSettings();
  for (const [k, v] of Object.entries(sets)) settings = setSetting(settings, k, v);
  const r = parse(text, settings);
  expect(r.diagnostics).toEqual([]);
  const model = r.models.find((m): m is Model<BudgetInputs> => m.kind === "budget")!;
  return { budget: masterBudget(model.data, budgetSettings(r.resolved), model.name), model };
}

const row = (b: MasterBudget, id: string) => shownLine(budgetLines(b).get(id)!, b.decimals);
const figure = (b: MasterBudget, id: string) => b.statements.figures[id];
const $ = (dollars: number) => Math.round(dollars * 100);

describe("the master budget: case 1, Hilltop Trainers 2027", () => {
  const { budget: b } = work(HILLTOP);

  it("works out the operating schedules", () => {
    expect(row(b, "sales.units")).toEqual(["1,000", "1,200", "1,800", "1,400", "5,400"]);
    expect(row(b, "sales.revenue")).toEqual(["80,000", "96,000", "144,000", "112,000", "432,000"]);
    expect(row(b, "production.ending")).toEqual(["240", "360", "280", "220", "220"]);
    expect(row(b, "production.units")).toEqual(["1,040", "1,320", "1,720", "1,340", "5,420"]);
    expect(row(b, "material.0.needs")).toEqual(["4,160", "5,280", "6,880", "5,360", "21,680"]);
    expect(row(b, "material.0.ending")).toEqual(["528", "688", "536", "460", "460"]);
    expect(row(b, "material.0.purchases")).toEqual(["4,248", "5,440", "6,728", "5,284", "21,700"]);
    expect(row(b, "material.0.cost")).toEqual(["10,620", "13,600", "16,820", "13,210", "54,250"]);
    expect(row(b, "payments.total")).toEqual(["11,310", "12,110", "15,210", "15,015", "53,645"]);
    expect(row(b, "labor.hours")).toEqual(["520", "660", "860", "670", "2,710"]);
    expect(row(b, "labor.cost")).toEqual(["12,480", "15,840", "20,640", "16,080", "65,040"]);
    expect(row(b, "overhead.total")).toEqual(["18,120", "18,960", "20,160", "19,020", "76,260"]);
    expect(row(b, "overhead.cash")).toEqual(["14,120", "14,960", "16,160", "15,020", "60,260"]);
    expect(row(b, "selling.total")).toEqual(["15,000", "15,600", "17,400", "16,200", "64,200"]);
    expect(row(b, "selling.cash")).toEqual(["14,000", "14,600", "16,400", "15,200", "60,200"]);
    expect(row(b, "collections.total")).toEqual(["78,000", "89,600", "124,800", "124,800", "417,200"]);
  });

  it("borrows 8,000 in Q2 and repays it in Q3, paying interest each quarter", () => {
    expect(row(b, "cash.opening")).toEqual(["20,000", "46,090", "15,940", "64,090", "20,000"]);
    expect(row(b, "cash.disbursements")).toEqual(["51,910", "127,510", "68,410", "71,315", "319,145"]);
    expect(row(b, "cash.excess")).toEqual(["46,090", "8,180", "72,330", "117,575", "118,055"]);
    expect(row(b, "cash.borrowing")).toEqual(["0", "8,000", "0", "0", "8,000"]);
    expect(row(b, "cash.interest")).toEqual(["0", "240", "240", "0", "480"]);
    expect(row(b, "cash.repayment")).toEqual(["0", "0", "8,000", "0", "8,000"]);
    expect(row(b, "cash.ending")).toEqual(["46,090", "15,940", "64,090", "117,575", "117,575"]);
  });

  it("costs a unit at 36.07, footed to its parts", () => {
    const shown = b.unitCost.shown;
    expect([shown.materials, shown.labor, shown.overhead, shown.total].map((c) => formatUnitAmount({ num: BigInt(c), den: 1n }))).toEqual(["10.00", "12.00", "14.07", "36.07"]);
  });

  it("budgets net income of 129,406 and a balance sheet that balances at 371,460", () => {
    expect([figure(b, "sales"), figure(b, "cogs.opening"), figure(b, "cogs.manufactured"), figure(b, "cogs.closing"), figure(b, "cogs")]).toEqual(
      [432_000, 7_214, 195_500, 7_935, 194_779].map($),
    );
    expect([figure(b, "grossMargin"), figure(b, "selling"), figure(b, "operatingIncome"), figure(b, "interest"), figure(b, "incomeBeforeTax"), figure(b, "tax"), figure(b, "netIncome")]).toEqual(
      [237_221, 64_200, 173_021, 480, 172_541, 43_135, 129_406].map($),
    );
    expect([figure(b, "cash"), figure(b, "receivables"), figure(b, "rawMaterials"), figure(b, "finishedGoods"), figure(b, "equipment"), figure(b, "totalAssets")]).toEqual(
      [117_575, 44_800, 1_150, 7_935, 200_000, 371_460].map($),
    );
    expect([figure(b, "payables"), figure(b, "lineOfCredit"), figure(b, "taxPayable"), figure(b, "equity.opening"), figure(b, "equity"), figure(b, "totalLiabilitiesAndEquity")]).toEqual(
      [6_605, 0, 43_135, 202_314, 321_720, 371_460].map($),
    );
    expect(b.statements.balanced).toBe(true);
  });

  it("keeps cents with budget.decimals 2, and still balances", () => {
    const { budget: c } = work(HILLTOP, { "budget.decimals": 2 });
    expect([figure(c, "cogs.opening"), figure(c, "cogs.closing"), figure(c, "cogs"), figure(c, "tax"), figure(c, "netIncome"), figure(c, "equity"), figure(c, "totalAssets")]).toEqual([
      721_402, 793_542, 19_477_860, 4_313_535, 12_940_605, 32_172_007, 37_146_042,
    ]);
    expect(c.statements.balanced).toBe(true);
  });

  it("has no findings", () => {
    const r = parse(HILLTOP);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
  });
});

describe("the master budget: case 2, variable costing", () => {
  const { budget: b } = work(HILLTOP, { "budget.costing": "variable" });

  it("budgets a contribution margin of 280,800 and net income of 129,240", () => {
    expect(b.variableUnitCost.shown.total).toBe(2_500);
    expect(["sales", "cogs", "variableSelling", "contributionMargin", "fixedOverhead", "fixedSelling", "operatingIncome", "interest", "tax", "netIncome"].map((id) => figure(b, id))).toEqual(
      [432_000, 135_000, 16_200, 280_800, 60_000, 48_000, 172_800, 480, 43_080, 129_240].map($),
    );
  });

  it("carries finished goods at variable cost, and balances at 369,025", () => {
    expect(["cogs.opening", "finishedGoods", "equity.opening", "totalAssets", "totalLiabilities", "equity"].map((id) => figure(b, id))).toEqual(
      [5_000, 5_500, 200_100, 369_025, 49_685, 319_340].map($),
    );
    expect(b.statements.balanced).toBe(true);
  });
});

describe("the master budget: case 3, interest paid with each repayment", () => {
  const { budget: b } = work(HILLTOP, { "budget.interest": "with-repayment" });

  it("borrows 7,000 in Q2 and repays it with 420 of interest in Q3", () => {
    expect(row(b, "cash.borrowing")).toEqual(["0", "7,000", "0", "0", "7,000"]);
    expect(row(b, "cash.repayment")).toEqual(["0", "0", "7,000", "0", "7,000"]);
    expect(row(b, "cash.interest")).toEqual(["0", "0", "420", "0", "420"]);
    expect(row(b, "cash.ending")).toEqual(["46,090", "15,180", "64,150", "117,635", "117,635"]);
  });

  it("budgets net income of 129,451 and balances at 371,520", () => {
    expect(["interest", "tax", "netIncome", "totalAssets", "totalLiabilities", "equity", "interestPayable"].map((id) => figure(b, id))).toEqual(
      [420, 43_150, 129_451, 371_520, 49_755, 321_765, 0].map($),
    );
  });
});

describe("edge cases", () => {
  it("collects each period's sales to the dollar, the last instalment taking what is left", () => {
    const { budget: b } = work(['budget "Even" 2027 by quarter', "  sales 1,001 1,000 1,000 1,000", "  price 1", "  collections 50% 50%"].join("\n"));
    expect(row(b, "collections.from.0")).toEqual(["501", "500", "0", "0", "1,001"]);
    expect(row(b, "collections.from.3")).toEqual(["0", "0", "0", "500", "500"]);
    expect(row(b, "collections.total")).toEqual(["501", "1,000", "1,000", "1,000", "3,501"]);
    expect(b.statements.figures.receivables).toBe(50_000);
  });
});

describe("income tax on a loss", () => {
  // Fixed selling costs of 30,000 a quarter and no manufacturing costs, so each quarter's operating income is its sales less 30,000.
  const lossy = (sales: string) =>
    work([`budget "Seasonal" 2027 by quarter`, `  sales ${sales}`, "  price 80", "  selling 0 per unit fixed 30,000", "  opening cash 200,000", "  tax 25%"].join("\n")).budget;

  it("taxes the year's income once, so a quarter's loss reduces what later quarters' profits are taxed on", () => {
    // Q1: 100 x 80 - 30,000 = -22,000; Q2 to Q4: 1,000 x 80 - 30,000 = 50,000 each. Year: 128,000 before tax.
    const b = lossy("100 1,000 1,000 1,000");
    expect(figure(b, "incomeBeforeTax")).toBe($(128_000));
    // 25% of 128,000; taxing Q2 to Q4 alone, without Q1's loss, would give 37,500.
    expect(figure(b, "tax")).toBe($(32_000));
    expect(figure(b, "netIncome")).toBe($(96_000));
    expect(figure(b, "taxPayable")).toBe($(32_000));
  });

  it("gives a loss for the year no tax benefit: no tax and nothing receivable", () => {
    // Four quarters of 100 units: 4 x (8,000 - 30,000) = -88,000.
    const b = lossy("100");
    expect(figure(b, "incomeBeforeTax")).toBe($(-88_000));
    expect(figure(b, "tax")).toBe(0);
    expect(figure(b, "netIncome")).toBe($(-88_000));
    expect(figure(b, "taxPayable")).toBe(0);
  });
});
