import { parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import type { DeferredTaxInputs } from "../tax/read.js";
import { DeferredTax } from "./DeferredTax.js";

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const read = (text: string) => {
  const r = parse(text);
  return { model: r.models.find((m): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax")!, book: r.book, settings: r.resolved };
};

const D2 = [
  'deferred-tax "Warranty and depreciation" years 2026..2028',
  "pretax-income 100,000 120,000 90,000",
  "rate 21%",
  "rate 25% from 2027 enacted 2027",
  'difference "Warranty reserve" -10,000 -14,000 -6,000',
  'difference "Depreciation" 20,000 30,000 25,000',
  'nondeductible "Fines" 2,000 0 0',
  'tax-exempt "Municipal bond interest" 1,000 1,000 1,000',
  "valuation-allowance 0 1,000 0",
  "",
].join("\n");

const PRESS = [
  'asset "Press brake" account Equipment cost 50,000 life 5 years from 2026-01-01',
  "",
  'deferred-tax "Press brake" years 2026..2031',
  "pretax-income 80,000 85,000 90,000 95,000 100,000 105,000",
  "rate 21%",
  'depreciation "Press brake" tax macrs 5-year',
  "",
].join("\n");

describe("DeferredTax, drawn statically", () => {
  it("draws the rates, bridge, balances, reversal grid, expense and table as plain SVG", () => {
    const html = renderToStaticMarkup(<DeferredTax {...read(D2)} staticRender />);
    expect(html).toContain('aria-label="Deferred tax, Warranty and depreciation"');
    expect(html).toContain("Warranty and depreciation: deferred tax");
    // Current tax, deferred expense with the rate change, totals and effective rates, as the hand-worked D2 case gives them.
    for (const text of ["19,110.00", "28,250.00", "21,500.00", "2,900.00", "(250.00)", "31,150.00", "21.21%", "25.96%", "23.61%", "rate change 400.00"]) {
      expect(html, text).toContain(text);
    }
    // The grid shows the end of 2026, first in, first out: the warranty reserve's fall of 8,000 in 2028 comes off the
    // 2026 balance, leaving 2,000 for 2029; the depreciation's fall of 5,000 in 2028 likewise, leaving 15,000. All at 21%.
    expect(html).toContain("Reversals of the balances at the end of 2026, at the rates enacted by then");
    for (const text of ["(1,680.00)", "(420.00)", "(2,100.00)", "1,050.00", "3,150.00", "4,200.00", "8,000 at 21%", "15,000 at 21%"]) expect(html, text).toContain(text);
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"/);
  });

  it("shows another year end's reversals when asked", () => {
    const html = renderToStaticMarkup(<DeferredTax {...read(D2)} year={2027} staticRender />);
    expect(html).toContain("at the end of 2027");
    // 30,000 of depreciation at the end of 2027: 5,000 reverses in 2028 and 25,000 after, at 25%.
    expect(html).toContain("1,250.00");
    expect(html).toContain("6,250.00");
    expect(html).toContain("7,500.00");
  });

  it("draws book against tax depreciation for a linked asset", () => {
    const html = renderToStaticMarkup(<DeferredTax {...read(PRESS)} staticRender />);
    expect(html).toContain("Book against tax depreciation: Press brake");
    expect(html).toContain("2027: book depreciation 10,000.00, tax depreciation 16,000.00, difference at the year end 6,000.00");
    expect(html).toContain('id="tax-dep-gap"');
  });

  it("gives screen readers every year in a table", () => {
    const html = renderToStaticMarkup(<DeferredTax {...read(D2)} staticRender />);
    expect(html).toContain("<caption>Deferred tax, Warranty and depreciation</caption>");
    expect(html).toContain('<th scope="col">Of which rate change</th>');
    expect(html).toContain('<th scope="col">Loss carryforward used</th><th scope="col">Loss carried forward</th>');
    expect(html).toMatch(/<th scope="row">2027<\/th><td>120,000.00<\/td><td>113,000.00<\/td><td>0.00<\/td><td>0.00<\/td><td>25%<\/td><td>28,250.00<\/td><td>7,500.00<\/td><td>3,500.00<\/td><td>1,000.00<\/td><td>5,000.00<\/td><td>2,900.00<\/td><td>400.00<\/td><td>31,150.00<\/td><td>25.96%<\/td>/);
  });

  it("fits a phone's width, with fewer table columns", () => {
    const html = renderToStaticMarkup(<DeferredTax {...read(D2)} maxWidth={360} staticRender />);
    expect(html).toContain('width="360"');
    expect(html).not.toContain(">Effective</text>");
    const wide = renderToStaticMarkup(<DeferredTax {...read(D2)} maxWidth={900} staticRender />);
    expect(wide).toContain('width="760"');
    expect(wide).toContain(">Effective</text>");
  });

  it("draws a squiggle for the block's findings only when asked", () => {
    const text = 'deferred-tax "Allowance" years 2026..2027\npretax-income 100,000 100,000\nrate 20%\ndifference "Warranty" -5,000 -5,000\nvaluation-allowance 1,000 1,500\n';
    expect(renderToStaticMarkup(<DeferredTax {...read(text)} staticRender />)).not.toContain("dx-tax");
    const html = renderToStaticMarkup(<DeferredTax {...read(text)} showDiagnostics staticRender />);
    expect(html).toContain('id="dx-tax-deferred-tax-allowance"');
    expect(html).toContain("The valuation allowance at the end of 2027 ($1,500.00)");
  });

  it("follows the rate step setting only when editable, and draws the same either way", () => {
    const settings = resolveSettings({ deferredTax: { rateStep: "0.25%" } } as never).settings;
    const a = renderToStaticMarkup(<DeferredTax {...read(D2)} settings={settings} staticRender />);
    const b = renderToStaticMarkup(<DeferredTax {...read(D2)} staticRender />);
    expect(a).toBe(b);
  });
});

describe("DeferredTax, as it animates", () => {
  // Dragology's easing can run a hair past the end of an animation, so a <rect> that shrinks to nothing
  // would be given a negative height and the browser logs an error; such bars are paths, which can't.
  it("draws no bar as a rect that can shrink to nothing", () => {
    const html = renderToStaticMarkup(<DeferredTax {...read(D2)} staticRender />);
    expect(html).not.toMatch(/<rect[^>]*\s(height|width)="0"/);
    expect(html).toMatch(/<path d="M[^"]*v0\.00h/);
  });
});
