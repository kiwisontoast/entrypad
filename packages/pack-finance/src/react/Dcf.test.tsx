import { readFileSync } from "node:fs";
import { parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookBase, dcf, project } from "../dcf/dcf.js";
import type { DcfInputs } from "../dcf/read.js";
import { financePack } from "../index.js";
import { dcfSettings } from "../dcf/settings.js";
import { Dcf, nudgeModel, statementLines } from "./Dcf.js";

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

const PLAN = `model "Sunrise Bakery DCF" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
d&a 4% of revenue
capex 5% of revenue
working-capital 10% of revenue
wacc 9%
terminal growth 2.5%
net-debt 300,000
shares 100,000
`;

const yearBook = readFileSync(new URL("../../../../examples/sunrise-bakery-2026.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const LINKED = `model "Sunrise Bakery, five years out" years 2027..2031
base-year from book "Sunrise Bakery"
revenue growth 12% 10% 8% 6% 4%
operating-margin 30% 31% 32% 32.5%
tax 21%
d&a 2.5% of revenue
capex 3% of revenue
working-capital 1.5% of revenue
wacc 11.25%
terminal growth 3%
net-debt -71,157.17
`;

const read = (text: string) => {
  const r = parse(text);
  return { result: r, model: r.models[0] as Model<DcfInputs> };
};

describe("Dcf, drawn statically", () => {
  it("draws the plan's example with the figures docs/finance.md gives", () => {
    const { model, result } = read(PLAN);
    const html = renderToStaticMarkup(<Dcf model={model} settings={result.resolved} staticRender maxWidth={760} />);
    expect(html.startsWith('<div role="img" aria-label="Discounted cash flow, Sunrise Bakery DCF"')).toBe(true);
    // Enterprise value, equity value and value per share.
    for (const figure of ["2,273,444.81", "1,973,444.81", "Value per share: 19.73 on 100,000 shares", "2,643,974.24"]) expect(html).toContain(figure);
    // 2027's free cash flow and its discount factor, 1 / 1.09.
    expect(html).toContain("123,240.00");
    expect(html).toContain("× 0.9174");
    // No drag engine props, handles or scripts in a static drawing.
    expect(html).not.toMatch(/dragology|data-entrypad-handle|tabindex/i);
  });

  it("opens a year's build-up as a small statement that foots", () => {
    const { model, result } = read(PLAN);
    const html = renderToStaticMarkup(<Dcf model={model} settings={result.resolved} staticRender expanded={2027} />);
    expect(html).toContain("2027 free cash flow, built up");
    // NOPAT 145,800 + D&A 51,840 - capex 64,800 - increase in working capital 9,600 = 123,240.
    for (const figure of ["145,800.00", "51,840.00", "(64,800.00)", "(9,600.00)", "123,240.00"]) expect(html).toContain(figure);
  });

  it("marks the sensitivity grid's centre with the model's own value per share", () => {
    const { model, result } = read(PLAN);
    const html = renderToStaticMarkup(<Dcf model={model} settings={result.resolved} staticRender />);
    expect(html).toContain('id="dcf-cell-2-2"');
    expect(html).toMatch(/id="dcf-cell-2-2"[^]*?>19\.73</);
    expect(html).toMatch(/id="dcf-grid-current"[^>]*opacity="1"/);
  });

  it("shows a linked model's base year beside the projection, from the book", () => {
    const { model, result } = read(`${yearBook}\n${LINKED}`);
    const html = renderToStaticMarkup(<Dcf model={model} book={result.book} settings={result.resolved} staticRender expanded={2027} />);
    const base = bookBase(result.book, 2026, result.resolved).book!;
    expect(html).toContain("2026, from the book");
    expect(html).toContain(new Intl.NumberFormat("en-US", { minimumFractionDigits: 2 }).format(base.revenue / 100));
    expect(html).toContain("Base year 2026 from the Sunrise Bakery book");
  });

  it("draws a model with no terminal value without failing", () => {
    const { model, result } = read(PLAN.replace("terminal growth 2.5%", "terminal growth 9%"));
    const html = renderToStaticMarkup(<Dcf model={model} settings={result.resolved} staticRender showDiagnostics />);
    expect(html).toContain("No value");
    expect(html).toContain('data-code="terminal-growth-at-wacc"');
  });

  it("fits a phone", () => {
    const { model, result } = read(PLAN);
    const html = renderToStaticMarkup(<Dcf model={model} settings={result.resolved} staticRender maxWidth={360} />);
    expect(html).toContain('viewBox="0 0 360 ');
  });
});

describe("nudgeModel", () => {
  // Read in each test, once the pack is registered.
  const model = { get data() { return read(PLAN).model.data; } };
  it("moves a rate by a tenth of a percent, ten with Shift", () => {
    expect(nudgeModel(model.data, "wacc", 1).wacc).toBe(910);
    expect(nudgeModel(model.data, "wacc", -10).wacc).toBe(800);
  });
  it("keeps rates within their limits", () => {
    expect(nudgeModel({ ...model.data, tax: 5 }, "tax", -1).tax).toBe(0);
    // A one-rate list applies to every year, so its first point moves them all.
    expect(nudgeModel(model.data, "margin.0", -1000).margin).toEqual([0]);
  });
  it("moves one year's growth, filling out the list", () => {
    expect(nudgeModel(model.data, "growth.3", 10).growth).toEqual([800, 800, 800, 900]);
  });
  it("moves by the step dcf.dragStep gives, and the exit multiple by the same number as a multiple", () => {
    expect(nudgeModel(model.data, "wacc", 1, 25).wacc).toBe(925);
    expect(nudgeModel(model.data, "wacc", -10, 1).wacc).toBe(890);
    const multiple = { ...model.data, multiple: 750 };
    expect(nudgeModel(multiple, "multiple", 1, 100).multiple).toBe(850);
    expect(nudgeModel(multiple, "multiple", 1, 1).multiple).toBe(751);
  });
});

describe("dcf.dragStep", () => {
  it("is 0.1% unless a file sets it", () => {
    expect(dcfSettings(read(PLAN).result.resolved).dragStep).toBe(10);
    expect(dcfSettings(read(`set dcf.dragStep 0.25%

${PLAN}`).result.resolved).dragStep).toBe(25);
    expect(dcfSettings(read(`set dcf.dragStep 1%

${PLAN}`).result.resolved).dragStep).toBe(100);
  });
});

describe("the working capital line", () => {
  const year = () => dcf(read(PLAN).model).years[0]!;
  const label = (lines: ReturnType<typeof statementLines>) => lines.filter((l) => l.id.startsWith("nwc")).map((l) => [l.id, l.label, l.amount, l.base]);

  it("reads as an increase, taken away, when working capital rises", () => {
    expect(label(statementLines(year(), false, 2500, undefined, false))).toEqual([["nwc", "Increase in working capital", -960_000, undefined]]);
  });

  it("reads as a decrease, added as a source of cash, when it falls", () => {
    const falling = { ...year(), deltaNwc: -500_000 };
    expect(label(statementLines(falling, false, 2500, undefined, false))).toEqual([["nwc", "Decrease in working capital", 500_000, undefined]]);
  });

  it("gives the projected year and the book's base year a line each when they move apart", () => {
    const { model, result } = read(`${yearBook}
${LINKED}`);
    const d = dcf(model, result.book, result.resolved);
    const bk = d.base.book!;
    // The book's working capital fell over 2026; the model's rises in 2027.
    expect(bk.deltaNwc).toBeLessThan(0);
    expect(d.years[0]!.deltaNwc).toBeGreaterThan(0);
    expect(label(statementLines(d.years[0]!, false, 2100, bk, false))).toEqual([
      ["nwc", "Increase in working capital", -d.years[0]!.deltaNwc, undefined],
      ["nwc-base", "Decrease in working capital", undefined, -bk.deltaNwc],
    ]);
  });

  it("shares one line when both moved the same way", () => {
    const bk = { name: "", revenue: 0, operatingIncome: 0, da: 0, capex: 0, nwc: 0, deltaNwc: 100 };
    expect(label(statementLines(year(), false, 2500, bk, false))).toEqual([["nwc", "Increase in working capital", -960_000, -100]]);
  });
});

describe("project with a base year already read", () => {
  it("projects the same as reading the book again", () => {
    const { model, result } = read(`${yearBook}\n${LINKED}`);
    const base = bookBase(result.book, 2026, result.resolved);
    expect(project(model.data, result.book, result.resolved, base)).toEqual(project(model.data, result.book, result.resolved));
    expect(dcf(model, result.book, result.resolved).enterpriseValue).toBeGreaterThan(0);
  });
});
