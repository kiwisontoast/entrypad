import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cvpShorthand } from "../../../../examples/cvp.ts";
import type { ExpectedCvp } from "../../../../examples/cvp.ts";
import { managerialPack } from "../index.js";
import { formatPercentOf, formatQuantity, formatRatio, formatUnitAmount } from "../quantity.js";
import { cvpFigures } from "./cvp.js";
import type { CvpFigures, CvpPoint } from "./cvp.js";
import type { CvpInputs } from "./read.js";

const file = (name: string) => readFileSync(new URL(`../../../../examples/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const golden = JSON.parse(file("cvp.expected.json")) as { cases: ExpectedCvp[] };

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

/** Integer cents as the goldens write them: "-9,200.00". */
const dollars = (cents: number) =>
  `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100).toLocaleString("en-US")}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

const blocks = (r: ParseResult) => r.models.filter((m): m is Model<CvpInputs> => m.kind === "cvp");

/** The pack's figures, written as the goldens write them. */
function shown(f: CvpFigures, model: Model<CvpInputs>, r: ParseResult): ExpectedCvp {
  const point = (p: CvpPoint) => ({
    units: formatQuantity(p.units),
    sales: dollars(p.sales),
    composite: p.composite ? formatQuantity(p.composite) : null,
    products: f.basis === "single" ? [] : f.products.map((x, i) => ({ name: x.name, units: formatQuantity(p.products[i]!.units), sales: dollars(p.products[i]!.sales) })),
  });
  const level = f.level;
  return {
    name: model.name!,
    file: "",
    note: "",
    basis: f.basis,
    marginPerUnit: f.basis === "single" ? formatUnitAmount(f.products[0]!.margin) : null,
    marginRatio: formatPercentOf(f.marginRatio),
    composite: f.composite ? { price: formatUnitAmount(f.composite.price), margin: formatUnitAmount(f.composite.margin) } : null,
    breakEven: point(f.breakEven!),
    target: f.target ? { ...point(f.target), beforeTax: dollars(f.target.beforeTaxShown) } : null,
    level: level
      ? {
          units: formatQuantity(level.units),
          sales: dollars(level.statement.sales),
          variableCosts: dollars(level.statement.variableCosts),
          margin: dollars(level.statement.margin),
          fixedCosts: dollars(level.statement.fixedCosts),
          income: dollars(level.statement.income),
          products:
            f.basis === "single"
              ? []
              : f.products.map((x, i) => ({
                  name: x.name,
                  units: formatQuantity(level.productUnits[i]!),
                  sales: dollars(level.products[i]!.sales),
                  variableCosts: dollars(level.products[i]!.variableCosts),
                  margin: dollars(level.products[i]!.margin),
                })),
        }
      : null,
    marginOfSafety: f.marginOfSafety
      ? { units: formatQuantity(f.marginOfSafety.units), dollars: dollars(f.marginOfSafety.dollars), percent: formatPercentOf(f.marginOfSafety.ratio) }
      : null,
    leverage: f.leverage ? formatRatio(f.leverage, 2) : null,
    findings: diagnoseModels([model], r.book, r.resolved).map((d) => d.code),
    spreadsheet: { breakEvenUnits: "", breakEvenSales: "" },
  };
}

describe("the cost-volume-profit goldens in examples/cvp.entrypad and cvp-sales-mix.entrypad", () => {
  const files = ["cvp", "cvp-sales-mix"] as const;

  it("are what the generator writes", () => {
    const text = cvpShorthand();
    for (const f of files) expect(file(`${f}.entrypad`)).toBe(text[f]);
  });

  let read: Record<(typeof files)[number], ParseResult>;
  beforeAll(() => {
    read = Object.fromEntries(files.map((f) => [f, parse(file(`${f}.entrypad`))])) as typeof read;
  });

  it("read without a problem", () => {
    for (const f of files) expect(read[f].diagnostics, f).toEqual([]);
    expect(files.flatMap((f) => blocks(read[f]).map((b) => b.name))).toEqual(golden.cases.map((c) => c.name));
  });

  for (const want of golden.cases) {
    it(`agree with the independent figures for ${want.name}`, () => {
      const r = read[want.file as (typeof files)[number]];
      const model = blocks(r).find((b) => b.name === want.name)!;
      const got = shown(cvpFigures(model.data, r.resolved), model, r);
      expect({ ...got, file: want.file, note: want.note, spreadsheet: want.spreadsheet }).toEqual(want);
    });
  }
});

describe("the goldens against the plan's hand-worked figures (section 10)", () => {
  const byName = (name: string) => golden.cases.find((c) => c.name === name)!;

  it("Ridgeline Snowshoes: one product with an after-tax target", () => {
    const c = byName("Ridgeline Snowshoes");
    expect([c.marginPerUnit, c.marginRatio, c.breakEven.units, c.breakEven.sales]).toEqual(["42.00", "35%", "5,000", "600,000.00"]);
    expect(c.level).toMatchObject({ sales: "840,000.00", variableCosts: "546,000.00", margin: "294,000.00", fixedCosts: "210,000.00", income: "84,000.00" });
    expect(c.marginOfSafety).toEqual({ units: "2,000", dollars: "240,000.00", percent: "28.57%" });
    expect(c.leverage).toBe("3.50");
    expect(c.target).toMatchObject({ beforeTax: "60,000.00", units: "6,429", sales: "771,428.57" });
    expect(c.findings).toEqual([]);
  });

  // The plan worked each product's units as its own share rounded up (8,490, 6,368 and 2,123, 16,981 in all,
  // and a margin of safety of 3,819 units). The review found that can fall short of break-even when a product
  // of the mix sells at a loss, so units are now the composite units rounded up times each weight (decision 351).
  it("Fernwood Candles: a units mix whose break-even sales foot with a tie", () => {
    const c = byName("Fernwood Candles");
    expect([c.composite, c.marginRatio, c.breakEven.composite]).toEqual([{ price: "153.00", margin: "85.75" }, "56.05%", "2,123"]);
    expect(c.breakEven.products).toEqual([
      { name: "Pillar", units: "8,492", sales: "152,816.32" },
      { name: "Jar", units: "6,369", sales: "152,816.33" },
      { name: "Tealight set", units: "2,123", sales: "19,102.04" },
    ]);
    expect([c.breakEven.units, c.breakEven.sales]).toEqual(["16,984", "324,734.69"]);
    expect(c.level!.products.map((p) => p.units)).toEqual(["10,400", "7,800", "2,600"]);
    expect([c.level!.sales, c.level!.margin, c.level!.income]).toEqual(["397,800.00", "222,950.00", "40,950.00"]);
    expect(c.marginOfSafety).toEqual({ units: "3,816", dollars: "73,065.31", percent: "18.37%" });
    expect(c.leverage).toBe("5.44");
  });

  it("Northgate Print Shop: a sales mix below break-even", () => {
    const c = byName("Northgate Print Shop");
    expect([c.marginRatio, c.breakEven.sales, c.breakEven.units]).toEqual(["46%", "200,000.00", "5,800"]);
    expect(c.breakEven.products).toEqual([
      { name: "Posters", units: "4,800", sales: "120,000.00" },
      { name: "Banners", units: "1,000", sales: "80,000.00" },
    ]);
    expect(c.level!.products.map((p) => [p.sales, p.units])).toEqual([
      ["108,000.00", "4,320"],
      ["72,000.00", "900"],
    ]);
    expect([c.level!.margin, c.level!.income]).toEqual(["82,800.00", "-9,200.00"]);
    expect(c.marginOfSafety).toEqual({ units: "-580", dollars: "-20,000.00", percent: "-11.11%" });
    expect(c.leverage).toBeNull();
    expect(c.findings).toEqual(["cvp-below-break-even"]);
  });
});
