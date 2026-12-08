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
    expect(blocks).toHaveLength(2);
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
      share: 7559,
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

  it("links the second example to the book above it", () => {
    const r = parse(`${yearBook}\n${blocks[1]!}`);
    expect(r.diagnostics).toEqual([]);
    const model = r.models[0] as Model<DcfInputs>;
    expect(model.data.baseYearBook).toBe("Sunrise Bakery");
    expect(model.data.revenue).toBeUndefined();
    expect(dcf(model, r.book, r.resolved).base.book?.name).toBe("Sunrise Bakery");
  });
});
