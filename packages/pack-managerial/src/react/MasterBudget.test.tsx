import { readFileSync } from "node:fs";
import { parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BudgetInputs } from "../budget/read.js";
import { managerialPack } from "../index.js";
import { MasterBudget } from "./MasterBudget.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const text = readFileSync(new URL("../../../../examples/budgets.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const budget = (name: string) => parse(text).models.find((m): m is Model<BudgetInputs> => m.kind === "budget" && m.name === name)!;

describe("MasterBudget, drawn statically", () => {
  it("draws the key figures, both charts, the schedules and the statements as plain SVG", () => {
    const html = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} staticRender />);
    expect(html).toContain('aria-label="Master budget, Hilltop Trainers 2027"');
    for (const t of ["Hilltop Trainers 2027: master budget", "432,000", "129,406", "117,575", "36.07", "Min 15,000", "+8,000", "(8,000)", "Cash budget", "Budgeted balance sheet, December 31, 2027", "371,460"]) {
      expect(html).toContain(t);
    }
    expect(html).toContain('data-entrypad-cell="cash.ending@3"');
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"/);
  });

  it("shows a closed schedule's key lines only, and every line once it is open", () => {
    const closed = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} staticRender />);
    expect(closed).toContain('id="mb-row-production-units"');
    expect(closed).not.toContain('id="mb-row-production-ending"');
    const open = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} expanded={["production"]} staticRender />);
    expect(open).toContain('id="mb-row-production-ending"');
    expect(open).not.toContain('id="mb-row-cash-opening"');
  });

  it("follows the costing setting", () => {
    const settings = resolveSettings({ budget: { costing: "variable" } }).settings;
    const html = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} settings={settings} staticRender />);
    for (const t of ["Variable unit cost", "25.00", "Contribution margin", "280,800", "129,240"]) expect(html).toContain(t);
  });

  it("fits a phone: one period beside the year, with buttons to choose it", () => {
    const html = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2028")} maxWidth={390} staticRender />);
    expect(html).toContain('id="mb-period-11"');
    expect(html).toContain("Showing Jan beside the year");
    expect(html).toMatch(/width="390"/);
  });

  it("draws a squiggle for the budget's findings only when asked", () => {
    const monthly = budget("Hilltop Trainers 2028");
    expect(renderToStaticMarkup(<MasterBudget model={monthly} staticRender />)).not.toContain("dx-budget");
    const html = renderToStaticMarkup(<MasterBudget model={monthly} showDiagnostics staticRender />);
    expect(html).toContain('id="dx-budget"');
    expect(html).toContain("Collections add up to 98%, not 100%");
  });
});
