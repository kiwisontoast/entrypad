import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { div, fraction } from "../exact.js";
import { managerialPack } from "../index.js";
import { formatMoney, formatPercentOf, formatQuantity, formatRatio, formatUnitAmount } from "../quantity.js";
import { cvpFigures } from "./cvp.js";
import type { CvpFigures } from "./cvp.js";
import type { CvpInputs } from "./read.js";
import { cvpForShow } from "./show.js";

const doc = readFileSync(new URL("../../../../docs/managerial.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const section = doc.slice(doc.indexOf("## Cost-volume-profit"), doc.indexOf("## Budgets"));

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const cents2 = (c: number) => formatMoney(c, 2);
const figures = (r: ParseResult): { model: Model<CvpInputs>; f: CvpFigures } => {
  const model = r.models.find((m): m is Model<CvpInputs> => m.kind === "cvp")!;
  return { model, f: cvpFigures(model.data, r.resolved) };
};

describe("docs/managerial.md, cost-volume-profit section", () => {
  const blocks = [...section.matchAll(/^```(\w*)\n([\s\S]*?)^```/gm)].map((m) => m[2]!);

  const expectations: ((r: ParseResult & { text: string }) => void)[] = [
    (r) => {
      const { model, f } = figures(r);
      expect(model.name).toBe("Ridgeline Snowshoes");
      expect(r.shows.map((s) => cvpForShow(r.models, s)?.name)).toEqual(["Ridgeline Snowshoes"]);
      expect([formatUnitAmount(f.products[0]!.margin), formatPercentOf(f.marginRatio)]).toEqual(["42.00", "35%"]);
      expect([formatQuantity(f.breakEven!.units), cents2(f.breakEven!.sales)]).toEqual(["5,000", "600,000.00"]);
      expect([cents2(f.target!.beforeTaxShown), formatQuantity(f.target!.exactUnits), formatQuantity(f.target!.units), cents2(f.target!.sales)]).toEqual([
        "60,000.00",
        "6,428.57",
        "6,429",
        "771,428.57",
      ]);
      expect(f.level!.statement).toEqual({ sales: 84_000_000, variableCosts: 54_600_000, margin: 29_400_000, fixedCosts: 21_000_000, income: 8_400_000 });
      expect([formatQuantity(f.marginOfSafety!.units), cents2(f.marginOfSafety!.dollars), formatPercentOf(f.marginOfSafety!.ratio)]).toEqual([
        "2,000",
        "240,000.00",
        "28.57%",
      ]);
      expect(formatRatio(f.leverage!, 2)).toBe("3.50");
      expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    },
    (r) => {
      const { f } = figures(r);
      const c = f.composite!;
      expect([formatUnitAmount(c.price), formatUnitAmount(c.margin), formatPercentOf(f.marginRatio)]).toEqual(["153.00", "85.75", "56.05%"]);
      expect([formatQuantity(div(fraction(18_200_000), c.margin)), formatQuantity(f.breakEven!.composite!)]).toEqual(["2,122.45", "2,123"]);
      expect(f.breakEven!.products.map((p) => formatQuantity(p.units))).toEqual(["8,492", "6,369", "2,123"]);
      expect(formatQuantity(f.breakEven!.units)).toBe("16,984");
      expect(cents2(f.breakEven!.sales)).toBe("324,734.69");
      expect(f.breakEven!.products.map((p) => cents2(p.sales))).toEqual(["152,816.32", "152,816.33", "19,102.04"]);
      expect(f.level!.productUnits.map(formatQuantity)).toEqual(["10,400", "7,800", "2,600"]);
      expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    },
    (r) => {
      const { model, f } = figures(r);
      expect(model.data.mixBasis).toBe("sales");
      expect(formatPercentOf(f.marginRatio)).toBe("46%");
      expect(cents2(f.breakEven!.sales)).toBe("200,000.00");
      expect(f.breakEven!.products.map((p) => [cents2(p.sales), formatQuantity(p.units)])).toEqual([
        ["120,000.00", "4,800"],
        ["80,000.00", "1,000"],
      ]);
      expect(f.level!.statement.income).toBe(-920_000);
      expect([cents2(f.marginOfSafety!.dollars), formatPercentOf(f.marginOfSafety!.ratio), formatQuantity(f.marginOfSafety!.units)]).toEqual([
        "(20,000.00)",
        "-11.11%",
        "-580",
      ]);
      expect(f.leverage).toBeUndefined();
      const found = diagnoseModels(r.models, r.book, r.resolved);
      expect(found.map((d) => [d.code, d.severity])).toEqual([["cvp-below-break-even", "hint"]]);
      expect(r.text.slice(found[0]!.target.source!.from, found[0]!.target.source!.to)).toBe("sales 180,000");
    },
  ];

  it("has an expectation for every code block", () => expect(blocks).toHaveLength(expectations.length));
  blocks.forEach((text, i) => {
    it(`block ${i + 1}: ${text.split("\n").find((l) => l.startsWith("cvp"))}`, () => {
      const r = parse(text);
      expect(r.diagnostics).toEqual([]);
      expectations[i]!({ ...r, text });
    });
  });

  it("reads every line the table lists, as written there", () => {
    const rows = [...section.matchAll(/^\| `([^`]+)`(?: or `([^`]+)`)? \|/gm)].flatMap((m) => [m[1]!, ...(m[2] ? [m[2]] : [])]);
    expect(rows).toHaveLength(9);
    for (const line of rows) {
      const kind = line.split(" ")[0]!;
      const base: Record<string, string> =
        kind === "product"
          ? { product: 'product "Other" price 1 variable-cost 0 mix 1', "fixed-costs": "fixed-costs 1,000" }
          : { price: "price 120", "variable-cost": "variable-cost 78", "fixed-costs": "fixed-costs 1,000" };
      const lines = kind === "product" ? [...Object.values(base), line] : Object.values({ ...base, [kind]: line });
      if (line.endsWith("after-tax")) lines.push("tax 25%");
      const text = ['cvp "Table"', ...lines.map((l) => `  ${l}`)].join("\n");
      expect(parse(text).diagnostics, text).toEqual([]);
    }
  });
});
