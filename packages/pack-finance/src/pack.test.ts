import { readFileSync } from "node:fs";
import { defaultSettings, diagnoseModels, getSetting, isValidSetting, parse, registerPack, settingSpecs, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "./index.js";

const doc = readFileSync(new URL("../../../docs/finance.md", import.meta.url), "utf8");

/** En dash and em dash, built from char codes so this file contains neither. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

/** Every leaf of an object, as dotted paths. */
const leaves = (obj: object, prefix = ""): string[] =>
  Object.entries(obj).flatMap(([k, v]) => (v !== null && typeof v === "object" ? leaves(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

describe("the finance pack in the settings registry", () => {
  beforeAll(() => registerPack(financePack));
  afterAll(() => unregisterPack(financePack.id));

  it("lists every setting exactly once, each with a valid default", () => {
    const keys = settingSpecs().map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(leaves(defaultSettings()).sort());
    for (const spec of settingSpecs()) expect(isValidSetting(spec, getSetting(defaultSettings(), spec.key)), spec.key).toBe(true);
  });

  it("uses no dashes the project style rules out", () => {
    for (const s of financePack.settings ?? []) {
      for (const t of [s.label, s.description, ...("choices" in s ? s.choices.map((c) => c.label) : [])]) expect(t).not.toMatch(DASHES);
    }
    for (const c of financePack.checks ?? []) expect(c.label).not.toMatch(DASHES);
  });
});

describe("docs/finance.md", () => {
  it("documents every setting a file can carry, and only those", () => {
    const fileKeys = (financePack.settings ?? []).filter((s) => s.scope === "file").map((s) => s.key);
    for (const key of fileKeys) expect(doc, key).toContain(`\`${key}\``);
    const documented = [...doc.matchAll(/^\| `([a-z]+\.[A-Za-z]+)` \|/gm)].map((m) => m[1]);
    for (const key of documented) expect(fileKeys, key).toContain(key);
  });

  it("lists every check's code", () => {
    for (const c of financePack.checks ?? []) expect(doc).toContain(`\`${c.code}\``);
  });

  it("uses no dashes the project style rules out", () => {
    expect(doc).not.toMatch(DASHES);
  });
});

describe("reading time of the pack's lines", () => {
  beforeAll(() => registerPack(financePack));
  afterAll(() => unregisterPack(financePack.id));

  /**
   * Milliseconds to read and check the text: the quickest of up to three
   * runs, stopping at the first under the 250 ms bound, so one run slowed by
   * a busy machine doesn't fail the test. The bound is generous: a quadratic
   * reader takes over a second on these lines every time.
   */
  const time = (text: string) => {
    let best = Infinity;
    for (let run = 0; run < 3 && best >= 250; run++) {
      const t = performance.now();
      const r = parse(text);
      diagnoseModels(r.models, r.book, r.resolved);
      best = Math.min(best, performance.now() - t);
    }
    return best;
  };
  const spaces = " ".repeat(40_000);

  it("reads every long line in linear time", () => {
    const shapes: Record<string, string> = {
      "model line": `model "X"${spaces}years 2027..2031\n`,
      "model years": `model "X" years 2027${spaces}..2031\n`,
      "unclosed model name": `model "${spaces}\n`,
      "model assumption": `model "X" years 2027..2031\nrevenue 1,200,000${spaces}growth 8%\n`,
      "model percent": `model "X" years 2027..2031\nwacc ${"9".repeat(40_000)}%\n`,
      "model words": `model "X" years 2027..2031\n${"tax ".repeat(10_000)}\n`,
      "project line": `project "X"${spaces}rate 9%\n`,
      "project rate": `project "X" rate ${"9.".repeat(20_000)}%\n`,
      "project year": `project "X" rate 9%\n  2026${spaces}-48,000\n`,
      "project amount": `project "X" rate 9%\n  2026 ${"1,".repeat(20_000)}0\n`,
    };
    for (const [shape, text] of Object.entries(shapes)) expect(time(text), shape).toBeLessThan(250);
  });
});
