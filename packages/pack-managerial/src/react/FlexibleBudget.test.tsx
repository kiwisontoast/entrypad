import { readFileSync } from "node:fs";
import { parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FlexibleInputs } from "../budget/flexible-read.js";
import { managerialPack } from "../index.js";
import { FlexibleBudget } from "./FlexibleBudget.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const text = readFileSync(new URL("../../../../examples/budgets.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const flexible = (name: string) => parse(text).models.find((m): m is Model<FlexibleInputs> => m.kind === "flexible-budget" && m.name === name)!;

describe("FlexibleBudget, drawn statically", () => {
  it("draws the levels, the performance report with its variances labelled F or U, and the chart", () => {
    const html = renderToStaticMarkup(<FlexibleBudget model={flexible("Hilltop assembly, March 2027")} staticRender />);
    expect(html).toContain('aria-label="Flexible budget, Hilltop assembly, March 2027"');
    for (const t of ["Performance report at 10,400 units", "9,000 units", "263,000", "28,000 F", "3,120 U", "1,300 F", "4,620 U", "13,200 F", "238,580", "Actual 10,400"]) expect(html).toContain(t);
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"/);
  });

  it("draws levels only, with no report and no actual marker", () => {
    const html = renderToStaticMarkup(<FlexibleBudget model={flexible("Hilltop packing line, June 2027")} staticRender />);
    for (const t of ["Contribution format", "59,898", "33,442", "44,683"]) expect(html).toContain(t);
    expect(html).not.toContain('id="fb-actual"');
    expect(html).not.toContain("Flexible budget performance report");
  });

  it("keeps each row's label beside its figures, under three-line headings, wherever they fit, and stacks them only where they don't", () => {
    /** The heights of a report row's label and its first figure, from the drawing. */
    const row = (maxWidth: number) => {
      const html = renderToStaticMarkup(<FlexibleBudget model={flexible("Hilltop assembly, March 2027")} maxWidth={maxWidth} staticRender />);
      const at = /id="fb-report-revenue"[^>]*>.*?<text transform="translate\([\d.]+,\s*([\d.]+)\)\s*"[^>]*>Revenue<\/text><text transform="translate\([\d.]+,\s*([\d.]+)\)/.exec(html)!;
      return { label: Number(at[1]), figure: Number(at[2]), shortHeads: html.includes(">spending<") };
    };
    // The editor's visuals column in a 1000 pixel window is about 600 wide: the labels stay inline there.
    expect(row(600)).toEqual({ label: 13, figure: 13, shortHeads: true });
    for (const width of [700, 800, 900]) expect(row(width), String(width)).toMatchObject({ label: 13, figure: 13 });
    expect(row(900).shortHeads).toBe(false);
    // On a phone the figures need the whole width, so each label goes above them.
    const phone = row(390);
    expect(phone.figure).toBeGreaterThan(phone.label);
  });

  it("fits a phone", () => {
    const html = renderToStaticMarkup(<FlexibleBudget model={flexible("Hilltop assembly, March 2027")} maxWidth={390} staticRender />);
    expect(html).toMatch(/width="390"/);
    expect(html).toContain("4,620 U");
  });
});
