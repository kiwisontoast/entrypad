import { parse, registerPack, unregisterPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import type { PackVisual } from "@entrypad/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isBlockVisual, registerBlockVisuals, renderBlock, unregisterBlockVisuals, visualsFor } from "./render.js";

beforeAll(() => {
  registerPack(financePack);
  registerBlockVisuals(financeVisuals);
  registerPack(intermediatePack);
  registerBlockVisuals(intermediateVisuals);
});
afterAll(() => {
  unregisterBlockVisuals(intermediateVisuals);
  unregisterPack(intermediatePack.id);
  unregisterBlockVisuals(financeVisuals);
  unregisterPack(financePack.id);
});

const OVEN = `project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000

project "Delivery van" rate 8.5%
  2026   -30,000
  2027  9,250.75
  2028     9,500
  2030    10,000
  2031     8,000
show npv
`;

describe("pack visuals in entrypad blocks", () => {
  it("answers to a registered pack's show names as well as core's, and to nothing else", () => {
    expect(isBlockVisual("npv")).toBe(true);
    expect(isBlockVisual("t-accounts")).toBe(true);
    expect(isBlockVisual("sparkles")).toBe(false);
    expect(visualsFor(parse(`${OVEN}show t-accounts\nshow npv\nshow sparkles\n`))).toEqual(["npv", "t-accounts"]);
  });

  it("draws show npv as plain SVG, for the project nearest above the line", () => {
    const html = renderBlock(OVEN);
    expect(html).toContain('data-visual="npv"');
    expect(html).toContain('aria-label="Net present value, Delivery van"');
    // The golden NPV for the van, worked out independently in examples/projects.expected.json.
    expect(html).toContain(">(868.03)<");
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"/);
    expect(html).not.toContain("Second oven: net present value");
  });

  it("draws the project a show line names", () => {
    const html = renderBlock(`${OVEN}show npv: second oven\n`);
    // The first show npv line decides: one figure never draws a visual twice.
    expect(html.match(/data-visual="npv"/g)).toHaveLength(1);
    expect(renderBlock(OVEN.replace("show npv", "show npv: Second Oven"))).toContain("Net present value, Second oven");
  });

  it("shows the failure note for a visual that throws, and draws the others", () => {
    const broken = { ...financeVisuals.npv, render: () => { throw new RangeError("The amount is too large to show"); } } satisfies PackVisual;
    registerBlockVisuals({ broken });
    try {
      const html = renderBlock(`${OVEN}show broken\nshow t-accounts\n`);
      expect(html).toContain(`<div class="entrypad-visual" data-visual="broken"><p class="entrypad-failed" role="note">This visual couldn't be drawn.</p></div>`);
      expect(html).toContain('data-visual="t-accounts"><div role="img" aria-label="T-accounts"');
    } finally {
      unregisterBlockVisuals({ broken });
    }
  });

  it("refuses a pack visual named like one of core's", () => {
    const fake = { ...financeVisuals.npv, label: "Fake" } satisfies PackVisual;
    expect(() => registerBlockVisuals({ "t-accounts": fake })).toThrow(/core's visuals/);
  });

  it("forgets a pack's visuals once they are unregistered", () => {
    unregisterBlockVisuals(financeVisuals);
    try {
      expect(isBlockVisual("npv")).toBe(false);
      expect(renderBlock(OVEN)).toContain('data-visual="t-accounts"');
    } finally {
      registerBlockVisuals(financeVisuals);
    }
  });
});

describe("the intermediate pack's visuals in entrypad blocks", () => {
  it("says a deferred tax block too large to show can't be drawn, rather than throwing", () => {
    const block = 'deferred-tax "Huge" years 2026..2027\npretax-income 90,000,000,000,000 90,000,000,000,000\nrate 21%\ndifference "Depreciation" 90,000,000,000,000 0\n\nshow deferred-tax\n';
    const html = renderBlock(block);
    expect(html).toContain("Huge can&#x27;t be drawn: its figures come to more than $90,071,992,547,409.91");
  });

  const BLOCK = `book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years
bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01

deferred-tax "Copperline Fabrication" years 2026..2029
pretax-income 200,000 200,000 200,000 200,000
rate 21%
rate 25% from 2028 enacted 2026
difference "Depreciation" 90,000 60,000 30,000 0
show deferred-tax

contract "Boat and mooring" price 32,500 from 2026-03-01
obligation "Boat" ssp 30,000 at 2026-03-01
obligation "Mooring" ssp 5,000 over 2026-03-01..2027-02-28
bill 32,500 on 2026-03-01
show contract
show lease
show bond
`;

  it("answers to each of its show names beside the finance pack's", () => {
    for (const name of ["lease", "bond", "deferred-tax", "contract", "npv"]) expect(isBlockVisual(name), name).toBe(true);
    expect(visualsFor(parse(BLOCK))).toEqual(["deferred-tax", "contract", "lease", "bond"]);
  });

  it("draws each as plain SVG with the reference's figures", () => {
    const html = renderBlock(BLOCK);
    for (const name of ["deferred-tax", "contract", "lease", "bond"]) expect(html.match(new RegExp(`data-visual="${name}"`, "g")), name).toHaveLength(1);
    // docs/intermediate.md: the van's lease liability at the end of 2026, the notes' price, the boat's allocation and the 2026 deferred tax liability.
    for (const figure of ["2,886.75", "92,278.27", "27,857.14", "21,300.00"]) expect(html, figure).toContain(figure);
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"/);
  });
});
