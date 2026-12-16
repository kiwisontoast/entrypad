import { readFileSync } from "node:fs";
import { defaultChart, diagnoseModels, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { varianceSamples, varianceShorthand } from "../../../../examples/variances.ts";
import type { ExpectedCase } from "../../../../examples/variances.ts";
import { managerialPack } from "../index.js";
import { formatQuantity } from "../quantity.js";
import { standardCostEntries } from "./entries.js";
import type { StandardCostInputs } from "./read.js";
import { varianceSettings } from "./settings.js";
import { formatVariance, variances } from "./variances.js";
import type { ElementTotal, Variance, VarianceFigures } from "./variances.js";

const read = (name: string) => readFileSync(new URL(`../../../../examples/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const golden = JSON.parse(read("variances.expected.json")) as { cases: ExpectedCase[] };

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

/** Integer cents as the generator writes dollars: "1,250.00", "-1,250.00". */
const dollars = (cents: number) =>
  `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;
/** A variance as the golden gives it: cost less standard, and as the case's style shows it with cents. */
const asGolden = (v: Variance | ElementTotal | undefined, style: "letters" | "signed") => v && { amount: dollars(v.cents), shown: formatVariance(v, style, 2) };

describe("the variance goldens in examples/", () => {
  it("are what the generator writes", () => {
    expect(read("variances.entrypad")).toBe(varianceShorthand("variances.entrypad"));
    expect(read("variances-signed.entrypad")).toBe(varianceShorthand("variances-signed.entrypad"));
    expect(golden).toEqual(JSON.parse(JSON.stringify(varianceSamples().expected)));
  });

  const parsed = new Map<string, ParseResult>();
  const caseOf = (want: ExpectedCase) => {
    let r = parsed.get(want.file);
    if (!r) parsed.set(want.file, (r = parse(read(want.file))));
    const model = r.models.find((m): m is Model<StandardCostInputs> => m.kind === "standard-cost" && m.name === want.name)!;
    return { r, model };
  };

  for (const want of golden.cases) {
    describe(want.name, () => {
      it("reads without a problem and with the case's settings", () => {
        const { r, model } = caseOf(want);
        expect(r.diagnostics).toEqual([]);
        expect(model).toBeDefined();
        expect(r.settings).toEqual(want.settings);
        expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
      });

      it("has the standard cost card", () => {
        const { r, model } = caseOf(want);
        const f = variances(model.data, varianceSettings(r.resolved));
        expect({
          lines: f.card.lines.map((l) => ({ name: l.name, perUnit: dollars(l.cents) })),
          perUnit: dollars(f.card.cents),
          output: dollars(f.standardCostOfOutput!),
        }).toEqual(want.card);
      });

      /** The figures under one setting's alternative, with everything else as the file sets it. */
      const figuresWith = (overrides: Record<string, string>): VarianceFigures => {
        const { r, model } = caseOf(want);
        return variances(model.data, varianceSettings(resolveSettings(r.resolved, overrides).settings));
      };
      const style = (want.settings["variance.style"] ?? "letters") as "letters" | "signed";

      it("has every materials variance, at purchase and at use, with the columns they come from", () => {
        const purchase = figuresWith({ "variance.materialsPrice": "purchase" });
        const use = figuresWith({ "variance.materialsPrice": "use" });
        expect(
          purchase.materials.map((m, i) => ({
            name: m.standard.name,
            allowed: formatQuantity(m.allowed),
            atPurchase: {
              price: asGolden(m.price, style),
              quantity: asGolden(m.quantity, style),
              columns: { purchase: [dollars(m.columns.purchase!.actual), dollars(m.columns.purchase!.standard)], usage: [dollars(m.columns.usedStandard), dollars(m.columns.allowedStandard)] },
            },
            atUse: {
              price: asGolden(use.materials[i]!.price, style),
              quantity: asGolden(use.materials[i]!.quantity, style),
              total: asGolden(use.materials[i]!.total, style),
              columns: [use.materials[i]!.columns.usedActual!, use.materials[i]!.columns.usedStandard, use.materials[i]!.columns.allowedStandard].map(dollars),
            },
          })),
        ).toEqual(want.materials);
      });

      it("has every labor variance with its columns", () => {
        const f = figuresWith({});
        expect(
          f.labor.map((l) => ({
            name: l.standard.name,
            allowed: formatQuantity(l.allowed),
            rate: asGolden(l.rate, style),
            efficiency: asGolden(l.efficiency, style),
            total: asGolden(l.total, style),
            columns: [l.columns.actual, l.columns.actualHours, l.columns.allowed].map(dollars),
          })),
        ).toEqual(want.labor);
      });

      it("analyses overhead four ways, three ways and two ways, with the same columns and total each time", () => {
        const shownOf = (analysis: string) => figuresWith({ "variance.overheadAnalysis": analysis }).overhead!;
        const four = shownOf("four");
        const three = shownOf("three");
        const two = shownOf("two");
        expect(four.shown.map((v) => asGolden(v, style))).toEqual(Object.values(want.overhead.fourWay));
        expect(three.shown.map((v) => asGolden(v, style))).toEqual(Object.values(want.overhead.threeWay));
        expect(two.shown.map((v) => asGolden(v, style))).toEqual(Object.values(want.overhead.twoWay));
        expect(four.shown.map((v) => v.kind)).toEqual(["variable-overhead-spending", "variable-overhead-efficiency", "fixed-overhead-budget", "fixed-overhead-volume"]);
        expect(three.shown.map((v) => v.kind)).toEqual(["overhead-spending", "overhead-efficiency", "overhead-volume"]);
        expect(two.shown.map((v) => v.kind)).toEqual(["overhead-controllable", "overhead-volume"]);
        const cols = four.columns;
        expect({ actual: dollars(cols.actual), flexibleActual: dollars(cols.flexibleActual!), flexibleAllowed: dollars(cols.flexibleAllowed), applied: dollars(cols.applied) }).toEqual(
          want.overhead.columns,
        );
        expect(three.columns).toEqual(cols);
        expect(two.columns).toEqual({ actual: cols.actual, flexibleAllowed: cols.flexibleAllowed, applied: cols.applied });
        for (const o of [four, three, two]) expect(dollars(o.total.cents)).toBe(want.overhead.total);
      });

      it("nets every variance under each basis for the materials price variance", () => {
        expect(asGolden(figuresWith({ "variance.materialsPrice": "purchase", "variance.overheadAnalysis": "four" }).net, style)).toEqual(want.net.atPurchase);
        expect(asGolden(figuresWith({ "variance.materialsPrice": "use", "variance.overheadAnalysis": "four" }).net, style)).toEqual(want.net.atUse);
      });

      it("gives the standard cost entries", () => {
        const { r, model } = caseOf(want);
        const names = new Map(defaultChart().map((a) => [a.id, a.name]));
        const entries = standardCostEntries(variances(model.data, varianceSettings(r.resolved)));
        expect(
          entries.map((e) => ({
            memo: e.memo,
            lines: e.lines.map((l) => ({ account: names.get(l.account), [l.side === "dr" ? "debit" : "credit"]: dollars(l.amount) })),
          })),
        ).toEqual(want.entries);
      });
    });
  }
});
