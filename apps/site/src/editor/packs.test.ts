import { defaultSettings, registeredPacks, registerPack, unregisterPack } from "@entrypad/core";
import type { Pack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import { managerialPack } from "@entrypad/pack-managerial";
import { managerialVisuals } from "@entrypad/pack-managerial/react";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { analyse, forVisuals } from "./analyse.js";
import { PACK_VISUALS, packSections } from "./packSections.js";

/**
 * The editor (and the embed, Markdown and Obsidian, which register the same
 * packs) reads the finance, intermediate and managerial packs together, so
 * none of them may take a name another uses: core's `registerPack` throws on
 * a clash, and the visual maps are merged by show name, where a clash would
 * silently drop a visual.
 */
const PACKS = [financePack, intermediatePack, managerialPack];

/** Every name of one kind across the packs, with the pack each came from. */
function names(of: (p: Pack) => readonly string[]): [string, string][] {
  return PACKS.flatMap((p) => of(p).map((n) => [n, p.id] as [string, string]));
}

const repeated = (list: [string, string][]) => list.filter(([n], i) => list.findIndex(([m]) => m === n) !== i);

describe("the three packs together", () => {
  it("are all registered by the editor", () => {
    const ids = registeredPacks().map((p) => p.id);
    for (const p of PACKS) expect(ids).toContain(p.id);
  });

  it("share no keyword, setting, check code, show name or account", () => {
    expect(repeated(names((p) => [...(p.blocks ?? []), ...(p.directives ?? [])].map((r) => r.keyword)))).toEqual([]);
    expect(repeated(names((p) => (p.settings ?? []).map((s) => s.key)))).toEqual([]);
    expect(repeated(names((p) => (p.checks ?? []).map((c) => c.code)))).toEqual([]);
    expect(repeated(names((p) => p.visuals ?? []))).toEqual([]);
    expect(repeated(names((p) => (p.accounts ?? []).map((a) => a.id)))).toEqual([]);
    const accountNames = names((p) => (p.accounts ?? []).flatMap((a) => [a.name, ...(a.aliases ?? [])].map((n) => n.toLowerCase().replace(/\s+/g, " "))));
    expect(repeated(accountNames)).toEqual([]);
  });

  it("register in any order without core finding a clash", () => {
    for (const p of PACKS) unregisterPack(p.id);
    try {
      for (const p of [...PACKS].reverse()) expect(() => registerPack(p)).not.toThrow();
    } finally {
      for (const p of PACKS) registerPack(p);
    }
  });

  it("give the editor every show name each pack registers, none dropped by another's", () => {
    const maps = [financeVisuals, intermediateVisuals, managerialVisuals].map((m) => Object.keys(m));
    expect(Object.keys(PACK_VISUALS)).toHaveLength(maps.flat().length);
    expect(Object.keys(PACK_VISUALS).sort()).toEqual(PACKS.flatMap((p) => p.visuals ?? []).sort());
  });

  it("read a file with a block from each, and the editor draws each pack's visual for it", () => {
    const text = `book "Harbor Marine" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years

project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv

cvp "Ridgeline Snowshoes"
  price 120
  variable-cost 78
  fixed-costs 210,000
  sales 7,000 units
show cvp
show lease
`;
    const analysis = analyse(text, defaultSettings());
    expect(analysis.failed).toBeUndefined();
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.models.map((m) => [m.pack, m.kind])).toEqual([
      ["finance", "project"],
      ["managerial", "cvp"],
    ]);
    expect(packSections(analysis)).toEqual(["npv", "cvp", "lease"]);
  });
});

describe("managerial blocks between keystrokes", () => {
  const read = (name: string) => readFileSync(new URL(`../../../../examples/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

  it.each(["cvp.entrypad", "cvp-sales-mix.entrypad", "budgets.entrypad", "cedar-and-pine-cabinetry.entrypad", "brightwater-signs.entrypad", "variances.entrypad"])(
    "keep %s's blocks the same objects after a line typed above them, with the text's own positions",
    (name) => {
      const text = read(name);
      const first = forVisuals(analyse(text, defaultSettings()));
      expect(first.models.filter((m) => m.pack === "managerial").length).toBeGreaterThan(0);
      const moved = analyse(`; A note above everything\n${text}`, defaultSettings());
      const next = forVisuals(moved);
      expect(next.models).toBe(first.models);
      expect(next.models).toEqual(moved.models);
    },
  );
});

