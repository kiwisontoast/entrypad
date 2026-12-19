import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { dcfCases, expectedDcf, linkedBase } from "../../../../examples/dcf.ts";
import { financePack } from "../index.js";
import { applyRate, formatDecimal, isqrt, roundHalfUp, toRate } from "@entrypad/core/exact";
import type { Fraction } from "@entrypad/core/exact";
import { bookBase, dcf, dcfGrid, settledAtRoot, valueProjection } from "./dcf.js";
import type { ExactYear } from "./dcf.js";
import type { DcfInputs } from "./read.js";

const examples = new URL("../../../../examples/", import.meta.url);
/** A rate in basis points, as the examples' generator and these tests write rates: bp(900) is 9%. */
const bp = (n: number) => toRate(n * 100);
/** The inputs that are rates, which the generator writes in basis points. */
const RATE_KEYS = new Set(["growth", "margin", "tax", "da", "capex", "workingCapital", "wacc", "terminalGrowth"]);
/** A case's inputs with its rates as `Rate`s. */
const asRates = (listed: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(listed)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, RATE_KEYS.has(k) ? (Array.isArray(v) ? v.map((x: number) => bp(x)) : bp(v as number)) : v]),
  );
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
    const { midYear: _m, method: _t, losses: _l, lossLimit: _ll, ...listed } = c.inputs;
    expect(inputs).toEqual(asRates(listed));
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
      // The generator gives the share in basis points.
      terminalShare: got.terminalShare === undefined ? undefined : got.terminalShare / 100,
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

describe("losses arising before 2018", () => {
  it("are worked out as the independent generator works them out, outside the 80% limit", () => {
    const text = `model "Old losses" years 2017..2023
revenue 1,000,000 growth 0%
operating-margin -10% -20% 0% 0% 15%
tax 21%
d&a 0% of revenue
capex 0% of revenue
working-capital 0% of revenue
wacc 10%
terminal growth 2%
net-debt 0
`;
    const c = {
      name: "Old losses",
      text,
      inputs: { firstYear: 2017, lastYear: 2023, revenue: 100_000_000, growth: [0], margin: [-1000, -2000, 0, 0, 1500], tax: 2100, da: 0, capex: 0, workingCapital: 0, wacc: 1000, terminalGrowth: 200, netDebt: 0, midYear: false, method: "perpetuity" as const },
    };
    const { result, model } = readCase(c);
    expect(result.diagnostics).toEqual([]);
    const got = dcf(model, result.book, result.resolved);
    const want = expectedDcf(c);
    expect(got.years.map((y) => ({ year: y.year, revenue: y.revenue, ebit: y.ebit, fcf: y.fcf }))).toEqual(want.years);
    expect([got.terminal.value, got.enterpriseValue]).toEqual([want.terminalValue, want.enterpriseValue]);
    // 2021 uses the 100,000 from 2017 and 40,000 (80% of the 50,000 left) from 2018; 2022 120,000; 2023 the last 40,000.
    expect(got.years.slice(4).map((y) => y.lossUsed)).toEqual([140_000_00, 120_000_00, 40_000_00]);
  });
});

describe("the value bridge", () => {
  const withRevenue = (revenue: string) => {
    const r = parse(dcfCases[0]!.text.replace("revenue 1,200,000 growth 8%", `revenue ${revenue} growth 8%`));
    expect(r.diagnostics).toEqual([]);
    return dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved);
  };

  it("rounds the terminal value's present value once on its own, and has the cash flows' take the footing cent", () => {
    // The plan's example with 2 cents more revenue, worked exactly: the cash flows are worth 55,504,297.409 cents
    // and the terminal value 171,840,187.494, which round to 297 and 187 but add up to 484.903, so 485. The
    // terminal value's present value stays 1,718,401.87 and the cash flows' is 2,273,444.85 less that, 555,042.98.
    // Each year's present value is then its own rounding: they add up to 555,042.98 as they stand.
    const got = withRevenue("1,200,000.02");
    expect(got.terminal).toMatchObject({ value: 264_397_429, pv: 171_840_187 });
    expect([got.pvCashFlows, got.enterpriseValue]).toEqual([55_504_298, 227_344_485]);
    expect(got.years.map((y) => y.pv)).toEqual([11_306_422, 11_202_694, 11_099_917, 10_998_082, 10_897_183]);
  });

  it("keeps the terminal value's present value at the terminal value times the factor, rounded once, whatever the cents", () => {
    for (let cents = 0; cents < 100; cents++) {
      const got = withRevenue(`1,200,000.${String(cents).padStart(2, "0")}`);
      const last = got.projection.years[4]!;
      // No losses, so the perpetuity is the final year's free cash flow grown 2.5%, over 9% less 2.5%.
      const tv: Fraction = { num: last.fcf.num * 1025n * 10_000n, den: last.fcf.den * 1000n * 650n };
      const pv: Fraction = { num: tv.num * 100n ** 5n, den: tv.den * 109n ** 5n };
      expect(got.terminal.pv, String(cents)).toBe(roundHalfUp(pv));
      expect(got.pvCashFlows + got.terminal.pv!).toBe(got.enterpriseValue);
      expect(got.years.reduce((s, y) => s + y.pv, 0)).toBe(got.pvCashFlows);
    }
  });
});

describe("mid-year figures from the square root", () => {
  it("are worked out at both bounds of the root, and again to more places when the bounds disagree", () => {
    // 10^33 times the root of 1.09, cut to a whole number: at 30 places the
    // bounds sit a whole unit apart, so they disagree; at 60 they agree, on
    // the true figure.
    const roots: Fraction[] = [];
    const value = (root: Fraction | undefined) => {
      roots.push(root!);
      return (root!.num * 10n ** 33n) / root!.den;
    };
    expect(settledAtRoot(bp(900), true, value, (a, b) => a === b)).toBe(isqrt(109n * 10n ** 64n));
    expect(roots).toHaveLength(4);
  });

  it("need one valuation without mid-year discounting, or where the root is exact", () => {
    let calls = 0;
    const count = () => ++calls;
    settledAtRoot(bp(900), false, count, () => false);
    settledAtRoot(bp(2_100), true, count, () => false);
    expect(calls).toBe(2);
  });
});

describe("value per share", () => {
  /** Revenue of a cent, so every figure sits on a half cent. */
  const tiny = (netDebt: number, shares: number): DcfInputs => ({
    firstYear: 2027,
    lastYear: 2028,
    revenue: 1,
    growth: [bp(0)],
    margin: [bp(5_000)],
    tax: bp(0),
    da: bp(0),
    capex: bp(0),
    workingCapital: bp(0),
    wacc: bp(0),
    multiple: 100,
    netDebt,
    shares,
    sources: {},
  });

  it("comes from the equity value shown, so the two never disagree in sign", () => {
    // Enterprise value is exactly 1.5 cents, shown as 2; less net debt of 2 cents, equity is 0.
    const got = dcf(tiny(2, 1));
    expect([got.enterpriseValue, got.equityValue, got.perShare]).toEqual([2, 0, 0]);
    expect(dcfGrid(got.projection).cells[2]![2]).toBe(0);
  });

  it("rounds the equity value shown over the shares once more", () => {
    // Equity shown is 1 cent over 2 shares: half a cent, which rounds up.
    const got = dcf(tiny(1, 2));
    expect([got.equityValue, got.perShare]).toEqual([1, 1]);
    expect(dcfGrid(got.projection).cells[2]![2]).toBe(1);
  });
});

describe("the tax line", () => {
  it("is EBIT less NOPAT as shown, so it can be a cent from tax rounded on its own, as docs/finance.md explains", () => {
    const r = parse('model "Tax" years 2027..2027\nrevenue 1,000,000.10 growth 8%\noperating-margin 15%\ntax 21%\nwacc 9%\nterminal growth 2%\n');
    expect(r.diagnostics).toEqual([]);
    const got = dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved);
    expect(got.years[0]).toMatchObject({ ebit: 16_200_002, nopat: 12_798_001, tax: 3_402_001 });
    expect(roundHalfUp(applyRate(got.projection.years[0]!.ebit, bp(2_100)))).toBe(3_402_000);
    const section = readFileSync(new URL("../../../../docs/finance.md", import.meta.url), "utf8");
    for (const figure of ["162,000.02", "127,980.01", "34,020.01", "34,020.00"]) expect(section).toContain(figure);
  });
});

describe("the base year from a linked book", () => {
  // Working capital opens at 3,000 (inventory 4,000 less payables 1,000) and ends at 3,500 (5,000 less 1,500).
  const shop = `book "Corner Shop" period 2026-01-01..2026-12-31
open Cash 50,000
open Inventory 4,000
open Accounts Payable 1,000
open Common Stock 53,000

Feb 1 Buy an oven: Equipment 12,000 / Cash 12,000
Mar 1 Sell the old mixer: Cash 500 / Equipment 500
Apr 1 Stock on account: Inventory 3,000 / Accounts Payable 3,000
May 1 Sales: Cash 20,000 / Sales Revenue 20,000
May 1 Cost of the goods sold: Cost of Goods Sold 2,000 / Inventory 2,000
Jun 1 Pay the supplier: Accounts Payable 2,500 / Cash 2,500
Dec 31 Depreciation [adjusting]: Depreciation Expense 1,200 / Accumulated Depreciation, Equipment 1,200
`;
  const linked = `model "Corner Shop outlook" years 2027..2029
base-year from book
revenue growth 5%
operating-margin 20%
tax 25%
wacc 10%
terminal growth 2%
`;

  it("takes capital spending as cash paid less cash received, and an increase in working capital as positive", () => {
    const r = parse(shop);
    expect(r.diagnostics).toEqual([]);
    expect(bookBase(r.book, 2026).book).toEqual({
      name: "Corner Shop",
      period: { start: "2026-01-01", end: "2026-12-31" },
      revenue: 20_000_00,
      operatingIncome: 16_800_00,
      da: 1_200_00,
      capex: 11_500_00,
      nwc: 3_500_00,
      deltaNwc: 500_00,
    });
  });

  it("takes depreciation and amortisation alone from the book, not every noncash adjustment", () => {
    // A gain of 200 on the mixer is an adjustment too (taken off net income), but not depreciation.
    const gain = `account "Gain on Sale of Equipment" revenue group other-revenue
${shop.replace("Mar 1 Sell the old mixer: Cash 500 / Equipment 500", "Mar 1 Sell the old mixer: Cash 700 / Equipment 500, Gain on Sale of Equipment 200")}`;
    const r = parse(gain);
    expect(r.diagnostics).toEqual([]);
    expect(bookBase(r.book, 2026).book).toMatchObject({ da: 1_200_00, capex: 11_300_00 });
  });

  it("shows a fall in working capital as a negative change", () => {
    const r = parse(shop.replace("Jun 1 Pay the supplier: Accounts Payable 2,500 / Cash 2,500", "Jun 1 Wages owed: Wages Expense 2,500 / Wages Payable 2,500"));
    expect(r.diagnostics).toEqual([]);
    // Ends at 5,000 less 6,500 (payables 4,000 and wages 2,500): down 4,500 from 3,000.
    expect(bookBase(r.book, 2026).book).toMatchObject({ nwc: -1_500_00, deltaNwc: -4_500_00 });
  });

  it("is the year before the first projected one, linked or not", () => {
    const r = parse(`${shop}\n${linked}`);
    expect(r.diagnostics).toEqual([]);
    const got = dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved);
    expect([got.base.year, got.base.book?.name, got.years[0]!.year]).toEqual([2026, "Corner Shop", 2027]);
    const { result, model } = readCase(dcfCases[0]!);
    const plain = dcf(model, result.book, result.resolved);
    expect([plain.base.year, plain.base.book, plain.years[0]!.year]).toEqual([2026, undefined, 2027]);
  });
});

describe("the sensitivity grid", () => {
  it("is centred on the model and agrees with the valuation there", () => {
    const { result, model } = readCase(dcfCases[0]!);
    const got = dcf(model, result.book, result.resolved);
    const grid = dcfGrid(got.projection, result.resolved);
    expect(grid.waccs).toEqual([bp(700), bp(800), bp(900), bp(1000), bp(1100)]);
    expect(grid.columns).toEqual([150, 200, 250, 300, 350].map(bp));
    expect(grid.measure).toBe("per-share");
    expect(grid.cells[2]![2]).toBe(got.perShare);
    // Value falls as the WACC rises and rises with growth.
    for (let r = 1; r < 5; r++) expect(grid.cells[r]![2]!).toBeLessThan(grid.cells[r - 1]![2]!);
    for (let k = 1; k < 5; k++) expect(grid.cells[2]![k]!).toBeGreaterThan(grid.cells[2]![k - 1]!);
  });

  it("leaves a cell empty where growth reaches the WACC", () => {
    const { result, model } = readCase(dcfCases[0]!);
    const projection = dcf(model, result.book, result.resolved).projection;
    const grid = dcfGrid(projection, result.resolved, { wacc: bp(350) });
    expect(grid.cells[0]![2]).toBeUndefined();
  });

  it("leaves a cell empty where terminal growth falls to -100% or below, rather than failing", () => {
    const r = parse(`set dcf.growthStep 1%\n\n${dcfCases[0]!.text.replace("terminal growth 2.5%", "terminal growth -99%")}`);
    expect(r.diagnostics).toEqual([]);
    const projection = dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved).projection;
    const grid = dcfGrid(projection, r.resolved);
    expect(grid.columns).toEqual([-10_100, -10_000, -9_900, -9_800, -9_700].map(bp));
    for (const row of grid.cells) {
      expect(row.slice(0, 2)).toEqual([undefined, undefined]);
      for (const cell of row.slice(2)) expect(cell).toEqual(expect.any(Number));
    }
  });

  // The default growth and multiple steps are both 50 (0.5% and 0.5x), so these set the multiple step to 1x to tell them apart.
  const exitMultiple = (multiple: string) =>
    parse(`set dcf.multipleStep 1x\n\n${dcfCases[0]!.text.replace("terminal growth 2.5%", `terminal multiple ${multiple}`)}`);

  it("steps the exit multiple across when the model values the final year by a multiple", () => {
    const r = exitMultiple("7.5x");
    expect(r.diagnostics).toEqual([]);
    const got = dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved);
    const grid = dcfGrid(got.projection, r.resolved);
    expect(grid.axis).toBe("multiple");
    expect(grid.columns).toEqual([550, 650, 750, 850, 950]);
    expect(grid.waccs).toEqual([bp(700), bp(800), bp(900), bp(1000), bp(1100)]);
    expect(grid.cells[2]![2]).toBe(got.perShare);
    // Value rises with the multiple.
    for (let k = 1; k < 5; k++) expect(grid.cells[2]![k]!).toBeGreaterThan(grid.cells[2]![k - 1]!);
  });

  it("leaves a cell empty where the exit multiple falls to 0x or below", () => {
    const r = exitMultiple("1x");
    const grid = dcfGrid(dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved).projection, r.resolved);
    expect(grid.columns).toEqual([-100, 0, 100, 200, 300]);
    for (const row of grid.cells) {
      expect(row.slice(0, 2)).toEqual([undefined, undefined]);
      for (const cell of row.slice(2)) expect(cell).toEqual(expect.any(Number));
    }
  });

  it("has no terminal value when a drag takes growth to -100%", () => {
    const { result, model } = readCase(dcfCases[0]!);
    const v = valueProjection(dcf(model, result.book, result.resolved).projection, result.resolved, { terminalGrowth: bp(-10_000) });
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

  /** The findings with a code, with the text each underlines. */
  const found = (text: string, code: string) => {
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    return diagnoseModels(r.models, r.book, r.resolved)
      .filter((d) => d.code === code)
      .map((d) => [d.severity, d.message, text.slice(d.target.source!.from, d.target.source!.to)]);
  };
  const fresh = dcfCases[4]!.text;
  const DOUBT = "so the valuation is doubtful.";

  it("hints when the terminal value is negative, naming the final year's free cash flow or EBITDA behind it", () => {
    // Worked by hand: with the margin at -12% throughout, every year is a loss and pays no tax.
    // 2031 revenue is 4,630,080, so free cash flow is -555,609.60 + 3% - 4% of revenue + the
    // fall in working capital of 15,724.80, -586,185.60, and the perpetuity that x 1.025 / (12% - 2.5%).
    const losing = fresh.replace("operating-margin -12% -5% 2% 8% 12%", "operating-margin -12%");
    expect(found(losing, "terminal-value-negative")).toEqual([
      [
        "hint",
        `Free cash flow in 2031 is -$586,185.60, so the terminal value is -$6,324,634.11: the model has the business losing cash every year after 2031. A business that never turns cash positive is more likely to be sold or closed, ${DOUBT}`,
        "2.5%",
      ],
    ]);
    // EBITDA is 2031 revenue times -12% + 3%, -416,707.20, and the terminal value 8 times that.
    expect(found(losing.replace("terminal growth 2.5%", "terminal multiple 8x"), "terminal-value-negative")).toEqual([
      ["hint", `EBITDA in 2031 is -$416,707.20, so the exit multiple gives a terminal value of -$3,333,657.60. A multiple of negative earnings isn't a price a buyer would pay, ${DOUBT}`, "8x"],
    ]);
    // Losses in the early years alone leave the terminal value positive.
    expect(found(fresh, "terminal-value-negative")).toEqual([]);
  });

  it("hints when the final year's free cash flow is negative while an exit multiple still values it", () => {
    // Worked by hand: 2031 revenue is 1,763,193.69216; capital spending of 40% of it outweighs
    // NOPAT and D&A, so free cash flow is -449,451.13, while EBITDA is 335,006.80.
    const spending = base.replace("capex 5% of revenue", "capex 40% of revenue").replace("terminal growth 2.5%", "terminal multiple 8x");
    expect(found(spending, "final-cash-flow-negative")).toEqual([
      [
        "hint",
        `Free cash flow in 2031 is -$449,451.13, yet the exit multiple values the business at $2,680,054.41 on its EBITDA. A terminal value assumes the business has settled by its final year, and one still using cash hasn't, ${DOUBT}`,
        "8x",
      ],
    ]);
    expect(found(spending, "terminal-value-negative")).toEqual([]);
    // As a perpetuity the same year makes the terminal value negative, which the other hint says.
    const perpetuity = spending.replace("terminal multiple 8x", "terminal growth 2.5%");
    expect(found(perpetuity, "final-cash-flow-negative")).toEqual([]);
    expect(found(perpetuity, "terminal-value-negative").map(([severity]) => severity)).toEqual(["hint"]);
    // Each can be turned off like any check.
    expect(found(`set diagnostics.final-cash-flow-negative off\n\n${spending}`, "final-cash-flow-negative")).toEqual([]);
  });

  it("hints when a loss carried forward is left after the final year, since the perpetuity uses it in every year after", () => {
    // Fresh Crate ended at 2030: 474,500 is carried into 2029, which uses 62,400, and 2030 uses 279,552,
    // so 132,548 is left. 2031's operating income of 349,440 x 1.025 = 358,176 can use 80% of it, 286,540.80.
    const ended = fresh.replace("2027..2031", "2027..2030").replace("growth 30% 25% 20% 12% 6%", "growth 30% 25% 20% 12%").replace("-12% -5% 2% 8% 12%", "-12% -5% 2% 8%");
    const got = dcf(parse(ended).models[0] as Model<DcfInputs>);
    expect(got.terminal).toMatchObject({ lossUsed: 13_254_800, retaxed: true });
    expect(found(ended, "terminal-value-loss-carryforward")).toEqual([
      [
        "hint",
        "A loss carryforward of $132,548.00 is left after 2030. The terminal value uses it against 2031's operating income, and the growing perpetuity then repeats that tax saving in every later year, as if the loss were never used up. That overstates the terminal value. Extend the projection until the loss is used up.",
        "2027..2030",
      ],
    ]);
    // Run to 2031, the losses are used up within the projection; an exit multiple doesn't tax the years after.
    expect(found(fresh, "terminal-value-loss-carryforward")).toEqual([]);
    expect(found(ended.replace("terminal growth 2.5%", "terminal multiple 8x"), "terminal-value-loss-carryforward")).toEqual([]);
    expect(found(`set dcf.losses benefit\n\n${ended}`, "terminal-value-loss-carryforward")).toEqual([]);
    expect(found(`set diagnostics.terminal-value-loss-carryforward off\n\n${ended}`, "terminal-value-loss-carryforward")).toEqual([]);
  });

  it("hints when a linked book covers less than a year, and warns when the years don't follow it", () => {
    const month = read("sunrise-bakery.entrypad");
    const linked = dcfCases[3]!.text;
    expect(checks(`${month}\n${linked}`)).toEqual([["short-base-year", "hint"]]);
    expect(checks(`${yearBook}\n${linked}`).map(([code]) => code)).not.toContain("short-base-year");
    expect(checks(`${yearBook}\n${linked.replace("2027..2031", "2028..2032")}`)).toContainEqual(["base-year-gap", "warning"]);
  });
});

describe("operating losses", () => {
  const value = (text: string) => {
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    return dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved);
  };
  const fresh = dcfCases[4]!.text;
  /** Fresh Crate for its first three years only, so losses are left over at the end. */
  const short = fresh.replace("2027..2031", "2027..2029").replace("growth 30% 25% 20% 12% 6%", "growth 30% 25% 20%").replace("-12% -5% 2% 8% 12%", "-12% -5% 2%");

  it("pay no tax and are carried forward, offsetting at most 80% of a later year's income", () => {
    const got = value(fresh);
    // Worked by hand: losses of 312,000 and 162,500, then 80% of 2029's 78,000 (62,400) used,
    // tax 21% of 15,600; 2030 uses 80% of 349,440, 279,552; 2031 the last 132,548.
    expect(got.years.map((y) => [y.year, y.tax, y.lossUsed, y.lossAdded])).toEqual([
      [2027, 0, 0, 31_200_000],
      [2028, 0, 0, 16_250_000],
      [2029, 327_600, 6_240_000, 0],
      [2030, 1_467_648, 27_955_200, 0],
      [2031, 8_884_294, 13_254_800, 0],
    ]);
    expect(got.projection.years[4]!.lossLeft).toEqual({ num: 0n, den: 1n });
  });

  it("offset all of a year's income before 2021, and from 2021 at most the limit, rounded down to the cent", () => {
    const got = value(`model "Early" years 2019..2021
revenue 1,000,000.01 growth 0%
operating-margin -50% 10.01%
tax 21%
wacc 10%
terminal growth 2%
`);
    const [loss, before, after] = got.projection.years as [ExactYear, ExactYear, ExactYear];
    // 2019 loses 50,000,000.5 cents. 2020's income of 10,010,000.1001 cents is offset in full.
    expect(loss.lossAdded).toEqual({ num: 100_000_001n, den: 2n });
    expect(before.lossUsed).toEqual(before.ebit);
    expect(before.tax).toEqual({ num: 0n, den: 1n });
    // 2021: 80% of the same income is 8,008,000.08008 cents, rounded down to 8,008,000.
    expect(after.lossUsed).toEqual({ num: 8_008_000n, den: 1n });
    expect(got.years[2]!.tax).toBe(420_420);
  });

  it("arising before 2018 offset all of a year's income from 2021 on, as 26 U.S.C. 172(a)(2)(A) has it", () => {
    const got = value(`model "Older loss" years 2016..2022
revenue 1,000,000 growth 0%
operating-margin -90% 0% 0% 0% 0% 10%
tax 21%
wacc 10%
terminal growth 2%
`);
    // 2016 loses 900,000. 2021 and 2022 earn 100,000 each, and the 2016 loss offsets all of it: no tax, where
    // an 80% limit would tax 20,000 at 21%, 4,200. 700,000 is left, so 2023's 102,000 is untaxed too, and the
    // terminal value is 102,000 / 8% = 1,275,000.00 rather than 97,716 / 8% = 1,221,450.00.
    expect(got.years.slice(5).map((y) => [y.year, y.lossUsed, y.tax, y.fcf])).toEqual([
      [2021, 10_000_000, 0, 10_000_000],
      [2022, 10_000_000, 0, 10_000_000],
    ]);
    expect(got.projection.years[6]!.lossLeft).toEqual({ num: 70_000_000n, den: 1n });
    expect(got.terminal).toMatchObject({ nextFcf: 10_200_000, lossUsed: 10_200_000, value: 127_500_000 });
  });

  it("arising after 2017 offset at most 80% of the income the older ones leave, as 26 U.S.C. 172(a)(2)(B) has it", () => {
    const got = value(`model "Older and newer losses" years 2017..2022
revenue 1,000,000 growth 0%
operating-margin -10% -20% 0% 0% 15%
tax 21%
wacc 10%
terminal growth 2%
`);
    // 2021 earns 150,000. The 100,000 lost in 2017 offsets it in full, and the 200,000 lost in 2018 at most
    // 80% of the 50,000 left, 40,000: tax is 21% of 10,000, 2,100. 2022: 80% of 150,000 of the 160,000 left,
    // tax 21% of 30,000, 6,300. The last 40,000 goes to 2023: 21% of 113,000 is 23,730, so the perpetuity
    // starts from 153,000 - 23,730 = 129,270.
    expect(got.years.slice(4).map((y) => [y.year, y.lossUsed, y.tax])).toEqual([
      [2021, 14_000_000, 210_000],
      [2022, 12_000_000, 630_000],
    ]);
    expect(got.terminal).toMatchObject({ nextFcf: 12_927_000, lossUsed: 4_000_000, retaxed: true, value: 161_587_500 });
  });

  it("left after the final year lower the tax of the year after it, where the perpetuity starts", () => {
    const got = value(short);
    // Worked by hand: 412,100 is left after 2029. 2030's income, 78,000 x 1.025 = 79,950, uses 80% of
    // it, 63,960, so tax is 21% of 15,990, 3,357.90, and the first cash flow 79,950 - 3,357.90 = 76,592.10.
    expect(got.terminal).toMatchObject({ nextFcf: 7_659_210, lossUsed: 6_396_000, value: 80_623_263 });
    // The limit holds in both years, so the year after the last is taxed in the same proportion: 2029's grown.
    expect(got.terminal.retaxed).toBeUndefined();
  });

  it("used up in the final year leave the year after it taxed in full, so the perpetuity doesn't keep the saving", () => {
    const got = value(fresh);
    // 2031 before tax (436,190.66 + 88,842.94), grown 2.5%, less 21% of 2031's operating income grown 2.5%.
    expect(got.terminal).toMatchObject({ nextFcf: 41_856_447, retaxed: true });
    expect(got.terminal.lossUsed).toBeUndefined();
    expect(got.terminal.nextFcf).not.toBe(Math.round(got.years[4]!.fcf * 1.025));
  });

  it("are a tax benefit in their own year with dcf.losses benefit, and offset all of a year's income with dcf.lossLimit 100%", () => {
    const benefit = value(`set dcf.losses benefit

${fresh}`);
    expect([benefit.years[0]!.tax, benefit.years[0]!.fcf, benefit.enterpriseValue]).toEqual([-6_552_000, -23_648_000, 263_284_619]);
    expect(benefit.terminal.retaxed).toBeUndefined();
    const whole = value(`set dcf.lossLimit 100%

${fresh}`);
    expect(whole.years.map((y) => y.tax)).toEqual([0, 0, 0, 0, 10_679_542]);
    expect(whole.enterpriseValue).toBe(261_104_441);
  });
});

describe("figures too large to show", () => {
  const LARGE = 'model "Large Co" years 2027..2031\nrevenue 100,000,000,000 growth 5%\noperating-margin 20%\ntax 21%\nwacc 9%\nterminal growth 8.99%\n';
  const MOST = "$90,071,992,547,409.91";
  const findings = (text: string) => {
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    return diagnoseModels(r.models, r.book, r.resolved)
      .filter((d) => d.code === "model-too-large")
      .map((d) => [d.severity, d.message, text.slice(d.target.source!.from, d.target.source!.to)]);
  };
  const valued = (text: string) => {
    const r = parse(text);
    return { r, got: dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved) };
  };

  it("reports a terminal value too large to show, and shows the years without a value", () => {
    expect(findings(LARGE)).toEqual([["error", `The terminal value comes to more than ${MOST}, the most Entrypad can show, so this model shows no value`, "8.99%"]]);
    const { r, got } = valued(LARGE);
    expect(got.tooLarge).toEqual({ figure: "terminal value", part: "value" });
    expect(got.years[0]!.revenue).toBe(10_500_000_000_000);
    expect([got.terminal.value, got.terminal.pv, got.enterpriseValue, got.equityValue, got.perShare]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(got.years.reduce((s, y) => s + y.pv, 0)).toBe(got.pvCashFlows);
    expect(dcfGrid(got.projection, r.resolved).cells[2]![2]).toBeUndefined();
    // Growth a little further below the WACC brings the value back within reach.
    expect(findings(LARGE.replace("8.99%", "8.9%"))).toEqual([]);
  });

  it("reports an exit multiple's terminal value too large to show", () => {
    const text = LARGE.replace("revenue 100,000,000,000", "revenue 1,000,000,000,000").replace("terminal growth 8.99%", "terminal multiple 9999x");
    expect(findings(text)).toEqual([["error", `The terminal value comes to more than ${MOST}, the most Entrypad can show, so this model shows no value`, "9999x"]]);
  });

  it("reports a projected year too large to show, and then shows none of the model's figures", () => {
    const text = LARGE.replace("100,000,000,000", "90,000,000,000,000");
    expect(findings(text)).toEqual([
      ["error", `The revenue for 2027 comes to more than ${MOST}, the most Entrypad can show, so none of this model's figures are shown`, "90,000,000,000,000"],
    ]);
    const { got } = valued(text);
    expect(got.tooLarge).toEqual({ figure: "revenue", year: 2027, part: "projection" });
    expect(got.years.map((y) => [y.revenue, y.fcf, y.pv])).toEqual(got.years.map(() => [0, 0, 0]));
    expect([got.pvCashFlows, got.enterpriseValue]).toEqual([0, undefined]);
  });

  it("never fails to value or check a model it reads, whatever its assumptions", () => {
    let seed = 3;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
    const rates = ["0%", "-0%", "5%", "-5%", "-99.99%", "-100%", "-150%", "99.99%", "100%", "250%", "8.99%", "9%", "0.01%"];
    // Mostly rates the lines that refuse negatives accept, so most models are read.
    const share = () => (random() < 0.1 ? pick(rates) : pick(["0%", "5%", "99.99%", "100%", "250%", "8.99%", "9%", "0.01%"]));
    let read = 0;
    for (let i = 0; i < 250; i++) {
      const linked = random() < 0.15;
      const lines = [
        `model "F" years 2027..${2027 + Math.floor(random() * 50)}`,
        linked ? `base-year from book\nrevenue growth ${pick(rates)} ${pick(rates)}` : `revenue ${pick(["1", "1,200,000", "90,000,000,000,000", "0"])} growth ${pick(rates)} ${pick(rates)}`,
        `operating-margin ${share()}`,
        `tax ${share()}`,
        `d&a ${share()} of revenue`,
        `capex ${share()} of revenue`,
        `working-capital ${share()} of revenue`,
        `wacc ${share()}`,
        random() < 0.5 ? `terminal growth ${pick(rates)}` : `terminal multiple ${pick(["0.5x", "8x", "100x", "9999x"])}`,
        `net-debt ${pick(["0", "-1,000", "300,000"])}`,
        `shares ${pick(["1", "100,000"])}`,
      ];
      const text = `${random() < 0.3 ? "set dcf.midYear on\n\n" : ""}${linked ? `${yearBook}\n` : ""}${lines.join("\n")}\n`;
      const r = parse(text);
      const model = r.models.find((m) => m.kind === "model") as Model<DcfInputs> | undefined;
      if (!model) continue;
      read++;
      expect(() => diagnoseModels(r.models, r.book, r.resolved), text).not.toThrow();
      expect(() => dcfGrid(dcf(model, r.book, r.resolved).projection, r.resolved), text).not.toThrow();
    }
    expect(read).toBeGreaterThan(80);
  }, 120_000);
});

describe("reading a model", () => {
  const problems = (text: string) => parse(text).diagnostics.map((d) => d.message);

  it("explains what is missing or unreadable", () => {
    expect(problems('model "M" years 2027..2031\nwacc 9%\n')).toEqual([
      "This model needs a revenue line, operating-margin, tax and terminal growth or terminal multiple",
    ]);
    expect(problems('model "M"\n')).toEqual(['Write the model line as: model "Name" years 2027..2031']);
    expect(problems(dcfCases[0]!.text.replace("wacc 9%", "wacc 9.12555%"))[0]).toMatch(/ten-thousandth/);
    expect(problems(dcfCases[0]!.text.replace("wacc 9%", "wacc 9.1255%"))).toEqual([]);
    expect(problems(dcfCases[0]!.text.replace("tax 25%", "taxes 25%"))[0]).toMatch(/isn't part of a model/);
    for (const word of ["constructor", "__proto__", "toString"]) {
      expect(problems(`${dcfCases[0]!.text}${word} anything\n`)[0], word).toMatch(/isn't part of a model/);
    }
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

  it("takes a negative operating margin, year by year, and negative working capital", () => {
    const text = dcfCases[0]!.text.replace("operating-margin 15%", "operating-margin -12% -5% 2%").replace("working-capital 10% of revenue", "working-capital -6% of revenue");
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    const model = r.models[0] as Model<DcfInputs>;
    expect([model.data.margin, model.data.workingCapital]).toEqual([[-1200, -500, 200].map(bp), bp(-600)]);
    expect(text.slice(model.data.sources["margin.0"]!.from, model.data.sources["margin.0"]!.to)).toBe("-12%");
    expect(text.slice(model.data.sources["working-capital"]!.from, model.data.sources["working-capital"]!.to)).toBe("-6%");
    // A margin below -100% is a loss larger than revenue, which is still a margin.
    expect(problems(dcfCases[0]!.text.replace("operating-margin 15%", "operating-margin -150%"))).toEqual([]);
  });

  it("refuses a negative WACC, tax rate, D&A or capital spending, naming the assumption", () => {
    const text = dcfCases[0]!.text;
    const cases = [
      ["wacc 9%", "wacc -9%", "The WACC can't be negative"],
      ["tax 25%", "tax -25%", "A tax rate can't be negative"],
      ["d&a 4% of revenue", "d&a -4% of revenue", "D&A can't be negative"],
      ["capex 5% of revenue", "capex -5% of revenue", "Capital spending can't be negative"],
    ] as const;
    for (const [from, to, message] of cases) expect(problems(text.replace(from, to)), to).toEqual([message]);
  });

  it("refuses an assumption given twice, but takes terminal growth and a terminal multiple together", () => {
    const text = dcfCases[0]!.text;
    expect(problems(`${text}tax 30%\n`)).toEqual(["The model already gives tax above"]);
    expect(problems(`${text}terminal growth 3%\n`)).toEqual(["The model already gives terminal growth above"]);
    expect(problems(`${text}terminal multiple 8x\n`)).toEqual([]);
  });

  it("refuses an exit multiple of 0x", () => {
    for (const multiple of ["0x", "0.00x"]) {
      expect(problems(dcfCases[0]!.text.replace("terminal growth 2.5%", `terminal multiple ${multiple}`)), multiple).toEqual([
        `"${multiple}" isn't a multiple, e.g. 8x or 8.5x`,
      ]);
    }
    expect(problems(dcfCases[0]!.text.replace("terminal growth 2.5%", "terminal multiple 0.01x"))).toEqual([]);
  });

  it("projects at most 50 years, and refuses years that run backwards", () => {
    const text = dcfCases[0]!.text;
    expect(problems(text.replace("2027..2031", "2027..2076"))).toEqual([]);
    for (const years of ["2027..2077", "2031..2027"]) {
      const model = text.replace("2027..2031", years);
      const r = parse(model);
      expect(r.diagnostics.map((d) => [d.message, model.slice(d.target.source!.from, d.target.source!.to)]), years).toEqual([
        ["The projected years run from the first to the last, at most 50 of them, e.g. 2027..2031", years],
      ]);
      expect(r.models).toEqual([]);
    }
  });

  it("refuses shares that aren't a whole number above zero that can be held exactly", () => {
    for (const shares of ["0", "0,000", "1,00", "1.5", "-100", "100k", "100 200", "99,999,999,999,999,999"]) {
      expect(problems(dcfCases[0]!.text.replace("shares 100,000", `shares ${shares}`)), shares).toEqual(["Write it as: shares 100,000"]);
    }
    expect(problems(dcfCases[0]!.text.replace("shares 100,000", "shares 100000"))).toEqual([]);
  });

  it("keeps the entries below a model apart from it", () => {
    const r = parse(`${dcfCases[0]!.text}\nJan 2 Pay rent: Rent Expense 100 / Cash 100\n`);
    expect(r.models).toHaveLength(1);
    expect(r.book.entries).toHaveLength(1);
  });
});
