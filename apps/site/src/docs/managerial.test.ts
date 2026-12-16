import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { britishLeft, toAmerican } from "./american.js";
import { offSite, prose, renderReference } from "./plugin.js";

/**
 * The managerial pack's reference is written in British English and isn't on
 * the site until the owner agrees to a /docs/managerial/ page. These check
 * that the page's American English would build from it as it stands, as the
 * reference pages plugin builds the others.
 */
const doc = readFileSync(new URL("../../../../docs/managerial.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const american = toAmerican(offSite(doc));

describe("docs/managerial.md for the site", () => {
  it("converts to American English with no British spelling left in its prose", () => {
    expect(britishLeft(prose(american))).toEqual([]);
  });

  it("spells labor and favorable the American way and writes dates month first, leaving code alone", () => {
    expect(doc).toContain("Direct labour is the hours for the units made");
    expect(american).toContain("Direct labor is the hours for the units made");
    expect(american).toContain("F (favorable)");
    expect(doc).toContain("balance sheet at 31 December 2027");
    expect(american).toContain("balance sheet at December 31, 2027");
    expect(american).toContain("  labor 0.5 hours per unit at 24\n");
  });

  it("renders as a reference page with its title and a contents entry for each area", () => {
    const { title, contents } = renderReference(american);
    expect(title).toBe("The managerial accounting pack");
    for (const area of ["Cost-volume-profit", "Budgets", "Job costing", "Standard costs and variances", "Settings", "Checks"]) expect(contents).toContain(area);
  });
});
