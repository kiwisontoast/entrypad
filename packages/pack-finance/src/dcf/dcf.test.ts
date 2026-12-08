import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { dcfCases, expectedDcf, linkedBase } from "../../../../examples/dcf.ts";
import { financePack } from "../index.js";
import { formatDecimal } from "../rates.js";
import { dcf, dcfGrid, valueProjection } from "./dcf.js";
import type { DcfInputs } from "./read.js";

const examples = new URL("../../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, examples), "utf8").replace(/\r\n/g, "\n");
const yearBook = read("sunrise-bakery-2026.entrypad");
const yearExpected = JSON.parse(read("sunrise-bakery-2026.expected.json"));

// Registered before the describe blocks below read their models, which happens as the file is collected.
registerPack(financePack);
afterAll(() => unregisterPack(financePack.id));

/** Reads a model, with the full-year book above it when it links to one. */
function readCase(c: (typeof dcfCases)[number]) {
  const text = [...(c.set ?? []), "", ...(c.linked ? [yearBook] : []), c.text].join("\n");
  const result = parse(text);
  return { result, model: result.models[0] as Model<DcfInputs> };
}

describe.each(dcfCases.map((c) => [c.name, c] as const))("DCF golden: %s", (_name, c) => {
  const { result, model } = readCase(c);
  const want = expectedDcf(c, c.linked ? linkedBase(yearExpected) : undefined);
  const got = dcf(model, result.book, result.resolved);

  it("reads without errors", () => {
    expect(result.diagnostics).toEqual([]);
    expect(model?.kind).toBe("model");
  });

  it("reads the assumptions the case lists", () => {
    const { sources: _s, baseYearBook: _b, ...inputs } = model.data;
    const { midYear: _m, method: _t, ...listed } = c.inputs;
    expect(inputs).toEqual(Object.fromEntries(Object.entries(listed).filter(([, v]) => v !== undefined)));
  });

  it("projects every year as worked out independently", () => {
    expect(got.years.map((y) => ({ year: y.year, revenue: y.revenue, ebit: y.ebit, fcf: y.fcf }))).toEqual(want.years);
  });

  it("values the business as worked out independently", () => {
    expect({
      terminalValue: got.terminal.value,
      enterpriseValue: got.enterpriseValue,
      equityValue: got.equityValue,
      ...(got.perShare !== undefined && { perShare: got.perShare }),
      terminalShare: got.terminalShare,
    }).toEqual({
      terminalValue: want.terminalValue,
      enterpriseValue: want.enterpriseValue,
      equityValue: want.equityValue,
      ...(want.perShare !== undefined && { perShare: want.perShare }),
      terminalShare: want.terminalShare,
    });
  });

  it("foots the free cash flow build-up and the value bridge", () => {
    for (const y of got.years) {
      expect(y.nopat + y.da - y.capex - y.deltaNwc, String(y.year)).toBe(y.fcf);
      expect(y.ebit - y.tax).toBe(y.nopat);
    }
    expect(got.years.reduce((s, y) => s + y.pv, 0)).toBe(got.pvCashFlows);
    expect(got.pvCashFlows + got.terminal.pv!).toBe(got.enterpriseValue);
    expect(got.enterpriseValue! - got.netDebt).toBe(got.equityValue);
  });
});

describe("the plan's example by hand", () => {
  it("matches figures worked on paper", () => {
    const { result, model } = readCase(dcfCases[0]!);
    const got = dcf(model, result.book, result.resolved);
    // 2027: revenue 1,296,000; EBIT 194,400; NOPAT 145,800; D&A 51,840;
    // capex 64,800; working capital 129,600 against 120,000, up 9,600.
    expect(got.years[0]).toMatchObject({ revenue: 129_600_000, ebit: 19_440_000, nopat: 14_580_000, da: 5_184_000, capex: 6_480_000, deltaNwc: 960_000, fcf: 12_324_000 });
    expect(formatDecimal(got.years[0]!.factor, 4)).toBe("0.9174");
    expect(formatDecimal(got.years[4]!.factor, 4)).toBe("0.6499");
  });
});

describe("the sensitivity grid", () => {
  it("is centred on the model and agrees with the valuation there", () => {
    const { result, model } = readCase(dcfCases[0]!);
    const got = dcf(model, result.book, result.resolved);
    const grid = dcfGrid(got.projection, result.resolved);
    expect(grid.waccs).toEqual([700, 800, 900, 1000, 1100]);
    expect(grid.columns).toEqual([150, 200, 250, 300, 350]);
    expect(grid.measure).toBe("per-share");
    expect(grid.cells[2]![2]).toBe(got.perShare);
    // Value falls as the WACC rises and rises with growth.
    for (let r = 1; r < 5; r++) expect(grid.cells[r]![2]!).toBeLessThan(grid.cells[r - 1]![2]!);
    for (let k = 1; k < 5; k++) expect(grid.cells[2]![k]!).toBeGreaterThan(grid.cells[2]![k - 1]!);
  });

  it("leaves a cell empty where growth reaches the WACC", () => {
    const { result, model } = readCase(dcfCases[0]!);
    const projection = dcf(model, result.book, result.resolved).projection;
    const grid = dcfGrid(projection, result.resolved, { wacc: 350 });
    expect(grid.cells[0]![2]).toBeUndefined();
  });

  it("leaves a cell empty where terminal growth falls to -100% or below, rather than failing", () => {
    const r = parse(`set dcf.growthStep 1%\n\n${dcfCases[0]!.text.replace("terminal growth 2.5%", "terminal growth -99%")}`);
    expect(r.diagnostics).toEqual([]);
    const projection = dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved).projection;
    const grid = dcfGrid(projection, r.resolved);
    expect(grid.columns).toEqual([-10_100, -10_000, -9_900, -9_800, -9_700]);
    for (const row of grid.cells) {
      expect(row.slice(0, 2)).toEqual([undefined, undefined]);
      for (const cell of row.slice(2)) expect(cell).toEqual(expect.any(Number));
    }
  });

  it("has no terminal value when a drag takes growth to -100%", () => {
    const { result, model } = readCase(dcfCases[0]!);
    const v = valueProjection(dcf(model, result.book, result.resolved).projection, result.resolved, { terminalGrowth: -10_000 });
    expect([v.terminal.value, v.enterpriseValue]).toEqual([undefined, undefined]);
  });
});

describe("DCF checks", () => {
  const checks = (text: string) => {
    const r = parse(text);
    return diagnoseModels(r.models, r.book, r.resolved).map((d) => [d.code, d.severity]);
  };
  const base = dcfCases[0]!.text;

  it("flags terminal growth at or above the WACC as an error", () => {
    expect(checks(base.replace("terminal growth 2.5%", "terminal growth 9%"))).toContainEqual(["terminal-growth-at-wacc", "error"]);
  });

  it("warns when terminal growth passes the cap, which a set line can move", () => {
    const text = base.replace("terminal growth 2.5%", "terminal growth 4%");
    expect(checks(text)).toContainEqual(["terminal-growth-cap", "warning"]);
    expect(checks(`set dcf.terminalGrowthCap 5%\n\n${text}`)).not.toContainEqual(["terminal-growth-cap", "warning"]);
  });

  it("hints when the terminal value is most of enterprise value", () => {
    expect(checks(base)).toContainEqual(["terminal-value-share", "hint"]);
    expect(checks(`set dcf.terminalShareHint 90%\n\n${base}`)).toEqual([]);
  });

  it("hints when a linked book covers less than a year, and warns when the years don't follow it", () => {
    const month = read("sunrise-bakery.entrypad");
    const linked = dcfCases[3]!.text;
    expect(checks(`${month}\n${linked}`)).toEqual([["short-base-year", "hint"]]);
    expect(checks(`${yearBook}\n${linked}`).map(([code]) => code)).not.toContain("short-base-year");
    expect(checks(`${yearBook}\n${linked.replace("2027..2031", "2028..2032")}`)).toContainEqual(["base-year-gap", "warning"]);
  });
});

describe("reading a model", () => {
  const problems = (text: string) => parse(text).diagnostics.map((d) => d.message);

  it("explains what is missing or unreadable", () => {
    expect(problems('model "M" years 2027..2031\nwacc 9%\n')).toEqual([
      "This model needs a revenue line, operating-margin, tax and terminal growth or terminal multiple",
    ]);
    expect(problems('model "M"\n')).toEqual(['Write the model line as: model "Name" years 2027..2031']);
    expect(problems(dcfCases[0]!.text.replace("wacc 9%", "wacc 9.125%"))[0]).toMatch(/hundredth/);
    expect(problems(dcfCases[0]!.text.replace("tax 25%", "taxes 25%"))[0]).toMatch(/isn't part of a model/);
    expect(problems(dcfCases[0]!.text.replace("operating-margin 15%", "operating-margin 15% 16% 17% 18% 19% 20%"))[0]).toMatch(/at most 5 rates/);
    expect(problems(`${dcfCases[0]!.text}base-year from book\n`)).toEqual([
      'The file has no book line to link to. Add one, e.g. book "Sunrise Bakery" period 2026-01-01..2026-12-31',
    ]);
  });

  it("refuses growth of -100% or less, underlining the rate, so its checks can always value the model", () => {
    const text = dcfCases[0]!.text;
    const cases = [
      [text.replace("growth 8%", "growth -100%"), "-100%"],
      [text.replace("growth 8%", "growth 8% -150%"), "-150%"],
      [text.replace("terminal growth 2.5%", "terminal growth -100%"), "-100%"],
    ] as const;
    for (const [model, rate] of cases) {
      const r = parse(model);
      expect(r.diagnostics.map((d) => [d.code, d.message, model.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
        ["invalid-amount", "Growth must be above -100%", rate],
      ]);
      expect(r.models).toEqual([]);
      expect(() => diagnoseModels(r.models, r.book, r.resolved)).not.toThrow();
    }
    const nearly = parse(text.replace("growth 8%", "growth -99.99%"));
    expect(nearly.diagnostics).toEqual([]);
    expect(() => diagnoseModels(nearly.models, nearly.book, nearly.resolved)).not.toThrow();
  });

  it("refuses a tax rate above 100%", () => {
    const text = dcfCases[0]!.text.replace("tax 25%", "tax 100.01%");
    const r = parse(text);
    expect(r.diagnostics.map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
      ["invalid-amount", "A tax rate can't be above 100%", "100.01%"],
    ]);
    expect(parse(dcfCases[0]!.text.replace("tax 25%", "tax 100%")).diagnostics).toEqual([]);
  });

  it("refuses an exit multiple too large to hold exactly", () => {
    expect(problems(dcfCases[0]!.text.replace("terminal growth 2.5%", `terminal multiple ${"9".repeat(20)}x`))).toEqual([
      `"${"9".repeat(20)}x" isn't a multiple, e.g. 8x or 8.5x`,
    ]);
  });

  it("keeps the entries below a model apart from it", () => {
    const r = parse(`${dcfCases[0]!.text}\nJan 2 Pay rent: Rent Expense 100 / Cash 100\n`);
    expect(r.models).toHaveLength(1);
    expect(r.book.entries).toHaveLength(1);
  });
});
