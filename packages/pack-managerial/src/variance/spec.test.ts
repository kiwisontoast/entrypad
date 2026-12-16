import { readFileSync } from "node:fs";
import { diagnose, diagnoseModels, formatCents, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { managerialPack } from "../index.js";
import { standardCostEntries, standardCostShorthand } from "./entries.js";
import type { StandardCostInputs } from "./read.js";
import { varianceSettings } from "./settings.js";
import { formatVariance, variances, wholeDollars } from "./variances.js";
import type { VarianceFigures } from "./variances.js";

const doc = readFileSync(new URL("../../../../docs/managerial.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = doc.indexOf("## Standard costs and variances");
const section = doc.slice(start, doc.indexOf("\n## ", start + 3));
const blocks = [...section.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);

registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

const modelOf = (r: ParseResult) => r.models.find((m): m is Model<StandardCostInputs> => m.kind === "standard-cost")!;
const figuresOf = (r: ParseResult, set: Record<string, string> = {}): VarianceFigures =>
  variances(modelOf(r).data, varianceSettings(resolveSettings(r.resolved, set).settings));
/** Every variance shown, as the visual writes it. */
const shown = (f: VarianceFigures, decimals?: 0 | 2) => f.all.map((v) => formatVariance(v, f.settings.style, decimals ?? (wholeDollars(f) ? 0 : 2)));
const money = (cents: number) => formatCents(cents, 0);

/** Every example in the variances section of docs/managerial.md, checked against what the pack makes of it. */
describe("docs/managerial.md: standard costs and variances", () => {
  it("has the examples these tests expect", () => {
    expect(blocks).toHaveLength(4);
  });

  it("works out Summit Trail Packs as the text says", () => {
    const r = parse(blocks[0]!);
    expect(r.diagnostics).toEqual([]);
    expect(r.shows.map((s) => s.visual)).toEqual(["variances"]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    const f = figuresOf(r);
    expect(f.card.lines.map((l) => l.cents)).toEqual([1_600, 2_640, 600, 600]);
    expect([f.card.cents, f.standardCostOfOutput]).toEqual([5_440, 51_680_000]);
    expect(shown(f)).toEqual(["1,250 F", "2,240 U", "2,320 U", "4,400 U", "1,740 U", "1,000 U", "1,200 U", "3,000 U"]);
    for (const figure of shown(f)) expect(section).toContain(`= ${figure} |`);

    const atUse = figuresOf(r, { "variance.materialsPrice": "use" });
    expect(shown(atUse)[0]).toBe("1,205 F");
    expect(formatVariance(atUse.net, "letters", 0)).toBe("14,695 U");
    const actual = atUse.materials[0]!.columns.usedActual! + atUse.labor[0]!.columns.actual + atUse.overhead!.columns.actual;
    expect(actual).toBe(53_149_500);
    expect(section).toContain("1,205 F, and the eight variances add up to 14,695 U: the actual cost of 531,495 (153,035 + 257,520 + 59,740 + 61,200)");

    expect(shown(figuresOf(r, { "variance.overheadAnalysis": "three" })).slice(2 + 2)).toEqual(["2,940 U", "1,000 U", "3,000 U"]);
    expect(shown(figuresOf(r, { "variance.overheadAnalysis": "two" })).slice(4)).toEqual(["3,940 U", "3,000 U"]);
    expect(section).toContain("three-way gives spending 2,940 U, efficiency 1,000 U and volume 3,000 U; two-way gives controllable 3,940 U and volume 3,000 U");
    const o = f.overhead!;
    expect([o.columns.actual, o.columns.flexibleActual!, o.columns.flexibleAllowed, o.columns.applied, o.total.cents].map(money)).toEqual([
      "120,940",
      "118,000",
      "117,000",
      "114,000",
      "6,940",
    ]);
    expect(section).toContain("actual overhead (120,940), the flexible budget at the actual base (118,000), the flexible budget at the standard base allowed (117,000), and overhead applied (114,000)");
  });

  it("works out Ashbrook Kettles at use and signed, as the text says", () => {
    const r = parse(blocks[1]!);
    expect(r.diagnostics).toEqual([]);
    expect(r.settings).toEqual({ "variance.materialsPrice": "use", "variance.style": "signed" });
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    const f = figuresOf(r);
    expect(shown(f)).toEqual(["(1,680)", "0", "0", "1,500", "(410)", "300", "(500)", "1,200"]);
    expect(shown(figuresOf(r, { "variance.materialsPrice": "purchase" }))[0]).toBe("(1,800)");
    expect(formatVariance(f.net, "signed", 0)).toBe("410");
    expect(f.standardCostOfOutput).toBe(14_280_000);
    expect(f.materials[0]!.columns.usedActual! + f.labor[0]!.columns.actual + f.overhead!.columns.actual).toBe(14_239_000);
    expect(section).toContain(
      "Labour efficiency is 1,500, variable overhead spending (410), variable overhead efficiency 300, fixed overhead budget (500), and fixed overhead volume 1,200",
    );
    expect(section).toContain("Together they come to 410, the standard cost of 142,800 (4,200 kettles at 34.00) less the actual cost of 142,390");
  });

  it("rounds Lakeview Pottery's half-cent variance as the text says", () => {
    const r = parse(blocks[2]!);
    expect(r.diagnostics).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    const f = figuresOf(r);
    expect(wholeDollars(f)).toBe(false);
    expect(shown(f)).toEqual(["440.00 F", "123.90 U", "700.00 F", "1,073.00 U", "91.80 U", "40.62 U", "360.00 F", "510.00 U"]);
    // Overhead applied is posted once, 22,226.88, of which 4,736.88 is variable.
    expect([f.overhead!.columns.applied, f.overhead!.variable!.posted, f.overhead!.variable!.total.cents, f.overhead!.total.cents]).toEqual([2_222_688, 473_688, 13_242, 28_242]);
    expect(section).toContain("posted as 22,226.88: 4,736.88 of variable overhead and 17,490.00 of fixed");
    expect(section).toContain("so efficiency is shown as 40.62 U and the two add up. Overhead is underapplied by 282.42.");
    const wip = standardCostEntries(f)
      .flatMap((e) => e.lines)
      .filter((l) => l.account === "work-in-process" && l.side === "dr");
    expect(wip.map((l) => l.amount)).toEqual([857_010, 4_314_200, 2_222_688]);
    expect(f.card.lines.map((l) => l.cents)).toEqual([147, 740, 81, 300]);
    expect([f.card.cents, f.standardCostOfOutput]).toEqual([1_268, 7_393_898]);
    expect(section).toContain(
      "The other variances are clay price 440.00 F, clay quantity 123.90 U, labour rate 700.00 F, labour efficiency 1,073.00 U, fixed overhead budget 360.00 F and fixed overhead volume 510.00 U",
    );
    expect(section).toContain(
      "The standard cost of 5,830 mugs is 73,938.98, which is also what the entries charge to Work in Process: 8,570.10 for clay, 43,142.00 for labour and 22,226.88 of overhead",
    );
  });

  it("gives Summit Trail Packs' entries as the text writes them, and they read into a book with no findings", () => {
    const r = parse(blocks[0]!);
    expect(standardCostShorthand(standardCostEntries(figuresOf(r)), r.resolved)).toBe(blocks[3]!.trimEnd());
    const book = parse(blocks[3]!);
    expect(book.diagnostics).toEqual([]);
    expect(book.book.entries).toHaveLength(5);
    expect(diagnose(book.book)).toEqual([]);
  });
});
