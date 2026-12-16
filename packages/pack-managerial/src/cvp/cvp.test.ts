import { applyChanges, defaultSettings, diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compare, fraction, mul, sub } from "../exact.js";
import type { Fraction } from "../exact.js";
import { managerialPack } from "../index.js";
import { formatPercentOf, formatQuantity, formatRatio } from "../quantity.js";
import { approx, cvpFigures, roundNumberAbove, shownUnits, unitPlaces } from "./cvp.js";
import { cvpChanges, writeMix, writeUnitAmount } from "./edit.js";
import type { CvpInputs } from "./read.js";
import { cvpSettings } from "./settings.js";
import { cvpForShow } from "./show.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const read = (text: string) => parse(text, defaultSettings(), { today: new Date(2027, 0, 1) });
const blocks = (r: ParseResult) => r.models.filter((m): m is Model<CvpInputs> => m.kind === "cvp");
const one = (text: string) => {
  const r = read(text);
  expect(r.diagnostics).toEqual([]);
  return { r, model: blocks(r)[0]!, f: cvpFigures(blocks(r)[0]!.data, r.resolved) };
};
const findings = (r: ParseResult) => diagnoseModels(r.models, r.book, r.resolved).map((d) => [d.code, d.severity, d.message]);
const problems = (text: string) => read(text).diagnostics.map((d) => [d.code, d.message]);
/** The text a diagnostic points at. */
const pointedAt = (text: string) => {
  const d = read(text).diagnostics[0]!;
  return text.slice(d.target.source!.from, d.target.source!.to);
};

const RIDGELINE = `cvp "Ridgeline Snowshoes"
  price 120
  variable-cost 78
  fixed-costs 210,000
  sales 7,000 units
  target-profit 45,000 after-tax
  tax 25%
  capacity 9,000 units
show cvp
`;

const FERNWOOD = `cvp "Fernwood Candles"
  product "Pillar" price 18 variable-cost 7.50 mix 4
  product "Jar" price 24 variable-cost 11 mix 3
  product "Tealight set" price 9 variable-cost 4.25 mix 1
  fixed-costs 182,000
  sales 20,800 units
show cvp
`;

const NORTHGATE = `set cvp.mixBasis sales

cvp "Northgate Print Shop"
  product "Posters" price 25 variable-cost 15 mix 60%
  product "Banners" price 80 variable-cost 36 mix 40%
  fixed-costs 92,000
  sales 180,000
show cvp
`;

const dollarsOf = (f: Fraction) => approx(f) / 100;

describe("reading a cvp block", () => {
  it("reads one product with every line", () => {
    const { model } = one(RIDGELINE);
    expect(model.name).toBe("Ridgeline Snowshoes");
    const d = model.data;
    expect(d.single).toBe(true);
    expect(d.products.map((p) => [p.name, dollarsOf(p.price), dollarsOf(p.variableCost), p.mix])).toEqual([["Ridgeline Snowshoes", 120, 78, undefined]]);
    expect([d.fixedCosts, d.sales, d.target, d.tax, d.capacity]).toEqual([21_000_000, { kind: "units", units: 7_000 }, { cents: 4_500_000, afterTax: true }, 2_500, 9_000]);
    expect(RIDGELINE.slice(d.products[0]!.sources.price.from, d.products[0]!.sources.price.to)).toBe("120");
    expect(RIDGELINE.slice(d.sources.fixedCosts.from, d.sources.fixedCosts.to)).toBe("210,000");
    expect(RIDGELINE.slice(d.sources.sales!.from, d.sources.sales!.to)).toBe("7,000");
  });

  it("reads several products, with the options on a product line in any order", () => {
    const text = FERNWOOD.replace('"Jar" price 24 variable-cost 11 mix 3', '"Jar" mix 3 variable-cost 11 price 24');
    const { model } = one(text);
    expect(model.data.single).toBe(false);
    expect(model.data.mixBasis).toBe("units");
    expect(model.data.products.map((p) => [p.name, dollarsOf(p.price), dollarsOf(p.variableCost), approx(p.mix!)])).toEqual([
      ["Pillar", 18, 7.5, 4],
      ["Jar", 24, 11, 3],
      ["Tealight set", 9, 4.25, 1],
    ]);
    const jar = model.data.products[1]!;
    expect(text.slice(jar.sources.mix!.from, jar.sources.mix!.to)).toBe("3");
  });

  it("reads mix shares as percentages or plain weights with the sales basis", () => {
    const { model } = one(NORTHGATE);
    expect(model.data.mixBasis).toBe("sales");
    expect(model.data.mixPercent).toBe(true);
    expect(model.data.products.map((p) => p.mix)).toEqual([fraction(3, 5), fraction(2, 5)]);
    const plain = one(NORTHGATE.replace("mix 60%", "mix 1.5").replace("mix 40%", "mix 1")).model;
    expect(plain.data.mixPercent).toBe(false);
    expect(plain.data.products.map((p) => p.mix)).toEqual([fraction(3, 2), fraction(1)]);
  });

  it("reads amounts per unit to four places, with a dollar sign, and sales in dollars", () => {
    const { model } = one('cvp "Lab"\n  price $1.2575\n  variable-cost 0.8425\n  fixed-costs 1,000.50\n  sales 12,000\n');
    expect([model.data.products[0]!.price, model.data.products[0]!.variableCost]).toEqual([fraction(12_575, 100), fraction(8_425, 100)]);
    expect([model.data.fixedCosts, model.data.sales]).toEqual([100_050, { kind: "dollars", cents: 1_200_000 }]);
  });

  const bad: [string, string, string, string][] = [
    ["a header without a name", "cvp \"\"\n  price 1\n", "unreadable-line", 'Write the cvp line as: cvp "Name"'],
    ["a header with more after the name", 'cvp "A" by quarter\n  price 1\n', "unreadable-line", 'Write the cvp line as: cvp "Name"'],
    ["an unknown line", 'cvp "A"\n  revenue 10\n', "unreadable-line", "A cvp block's lines start with price, variable-cost, product, fixed-costs, sales, target-profit, tax or capacity"],
    ["a line written twice", 'cvp "A"\n  price 10\n  price 11\n  variable-cost 4\n  fixed-costs 100\n', "unreadable-line", "A cvp block has only one price line"],
    ["a price of zero", 'cvp "A"\n  price 0\n  variable-cost 4\n  fixed-costs 100\n', "invalid-amount", "A price must be above zero"],
    ["a price with five places", 'cvp "A"\n  price 1.23456\n  variable-cost 4\n  fixed-costs 100\n', "invalid-amount", '"1.23456" has more than 4 decimal places'],
    ["a negative variable cost", 'cvp "A"\n  price 10\n  variable-cost -4\n  fixed-costs 100\n', "invalid-amount", '"-4" can\'t be negative here'],
    ["negative fixed costs", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs -100\n', "invalid-amount", "Fixed costs can't be negative"],
    ["fixed costs with a word after them", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100 a year\n', "unreadable-line", "Write the fixed costs line as: fixed-costs 210,000"],
    ["sales of zero dollars", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  sales 0\n', "invalid-amount", "Sales must be above zero"],
    ["sales of zero units", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  sales 0 units\n', "invalid-amount", "Sales must be above zero"],
    ["part units of sales", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  sales 10.5 units\n', "invalid-amount", '"10.5" must be a whole number'],
    ["sales in pounds", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  sales 10 lb\n', "unreadable-line", "Write the sales line as: sales 7,000 units, or sales 840,000 for sales dollars"],
    ["a target before or after something else", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  target-profit 10 pre-tax\n', "unreadable-line", "Write the target line as: target-profit 45,000, or target-profit 45,000 after-tax"],
    ["a negative target", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  target-profit -10\n', "invalid-amount", "A target profit can't be negative"],
    ["an after-tax target with no tax", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  target-profit 10 after-tax\n', "unreadable-line", "An after-tax target needs a tax line, such as tax 25%"],
    ["a tax rate of 100%", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  tax 100%\n', "invalid-amount", "A tax rate must be at least 0% and below 100%"],
    ["a tax rate without a percent sign", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  tax 25\n', "invalid-amount", '"25" needs a % sign, e.g. 8%'],
    ["capacity without units", 'cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  capacity 900\n', "unreadable-line", "Write the capacity line as: capacity 9,000 units"],
    ["both price and product lines", 'cvp "A"\n  price 10\n  product "B" price 1 variable-cost 0 mix 1\n  fixed-costs 100\n', "unreadable-line", "A cvp block has either price and variable-cost lines for one product, or product lines for several, not both"],
    ["neither price nor product lines", 'cvp "A"\n  fixed-costs 100\n', "unreadable-line", "A cvp block needs price and variable-cost lines, or a product line for each of two or more products"],
    ["a price without a variable cost", 'cvp "A"\n  price 10\n  fixed-costs 100\n', "unreadable-line", "A cvp block with one product needs a variable-cost line"],
    ["one product line", 'cvp "A"\n  product "B" price 1 variable-cost 0 mix 1\n  fixed-costs 100\n', "unreadable-line", "List at least two products, or write one product with price and variable-cost lines"],
    ["no fixed costs", 'cvp "A"\n  price 10\n  variable-cost 4\n', "unreadable-line", "A cvp block needs a fixed-costs line"],
    ["a product line missing its mix", 'cvp "A"\n  product "B" price 1 variable-cost 0\n  product "C" price 1 variable-cost 0 mix 1\n  fixed-costs 1\n', "unreadable-line", 'Write each product as: product "Name" price 18 variable-cost 7.50 mix 4'],
    ["a product line with an option twice", 'cvp "A"\n  product "B" price 1 price 2 mix 1\n  product "C" price 1 variable-cost 0 mix 1\n  fixed-costs 1\n', "unreadable-line", 'Write each product as: product "Name" price 18 variable-cost 7.50 mix 4'],
    ["a product listed twice", 'cvp "A"\n  product "B" price 1 variable-cost 0 mix 1\n  product "b" price 1 variable-cost 0 mix 1\n  fixed-costs 1\n', "unreadable-line", '"b" is listed more than once'],
    ["a mix of zero", 'cvp "A"\n  product "B" price 1 variable-cost 0 mix 0\n  product "C" price 1 variable-cost 0 mix 1\n  fixed-costs 1\n', "invalid-amount", "A mix weight must be above zero"],
    ["a percentage mix with the units basis", 'cvp "A"\n  product "B" price 1 variable-cost 0 mix 60%\n  product "C" price 1 variable-cost 0 mix 1\n  fixed-costs 1\n', "invalid-amount", '"60%" is a share of sales dollars. Write the mix in whole units, or add set cvp.mixBasis sales.'],
    ["a part unit of mix with the units basis", 'cvp "A"\n  product "B" price 1 variable-cost 0 mix 1.5\n  product "C" price 1 variable-cost 0 mix 1\n  fixed-costs 1\n', "invalid-amount", '"1.5" must be a whole number'],
    ["percentages and plain weights together", 'set cvp.mixBasis sales\ncvp "A"\n  product "B" price 1 variable-cost 0 mix 60%\n  product "C" price 1 variable-cost 0 mix 2\n  fixed-costs 1\n', "unreadable-line", "Write every product's mix as a percentage, or every one as a plain weight"],
  ];
  for (const [what, text, code, message] of bad) {
    it(`flags ${what}`, () => {
      expect(problems(text)).toEqual([[code, message]]);
      expect(read(text).models).toEqual([]);
    });
  }

  it("points a bad value's finding at the value itself", () => {
    expect(pointedAt('cvp "A"\n  price 0\n  variable-cost 4\n  fixed-costs 100\n')).toBe("0");
    expect(pointedAt('cvp "A"\n  price 10\n  variable-cost 4\n  fixed-costs 100\n  target-profit 10 after-tax\n')).toBe("target-profit 10 after-tax");
  });

  it("reads a block with Windows line endings", () => {
    const { f } = one(RIDGELINE.replace(/\n/g, "\r\n"));
    expect(f.breakEven!.sales).toBe(60_000_000);
  });
});

describe("postings whose account starts with cvp", () => {
  const chart = 'account "CVP Study Costs" expense\n';
  for (const registered of [true, false]) {
    it(`reads CVP Study Costs at the first column as a posting, with the pack ${registered ? "registered" : "not registered"}`, () => {
      if (!registered) unregisterPack(managerialPack.id);
      try {
        const r = read(`${chart}\nJan 2 Study\nCVP Study Costs 500\n    Cash 500\n`);
        expect(r.diagnostics).toEqual([]);
        expect(r.models).toEqual([]);
        expect(r.book.entries.map((e) => e.lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`))).toEqual([["dr cvp-study-costs 500", "cr cash 500"]]);
      } finally {
        registerPack(managerialPack);
      }
    });
  }
});

describe("cost-volume-profit figures", () => {
  it("shows target units by cvp.unitRounding: 6,429 rounded up, 6,429 to the nearest, 6,428.57 exactly", () => {
    const units = (rounding: string) => {
      const { f } = one(`set cvp.unitRounding ${rounding}\n\n${RIDGELINE}`);
      return formatQuantity(f.target!.units);
    };
    expect([units("up"), units("nearest"), units("exact")]).toEqual(["6,429", "6,429", "6,428.57"]);
  });

  it("rounds units up, to the nearest, or to two places, from the exact figure", () => {
    const q = fraction(2_122_449, 1_000);
    expect([shownUnits(q, "up"), shownUnits(q, "nearest"), shownUnits(q, "exact")]).toEqual([fraction(2_123), fraction(2_122), fraction(212_245, 100)]);
    expect(shownUnits(fraction(5_000), "up")).toEqual(fraction(5_000));
    expect(shownUnits(fraction(1, 2), "nearest")).toEqual(fraction(1));
  });

  it("finds no break-even when price is below variable cost, and says so", () => {
    const text = 'cvp "Loss leader"\n  price 10\n  variable-cost 12\n  fixed-costs 1,000\n  sales 100 units\n  target-profit 500\n';
    const { r, f } = one(text);
    expect([f.breaksEven, f.breakEven, f.target, f.marginOfSafety, f.leverage]).toEqual([false, undefined, undefined, undefined, undefined]);
    expect(f.level!.statement).toEqual({ sales: 100_000, variableCosts: 120_000, margin: -20_000, fixedCosts: 100_000, income: -120_000 });
    expect(findings(r)).toEqual([
      ["cvp-no-break-even", "error", "The price (10.00) is at or below the variable cost (12.00), so there is no contribution margin and no sales level breaks even"],
    ]);
  });

  it("warns about a product sold at a loss in a mix that still breaks even", () => {
    const text = FERNWOOD.replace('"Tealight set" price 9 variable-cost 4.25', '"Tealight set" price 9 variable-cost 9.50');
    const { r, f } = one(text);
    expect(f.breaksEven).toBe(true);
    expect(findings(r)).toEqual([
      ["cvp-negative-margin", "warning", "Tealight set sells at 9.00, at or below its variable cost of 9.50, so each unit sold adds nothing toward fixed costs"],
    ]);
    const d = diagnoseModels(r.models, r.book, r.resolved)[0]!;
    expect(text.slice(d.target.source!.from, d.target.source!.to)).toBe('product "Tealight set" price 9 variable-cost 9.50 mix 1');
  });

  it("flags a mix whose composite margin is negative, once, at the block", () => {
    const text = 'cvp "Clearance"\n  product "A" price 10 variable-cost 12 mix 1\n  product "B" price 10 variable-cost 9 mix 1\n  fixed-costs 100\n';
    const { r } = one(text);
    expect(findings(r).map(([code]) => code)).toEqual(["cvp-no-break-even", "cvp-negative-margin"]);
    expect(findings(r)[0]![2]).toBe("The composite unit's contribution margin ((1.00)) is zero or negative, so no sales level breaks even");
  });

  it("warns when break-even, the target or sales are above capacity", () => {
    const { r } = one(RIDGELINE.replace("capacity 9,000 units", "capacity 6,000 units"));
    expect(findings(r)).toEqual([["cvp-over-capacity", "warning", "The target (6,429 units) and sales (7,000 units) are above capacity of 6,000 units"]]);
    const all = one(RIDGELINE.replace("capacity 9,000 units", "capacity 4,000 units")).r;
    expect(findings(all)[0]![2]).toBe("Break-even (5,000 units), the target (6,429 units) and sales (7,000 units) are above capacity of 4,000 units");
  });

  it("hints when sales are below break-even, in the units they are written in", () => {
    const { r } = one(RIDGELINE.replace("sales 7,000 units", "sales 4,000 units").replace(/  target.*\n  tax.*\n/, ""));
    expect(findings(r)).toEqual([["cvp-below-break-even", "hint", "Sales of 4,000 units are below break-even of 5,000 units: an operating loss of 42,000 and a negative margin of safety"]]);
  });

  it("works a sales level written in dollars out to part units for one product", () => {
    const { f } = one('cvp "A"\n  price 120\n  variable-cost 78\n  fixed-costs 210,000\n  sales 850,000\n');
    expect(formatQuantity(f.level!.units)).toBe("7,083.33");
    expect(f.level!.statement).toEqual({ sales: 85_000_000, variableCosts: 55_250_000, margin: 29_750_000, fixedCosts: 21_000_000, income: 8_750_000 });
    expect(formatQuantity(f.marginOfSafety!.units)).toBe("2,083.33");
    expect(f.marginOfSafety!.dollars).toBe(25_000_000);
    expect(formatRatio(f.leverage!, 2)).toBe("3.40");
  });

  it("splits a units mix's sales in dollars by composite units", () => {
    const { f } = one(FERNWOOD.replace("sales 20,800 units", "sales 397,800"));
    expect(f.level!.productUnits.map(formatQuantity)).toEqual(["10,400", "7,800", "2,600"]);
    expect(f.level!.statement.income).toBe(4_095_000);
  });

  it("splits a sales mix's sales in units by the unit mix its shares imply", () => {
    const { f } = one(NORTHGATE.replace("sales 180,000", "sales 5,220 units"));
    expect(f.level!.productUnits.map(formatQuantity)).toEqual(["4,320", "900"]);
    expect(f.level!.statement).toMatchObject({ sales: 18_000_000, margin: 8_280_000, income: -920_000 });
  });

  it("treats a 0% tax as no tax on an after-tax target", () => {
    const { f } = one(RIDGELINE.replace("tax 25%", "tax 0%"));
    expect(f.target!.beforeTaxShown).toBe(4_500_000);
    expect(formatQuantity(f.target!.units)).toBe("6,072");
  });

  it("gives the weighted ratio of a sales mix and the composite of a units mix", () => {
    expect(formatPercentOf(one(NORTHGATE).f.marginRatio)).toBe("46%");
    const fern = one(FERNWOOD).f;
    expect(formatPercentOf(fern.marginRatio)).toBe("56.05%");
    // Per unit of all products: the composite over its eight units.
    expect(fern.perUnit.price).toEqual(fraction(15_300 * 1, 8));
  });

  it("foots every statement so its lines add up as shown, each within a cent of its exact figure", () => {
    let seed = 7;
    const next = (n: number) => ((seed = (seed * 48_271) % 2_147_483_647), seed % n);
    for (let i = 0; i < 300; i++) {
      const p = 100 + next(99_900);
      const v = next(p + 2_000);
      const several = next(2) === 1;
      const lines = several
        ? `  product "A" price ${p / 100} variable-cost ${v / 100} mix ${1 + next(5)}\n  product "B" price ${(p + 37) / 100} variable-cost ${(v + 11) / 100} mix ${1 + next(5)}\n`
        : `  price ${p / 100}\n  variable-cost ${v / 100}\n`;
      const sales = next(2) ? `${1 + next(9_999)} units` : `${(1 + next(9_999_999)) / 100}`;
      const text = `cvp "Random"\n${lines}  fixed-costs ${next(500_000) / 100}\n  sales ${sales}\n`;
      const r = read(text);
      expect(r.diagnostics, text).toEqual([]);
      const f = cvpFigures(blocks(r)[0]!.data, r.resolved);
      const s = f.level!.statement;
      expect(s.sales - s.variableCosts, text).toBe(s.margin);
      expect(s.margin - s.fixedCosts, text).toBe(s.income);
      // Within `cents` of the exact figure. With several products the total column adds the footed product columns (rule 4), so it can be a cent off per product.
      const near = (shown: number, exact: Fraction, cents = 1) => {
        const d = sub(fraction(shown), exact);
        return compare(mul(d, d), fraction(cents * cents)) <= 0;
      };
      const products = f.level!.products.length;
      expect(near(s.income, f.level!.exactIncome, products), text).toBe(true);
      expect(near(s.sales, f.level!.exactSales, products), text).toBe(true);
      if (several) {
        const units = f.level!.productUnits;
        f.products.forEach((x, i) => expect(near(f.level!.products[i]!.sales, mul(units[i]!, x.price)), text).toBe(true));
        for (const c of f.level!.products) expect(c.sales - c.variableCosts, text).toBe(c.margin);
        expect(f.level!.products.reduce((t, c) => t + c.sales, 0), text).toBe(s.sales);
      }
      if (f.breakEven && !f.basis.startsWith("single")) {
        expect(f.breakEven.products.reduce((t, x) => t + x.sales, 0), text).toBe(f.breakEven.sales);
      }
    }
  });
});

describe("the chart's width", () => {
  it("is the capacity when there is one", () => {
    expect(one(RIDGELINE).f.chartUnits).toBe(9_000);
  });

  it("is otherwise a round number past 1.5 times break-even and 1.2 times sales", () => {
    expect(one(FERNWOOD).f.chartUnits).toBe(50_000);
    expect(one(RIDGELINE.replace("  capacity 9,000 units\n", "")).f.chartUnits).toBe(10_000);
    expect(one('cvp "A"\n  price 10\n  variable-cost 12\n  fixed-costs 100\n').f.chartUnits).toBe(1_000);
  });

  it("rounds up to 1, 2 or 5 times a power of ten", () => {
    expect([8_400, 7_500, 25_471.5, 1, 0.5, 2, 3, 10, 11].map((x) => roundNumberAbove(fraction(Math.round(x * 10), 10)))).toEqual([
      10_000, 10_000, 50_000, 1, 1, 2, 5, 10, 20,
    ]);
  });
});

describe("writing a changed cvp block back", () => {
  const change = (text: string, edit: (d: CvpInputs) => CvpInputs) => {
    const model = blocks(read(text))[0]!;
    return applyChanges(text, cvpChanges(text, model, edit(model.data)));
  };
  const withProduct = (d: CvpInputs, i: number, patch: Partial<CvpInputs["products"][number]>): CvpInputs => ({
    ...d,
    products: d.products.map((p, j) => (j === i ? { ...p, ...patch } : p)),
  });

  it("rewrites only the price, keeping its style", () => {
    expect(change(RIDGELINE, (d) => withProduct(d, 0, { price: fraction(12_005) }))).toBe(RIDGELINE.replace("price 120", "price 120.05"));
    expect(change(RIDGELINE, (d) => withProduct(d, 0, { variableCost: fraction(7_900) }))).toBe(RIDGELINE.replace("variable-cost 78", "variable-cost 79"));
  });

  it("rewrites a product's price, variable cost or mix in place", () => {
    expect(change(FERNWOOD, (d) => withProduct(d, 0, { variableCost: fraction(800) }))).toBe(FERNWOOD.replace("variable-cost 7.50", "variable-cost 8.00"));
    expect(change(FERNWOOD, (d) => withProduct(withProduct(d, 0, { mix: fraction(5) }), 1, { mix: fraction(2) }))).toBe(
      FERNWOOD.replace("mix 4", "mix 5").replace("mix 3", "mix 2"),
    );
    expect(change(NORTHGATE, (d) => withProduct(withProduct(d, 0, { mix: fraction(61, 100) }), 1, { mix: fraction(39, 100) }))).toBe(
      NORTHGATE.replace("mix 60%", "mix 61%").replace("mix 40%", "mix 39%"),
    );
  });

  it("rewrites fixed costs and the sales level", () => {
    expect(change(RIDGELINE, (d) => ({ ...d, fixedCosts: 21_100_000 }))).toBe(RIDGELINE.replace("210,000", "211,000"));
    expect(change(RIDGELINE, (d) => ({ ...d, sales: { kind: "units", units: 7_010 } }))).toBe(RIDGELINE.replace("sales 7,000 units", "sales 7,010 units"));
    expect(change(NORTHGATE, (d) => ({ ...d, sales: { kind: "dollars", cents: 18_100_050 } }))).toBe(NORTHGATE.replace("sales 180,000", "sales 181,000.50"));
  });

  it("makes no change when nothing changed", () => {
    const model = blocks(read(FERNWOOD))[0]!;
    expect(cvpChanges(FERNWOOD, model, model.data)).toEqual([]);
  });

  it("writes amounts per unit in the style of the value they replace", () => {
    expect(writeUnitAmount(fraction(12_005), "120")).toBe("120.05");
    expect(writeUnitAmount(fraction(800), "7.50")).toBe("8.00");
    expect(writeUnitAmount(fraction(8_475, 100), "$0.8425")).toBe("$0.8475");
    expect(writeUnitAmount(fraction(123_400), "1,000")).toBe("1,234");
    expect(writeUnitAmount(fraction(1, 2), "0")).toBe("0.005");
    expect([writeMix(fraction(5), "4"), writeMix(fraction(61, 100), "60%"), writeMix(fraction(7, 4), "1.5")]).toEqual(["5", "61%", "1.75"]);
  });

  it("needs as many places as an amount per unit has", () => {
    expect([unitPlaces(fraction(750)), unitPlaces(fraction(8_425, 100)), unitPlaces(fraction(1, 2)), unitPlaces(fraction(1, 3))]).toEqual([2, 4, 3, 4]);
  });
});

describe("show cvp", () => {
  it("draws the block its option names, or the nearest one above", () => {
    const r = read(`${RIDGELINE}\n${FERNWOOD}show cvp: ridgeline snowshoes\nshow cvp: Nobody\n`);
    expect(r.diagnostics).toEqual([]);
    expect(r.shows.map((s) => cvpForShow(r.models, s)?.name)).toEqual(["Ridgeline Snowshoes", "Fernwood Candles", "Ridgeline Snowshoes", undefined]);
  });
});

describe("the cvp settings", () => {
  it("default as the plan proposes", () => {
    expect(cvpSettings(defaultSettings())).toEqual({
      unitRounding: "up",
      mixBasis: "units",
      chart: "cost-volume-profit",
      ratioDecimals: 2,
      priceStep: 5,
      fixedStep: 100_000,
      unitStep: 10,
    });
  });

  it("are read from set lines as they are spelled", () => {
    const r = read(
      "set cvp.unitRounding exact\nset cvp.mixBasis sales\nset cvp.chart profit-volume\nset cvp.ratioDecimals 3\nset cvp.priceStep 0.25\nset cvp.fixedStep 5,000\nset cvp.unitStep 1000\n",
    );
    expect(r.diagnostics).toEqual([]);
    expect(cvpSettings(r.resolved)).toEqual({
      unitRounding: "exact",
      mixBasis: "sales",
      chart: "profit-volume",
      ratioDecimals: 3,
      priceStep: 25,
      fixedStep: 500_000,
      unitStep: 1_000,
    });
  });

  it("show operating leverage to cvp.ratioDecimals places", () => {
    const { f } = one(`set cvp.ratioDecimals 4\n\n${FERNWOOD}`);
    expect(formatRatio(f.leverage!, 4)).toBe("5.4444");
  });
});

describe("findings from the independent review of the cvp block", () => {
  it("C3: reports figures too large to show as cvp-too-large, and never throws", () => {
    const text = 'cvp "Huge"\n  price 10\n  variable-cost 9.9999\n  fixed-costs 999,999,999\n  sales 10 units\n';
    const r = read(text);
    expect(r.diagnostics).toEqual([]);
    expect(() => diagnoseModels(r.models, r.book, r.resolved)).not.toThrow();
    expect(() => cvpFigures(blocks(r)[0]!.data, r.resolved)).not.toThrow();
    const found = findings(r);
    expect(found.map(([code, severity]) => [code, severity])).toEqual([["cvp-too-large", "error"]]);
    const d = diagnoseModels(r.models, r.book, r.resolved)[0]!;
    expect(text.slice(d.target.source!.from, d.target.source!.to)).toBe('cvp "Huge"');
  });

  it("C3: still reports what can be worked out beside what is too large", () => {
    // Break-even sales are past 2^53 cents; the statement at ten units is not.
    const { f } = { f: cvpFigures(blocks(read('cvp "Huge"\n  price 10\n  variable-cost 9.9999\n  fixed-costs 999,999,999\n  sales 10 units\n'))[0]!.data) };
    expect(f.breakEven).toBeUndefined();
    expect(f.tooLarge).toEqual(["break-even"]);
    expect(f.level!.statement.sales).toBe(10_000);
  });

  it("L1: foots the margin of safety in dollars as printed, sales shown less break-even sales shown", () => {
    const { f } = one('cvp "Foot"\n  price 3\n  variable-cost 1\n  fixed-costs 1,000.01\n  sales 2,000\n');
    expect([f.level!.statement.sales, f.breakEven!.sales]).toEqual([200_000, 150_002]);
    expect(f.marginOfSafety!.dollars).toBe(49_998);
  });

  it("L2: shows units-mix break-even units that break even, as composite units rounded up times each weight", () => {
    const { f } = one('cvp "Mixed"\n  product "X" price 10 variable-cost 110 mix 1\n  product "Y" price 60.50 variable-cost 10 mix 2\n  fixed-costs 1,000.40\n');
    expect(f.breakEven!.products.map((p) => formatQuantity(p.units))).toEqual(["1,001", "2,002"]);
    expect(formatQuantity(f.breakEven!.units)).toBe("3,003");
    const margin = f.products.reduce((t, p, i) => t + approx(mul(p.margin, f.breakEven!.products[i]!.units)), 0);
    expect(margin).toBeGreaterThanOrEqual(100_040);
  });

  it("L2: the units shown reach break-even and the target for any units mix", () => {
    let seed = 11;
    const next = (n: number) => ((seed = (seed * 48_271) % 2_147_483_647), seed % n);
    for (let i = 0; i < 200; i++) {
      const products = Array.from({ length: 2 + next(3) }, (_, j) => {
        const price = 100 + next(20_000);
        return `  product "P${j}" price ${price / 100} variable-cost ${next(price + 3_000) / 100} mix ${1 + next(6)}`;
      });
      const text = `cvp "Random mix"\n${products.join("\n")}\n  fixed-costs ${(1 + next(9_999_999)) / 100}\n  target-profit ${next(500_000) / 100}\n`;
      const r = read(text);
      expect(r.diagnostics, text).toEqual([]);
      const f = cvpFigures(blocks(r)[0]!.data, r.resolved);
      if (!f.breaksEven) continue;
      const covered = (units: Fraction[]) => f.products.reduce((t, p, k) => t.concat([mul(p.margin, units[k]!)]), [] as Fraction[]);
      const total = (parts: Fraction[]) => parts.reduce((a, b) => fraction(a.num * b.den + b.num * a.den, a.den * b.den), fraction(0));
      const fixed = fraction(blocks(r)[0]!.data.fixedCosts);
      expect(compare(total(covered(f.breakEven!.products.map((p) => p.units))), fixed), text).toBeGreaterThanOrEqual(0);
      expect(compare(total(covered(f.target!.products.map((p) => p.units))), fraction(blocks(r)[0]!.data.fixedCosts + blocks(r)[0]!.data.target!.cents)), text).toBeGreaterThanOrEqual(0);
    }
  });

  it("L5: rounds a rewritten mix percentage rather than cutting it off", () => {
    expect(writeMix(fraction(2, 3), "60%")).toBe("66.67%");
    expect(writeMix(fraction(1, 3), "40%")).toBe("33.33%");
    expect(writeMix(fraction(5, 9), "50%")).toBe("55.56%");
  });
});
