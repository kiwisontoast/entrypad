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
    // A schedule's heading opens it in a live visual; in a static one it is part of the image, not a button.
    expect(html).toContain('data-entrypad-toggle="sales"');
    expect(html).not.toMatch(/tabindex|role="button"| aria-expanded=/);
  });

  it("shows a closed schedule's key lines only, and every line once it is open", () => {
    const closed = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} staticRender />);
    expect(closed).toContain('id="mb-row-production-units"');
    expect(closed).not.toContain('id="mb-row-production-ending"');
    const open = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} expanded={["production"]} staticRender />);
    expect(open).toContain('id="mb-row-production-ending"');
    expect(open).not.toContain('id="mb-row-cash-opening"');
  });

  it("draws only the key figures and both charts with parts set to charts, and is shorter for it", () => {
    const all = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} staticRender />);
    const charts = renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} parts="charts" staticRender />);
    for (const t of ["Hilltop Trainers 2027: master budget", "432,000", "129,406", "117,575", "36.07", "Min 15,000", "+8,000", "(8,000)", 'id="mb-sales-3"', 'data-entrypad-cell="cash.ending@3"']) {
      expect(charts).toContain(t);
    }
    for (const t of ['id="mb-tables"', "Cash budget", "Budgeted income statement", "Budgeted balance sheet", 'data-entrypad-cell="statement.']) expect(charts).not.toContain(t);
    const heightOf = (html: string) => Number(/<svg[^>]* height="([\d.]+)"/.exec(html)![1]);
    expect(heightOf(charts)).toBeLessThan(heightOf(all) / 2);
    // On a phone, without the period buttons, which only choose the column the tables show.
    expect(renderToStaticMarkup(<MasterBudget model={budget("Hilltop Trainers 2027")} parts="charts" maxWidth={390} staticRender />)).not.toContain("mb-period-");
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
