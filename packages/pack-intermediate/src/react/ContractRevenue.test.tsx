import { readFileSync } from "node:fs";
import { parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import type { ContractInputs } from "../revenue/read.js";
import { ContractRevenue } from "./ContractRevenue.js";

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const text = readFileSync(new URL("../../../../examples/contracts.entrypad", import.meta.url), "utf8");
const contract = (name: string, t = text) => parse(t).models.find((m): m is Model<ContractInputs> => m.kind === "contract" && m.name === name)!;
const draw = (name: string, extra: Partial<Parameters<typeof ContractRevenue>[0]> = {}) =>
  renderToStaticMarkup(<ContractRevenue model={contract(name)} staticRender {...extra} />);

describe("ContractRevenue, drawn statically", () => {
  it("draws the five steps with the boat and mooring's figures, as plain SVG", () => {
    const html = draw("Boat and mooring");
    expect(html).toContain('aria-label="Revenue from the contract, Boat and mooring"');
    for (const step of ["1. The contract", "2. Performance obligations", "3. Transaction price", "4. Allocation", "5. Recognition"]) expect(html).toContain(step);
    for (const figure of ["27,857.14", "4,642.86", "32,500.00", "Dec 31, 2026", "31,749.51", "Liability 750.49", "SSP 30,000.00"]) expect(html).toContain(figure);
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"/);
  });

  it("cuts off the constrained part of an estimate and labels it", () => {
    const html = draw("Fleet maintenance");
    expect(html).toContain("Expected value 1,950.00, constrained 950.00");
    expect(html).toContain("+1,000.00");
    expect(html).toContain("25,000.00");
    expect(html).toContain("Dashed: estimate left out by the constraint");
  });

  it("marks a residual selling price and a directed bonus", () => {
    const html = draw("Shop software");
    expect(html).toContain("SSP 70,000.00, residual");
    expect(html).toContain("16,000.00");
    expect(html).toContain("Most likely 6,000.00, to Installation");
    expect(html).toContain("Liability 9,917.81");
  });

  it("shows the canopy's progress and its contract asset", () => {
    const html = draw("Riverside canopy", { asOf: "2027-06-30" });
    expect(html).toContain("By progress, 3 measured");
    expect(html).toContain("Jun 30, 2027");
    expect(html).toContain("Asset 18,000.00");
    expect(html).toContain('id="contract-as-of"');
  });

  it("shows cash received before any bill as a contract liability", () => {
    const html = draw("Deposit", { asOf: "2026-01-31" });
    expect(html).toContain("Liability 10,980.82");
    expect(html).not.toContain("Asset 1,019.18");
    expect(html).toMatch(/<th scope="row">Jan 31, 2026<\/th><td>1,019.18<\/td><td>0.00<\/td><td>12,000.00<\/td><td>0.00<\/td><td>10,980.82<\/td>/);
  });

  it("follows revenue.overTimeBasis", () => {
    const settings = resolveSettings({ revenue: { overTimeBasis: "months" } }).settings;
    const html = draw("Boat and mooring", { settings });
    expect(html).toContain("Over time, by months");
    expect(html).toContain("Liability 773.81");
  });

  it("gives screen readers the allocation and each date's position as tables", () => {
    const html = draw("Workshop series");
    expect(html).toContain("<caption>Workshop series: transaction price 10,000.00, allocated by standalone selling price</caption>");
    expect(html).toMatch(/<th scope="row">Workshop 1<\/th><td>At Sep 15, 2026<\/td><td>4,000.00<\/td><td>3,333.34<\/td>/);
    expect(html).toMatch(/<th scope="row">Sep 15, 2026<\/th><td>3,333.34<\/td><td>10,000.00<\/td><td>0.00<\/td><td>0.00<\/td><td>6,666.66<\/td>/);
  });

  it("fits a phone's width, stacking the steps", () => {
    const html = draw("Boat and mooring", { maxWidth: 360 });
    const [, width, height] = /<svg width="(\d+)" height="(\d+)"/.exec(html)!;
    expect(Number(width)).toBe(360);
    expect(Number(height)).toBeGreaterThan(1000);
    const wide = /<svg width="(\d+)" height="(\d+)"/.exec(draw("Boat and mooring", { maxWidth: 1240 }))!;
    expect(Number(wide[2])).toBeLessThan(600);
  });

  it("draws a squiggle for the contract's findings only when asked", () => {
    const t = 'contract "Bonus deal" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "Bonus" 5,000 80% method expected-value\n';
    const model = contract("Bonus deal", t);
    expect(renderToStaticMarkup(<ContractRevenue model={model} staticRender />)).not.toContain("dx-contract");
    const html = renderToStaticMarkup(<ContractRevenue model={model} showDiagnostics staticRender />);
    expect(html).toContain('id="dx-contract"');
    expect(html).toContain("the most likely amount usually predicts the amount better");
  });
});

describe("ContractRevenue, as it animates", () => {
  // Dragology's easing can run a hair past the end of an animation, so a <rect> that shrinks to nothing
  // would be given a negative width and the browser logs an error; such bars are paths or lines, which can't.
  it("draws no bar as a rect that can shrink to nothing", () => {
    for (const m of parse(text).models.filter((x) => x.kind === "contract")) {
      const html = renderToStaticMarkup(<ContractRevenue model={m as Model<ContractInputs>} staticRender />);
      expect(html, m.name).not.toMatch(/<rect[^>]*\s(height|width)="0"/);
    }
  });
});
