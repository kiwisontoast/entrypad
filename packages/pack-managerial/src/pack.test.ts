import { readFileSync } from "node:fs";
import { defaultChart, defaultSettings, diagnose, getSetting, isValidSetting, parse, registerPack, settingSpecs, unregisterPack } from "@entrypad/core";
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

describe("the accounts the managerial pack adds", () => {
  beforeAll(() => registerPack(managerialPack));
  afterAll(() => unregisterPack(managerialPack.id));

  const added = () => defaultChart().filter((a) => managerialPack.accounts?.includes(a));

  it("adds the four manufacturing accounts and the eight variance accounts to the default chart", () => {
    expect(added().map((a) => a.name)).toEqual([
      "Raw Materials",
      "Work in Process",
      "Finished Goods",
      "Manufacturing Overhead",
      "Materials Price Variance",
      "Materials Quantity Variance",
      "Labor Rate Variance",
      "Labor Efficiency Variance",
      "Variable Overhead Spending Variance",
      "Variable Overhead Efficiency Variance",
      "Fixed Overhead Budget Variance",
      "Fixed Overhead Volume Variance",
    ]);
  });

  it("lets Manufacturing Overhead and the variances fall on either side, and only those", () => {
    expect(added().filter((a) => a.eitherSide).map((a) => a.id)).toEqual([
      "manufacturing-overhead",
      "materials-price-variance",
      "materials-quantity-variance",
      "labor-rate-variance",
      "labor-efficiency-variance",
      "variable-overhead-spending-variance",
      "variable-overhead-efficiency-variance",
      "fixed-overhead-budget-variance",
      "fixed-overhead-volume-variance",
    ]);
  });

  it("reads a book that applies overhead and credits a favorable variance with no findings", () => {
    const text = [
      'book "Cedar & Pine Cabinetry" period 2027-03-01..2027-03-31',
      "",
      "Mar 1  Buy nylon at standard, below the standard price",
      "  Raw Materials  160,000",
      "      Materials Price Variance  1,250",
      "      Accounts Payable  158,750",
      "",
      "Mar 13  Apply overhead",
      "  WIP  7,200",
      "      Factory Overhead  7,200",
    ].join("\n");
    const { book } = parse(text, defaultSettings(), { today: new Date(2027, 2, 31) });
    expect(book.entries.flatMap((e) => e.lines.map((l) => l.account))).toEqual([
      "raw-materials",
      "materials-price-variance",
      "accounts-payable",
      "work-in-process",
      "manufacturing-overhead",
    ]);
    expect(diagnose(book)).toEqual([]);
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
