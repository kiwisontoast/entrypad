import { readFileSync } from "node:fs";
import { parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it } from "vitest";
import { fraction } from "../exact.js";
import { managerialPack } from "../index.js";
import type { StandardCostInputs } from "../variance/read.js";
import { varianceSettings } from "../variance/settings.js";
import { variances } from "../variance/variances.js";
import { nudgeStandardCost, VarianceAnalysis, withCorner } from "./VarianceAnalysis.js";

registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

const read = (name: string) => readFileSync(new URL(`../../../../examples/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const blocks = (text: string) => parse(text).models.filter((m): m is Model<StandardCostInputs> => m.kind === "standard-cost");
const [summit, lakeview] = blocks(read("variances.entrypad"));
const signed = parse(read("variances-signed.entrypad"));
const kettles = blocks(read("variances-signed.entrypad"))[0]!;
const s = varianceSettings(resolveSettings({}).settings);

describe("VarianceAnalysis, drawn statically", () => {
  it("draws every variance, the columns, overhead and the card as plain SVG, with a table for screen readers", () => {
    const html = renderToStaticMarkup(<VarianceAnalysis model={summit!} staticRender />);
    expect(html).toContain('aria-label="Standard cost variances, Summit Trail Packs, May 2027"');
    expect(html).toContain("Summit Trail Packs, May 2027: standard cost variances");
    for (const text of [
      "Price 1,250 F",
      "Quantity 2,240 U",
      "Rate 2,320 U",
      "Efficiency 4,400 U",
      "158,750",
      "160,000",
      "154,240",
      "152,000",
      "257,520",
      "255,200",
      "250,800",
      "Variable spending",
      "1,740 U",
      "Fixed budget",
      "Volume",
      "120,940",
      "118,000",
      "117,000",
      "114,000",
      "Underapplied overhead 6,940",
      "Standard cost card",
      "54.40",
      "516,800",
      "14,650 U",
      "<caption>Summit Trail Packs, May 2027: variances from standard</caption>",
    ])
      expect(html).toContain(text);
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"|Show standard cost entries/);
  });

  it("shows cents when a figure has them, and foots the half-cent variance", () => {
    const html = renderToStaticMarkup(<VarianceAnalysis model={lakeview!} staticRender />);
    for (const text of ["Quantity 123.90 U", "40.62 U", "91.80 U", "22,509.30", "22,736.88", "22,226.88", "Underapplied overhead 282.42", "12.68"]) expect(html).toContain(text);
  });

  it("follows the settings: price at use, signed, and three-way overhead", () => {
    const html = renderToStaticMarkup(<VarianceAnalysis model={kettles} settings={resolveSettings(signed.resolved, { "variance.overheadAnalysis": "three" }).settings} staticRender />);
    for (const text of ["Price (1,680)", "Quantity 0", "Rate 0", "Efficiency 1,500", "Spending", "(910)", "Overapplied overhead 590", "by effect on operating income"]) expect(html).toContain(text);
    expect(html).not.toContain("Variable spending");
  });

  it("draws a squiggle for the block's findings only when asked", () => {
    const settings = resolveSettings({ "variance.flagShare": "2%" }).settings;
    expect(renderToStaticMarkup(<VarianceAnalysis model={summit!} settings={settings} staticRender />)).not.toContain("dx-var-");
    const html = renderToStaticMarkup(<VarianceAnalysis model={summit!} settings={settings} showDiagnostics staticRender />);
    expect(html).toContain('id="dx-var-overhead-variance-large-hint"');
    expect(html).toContain("The fixed overhead volume variance, 3,000 U, is 5.26%");
  });

  it("fits a phone's width", () => {
    const html = renderToStaticMarkup(<VarianceAnalysis model={summit!} maxWidth={360} staticRender />);
    expect(html).toContain('width="360"');
    expect(html).toContain("Std. cost per unit");
  });

  it("draws a card with no output", () => {
    const [card] = blocks('standard-cost "Card"\n  materials "Nylon" 2.5 yards at 6.40\n  labor "Sewing" 1.2 hours at 22\n');
    const html = renderToStaticMarkup(<VarianceAnalysis model={card!} staticRender />);
    expect(html).toContain("No output given, so no variances");
    expect(html).toContain("42.40");
  });
});

describe("moving a corner", () => {
  it("moves the quantity used and the price bought, keeping a price written as a total as a total", () => {
    const next = nudgeStandardCost(summit!.data, "materials-0", 1, -1, s);
    expect(next.actual.materials[0]).toMatchObject({ used: fraction(24_110), bought: { quantity: fraction(25_000), amount: 15_850_000 } });
    expect(variances(next, s).materials[0]!.price?.cents).toBe(-150_000);
  });

  it("keeps the rate of hours paid as a total when the hours change, and never goes below a step of hours", () => {
    const next = nudgeStandardCost(summit!.data, "labor-0", 10, 0, s);
    // 11,700 hours at 22.20.
    expect(next.actual.labor[0]).toMatchObject({ hours: fraction(11_700), amount: 25_974_000 });
    const floor = nudgeStandardCost(summit!.data, "labor-0", -10_000, 0, s);
    expect(floor.actual.labor[0]!.hours).toEqual(fraction(10));
  });

  it("moves the price used at use, and never below zero", () => {
    const atUse = { ...s, materialsPrice: "use" as const };
    const text = 'standard-cost "Mugs" output 100\n  materials "Glaze" 0.1 lb at 6\n  actual materials "Glaze" bought 10 at 6.20 used 9.5 at 6.10\n';
    const [mugs] = blocks(text);
    expect(nudgeStandardCost(mugs!.data, "materials-0", 0, 1, atUse).actual.materials[0]).toMatchObject({ usedPrice: fraction(611), bought: { price: fraction(620) } });
    expect(nudgeStandardCost(mugs!.data, "materials-0", 0, 1, s).actual.materials[0]).toMatchObject({ usedPrice: fraction(610), bought: { price: fraction(621) } });
    expect(nudgeStandardCost(mugs!.data, "materials-0", 0, -10_000, s).actual.materials[0]!.bought!.price).toEqual(fraction(0));
  });

  it("leaves the inputs as they are when nothing moves", () => {
    expect(nudgeStandardCost(summit!.data, "materials-0", 0, 0, s)).toBe(summit!.data);
    expect(withCorner(summit!.data, "labor-5", fraction(1), fraction(1), "purchase")).toBe(summit!.data);
  });
});
