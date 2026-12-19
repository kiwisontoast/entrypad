import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deferredTaxSamples, deferredTaxShorthand, expectedFor } from "../../../../examples/deferred-tax.ts";
import type { DeferredTaxSample } from "../../../../examples/deferred-tax.ts";
import { intermediatePack } from "../index.js";
import { formatBp } from "../rates.js";
import { deferredTax, deferredTaxForShow, effectiveRate, formatRatio } from "./deferred.js";
import type { DeferredTaxInputs } from "./read.js";

const goldenText = readFileSync(new URL("../../../../examples/deferred-tax.entrypad", import.meta.url), "utf8");
const golden = JSON.parse(readFileSync(new URL("../../../../examples/deferred-tax.expected.json", import.meta.url), "utf8")) as DeferredTaxSample["expected"];

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const blocks = (r: ParseResult) => r.models.filter((m): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax");
const dollars = (cents: number) =>
  `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100).toLocaleString("en-US")}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

describe("the deferred tax goldens in examples/deferred-tax.entrypad", () => {
  it("is what the generator writes", () => {
    expect(goldenText.replace(/\r\n/g, "\n")).toBe(deferredTaxShorthand());
  });

  it("has the figures the generator works out", () => {
    const [sample] = deferredTaxSamples();
    expect(sample!.slug).toBe("deferred-tax");
    expect(golden).toEqual(sample!.expected);
  });

  it("agrees with the generator on losses arising before 2018, which the 80% limit leaves alone", () => {
    // Losses of 100,000 in 2017 and 200,000 in 2018; 2021 uses all of the first and 80% of the 50,000 left.
    const spec = {
      id: "P1",
      name: "Losses either side of 2018",
      note: "",
      first: 2017,
      last: 2023,
      pretax: [-100_000_00, -200_000_00, 0, 0, 150_000_00, 150_000_00, 150_000_00],
      rates: [{ bp: 2100 }],
      differences: [],
      nondeductible: [],
      taxExempt: [],
    };
    const want = expectedFor(spec);
    const block = parse(`deferred-tax "Losses either side of 2018" years 2017..2023
pretax-income -100,000 -200,000 0 0 150,000 150,000 150,000
rate 21%
`);
    expect(block.diagnostics).toEqual([]);
    const result = deferredTax(blocks(block)[0]!.data, block.book, block.resolved);
    expect(result.years.map((y) => [y.year, dollars(y.lossUsed), dollars(y.current)])).toEqual(want.years.map((y) => [y.year, y.lossUsed, y.currentTax]));
    expect(want.years.map((y) => y.lossUsed)).toEqual(["0.00", "0.00", "0.00", "0.00", "140,000.00", "120,000.00", "40,000.00"]);
  });

  let r: ParseResult;
  beforeAll(() => {
    r = parse(goldenText);
  });

  it("reads every block without a problem, and finds nothing to flag", () => {
    expect(r.diagnostics).toEqual([]);
    expect(blocks(r).map((b) => b.name)).toEqual(golden.cases.map((c) => c.name));
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
  });

  for (const [i, want] of golden.cases.entries()) {
    it(`agrees with the independent figures for ${want.id}, ${want.name}`, () => {
      const result = deferredTax(blocks(r)[i]!.data, r.book, r.resolved);
      expect(result.years.map((y) => y.year)).toEqual(want.years.map((y) => y.year));
      result.years.forEach((y, k) => {
        const { year: _year, ...w } = want.years[k]!;
        expect({
          pretax: dollars(y.pretax),
          nondeductible: dollars(y.nondeductible),
          taxExempt: dollars(y.taxExempt),
          temporary: dollars(y.temporary),
          taxableIncome: dollars(y.taxableIncome),
          lossUsed: dollars(y.lossUsed),
          lossCarryforward: dollars(y.lossCarryforward),
          lossAsset: dollars(y.lossAsset),
          rate: formatBp(y.rate),
          currentTax: dollars(y.current),
          balances: y.differenceYears.map((d) => dollars(d.balance)),
          differenceTax: y.differenceYears.map((d) => dollars(d.deferred)),
          reversals: y.differenceYears.map((d) => d.reversals.map((v) => ({ year: v.year, amount: dollars(v.amount), rate: formatBp(v.rate) }))),
          liability: dollars(y.liability),
          asset: dollars(y.asset),
          allowance: dollars(y.allowance),
          net: dollars(y.net),
          deferredExpense: dollars(y.deferred),
          rateChange: dollars(y.rateChange),
          allowanceChange: dollars(y.allowanceChange),
          originationReversal: dollars(y.originationReversal),
          total: dollars(y.total),
          effectiveRate: formatRatio(effectiveRate(y)),
        }, `${want.id} ${y.year}`).toEqual(w);
      });
      if (want.depreciation) {
        const track = result.tracks.find((t) => t.depreciation)!;
        expect(track.depreciation!.map((d) => ({ year: d.year, book: dollars(d.book), tax: dollars(d.tax) }))).toEqual(want.depreciation);
      }
    });
  }

  it("each show deferred-tax line draws the block above it", () => {
    expect(r.shows.map((s) => deferredTaxForShow(r.models, s)?.name)).toEqual(golden.cases.map((c) => c.name));
  });
});

/** The hand-worked tables, typed in, against the generator's figures. */
describe("the goldens match the hand-worked figures to the cent", () => {
  const byId = (id: string) => golden.cases.find((c) => c.id === id)!;
  const pick = (id: string, keys: string[]) => byId(id).years.map((y) => [y.year, ...keys.map((k) => (y as unknown as Record<string, string>)[k])]);

  it("D1, one taxable difference and a future rate", () => {
    expect(pick("D1", ["taxableIncome", "currentTax", "liability", "deferredExpense", "total", "effectiveRate"])).toEqual([
      [2026, "110,000.00", "23,100.00", "21,300.00", "21,300.00", "44,400.00", "22.20%"],
      [2027, "230,000.00", "48,300.00", "15,000.00", "-6,300.00", "42,000.00", "21.00%"],
      [2028, "230,000.00", "57,500.00", "7,500.00", "-7,500.00", "50,000.00", "25.00%"],
      [2029, "230,000.00", "57,500.00", "0.00", "-7,500.00", "50,000.00", "25.00%"],
    ]);
    // The 90,000 at the end of 2026 reverses 30,000 a year, at 21% in 2027 and 25% (enacted 2026) after.
    expect(byId("D1").years[0]!.reversals[0]).toEqual([
      { year: 2027, amount: "30,000.00", rate: "21%" },
      { year: 2028, amount: "30,000.00", rate: "25%" },
      { year: 2029, amount: "30,000.00", rate: "25%" },
    ]);
    expect(byId("D1").years.map((y) => y.rateChange)).toEqual(["0.00", "0.00", "0.00", "0.00"]);
  });

  it("D2, a rate change, a deductible difference, permanent differences and an allowance", () => {
    expect(pick("D2", ["taxableIncome", "currentTax", "liability", "asset", "allowance", "deferredExpense", "rateChange", "total", "effectiveRate"])).toEqual([
      [2026, "91,000.00", "19,110.00", "4,200.00", "2,100.00", "0.00", "2,100.00", "0.00", "21,210.00", "21.21%"],
      [2027, "113,000.00", "28,250.00", "7,500.00", "3,500.00", "1,000.00", "2,900.00", "400.00", "31,150.00", "25.96%"],
      [2028, "86,000.00", "21,500.00", "6,250.00", "1,500.00", "0.00", "-250.00", "0.00", "21,250.00", "23.61%"],
    ]);
  });

  it("D3, MACRS against straight-line, as worked with 10,000 a year of book depreciation", () => {
    expect(pick("D3", ["pretax", "taxableIncome", "currentTax", "liability", "asset", "deferredExpense", "total"])).toEqual([
      [2026, "80,000.00", "80,000.00", "16,800.00", "0.00", "0.00", "0.00", "16,800.00"],
      [2027, "85,000.00", "79,000.00", "16,590.00", "1,260.00", "0.00", "1,260.00", "17,850.00"],
      [2028, "90,000.00", "90,400.00", "18,984.00", "1,176.00", "0.00", "-84.00", "18,900.00"],
      [2029, "95,000.00", "99,240.00", "20,840.40", "285.60", "0.00", "-890.40", "19,950.00"],
      [2030, "100,000.00", "104,240.00", "21,890.40", "0.00", "604.80", "-890.40", "21,000.00"],
      [2031, "105,000.00", "102,120.00", "21,445.20", "0.00", "0.00", "604.80", "22,050.00"],
    ]);
    // With one rate the total is pretax times 21% every year.
    for (const y of byId("D3").years) expect(y.effectiveRate).toBe("21.00%");
  });

  it("D4, a rise then a fall at differing rates, reversed first in, first out", () => {
    // Worked by hand: the 10,000 at the end of 2026 loses 3,000 in 2028 (21%) and 7,000 in 2029 (30%), 630 + 2,100.
    // The 15,000 at the end of 2027: 3,000 in 2028 and 12,000 in 2029, 630 + 3,600.
    expect(byId("D4").years[0]!.reversals[0]).toEqual([
      { year: 2028, amount: "3,000.00", rate: "21%" },
      { year: 2029, amount: "7,000.00", rate: "30%" },
    ]);
    expect(pick("D4", ["taxableIncome", "currentTax", "liability", "deferredExpense", "total", "effectiveRate"])).toEqual([
      [2026, "90,000.00", "18,900.00", "2,730.00", "2,730.00", "21,630.00", "21.63%"],
      [2027, "95,000.00", "19,950.00", "4,230.00", "1,500.00", "21,450.00", "21.45%"],
      [2028, "103,000.00", "21,630.00", "3,600.00", "-630.00", "21,000.00", "21.00%"],
      [2029, "112,000.00", "33,600.00", "0.00", "-3,600.00", "30,000.00", "30.00%"],
    ]);
  });

  it("D3 linked takes the book side from the asset's schedule, 10,000 each fiscal year, so it gives D3's listed balances exactly", () => {
    const linked = byId("D3 linked");
    expect(linked.depreciation).toEqual([
      { year: 2026, book: "10,000.00", tax: "10,000.00" },
      { year: 2027, book: "10,000.00", tax: "16,000.00" },
      { year: 2028, book: "10,000.00", tax: "9,600.00" },
      { year: 2029, book: "10,000.00", tax: "5,760.00" },
      { year: 2030, book: "10,000.00", tax: "5,760.00" },
      { year: 2031, book: "0.00", tax: "2,880.00" },
    ]);
    expect(linked.years.map((y) => y.balances[0])).toEqual(["0.00", "6,000.00", "5,600.00", "1,360.00", "-2,880.00", "0.00"]);
    expect(linked.years).toEqual(byId("D3").years);
    expect(linked.years.map((y) => y.total)).toEqual(["16,800.00", "17,850.00", "18,900.00", "19,950.00", "21,000.00", "22,050.00"]);
  });
});
