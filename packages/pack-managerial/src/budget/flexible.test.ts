import { defaultSettings, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fraction } from "../exact.js";
import { managerialPack } from "../index.js";
import { flexibleBudget, operatingIncomeAt } from "./flexible.js";
import type { FlexibleInputs } from "./flexible-read.js";
import { budgetSettings } from "./settings.js";
import { flexibleBudgetForShow } from "./show.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const read = (text: string) => parse(text, defaultSettings(), { today: new Date(2027, 0, 1) });
const flexibles = (text: string) => read(text).models.filter((m): m is Model<FlexibleInputs> => m.kind === "flexible-budget");
const problems = (text: string) => read(text).diagnostics.map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)]);
const block = (...lines: string[]) => ['flexible-budget "Line"', ...lines.map((l) => `  ${l}`)].join("\n") + "\n";

describe("reading a flexible budget", () => {
  it("reads levels, revenue, costs, and the planned and actual lines", () => {
    const [f] = flexibles(block("levels 900 1,000", "revenue 70 per unit", 'cost "Materials" 18 per unit', 'cost "Utilities" 0.10 per unit fixed 1,200', 'cost "Rent" fixed 6,000', "planned 1,000", "actual 1,040 revenue 72,488", 'actual "Materials" 18,900', 'actual "rent" 6,100'));
    expect(f!.data).toMatchObject({
      levels: [900, 1000],
      price: fraction(7000),
      costs: [
        { name: "Materials", perUnit: fraction(1800), actual: 1_890_000 },
        { name: "Utilities", perUnit: fraction(10), fixed: 120_000 },
        { name: "Rent", fixed: 600_000, actual: 610_000 },
      ],
      planned: 1000,
      actual: { units: 1040, revenue: 7_248_800 },
    });
  });

  it("starts a block only before a quoted name, so a posting at the first column stays a posting", () => {
    const r = read('account "Flexible-Budget Reserve" asset\n\nJan 2 Set aside\nFlexible-Budget Reserve 500\n    Cash 500\n');
    expect(r.models).toEqual([]);
    expect(r.diagnostics).toEqual([]);
  });

  const errors: [string, string, [string, string, string]][] = [
    ["no revenue line", block("levels 100", 'cost "Rent" fixed 10'), ["unreadable-line", "A flexible budget needs a revenue line, such as revenue 70 per unit", 'flexible-budget "Line"']],
    ["no levels and no report", block("revenue 5 per unit"), ["unreadable-line", "A flexible budget needs a levels line, or planned and actual lines for a performance report", 'flexible-budget "Line"']],
    ["too many levels", block("levels 1 2 3 4 5 6 7", "revenue 5 per unit"), ["unreadable-line", "A flexible budget shows at most 6 activity levels", "7"]],
    ["a planned line with no actual line", block("levels 100", "revenue 5 per unit", "planned 100"), ["unreadable-line", "A performance report needs both a planned line and an actual line, such as planned 10,000 and actual 10,400 revenue 724,880", "planned 100"]],
    ["an actual for a cost it doesn't have", block("levels 100", "revenue 5 per unit", 'actual "Rent" 50'), ["unreadable-line", "\"Rent\" isn't one of this flexible budget's costs. An actual line names a cost line, such as actual \"Direct materials\" 189,000.", '"Rent"']],
    ["a cost with neither part", block("levels 1", "revenue 5 per unit", 'cost "Power"'), ["unreadable-line", 'Write it as: cost "Direct materials" 18 per unit, cost "Rent" fixed 6,000, or cost "Utilities" 0.10 per unit fixed 1,200', 'cost "Power"']],
  ];
  for (const [what, text, expected] of errors) {
    it(`flags ${what}`, () => {
      expect(problems(text)).toEqual([expected]);
      expect(flexibles(text)).toEqual([]);
    });
  }
});

describe("working a flexible budget out", () => {
  const work = (text: string) => {
    const r = read(text);
    expect(r.diagnostics).toEqual([]);
    const model = r.models[0] as Model<FlexibleInputs>;
    return flexibleBudget(model.data, budgetSettings(r.resolved), model.name);
  };

  it("splits a mixed cost between the variable and fixed costs, and gives the chart operating income at any activity", () => {
    const f = work(block("levels 1,000", "revenue 5 per unit", 'cost "Power" 0.10 per unit fixed 100'));
    expect(f.rows.map((r) => [r.id, r.label])).toEqual([
      ["revenue", "Revenue"],
      ["variable.0", "Power"],
      ["variableTotal", "Total variable costs"],
      ["contributionMargin", "Contribution margin"],
      ["fixed.0", "Power"],
      ["fixedTotal", "Total fixed costs"],
      ["operatingIncome", "Operating income"],
    ]);
    expect(f.levels[0]!.figures).toEqual({ revenue: 500_000, "variable.0": 10_000, variableTotal: 10_000, contributionMargin: 490_000, "fixed.0": 10_000, fixedTotal: 10_000, operatingIncome: 480_000 });
    expect(operatingIncomeAt(f, 2000)).toEqual(fraction(970_000));
  });

  it("foots a column whose lines round past its contribution margin", () => {
    // Three costs of 0.005 a unit at 100 units: 0.50 each, 1 each when rounded on its own, 3 in all. The
    // contribution margin, 98.50, rounds to 99, so two costs give back their dollar, the earlier first.
    const f = work("set budget.decimals 0\n" + block("levels 100", "revenue 1 per unit", 'cost "A" 0.005 per unit', 'cost "B" 0.005 per unit', 'cost "C" 0.005 per unit'));
    const c = f.levels[0]!.figures;
    expect([c.revenue, c["variable.0"], c["variable.1"], c["variable.2"], c.contributionMargin]).toEqual([10_000, 0, 0, 100, 9_900]);
  });

  it("leaves a report's actual totals blank when a cost has no actual", () => {
    const f = work(block("revenue 10 per unit", 'cost "A" 2 per unit', 'cost "B" 1 per unit', "planned 100", "actual 120 revenue 1,150", 'actual "A" 250'));
    expect(f.report!.actual.figures).toMatchObject({ revenue: 115_000, "cost.0": 25_000, "cost.1": undefined, totalCosts: undefined, operatingIncome: undefined });
    expect(f.report!.spending["cost.1"]).toBeUndefined();
    expect(f.report!.spending["cost.0"]).toEqual({ amount: 1_000, label: "U" });
    expect(f.report!.activity.revenue).toEqual({ amount: 20_000, label: "F" });
  });
});

describe("the auditor's findings", () => {
  const work = (text: string) => {
    const r = read(text);
    expect(r.diagnostics).toEqual([]);
    const model = r.models[0] as Model<FlexibleInputs>;
    return flexibleBudget(model.data, budgetSettings(r.resolved), model.name);
  };

  it("never moves a written fixed cost to make a column foot (C1)", () => {
    const f = work(block("levels 9,000 9,001", "revenue 70 per unit", 'cost "Materials" 37.50 per unit', 'cost "Rent" fixed 300,000', 'cost "Lease" fixed 80'));
    for (const c of f.levels) {
      expect([c.figures["fixed.1"], c.figures["fixed.2"]]).toEqual([30_000_000, 8_000]);
      expect(c.figures.revenue! - c.figures.variableTotal!).toBe(c.figures.contributionMargin);
      expect(c.figures.contributionMargin! - c.figures.fixedTotal!).toBe(c.figures.operatingIncome);
    }
    // At 9,001 units operating income is exactly (7,547.50), rounded once to (7,548); the margin is that plus the fixed costs.
    expect(f.levels[1]!.figures).toMatchObject({ revenue: 63_007_000, "variable.0": 33_753_800, contributionMargin: 29_253_200, operatingIncome: -754_800 });
  });

  it("keeps a mixed cost on one row of the performance report, so it can take an actual (M5)", () => {
    const f = work(block("levels 100", "revenue 5 per unit", 'cost "Power" 0.10 per unit fixed 100', "planned 100", "actual 110 revenue 560", 'actual "Power" 112'));
    // The levels still split it between the variable and the fixed costs.
    expect(f.rows.map((r) => r.id)).toContain("fixed.0");
    const rep = f.report!;
    expect(rep.rows.map((r) => [r.id, r.label])).toEqual([
      ["revenue", "Revenue"],
      ["cost.0", "Power"],
      ["totalCosts", "Total costs"],
      ["operatingIncome", "Operating income"],
    ]);
    expect([rep.planning.figures["cost.0"], rep.flexible.figures["cost.0"], rep.actual.figures["cost.0"]]).toEqual([11_000, 11_100, 11_200]);
    expect(rep.spending["cost.0"]).toEqual({ amount: 100, label: "U" });
    expect(rep.actual.figures.operatingIncome).toBe(56_000 - 11_200);
  });
});

describe("show flexible-budget", () => {
  it("draws the block its option names, or else the nearest above", () => {
    const text = `${block("levels 1", "revenue 1 per unit")}\nflexible-budget "Second"\n  levels 2\n  revenue 2 per unit\nshow flexible-budget\nshow flexible-budget: line\n`;
    const r = read(text);
    expect(r.shows.map((s) => flexibleBudgetForShow(r.models, s)?.name)).toEqual(["Second", "Line"]);
  });
});
