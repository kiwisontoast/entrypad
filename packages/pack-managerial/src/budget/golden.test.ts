import { readFileSync } from "node:fs";
import { defaultSettings, diagnoseModels, parse, registerPack, setSetting } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { describe, expect, it } from "vitest";
import { budgetSamples } from "../../../../examples/budgets.ts";
import type { BudgetSample, ExpectedBudget, ExpectedFlexible } from "../../../../examples/budgets.ts";
import { managerialPack } from "../index.js";
import { formatMoney, formatUnitAmount } from "../quantity.js";
import { flexibleBudget } from "./flexible.js";
import type { FlexibleInputs } from "./flexible-read.js";
import { budgetLines, masterBudget, shownLine } from "./master.js";
import type { UnitCost } from "./master.js";
import type { BudgetInputs } from "./read.js";
import { budgetSettings } from "./settings.js";

const examples = new URL("../../../../examples/", import.meta.url);
const text = readFileSync(new URL("budgets.entrypad", examples), "utf8").replace(/\r\n/g, "\n");
const golden = JSON.parse(readFileSync(new URL("budgets.expected.json", examples), "utf8")) as BudgetSample["expected"];

// Registered as the file loads, since the describe blocks read the goldens as they are collected.
registerPack(managerialPack);

const cents = (c: number) => formatUnitAmount({ num: BigInt(c), den: 1n });
const unitCost = (u: UnitCost) => ({ materials: cents(u.shown.materials), labor: cents(u.shown.labor), overhead: cents(u.shown.overhead), total: cents(u.shown.total) });

describe("the budget goldens in examples/budgets.entrypad", () => {
  it("is the generator's shorthand, unchanged", () => {
    expect(text).toBe(budgetSamples()[0]!.text);
  });

  it("matches the generator's figures when worked out again", () => {
    expect(golden).toEqual(JSON.parse(JSON.stringify(budgetSamples()[0]!.expected)));
  });

  describe.each(golden.budgets.map((g) => [g.title, g] as [string, ExpectedBudget]))("%s", (_, g) => {
    let settings = defaultSettings();
    for (const [key, value] of Object.entries(g.settings)) settings = setSetting(settings, key, value);
    const r = parse(text, settings);
    const model = r.models.find((m): m is Model<BudgetInputs> => m.kind === "budget" && m.name === g.name)!;
    const b = masterBudget(model.data, budgetSettings(r.resolved), model.name);
    const lines = budgetLines(b);

    it("reads without a problem", () => {
      expect(r.diagnostics).toEqual([]);
      expect(b.periods).toEqual(g.periods);
    });

    it("has the same schedule lines, figure for figure", () => {
      expect([...lines.keys()].sort()).toEqual(Object.keys(g.rows).sort());
      for (const [id, shown] of Object.entries(g.rows)) expect(shownLine(lines.get(id)!, b.decimals), id).toEqual(shown);
    });

    it("costs a unit the same way", () => {
      expect(unitCost(b.unitCost)).toEqual(g.unitCost);
      expect(unitCost(b.variableUnitCost)).toEqual(g.variableUnitCost);
      expect(formatUnitAmount(b.overheadRate!.rate)).toBe(g.overheadRate);
    });

    it("has the same income statement and balance sheet, and balances", () => {
      const shown = Object.fromEntries(Object.entries(b.statements.figures).map(([id, c]) => [id, formatMoney(c, b.decimals)]));
      expect(shown).toEqual(g.statements);
      expect(b.statements.balanced).toBe(true);
    });

    it("draws the expected findings", () => {
      const own = diagnoseModels(r.models, r.book, r.resolved).filter((d) => d.target.source && d.target.source.from >= model.source.from && d.target.source.to <= model.source.to);
      expect(own.map((d) => d.code)).toEqual(g.findings);
    });
  });
});

describe.each(golden.flexible.map((g) => [g.name, g] as [string, ExpectedFlexible]))("the flexible budget golden %s", (_, g) => {
  const r = parse(text);
  const model = r.models.find((m): m is Model<FlexibleInputs> => m.kind === "flexible-budget" && m.name === g.name)!;
  const f = flexibleBudget(model.data, budgetSettings(r.resolved), model.name);
  const money = (c: number | undefined) => (c === undefined ? "" : formatMoney(c, f.decimals));

  it("has the same rows and the same figures at every level", () => {
    expect(f.rows.map((row) => row.id)).toEqual(Object.keys(g.levels));
    for (const row of f.rows) expect(f.levels.map((c) => money(c.figures[row.id])), row.id).toEqual(g.levels[row.id]);
  });

  it(g.report ? "has the same performance report" : "has no performance report", () => {
    if (!g.report) return expect(f.report).toBeUndefined();
    const rep = f.report!;
    const variance = (v: { amount: number; label: string } | undefined) => (v ? `${formatMoney(v.amount, f.decimals)}${v.label ? ` ${v.label}` : ""}` : "");
    expect(rep.rows.map((row) => row.id)).toEqual(Object.keys(g.report));
    for (const row of rep.rows) {
      expect(
        [money(rep.planning.figures[row.id]), variance(rep.activity[row.id]), money(rep.flexible.figures[row.id]), variance(rep.spending[row.id]), money(rep.actual.figures[row.id])],
        row.id,
      ).toEqual(g.report[row.id]);
    }
  });
});
