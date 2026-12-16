import { readFileSync } from "node:fs";
import { defaultSettings, getSetting, isValidSetting, registerPack, settingSpecs, unregisterPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fraction, roundHalfUp } from "./exact.js";
import { managerialPack } from "./index.js";

const doc = readFileSync(new URL("../../../docs/managerial.md", import.meta.url), "utf8");

/** En dash and em dash, built from char codes so this file contains neither. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

/** Every leaf of an object, as dotted paths. */
const leaves = (obj: object, prefix = ""): string[] =>
  Object.entries(obj).flatMap(([k, v]) => (v !== null && typeof v === "object" ? leaves(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

describe("the managerial pack in the settings registry", () => {
  beforeAll(() => registerPack(managerialPack));
  afterAll(() => unregisterPack(managerialPack.id));

  it("lists every setting exactly once, each with a valid default", () => {
    const keys = settingSpecs().map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(leaves(defaultSettings()).sort());
    for (const spec of settingSpecs()) expect(isValidSetting(spec, getSetting(defaultSettings(), spec.key)), spec.key).toBe(true);
  });

  it("uses no dashes the project style rules out", () => {
    for (const s of managerialPack.settings ?? []) {
      for (const t of [s.label, s.description, ...("choices" in s ? s.choices.map((c) => c.label) : [])]) expect(t).not.toMatch(DASHES);
    }
    for (const c of managerialPack.checks ?? []) expect(c.label).not.toMatch(DASHES);
  });
});

describe("the managerial pack beside the finance pack", () => {
  afterAll(() => {
    unregisterPack(managerialPack.id);
    unregisterPack(financePack.id);
  });

  it("registers with it, taking none of its keywords, settings, checks or visuals", () => {
    registerPack(financePack);
    expect(() => registerPack(managerialPack)).not.toThrow();
  });
});

describe("the exact arithmetic it shares with the finance pack", () => {
  it("rounds once, half up, from an exact fraction", () => {
    // 182,000 / 85.75 composite units, in cents: the multi-product golden's break-even.
    expect(roundHalfUp(fraction(18_200_000n * 100n, 8_575n))).toBe(212_245);
  });
});

describe("docs/managerial.md", () => {
  it("documents every setting a file can carry, and only those", () => {
    const fileKeys = (managerialPack.settings ?? []).filter((s) => s.scope === "file").map((s) => s.key);
    for (const key of fileKeys) expect(doc, key).toContain(`\`${key}\``);
    const documented = [...doc.matchAll(/^\| `([a-z]+\.[A-Za-z]+)` \|/gm)].map((m) => m[1]);
    for (const key of documented) expect(fileKeys, key).toContain(key);
  });

  it("lists every check's code", () => {
    for (const c of managerialPack.checks ?? []) expect(doc).toContain(`\`${c.code}\``);
  });

  it("uses no dashes the project style rules out", () => {
    expect(doc).not.toMatch(DASHES);
  });
});
