import { readFileSync } from "node:fs";
import { parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookBase, dcf, dcfGrid, project } from "../dcf/dcf.js";
import type { DcfInputs } from "../dcf/read.js";
import { financePack } from "../index.js";
import { dcfSettings } from "../dcf/settings.js";
import { dcfCases } from "../../../../examples/dcf.ts";
import { cents, div, growthFactor, halfGrowthFactor, mul, roundHalfUp } from "../rates.js";
import type { Fraction } from "../rates.js";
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
    // The discount is written as the division it is, not as a rounded factor.
    expect(html).toContain("÷ 1.09<tspan");
    expect(html).not.toMatch(/× 0\.\d{4}/);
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
    expect(label(statementLines(year(), false, 2500, undefined, false, 900, 1))).toEqual([["nwc", "Increase in working capital", -960_000, undefined]]);
  });

  it("reads as a decrease, added as a source of cash, when it falls", () => {
    const falling = { ...year(), deltaNwc: -500_000 };
    expect(label(statementLines(falling, false, 2500, undefined, false, 900, 1))).toEqual([["nwc", "Decrease in working capital", 500_000, undefined]]);
  });

  it("gives the projected year and the book's base year a line each when they move apart", () => {
    const { model, result } = read(`${yearBook}
${LINKED}`);
    const d = dcf(model, result.book, result.resolved);
    const bk = d.base.book!;
    // The book's working capital fell over 2026; the model's rises in 2027.
    expect(bk.deltaNwc).toBeLessThan(0);
    expect(d.years[0]!.deltaNwc).toBeGreaterThan(0);
    expect(label(statementLines(d.years[0]!, false, 2100, bk, false, 1125, 1))).toEqual([
      ["nwc", "Increase in working capital", -d.years[0]!.deltaNwc, undefined],
      ["nwc-base", "Decrease in working capital", undefined, -bk.deltaNwc],
    ]);
  });

  it("shares one line when both moved the same way", () => {
    const bk = { name: "", revenue: 0, operatingIncome: 0, da: 0, capex: 0, nwc: 0, deltaNwc: 100 };
    expect(label(statementLines(year(), false, 2500, bk, false, 900, 1))).toEqual([["nwc", "Increase in working capital", -960_000, -100]]);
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

/**
 * What "÷ base^exp" divides by, as the pack works it: the base read as
 * basis points, and a half power as the whole power over the square root
 * carried to 30 places (decision 8).
 */
function divisor(base: string, exp: string): Fraction {
  const [whole, frac = ""] = base.split(".");
  const bp = (Number(whole) - 1) * 10_000 + Number(frac.padEnd(4, "0"));
  const t = Math.ceil(Number(exp));
  return exp.endsWith(".5") ? div(growthFactor(bp, t), halfGrowthFactor(bp)) : growthFactor(bp, t);
}

/** Every golden model, and 300 more with varied rates, revenue in cents and lengths, half of them mid-year. */
function manyModels(): { text: string; book?: true }[] {
  const out: { text: string; book?: true }[] = dcfCases.map((c) => ({ text: [...(c.set ?? []), "", c.text].join("\n"), ...(c.linked && { book: true as const }) }));
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 300; k++) {
    const wacc = 500 + Math.round(rnd() * 1500);
    out.push({
      text: `${rnd() < 0.5 ? "set dcf.midYear on\n\n" : ""}model "R" years 2027..${2027 + Math.floor(rnd() * 9)}
revenue ${(1000 + Math.round(rnd() * 9e7)).toLocaleString("en-US")}.${String(Math.floor(rnd() * 100)).padStart(2, "0")} growth ${(Math.round(rnd() * 2000) - 300) / 100}%
operating-margin ${(500 + Math.round(rnd() * 3000)) / 100}%
tax 21%
d&a 3.5% of revenue
capex 4.25% of revenue
working-capital 7% of revenue
wacc ${wacc / 100}%
terminal growth ${Math.min(wacc - 100, 250) / 100}%
`,
    });
  }
  return out;
}

describe("the discount, written as a division", () => {
  it("divides by exactly the factor each year and the terminal value use, and lands within a cent of the shown present value", () => {
    let pairs = 0;
    let exact = 0;
    for (const m of manyModels()) {
      const { model, result } = read(m.book ? `${yearBook}\n${m.text}` : m.text);
      const d = dcf(model, result.book, result.resolved);
      d.years.forEach((y, i) => {
        const line = statementLines(y, d.midYear, model.data.tax, undefined, false, d.wacc, i + 1).find((l) => l.id === "factor")!;
        const by = divisor(line.power!.base, line.power!.exp);
        // The divisor shown is the factor exactly: no rounded intermediate.
        expect(mul(y.factor, by)).toEqual({ num: 1n, den: 1n });
        const shown = roundHalfUp(div(cents(y.fcf), by));
        expect(Math.abs(shown - y.pv)).toBeLessThanOrEqual(1);
        // The line says so when rounding leaves a cent between them.
        const pv = statementLines(y, d.midYear, model.data.tax, undefined, false, d.wacc, i + 1).find((l) => l.id === "pv")!;
        expect(pv.label).toBe(shown === y.pv ? "Present value" : "Present value (a cent of rounding)");
        pairs++;
        if (shown === y.pv) exact++;
      });
      if (d.terminal.value !== undefined) {
        const n = d.years.length;
        const midYear = d.midYear && d.terminal.method === "perpetuity";
        const by = divisor(statementLines(d.years[n - 1]!, false, 0, undefined, false, d.wacc, n).find((l) => l.id === "factor")!.power!.base, midYear ? `${n - 1}.5` : String(n));
        expect(mul(d.terminal.factor, by)).toEqual({ num: 1n, den: 1n });
        expect(Math.abs(roundHalfUp(div(cents(d.terminal.value), by)) - d.terminal.pv!)).toBeLessThanOrEqual(1);
        pairs++;
        if (roundHalfUp(div(cents(d.terminal.value), by)) === d.terminal.pv) exact++;
      }
    }
    // Most land on the cent; the rest are a cent of rounding, never more.
    expect(pairs).toBeGreaterThan(1500);
    expect(exact / pairs).toBeGreaterThan(0.7);
  });

  it("shows the plan's example as divisions, noting the two years a cent of rounding apart", () => {
    const { model, result } = read(PLAN);
    const d = dcf(model, result.book, result.resolved);
    // 2029: 143,747.14 ÷ 1.09³ is 110,999.17, but the exact free cash flow gives 110,999.16.
    // 2031: the present values are footed to the bridge, which moves this one up a cent.
    const apart = d.years.map((y, i) => roundHalfUp(div(cents(y.fcf), divisor("1.09", String(i + 1)))) - y.pv);
    expect(apart).toEqual([0, 0, 1, 0, -1]);
    d.years.forEach((y, i) => {
      const pv = statementLines(y, false, 2500, undefined, false, 900, i + 1).find((l) => l.id === "pv")!;
      expect(pv.label).toBe(apart[i] ? "Present value (a cent of rounding)" : "Present value");
    });
    // The terminal value's present value is footed into enterprise value too: 2,643,974.24 ÷ 1.09⁵ is 1,718,401.84, shown as .85.
    expect(roundHalfUp(div(cents(d.terminal.value!), divisor("1.09", "5"))) - d.terminal.pv!).toBe(-1);
    const html = renderToStaticMarkup(<Dcf model={model} settings={result.resolved} staticRender />);
    expect(html).toContain("divided by 1.09 to the power 1, is a present value of 113,064.22.");
    expect(html).toContain("PV of terminal value = 2,643,974.24 ÷ 1.09 to the power 5 = 1,718,401.85");
    expect(html).toContain("is a present value of 110,999.16 (a cent apart from the division, as each figure is rounded on its own).");
    expect(html).toContain("= 1,718,401.85 (a cent apart from the division, as each figure is rounded on its own)");
    expect(html).not.toContain("113,064.22 (a cent apart");
  });

  it("writes the mid-year powers with a half", () => {
    const { model, result } = read(`set dcf.midYear on\n\n${PLAN}`);
    const d = dcf(model, result.book, result.resolved);
    const line = statementLines(d.years[1]!, true, 2500, undefined, false, 900, 2).find((l) => l.id === "factor")!;
    expect(line.label).toBe("Divided by (1 + WACC), mid-year");
    expect(line.power).toEqual({ base: "1.09", exp: "1.5" });
    expect(mul(d.years[1]!.factor, divisor("1.09", "1.5"))).toEqual({ num: 1n, den: 1n });
  });
});

describe("values the grid and the visual can't show", () => {
  it("leaves grid cells empty for terminal growth at or below -100%", () => {
    const { model, result } = read(`set dcf.growthStep 1%\n\n${PLAN.replace("terminal growth 2.5%", "terminal growth -99%")}`);
    const grid = dcfGrid(project(model.data), result.resolved);
    expect(grid.columns).toEqual([-10_100, -10_000, -9_900, -9_800, -9_700]);
    for (const row of grid.cells) {
      expect(row[0]).toBeUndefined();
      expect(row[1]).toBeUndefined();
      expect(row[2]).toBeTypeOf("number");
    }
    expect(() => renderToStaticMarkup(<Dcf model={model} settings={result.resolved} staticRender />)).not.toThrow();
  });

  // Revenue of $900 billion: free cash flow near $100 billion, so terminal growth a few basis points under the WACC is a value beyond the largest whole number of cents.
  const HUGE = PLAN.replace("revenue 1,200,000", "revenue 900,000,000,000").replace("shares 100,000\n", "");

  it("leaves a grid cell empty when its value is too large to show", () => {
    const { model, result } = read(HUGE.replace("terminal growth 2.5%", "terminal growth 7.99%"));
    const grid = dcfGrid(project(model.data), result.resolved);
    // The 8% row is a basis point above 7.99% growth: too large. The model's own 9% row is not.
    expect(grid.waccs[1]).toBe(800);
    expect(grid.cells[1]![2]).toBeUndefined();
    expect(grid.cells[2]![2]).toBeTypeOf("number");
  });

  it("draws a notice rather than failing for a model too large to show", () => {
    const { model, result } = read(HUGE.replace("terminal growth 2.5%", "terminal growth 8.99%"));
    expect(() => dcf(model, result.book, result.resolved)).toThrow(RangeError);
    const html = renderToStaticMarkup(<Dcf model={model} settings={result.resolved} staticRender />);
    expect(html).toContain("too large to show");
  });
});
