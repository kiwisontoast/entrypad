import { parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CvpInputs } from "../cvp/read.js";
import { managerialPack } from "../index.js";
import { CvpChart, furthestStep } from "./CvpChart.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const block = (text: string) => parse(text).models.find((m): m is Model<CvpInputs> => m.kind === "cvp")!;
const RIDGELINE =
  'cvp "Ridgeline Snowshoes"\n  price 120\n  variable-cost 78\n  fixed-costs 210,000\n  sales 7,000 units\n  target-profit 45,000 after-tax\n  tax 25%\n  capacity 9,000 units\n';
const FERNWOOD =
  'cvp "Fernwood Candles"\n  product "Pillar" price 18 variable-cost 7.50 mix 4\n  product "Jar" price 24 variable-cost 11 mix 3\n  product "Tealight set" price 9 variable-cost 4.25 mix 1\n  fixed-costs 182,000\n  sales 20,800 units\n';

describe("CvpChart, drawn statically", () => {
  it("draws the chart, the statement and the figures as plain SVG", () => {
    const html = renderToStaticMarkup(<CvpChart model={block(RIDGELINE)} staticRender />);
    expect(html).toContain('aria-label="Cost-volume-profit, Ridgeline Snowshoes"');
    for (const text of ["Ridgeline Snowshoes: cost-volume-profit", "840,000", "546,000", "294,000", "84,000", "120.00", "42.00", "35%", "5,000", "600,000.00", "6,429", "771,428.57", "28.57%", "3.50"]) {
      expect(html).toContain(text);
    }
    for (const id of ["cvp-revenue-line", "cvp-cost-line", "cvp-fixed-line", "cvp-break-even", "cvp-sales-marker", "cvp-safety", "cvp-target"]) expect(html).toContain(`id="${id}"`);
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"/);
  });

  it("draws the profit-volume chart when asked, by prop or by setting", () => {
    const html = renderToStaticMarkup(<CvpChart model={block(RIDGELINE)} chart="profit-volume" staticRender />);
    expect(html).toContain('id="cvp-income-line"');
    expect(html).not.toContain('id="cvp-revenue-line"');
    expect(html).toContain("Operating income by units sold");
    const settings = resolveSettings({ cvp: { chart: "profit-volume" } }).settings;
    expect(renderToStaticMarkup(<CvpChart model={block(RIDGELINE)} settings={settings} staticRender />)).toContain('id="cvp-income-line"');
  });

  it("draws a mix bar and a product table for several products, with the footed break-even sales", () => {
    const html = renderToStaticMarkup(<CvpChart model={block(FERNWOOD)} staticRender />);
    for (const text of ["Sales mix, in units", "152,816.32", "152,816.33", "19,102.04", "324,734.69", "16,984", "Composite unit (8 units)", "85.75", "56.05%"]) {
      expect(html).toContain(text);
    }
    for (const id of ["cvp-mix-0", "cvp-mix-2", "cvp-product-0", "cvp-product-2"]) expect(html).toContain(`id="${id}"`);
  });

  it("follows the operating leverage places setting", () => {
    const settings = resolveSettings({ cvp: { ratioDecimals: 4 } }).settings;
    expect(renderToStaticMarkup(<CvpChart model={block(FERNWOOD)} settings={settings} staticRender />)).toContain("5.4444");
  });

  it("says there is no break-even, and draws a squiggle only when asked", () => {
    const loss = block('cvp "Loss leader"\n  price 10\n  variable-cost 12\n  fixed-costs 1,000\n  sales 100 units\n');
    const html = renderToStaticMarkup(<CvpChart model={loss} staticRender />);
    expect(html).toContain(">None<");
    expect(html).toContain(">N/A<");
    expect(html).not.toContain('id="cvp-break-even"');
    expect(html).not.toContain('id="cvp-dx"');
    const shown = renderToStaticMarkup(<CvpChart model={loss} showDiagnostics staticRender />);
    expect(shown).toContain('id="cvp-dx"');
    expect(shown).toContain("The price (10.00) is at or below the variable cost (12.00)");
  });

  it("fits a phone's width", () => {
    const html = renderToStaticMarkup(<CvpChart model={block(FERNWOOD)} maxWidth={360} staticRender />);
    expect(html).toMatch(/<svg width="360"/);
  });
});

describe("CvpChart with figures too large to show", () => {
  it("draws, saying which figures are too large, rather than throwing", () => {
    const huge = block('cvp "Huge"\n  price 10\n  variable-cost 9.9999\n  fixed-costs 999,999,999\n  sales 10 units\n');
    let html = "";
    expect(() => (html = renderToStaticMarkup(<CvpChart model={huge} showDiagnostics staticRender />))).not.toThrow();
    expect(html).toContain(">Too large<");
    expect(html).toContain('id="cvp-dx"');
  });
});

describe("furthestStep, which a drag's step count goes through", () => {
  // A handle that can take up to 7 steps up and 3 down.
  const valid = (k: number) => k >= -3 && k <= 7;

  it("keeps a step count inside the range", () => {
    for (const k of [-3, -1, 0, 1, 7]) expect(furthestStep(k, valid)).toBe(k);
  });

  it("holds at the end of the range past it, however far past", () => {
    for (const k of [8, 9, 50, 4_000]) expect(furthestStep(k, valid)).toBe(7);
    for (const k of [-4, -100]) expect(furthestStep(k, valid)).toBe(-3);
  });

  it("stays put when the handle can't move that way at all", () => {
    expect(furthestStep(5, (k) => k <= 0)).toBe(0);
  });
});
