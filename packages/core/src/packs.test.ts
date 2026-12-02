import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { diagnose, diagnoseModels } from "./diagnose.js";
import { registeredPacks, unregisterPack } from "./packs.js";
import type { Pack } from "./packs.js";
import { knownVisuals, parse, visuals } from "./parse/parse.js";
import { registerPack } from "./register.js";
import {
  defaultSettings,
  fileSettingLines,
  getSetting,
  isValidSetting,
  resolveSettings,
  setSetting,
  settingSpec,
  settingSpecs,
  settingsSpec,
} from "./settings.js";

/** A made-up pack that uses every extension point. */
const testPack: Pack = {
  id: "test",
  settings: [
    {
      key: "widget.size",
      group: "Widgets",
      label: "Widget size",
      description: "",
      scope: "file",
      type: "number",
      min: 1,
      max: 10,
      step: 1,
      default: 3,
    },
    { key: "widget.shiny", group: "Widgets", label: "Shiny widgets", description: "", scope: "app", type: "boolean", default: false },
  ],
  checks: [
    { code: "widget-too-big", severity: "warning", label: "A widget is bigger than the size setting" },
    { code: "widget-unreadable", severity: "error", label: "A widget line can't be read" },
    { code: "gadget-zero", severity: "hint", label: "A gadget is zero" },
  ],
  blocks: [
    {
      keyword: "widget",
      read(block, { report }) {
        const name = /"([^"]*)"/.exec(block.header.text)?.[1];
        const parts: { word: string; value: number }[] = [];
        for (const line of block.body) {
          const m = /^(\w+)\s+(\d+)$/.exec(line.text.slice(line.start, line.end));
          if (m) parts.push({ word: m[1]!, value: Number(m[2]) });
          else {
            report({
              code: "widget-unreadable",
              message: "Write a widget line as: <word> <number>",
              target: { source: { from: line.from + line.start, to: line.from + line.end } },
            });
          }
        }
        return { ...(name !== undefined && { name }), data: { parts } };
      },
    },
  ],
  directives: [
    {
      keyword: "gadget",
      read: (line, { book }) => ({ value: Number(line.text.slice(line.start + 7, line.end)), accounts: book.chart.length }),
    },
  ],
  visuals: ["widget-chart"],
  bookRules: [
    {
      code: "gadget-zero",
      severity: "hint",
      check: (book) =>
        ((book.directives?.gadget ?? []) as { value: number }[])
          .filter((g) => g.value === 0)
          .map(() => ({ message: "This gadget is zero", target: {} })),
    },
  ],
  modelRules: [
    {
      code: "widget-too-big",
      severity: "warning",
      check: ({ model }, { settings }) => {
        const size = getSetting(settings, "widget.size") as number;
        const parts = (model.data as { parts: { value: number }[] }).parts;
        return parts.filter((p) => p.value > size).map(() => ({ message: "Too big", target: { source: model.source } }));
      },
    },
  ],
};

const TEXT = `book "Test"
account "Widgets Inventory" asset

gadget 5
gadget 0

widget "Blue"
  arms 2
  # a comment inside the block
  legs 4
  wobbly
show widget-chart

1/2 Buy widgets
  Widgets Inventory 100
    Cash
`;

describe("packs", () => {
  beforeEach(() => registerPack(testPack));
  afterEach(() => unregisterPack("test"));

  it("reads a pack's block into a model and keeps its lines out of the entries", () => {
    const result = parse(TEXT, defaultSettings(), { today: new Date(2026, 0, 1) });
    expect(result.models).toHaveLength(1);
    const [model] = result.models;
    expect(model).toMatchObject({ kind: "widget", pack: "test", name: "Blue" });
    expect(model!.data).toEqual({ parts: [{ word: "arms", value: 2 }, { word: "legs", value: 4 }] });
    expect(TEXT.slice(model!.source.from, model!.source.to)).toMatch(/^widget "Blue"[\s\S]*wobbly$/);
    expect(result.book.entries).toHaveLength(1);
    expect(result.diagnostics.map((d) => [d.code, d.severity])).toEqual([["widget-unreadable", "error"]]);
  });

  it("reads a pack's directives after the chart, into book.directives", () => {
    const { book } = parse(TEXT);
    expect(book.directives?.gadget).toEqual([
      { value: 5, accounts: book.chart.length },
      { value: 0, accounts: book.chart.length },
    ]);
  });

  it("accepts the pack's visuals on a show line", () => {
    const result = parse(TEXT);
    expect(result.shows.map((s) => s.visual)).toEqual(["widget-chart"]);
    expect(knownVisuals()).toEqual([...visuals, "widget-chart"]);
  });

  it("runs the pack's book rules in diagnose and its model rules in diagnoseModels", () => {
    const result = parse(TEXT);
    expect(diagnose(result.book, result.resolved).filter((d) => d.code === "gadget-zero")).toHaveLength(1);
    expect(diagnoseModels(result.models, result.book, result.resolved).map((d) => d.code)).toEqual(["widget-too-big"]);
  });

  it("lets set lines change the pack's settings and checks", () => {
    const result = parse(`set widget.size 5\nset diagnostics.gadget-zero off\n\n${TEXT}`);
    expect(result.settings).toEqual({ "widget.size": 5, "diagnostics.gadget-zero": "off" });
    expect(diagnoseModels(result.models, result.book, result.resolved)).toEqual([]);
    expect(diagnose(result.book, result.resolved).filter((d) => d.code === "gadget-zero")).toEqual([]);
    expect(parse("set widget.shiny on").diagnostics.map((d) => d.code)).toEqual(["unknown-setting"]);
  });

  it("adds the pack's settings to the registry with their defaults", () => {
    const keys = settingSpecs().map((s) => s.key);
    expect(keys).toEqual(expect.arrayContaining(["widget.size", "widget.shiny", "diagnostics.widget-too-big"]));
    expect(settingsSpec.map((s) => s.key)).not.toContain("widget.size");
    const defaults = defaultSettings();
    expect(getSetting(defaults, "widget.size")).toBe(3);
    expect(getSetting(defaults, "diagnostics.gadget-zero")).toBe("hint");
    expect(getSetting(setSetting(defaults, "widget.size", 7), "widget.size")).toBe(7);
    expect(() => setSetting(defaults, "widget.size", 11)).toThrow(RangeError);
    expect(resolveSettings({ widget: { size: 4 } }).settings).toMatchObject({ widget: { size: 4, shiny: false } });
    expect(fileSettingLines(setSetting(setSetting(defaults, "widget.size", 2), "widget.shiny", true))).toEqual(["set widget.size 2"]);
    expect(settingSpec("widget.size")?.label).toBe("Widget size");
  });

  it("takes a check's severity from its pack when the settings predate the pack", () => {
    unregisterPack("test");
    const before = defaultSettings();
    registerPack(testPack);
    const result = parse(TEXT, before);
    expect(result.diagnostics.map((d) => d.severity)).toEqual(["error"]);
  });

  it("replaces a pack registered again under the same id", () => {
    registerPack({ ...testPack, visuals: ["widget-graph"] });
    expect(registeredPacks().filter((p) => p.id === "test")).toHaveLength(1);
    expect(knownVisuals()).toContain("widget-graph");
    expect(knownVisuals()).not.toContain("widget-chart");
  });

  it("refuses names that core or another pack already uses", () => {
    expect(() => registerPack({ id: "a", directives: [{ keyword: "asset", read: () => 1 }] })).toThrow(/core already does/);
    expect(() => registerPack({ id: "b", blocks: [{ keyword: "gadget", read: () => undefined }] })).toThrow(/pack "test"/);
    expect(() => registerPack({ id: "c", visuals: ["t-accounts"] })).toThrow(/visual/);
    expect(() => registerPack({ id: "d", checks: [{ code: "zero-amount", severity: "hint", label: "x" }] })).toThrow(/check code/);
    expect(() => registerPack({ id: "e", settings: [{ ...testPack.settings![1]!, key: "book.decimals" }] })).toThrow(/setting/);
    expect(() => registerPack({ id: "f", settings: [{ ...testPack.settings![1]!, key: "flat" }] })).toThrow(/section\.name/);
    expect(() => registerPack({ id: "g", visuals: ["x", "x"] })).toThrow(/twice/);
    expect(registeredPacks().map((p) => p.id)).toEqual(["test"]);
  });

  it("leaves everything as it was once the pack is gone", () => {
    unregisterPack("test");
    const result = parse(TEXT);
    expect(result.models).toEqual([]);
    expect(result.book.directives).toBeUndefined();
    expect(settingSpecs()).toBe(settingsSpec);
    expect(getSetting(defaultSettings(), "widget.size")).toBeUndefined();
    expect(result.diagnostics.some((d) => d.code === "unknown-visual")).toBe(true);
  });
});

describe("the settings registry with a pack registered", () => {
  beforeEach(() => registerPack(testPack));
  afterEach(() => unregisterPack("test"));

  /** Every leaf of an object, as dotted paths. */
  const leaves = (obj: object, prefix = ""): string[] =>
    Object.entries(obj).flatMap(([k, v]) => (v !== null && typeof v === "object" ? leaves(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

  it("lists every setting exactly once, each with a valid default", () => {
    const keys = settingSpecs().map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(leaves(defaultSettings()).sort());
    for (const spec of settingSpecs()) expect(isValidSetting(spec, getSetting(defaultSettings(), spec.key)), spec.key).toBe(true);
  });
});
