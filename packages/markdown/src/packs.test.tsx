import { parse, registerPack, unregisterPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import type { PackVisual } from "@entrypad/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isBlockVisual, registerBlockVisuals, renderBlock, unregisterBlockVisuals, visualsFor } from "./render.js";

beforeAll(() => {
  registerPack(financePack);
  registerBlockVisuals(financeVisuals);
});
afterAll(() => {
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
