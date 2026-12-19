import { readFileSync } from "node:fs";
import { defaultSettings, getSetting, isValidSetting, registerPack, settingSpecs, unregisterPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediateAccounts, intermediatePack } from "./index.js";
import { fraction, roundHalfUp } from "./rates.js";

const doc = readFileSync(new URL("../../../docs/intermediate.md", import.meta.url), "utf8");

/** En dash and em dash, built from char codes so this file contains neither. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

/** Every leaf of an object, as dotted paths. */
const leaves = (obj: object, prefix = ""): string[] =>
  Object.entries(obj).flatMap(([k, v]) => (v !== null && typeof v === "object" ? leaves(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

describe("the intermediate pack in the settings registry", () => {
  beforeAll(() => registerPack(intermediatePack));
  afterAll(() => unregisterPack(intermediatePack.id));

  it("lists every setting exactly once, each with a valid default", () => {
    const keys = settingSpecs().map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(leaves(defaultSettings()).sort());
    for (const spec of settingSpecs()) expect(isValidSetting(spec, getSetting(defaultSettings(), spec.key)), spec.key).toBe(true);
  });

  it("uses no dashes the project style rules out", () => {
    for (const s of intermediatePack.settings ?? []) {
      for (const t of [s.label, s.description, ...("choices" in s ? s.choices.map((c) => c.label) : [])]) expect(t).not.toMatch(DASHES);
    }
    for (const c of intermediatePack.checks ?? []) expect(c.label).not.toMatch(DASHES);
  });
});

describe("the intermediate pack beside the finance pack", () => {
  afterAll(() => {
    unregisterPack(intermediatePack.id);
    unregisterPack(financePack.id);
  });

  it("registers with it, taking no keyword, visual, setting or check code it uses", () => {
    registerPack(financePack);
    expect(() => registerPack(intermediatePack)).not.toThrow();
  });
});

describe("the shared arithmetic", () => {
  it("comes from @entrypad/core/exact and rounds half up on the absolute value", () => {
    expect(roundHalfUp(fraction(5n, 2n))).toBe(3);
    expect(roundHalfUp(fraction(-5n, 2n))).toBe(-3);
  });
});

describe("docs/intermediate.md", () => {
  it("documents every setting a file can carry, and only those", () => {
    const fileKeys = (intermediatePack.settings ?? []).filter((s) => s.scope === "file").map((s) => s.key);
    for (const key of fileKeys) expect(doc, key).toContain(`\`${key}\``);
    const documented = [...doc.matchAll(/^\| `([a-z]+\.[A-Za-z]+)` \|/gm)].map((m) => m[1]);
    for (const key of documented) expect(fileKeys, key).toContain(key);
  });

  it("lists every account the pack adds, with its aliases", () => {
    for (const a of intermediateAccounts) {
      for (const name of [a.name, ...(a.aliases ?? [])]) expect(doc, name).toContain(`\`${name}\``);
    }
  });

  it("lists every check's code", () => {
    for (const c of intermediatePack.checks ?? []) expect(doc).toContain(`\`${c.code}\``);
  });

  it("has a test for every example: each area's spec test takes its section's, and the opening one registers the pack", () => {
    const text = doc.replace(/\r\n/g, "\n");
    const sections = text.split(/\n(?=## )/);
    const blocksIn = (s: string) => [...s.matchAll(/^```(\w*)\n([\s\S]*?)^```/gm)];
    const count = (title: string) => blocksIn(sections.find((s) => s.startsWith(`## ${title}\n`)) ?? "").length;
    // The spec tests in lease/, bond/, tax/ and revenue/ each check these counts against their own expectations.
    expect([count("Leases"), count("Bonds"), count("Deferred tax"), count("Revenue from contracts")]).toEqual([8, 8, 6, 7]);
    const all = blocksIn(text);
    expect(all).toHaveLength(1 + 8 + 8 + 6 + 7);
    // Every example names its language, and the only one outside the four areas is the opening registration.
    expect(all.filter((m) => m[1] === "")).toEqual([]);
    expect(all[0]![1]).toBe("ts");
    expect(all[0]![2]).toBe('import { registerPack } from "@entrypad/core";\nimport { intermediatePack } from "@entrypad/pack-intermediate";\n\nregisterPack(intermediatePack);\n');
    expect(intermediatePack.id).toBe("intermediate");
  });

  it("uses no dashes the project style rules out", () => {
    expect(doc).not.toMatch(DASHES);
  });
});
