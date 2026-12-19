import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import { dcf } from "./dcf.js";
import type { DcfInputs } from "./read.js";

const doc = readFileSync(new URL("../../../../docs/finance.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const section = doc.slice(doc.indexOf("## Discounted cash flow models"), doc.indexOf("\n## ", doc.indexOf("## Discounted cash flow models") + 3));
const blocks = [...section.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);
const yearBook = readFileSync(new URL("../../../../examples/sunrise-bakery-2026.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");

registerPack(financePack);
afterAll(() => unregisterPack(financePack.id));

/** Every example in the DCF section of docs/finance.md, checked against what the pack makes of it. */
describe("docs/finance.md: discounted cash flow models", () => {
  it("has the examples these tests expect", () => {
    expect(blocks).toHaveLength(3);
  });

  it("values the first example as the text says", () => {
    const r = parse(blocks[0]!);
    expect(r.diagnostics).toEqual([]);
    expect(r.shows.map((s) => s.visual)).toEqual(["dcf"]);
    const d = dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved);
    expect(d.years[0]).toMatchObject({ revenue: 129_600_000, fcf: 12_324_000, nopat: 14_580_000, da: 5_184_000, capex: 6_480_000, deltaNwc: 960_000 });
    expect({ tv: d.terminal.value, ev: d.enterpriseValue, equity: d.equityValue, perShare: d.perShare, share: d.terminalShare }).toEqual({
      tv: 264_397_424,
      ev: 227_344_481,
      equity: 197_344_481,
      perShare: 1973,
      share: 755_900,
    });
    expect(section).toContain("2,643,974.24");
    expect(section).toContain("2,273,444.81");
    expect(section).toContain("1,973,444.81");
    expect(section).toContain("19.73");
    expect(section).toContain("75.59%");
    // "so the model gets a `terminal-value-share` hint", and nothing else.
    const findings = diagnoseModels(r.models, r.book, r.resolved);
    expect(findings.map((f) => [f.code, f.severity])).toEqual([["terminal-value-share", "hint"]]);
    expect(findings[0]!.message).toContain("75.59%");
    expect(section).toContain("so the model gets a `terminal-value-share` hint");
  });

  it("values the loss-making example as the text says, figures worked by hand", () => {
    const r = parse(blocks[2]!);
    expect(r.diagnostics).toEqual([]);
    const model = r.models[0] as Model<DcfInputs>;
    expect([model.data.margin, model.data.workingCapital]).toEqual([[-120_000, -50_000, 20_000, 80_000, 120_000], -60_000]);
    const d = dcf(model, r.book, r.resolved);
    // 2027: revenue 2,600,000 at -12% is an operating loss of 312,000, which pays no tax and is
    // carried forward. Working capital goes from -120,000 to -156,000, a decrease of 36,000 that
    // adds cash: -312,000 + 78,000 - 104,000 + 36,000 = -302,000.
    expect(d.years[0]).toMatchObject({ revenue: 260_000_000, ebit: -31_200_000, tax: 0, nopat: -31_200_000, da: 7_800_000, capex: 10_400_000, nwc: -15_600_000, deltaNwc: -3_600_000, fcf: -30_200_000 });
    // 2029 may offset 80% of its 78,000, 62,400 of the 474,500 carried; tax is 21% of 15,600.
    expect(d.years[2]).toMatchObject({ lossUsed: 6_240_000, tax: 327_600 });
    expect([d.years[3]!.lossUsed, d.years[4]!.lossUsed, d.terminal.nextFcf]).toEqual([27_955_200, 13_254_800, 41_856_447]);
    for (const words of ["an operating loss of 312,000", "NOPAT is -312,000", "from -120,000 to -156,000", "free cash flow of -302,000", "474,500 is carried into 2029", "at most 80% of it, 62,400", "21% of 15,600, 3,276", "uses 279,552", "the last 132,548", "418,564.47"]) {
      expect(section, words).toContain(words);
    }
    expect({ pvCashFlows: d.pvCashFlows, tv: d.terminal.value, ev: d.enterpriseValue, equity: d.equityValue, perShare: d.perShare, share: d.terminalShare }).toEqual({
      pvCashFlows: 10_952_245,
      tv: 440_594_183,
      ev: 260_957_217,
      equity: 275_957_217,
      perShare: 552,
      share: 958_000,
    });
    for (const figure of ["4,405,941.83", "2,609,572.17", "2,759,572.17", "5.52", "95.80%"]) expect(section).toContain(figure);
    const findings = diagnoseModels(r.models, r.book, r.resolved);
    expect(findings.map((f) => [f.code, f.severity])).toEqual([["terminal-value-share", "hint"]]);
    // Taxed as a benefit instead.
    const benefit = parse(`set dcf.losses benefit

${blocks[2]!}`);
    const b = dcf(benefit.models[0] as Model<DcfInputs>, benefit.book, benefit.resolved);
    expect([b.years[0]!.tax, b.years[0]!.fcf, b.enterpriseValue]).toEqual([-6_552_000, -23_648_000, 263_284_619]);
    expect(section).toContain("a tax benefit of 65,520, free cash flow of -236,480, and enterprise value of 2,632,846.19");
    // With the margin left at -12% every year, the terminal value is negative.
    const losing = parse(blocks[2]!.replace("operating-margin -12% -5% 2% 8% 12%", "operating-margin -12%"));
    const l = dcf(losing.models[0] as Model<DcfInputs>, losing.book, losing.resolved);
    expect([l.years[4]!.fcf, l.terminal.value]).toEqual([-58_618_560, -632_463_411]);
    expect(section).toContain("free cash flow in 2031 would be -586,185.60 and the terminal value -6,324,634.11");
    expect(diagnoseModels(losing.models, losing.book, losing.resolved).map((f) => f.code)).toContain("terminal-value-negative");
    // Ended at 2030, losses are left for the year after.
    const ended = parse(blocks[2]!.replace("2027..2031", "2027..2030").replace("growth 30% 25% 20% 12% 6%", "growth 30% 25% 20% 12%").replace("-12% -5% 2% 8% 12%", "-12% -5% 2% 8%"));
    expect(ended.diagnostics).toEqual([]);
    expect(dcf(ended.models[0] as Model<DcfInputs>, ended.book, ended.resolved).projection.years[3]!.lossLeft).toEqual({ num: 13_254_800n, den: 1n });
    expect(diagnoseModels(ended.models, ended.book, ended.resolved).map((f) => f.code)).toContain("terminal-value-loss-carryforward");
    expect(section).toContain("Ended at 2030, Fresh Crate's projection would leave 132,548 of its losses for 2031, and get the hint.");
  });

  it("uses a loss arising before 2018 in full, and a later one up to 80% of what is left, as the text says", () => {
    const r = parse('model "Older and newer losses" years 2017..2021\nrevenue 1,000,000 growth 0%\noperating-margin -10% -20% 0% 0% 15%\ntax 21%\nwacc 10%\nterminal growth 2%\n');
    expect(r.diagnostics).toEqual([]);
    const year2021 = dcf(r.models[0] as Model<DcfInputs>, r.book, r.resolved).years[4]!;
    expect([year2021.ebit, year2021.lossUsed, year2021.tax]).toEqual([15_000_000, 14_000_000, 210_000]);
    expect(section).toContain("uses all of the 2017 loss in 2021, and 40,000 of the 2018 loss (80% of the 50,000 left), so 10,000 is taxed");
    for (const cite of ["section 172(a)(2)(A)", "section 172(a)(2)(B)", "section 172(b)(1)(A)(ii)(I)"]) expect(section).toContain(cite);
  });

  it("links the second example to the book above it", () => {
    const r = parse(`${yearBook}\n${blocks[1]!}`);
    expect(r.diagnostics).toEqual([]);
    const model = r.models[0] as Model<DcfInputs>;
    expect(model.data.baseYearBook).toBe("Sunrise Bakery");
    expect(model.data.revenue).toBeUndefined();
    expect(dcf(model, r.book, r.resolved).base.book?.name).toBe("Sunrise Bakery");
  });
});
