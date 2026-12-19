import { readFileSync } from "node:fs";
import { defaultSettings, diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { managerialPack } from "../index.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const sample = readFileSync(new URL("../../../../examples/budgets.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** The sample book with every grouped amount made huge, as a pasted figure with too many digits would be. */
const huge = (big: string) => sample.replace(/\b\d{1,3}(,\d{3})+(\.\d+)?\b/g, big);

describe("a budget too large to show", () => {
  it("is flagged on its first line and read as no budget, never throwing", () => {
    for (const big of ["90,000,000,000,000", "9,000,000,000,000", "900,000,000,000"]) {
      const text = huge(big);
      const r = parse(text, defaultSettings(), { today: new Date(2027, 0, 1) });
      const found = r.diagnostics.filter((d) => d.code === "budget-too-large");
      expect(found.length, big).toBeGreaterThan(0);
      expect(found[0]!.message).toBe("This budget's figures come to more than $90,071,992,547,409.91, the most Entrypad can show, so it isn't worked out");
      expect(text.slice(found[0]!.target.source!.from, found[0]!.target.source!.to)).toMatch(/^budget "/);
      expect(found[0]!.severity).toBe("error");
      expect(() => diagnoseModels(r.models, r.book, r.resolved)).not.toThrow();
    }
  });

  it("leaves the sample budgets alone", () => {
    expect(parse(sample, defaultSettings(), { today: new Date(2027, 0, 1) }).diagnostics.map((d) => d.code)).not.toContain("budget-too-large");
  });
});
