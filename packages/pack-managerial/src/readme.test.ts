import { readFileSync } from "node:fs";
import { diagnose, diagnoseModels, formatCents, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { div, fraction, mul, roundHalfUp, sub } from "./exact.js";
import type { Fraction } from "./exact.js";
import { budgetSettings, cvpFigures, flexibleBudget, formatUnits, formatVariance, jobAt, jobCosts, jobSetOf, managerialPack, masterBudget, variances, varianceSettings } from "./index.js";
import { budgetLines } from "./budget/master.js";
import { formatRate } from "./job/rate.js";
import type { BudgetInputs, CvpInputs, FlexibleInputs, MasterBudget, StandardCostInputs } from "./index.js";
import { managerialVisuals } from "./react/index.js";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
const examples = [...readme.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);

/** En dash and em dash, built from char codes so this file contains neither. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

const read = (text = examples[0]!) => {
  const r = parse(text);
  const block = <T>(kind: string) => r.models.find((m) => m.kind === kind) as Model<T>;
  return { ...r, block };
};

/** A master budget line's figure for the year. */
const yearOf = (budget: MasterBudget, id: string) => {
  const line = budgetLines(budget).get(id)!;
  return "year" in line ? line.year : undefined;
};

/** Whole dollars as the README's prose writes them, with a dollar sign. */
const dollars = (cents: number) => `$${formatCents(cents, 0)}`;

/** The package README's example, checked against what the pack makes of it, figure by figure. */
describe("README.md", () => {
  it("has the one example these tests expect", () => {
    expect(examples).toHaveLength(1);
  });

  it("reads the example with no findings at all", () => {
    const r = read();
    expect(r.diagnostics).toEqual([]);
    expect(diagnose(r.book, r.resolved)).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    expect(r.shows.map((s) => s.visual)).toEqual(["cvp", "budget", "flexible-budget", "job-costs", "variances"]);
    expect(readme).toContain("diagnostics; // []");
    expect(readme).toContain("diagnoseModels(models, book, resolved); // []");
  });

  it("gives the cost-volume-profit figures the README quotes", () => {
    const { block, resolved } = read();
    const cvp = cvpFigures(block<CvpInputs>("cvp").data, resolved);
    expect(cvp.products[0]!.margin).toEqual(fraction(10_000));
    expect(cvp.fixedCosts).toBe(30_000_000);
    expect(formatUnits(cvp.breakEven!.units)).toBe("3,000");
    expect(cvp.breakEven!.sales).toBe(75_000_000);
    expect(cvp.target!.beforeTaxShown).toBe(12_000_000);
    expect(formatUnits(cvp.target!.units)).toBe("4,200");
    expect(cvp.level!.statement.income).toBe(10_000_000);
    expect(cvp.marginOfSafety!.dollars).toBe(25_000_000);
    expect(readme).toContain('formatUnits(cvp.breakEven!.units); // "3,000" chairs');
    expect(readme).toContain("cvp.breakEven!.sales; // 75000000, in cents: $750,000.00");
    expect(readme).toContain('formatUnits(cvp.target!.units); // "4,200": 90,000 after a 25% tax is 120,000 before it');
    expect(readme).toContain("cvp.level!.statement.income; // 10000000, operating income at 4,000 chairs");
    expect(readme).toContain("cvp.marginOfSafety!.dollars; // 25000000");
    expect(readme).toContain("Each chair contributes $100.00, so $300,000 of fixed costs breaks even at 3,000 chairs.");
  });

  it("gives the master budget figures the README quotes", () => {
    const { block, resolved } = read();
    const inputs = block<BudgetInputs>("budget").data;
    const budget = masterBudget(inputs, budgetSettings(resolved));
    const line = (id: string) => budgetLines(budget).get(id)!.values as number[];
    expect(budget.endingCash).toEqual([6_886_600, 3_403_700, 3_402_200, 4_374_100]);
    expect(budget.statements.figures.operatingIncome).toBe(10_053_900);
    expect(budget.statements.figures.netIncome).toBe(7_156_000);
    expect(budget.statements.balanced).toBe(true);
    expect(budget.minimumCash).toBe(3_000_000);
    expect(budget.loanOutstanding).toBe(0);
    expect(line("cash.capex")).toEqual([0, 15_000_000, 0, 0]);
    expect(line("cash.excess")[1]).toBeLessThan(3_000_000);
    expect(line("cash.borrowing")).toEqual([0, 8_500_000, 0, 0]);
    expect(line("cash.repayment")).toEqual([0, 0, 5_000_000, 3_500_000]);
    expect(yearOf(budget, "cash.interest")).toBe(512_500);
    expect(readme).toContain("budget.endingCash; // [6886600, 3403700, 3402200, 4374100], one for each quarter");
    expect(readme).toContain("budget.statements.figures.operatingIncome; // 10053900");
    expect(readme).toContain("budget.statements.figures.netIncome; // 7156000");
    expect(readme).toContain(
      `so the budget borrows ${dollars(8_500_000)} at the start of that quarter and repays it by the end of the year, ${dollars(5_000_000)} in the third quarter and ${dollars(3_500_000)} in the fourth, with ${dollars(512_500)} of interest.`,
    );
    expect(readme).toContain(`would take cash below the ${dollars(3_000_000)} minimum`);

    // Absorption against variable costing: the cvp block's operating income at the same sales.
    const cvp = cvpFigures(block<CvpInputs>("cvp").data, resolved);
    expect(budget.statements.figures.operatingIncome! - cvp.level!.statement.income).toBe(53_900);
    // Finished goods at the start of the year and at its end, in units.
    const units = (id: string, period: number) => (budgetLines(budget).get(id)!.values as Fraction[])[period]!;
    expect(sub(units("production.ending", 3), units("production.opening", 0))).toEqual(fraction(10));
    // Fixed overhead per unit at the year's rate: 216,000 over 10,025 labour hours, 2.5 hours a unit.
    const hours = yearOf(budget, "labor.hours") as Fraction;
    expect(hours).toEqual(fraction(10_025));
    const carried = mul(fraction(10), mul(fraction(5, 2), div(fraction(21_600_000), hours)));
    expect(roundHalfUp(carried)).toBe(53_865);
    expect(readme).toContain(
      "Its operating income of $100,539 is $539 more than the cvp block's $100,000 at the same 4,000 chairs: under absorption costing, the 10 more chairs in finished goods at the end of the year than at the start carry $538.65 of fixed overhead forward, and with `set budget.costing variable` the two agree.",
    );
    const variable = read(`set budget.costing variable\n\n${examples[0]!}`);
    expect(variable.diagnostics).toEqual([]);
    expect(masterBudget(variable.block<BudgetInputs>("budget").data, budgetSettings(variable.resolved)).statements.figures.operatingIncome).toBe(10_000_000);
  });

  it("gives the flexible budget figures the README quotes", () => {
    const { block, resolved } = read();
    const flexible = flexibleBudget(block<FlexibleInputs>("flexible-budget").data, budgetSettings(resolved));
    const report = flexible.report!;
    expect([report.planning.units, report.flexible.units]).toEqual([360, 380]);
    expect(report.flexible.figures.operatingIncome).toBe(1_300_000);
    expect(report.actual.figures.operatingIncome).toBe(970_800);
    expect(report.activity.operatingIncome).toEqual({ amount: 200_000, label: "F" });
    expect(report.spending.operatingIncome).toEqual({ amount: 329_200, label: "U" });
    expect(report.spending.revenue).toEqual({ amount: 95_000, label: "U" });
    expect(report.spending["cost.0"]!.label).toBe("U");
    expect(report.spending["cost.1"]!.label).toBe("U");
    expect(flexible.perUnit.contribution).toEqual(fraction(10_000));
    expect(readme).toContain("flexible.report!.flexible.figures.operatingIncome; // 1300000 at the 380 chairs sold");
    expect(readme).toContain('flexible.report!.activity.operatingIncome; // { amount: 200000, label: "F" }');
    expect(readme).toContain('flexible.report!.spending.operatingIncome; // { amount: 329200, label: "U" }');
    expect(readme).toContain(
      "In March the line sold 20 more chairs than planned, worth $2,000 F of operating income at $100.00 a chair, but sold at less than list price and spent more than the flexible budget allows, so operating income came in $3,292 U against it.",
    );
  });

  it("gives the job costing figures the README quotes", () => {
    const { book, models, resolved } = read();
    const { rate, jobs } = jobSetOf(models);
    const costs = jobCosts(
      jobs.map((j) => j.data),
      rate!.data,
      book,
      resolved,
    );
    expect(formatRate(rate!.data)).toBe("$40.00 per labor hour");
    expect(costs.atEnd.date).toBe("2027-03-31");
    expect(costs.atEnd.workInProcess).toBe(390_000);
    expect(costs.atEnd.inProcess).toEqual(["F-102"]);
    expect(costs.atEnd.costOfGoodsSold).toBe(880_000);
    expect(costs.atEnd.sold).toEqual(["F-101"]);
    expect(costs.applied).toBe(440_000);
    expect(costs.sheets.map((s) => [s.number, jobAt(s, "2027-03-31").cost, s.price])).toEqual([
      ["F-101", 880_000, 1_400_000],
      ["F-102", 390_000, undefined],
    ]);
    expect(book.entries).toEqual([]);
    expect(readme).toContain("costs.atEnd.workInProcess; // 390000: F-102");
    expect(readme).toContain("costs.atEnd.costOfGoodsSold; // 880000: F-101");
    expect(readme).toContain("costs.applied; // 440000: 110 hours at $40.00");
    expect(readme).toContain(
      "The custom shop's rate is $480,000 over 12,000 labour hours, $40.00 an hour. F-101 cost $8,800.00 and sold for $14,000.00, and F-102 is still in process at $3,900.00. This book has no entries, so the job checks have nothing to compare.",
    );
  });

  it("gives the standard cost figures the README quotes", () => {
    const { block, resolved } = read();
    const inputs = block<StandardCostInputs>("standard-cost").data;
    const standard = variances(inputs, varianceSettings(resolved));
    expect(standard.card.cents).toBe(17_900);
    expect(standard.standardCostOfOutput).toBe(6_802_000);
    const shown = standard.all.map((v) => formatVariance(v, "letters", 0));
    expect(shown).toEqual(["500 U", "270 U", "490 U", "600 U", "300 F", "300 U", "400 U", "1,000 F"]);
    expect(standard.all.map((v) => v.kind)).toEqual([
      "materials-price",
      "materials-quantity",
      "labor-rate",
      "labor-efficiency",
      "variable-overhead-spending",
      "variable-overhead-efficiency",
      "fixed-overhead-budget",
      "fixed-overhead-volume",
    ]);
    expect(formatVariance(standard.net, "letters", 0)).toBe("1,260 U");
    expect(standard.overhead!.fixed!.allowedBase).toEqual(fraction(950));
    expect(inputs.fixedOverhead!.denominator).toEqual(fraction(900));
    expect(sub(standard.overhead!.fixed!.allowedBase, inputs.fixedOverhead!.denominator)).toEqual(fraction(50));
    expect(readme).toContain("standard.card.cents; // 17900: $179.00 a chair");
    expect(readme).toContain("standard.standardCostOfOutput; // 6802000 for the 380 chairs made");
    expect(readme).toContain(`standard.all.map((v) => formatVariance(v, "letters", 0)); // ${JSON.stringify(shown).replace(/","/g, '", "')}`);
    expect(readme).toContain(
      "The eight variances come to $1,260 U. The volume variance is favourable because the 380 chairs were allowed 950 standard hours against a denominator of 900.",
    );
  });

  it("lists every setting a file can carry and every check, and only those", () => {
    const table = readme.slice(readme.indexOf("## Settings and checks"), readme.indexOf("## Visuals"));
    const rows = [...table.matchAll(/^\| (?:Cost-volume-profit|Budgets|Job costing|Standard costs) \| (.*) \| (.*) \|$/gm)];
    expect(rows).toHaveLength(4);
    const codes = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort();
    const settings = managerialPack.settings ?? [];
    const checks = managerialPack.checks ?? [];
    expect(settings.every((s) => s.scope === "file")).toBe(true);
    expect(rows.flatMap((r) => codes(r[1]!)).sort()).toEqual(settings.map((s) => s.key).sort());
    expect(rows.flatMap((r) => codes(r[2]!)).sort()).toEqual(checks.map((c) => c.code).sort());

    const by = (severity: string) => checks.filter((c) => c.severity === severity).map((c) => c.code);
    expect(by("error")).toEqual(["cvp-no-break-even", "cvp-too-large", "budget-too-large", "job-no-rate"]);
    expect(table).toContain("`cvp-no-break-even`, `cvp-too-large`, `budget-too-large` and `job-no-rate` are errors");
    expect(by("warning").sort()).toEqual(
      [
        "job-wip-mismatch",
        "job-finished-goods-mismatch",
        "job-applied-mismatch",
        "budget-collections-total",
        "budget-payments-total",
        "budget-negative-production",
        "budget-below-minimum",
        "cvp-negative-margin",
        "cvp-over-capacity",
      ].sort(),
    );
    expect(table).toContain(
      "The three `job-...-mismatch` checks, the four budget checks on rates, production and cash, `cvp-negative-margin` and `cvp-over-capacity` are warnings, and the rest are hints",
    );
    expect(checks.filter((c) => c.code.startsWith("budget-") && c.severity === "warning")).toHaveLength(4);
    // 0.1.0 had nineteen checks; budget-too-large came after.
    expect(changelog).toContain("and nineteen checks");
    expect(changelog).toContain("`budget-too-large`");
    expect(checks).toHaveLength(20);
  });

  it("names every visual by the show name managerialVisuals uses", () => {
    for (const name of Object.keys(managerialVisuals)) expect(readme).toContain(`\`show ${name}\``);
    expect(Object.keys(managerialVisuals)).toEqual(["cvp", "budget", "flexible-budget", "job-costs", "variances"]);
  });

  it("uses no dashes the project style rules out, in the README or the changelog", () => {
    expect(readme).not.toMatch(DASHES);
    expect(changelog).not.toMatch(DASHES);
  });
});
