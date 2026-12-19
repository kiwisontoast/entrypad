import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { diagnose, diagnoseModels } from "./diagnose.js";
import { applyChanges, bookChanges } from "./edit.js";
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

/** A pack whose keywords need a quoted name: a `lease` directive and a `contract` block. */
const leasePack: Pack = {
  id: "lease",
  directives: [
    {
      keyword: "lease",
      named: true,
      words: ["payment", "term"],
      read: (line, { report }) => {
        const m = /^lease "([^"]+)" payment (\d+)$/i.exec(line.text.slice(line.start, line.end));
        if (m) return { name: m[1], payment: Number(m[2]) };
        report({
          code: "unreadable-line",
          message: 'Write it as: lease "Name" payment 500',
          target: { source: { from: line.from + line.start, to: line.from + line.end } },
        });
        return undefined;
      },
    },
  ],
  blocks: [{ keyword: "contract", named: true, words: ["price"], read: (block) => ({ name: /"([^"]*)"/.exec(block.header.text)?.[1] ?? "", data: block.body.length }) }],
};

describe("pack keywords that need a quoted name", () => {
  beforeEach(() => registerPack(leasePack));
  afterEach(() => unregisterPack("lease"));

  const chart = 'account "Lease Liability" liability\naccount "Contract Asset" asset\naccount "Lease Payment Clearing" liability\n';
  const read = (text: string) => parse(text, defaultSettings(), { today: new Date(2026, 0, 1) });
  const lines = (text: string) => read(text).book.entries.map((e) => e.lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`));

  it("reads a debit such as Lease Liability at the first column as a posting, with LF or CRLF endings", () => {
    for (const debit of ["Lease Liability 1,000", "Contract Asset 1,000", "lease liability 1,000", "Lease Payment Clearing 1,000", "lease payment clearing 1,000"]) {
      const text = `${chart}\nJan 5 x\n${debit}\n    Cash 1,000\n`;
      for (const t of [text, text.replace(/\n/g, "\r\n")]) {
        const result = read(t);
        expect(result.diagnostics, debit).toEqual([]);
        expect(result.book.entries[0]!.lines.map((l) => [l.side, l.amount])).toEqual([["dr", 100_000], ["cr", 100_000]]);
        expect(result.book.directives).toBeUndefined();
        expect(result.models).toEqual([]);
      }
    }
  });

  it("reads such a debit as a posting with its amount left blank, and keeps the entry going past it", () => {
    expect(lines(`${chart}\nJan 5 x\nLease Liability\n    Cash 1,000\n`)).toEqual([["dr lease-liability 1000", "cr cash 1000"]]);
    expect(lines(`${chart}\nJan 5 x\n  Cash 400\nContract Asset 600\n      Lease Liability 1,000\n`)).toEqual([
      ["dr cash 400", "dr contract-asset 600", "cr lease-liability 1000"],
    ]);
  });

  it("reads the keyword followed by a quoted name as the pack's directive or block, in any case", () => {
    const result = read(`${chart}\nlease "Van" payment 500\nLEASE "Car" payment 300\n\ncontract "Boat" price 30,000\n  one\n  two\n`);
    expect(result.diagnostics).toEqual([]);
    expect(result.book.directives?.lease).toEqual([
      { name: "Van", payment: 500 },
      { name: "Car", payment: 300 },
    ]);
    expect(result.models.map((m) => [m.kind, m.name, m.data])).toEqual([["contract", "Boat", 2]]);
  });

  it("hands a line missing its quotes to the reader when it uses the keyword's own words, so the reader can say how to write it", () => {
    const result = read(`${chart}\nlease Van payment 500 term 36 months\n`);
    expect(result.diagnostics.map((d) => d.message)).toEqual(['Write it as: lease "Name" payment 500']);
  });

  it("says why such a line inside an entry ends it, as a finding of its own", () => {
    const text = `${chart}\nJan 5 x\n  Cash 100\nlease payment\n    Lease Liability 100\n`;
    const result = read(text);
    expect(result.diagnostics.map((d) => [d.code, text.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
      ["unreadable-line", "lease payment"],
      ["keyword-in-entry", "lease payment"],
      ["unreadable-line", "Lease Liability 100"],
    ]);
    expect(result.diagnostics[1]!.message).toBe(
      'This line starts with "lease" at the first column, so it\'s read as a lease line instead of a posting, and the entry above ends here. Indent a posting, or put its account name in double quotes.',
    );
    expect(result.diagnostics[1]!.target.entry).toBe("e1");
  });

  it("flags a block's line inside an entry, which takes the postings below it, rather than losing them without a word", () => {
    const text = `${chart}\nJan 5 x\n  Cash 100\nContract price\n    Lease Liability 100\n`;
    const result = read(text);
    expect(result.book.entries[0]!.lines).toHaveLength(1);
    const found = result.diagnostics.find((d) => d.code === "keyword-in-entry")!;
    expect(text.slice(found.target.source!.from, found.target.source!.to)).toBe("Contract price");
    expect(found.message).toBe(
      'This line starts with "Contract" at the first column, so it and the lines below it, up to a blank line, are read as a contract block instead of postings in the entry above. Indent a posting, or put its account name in double quotes.',
    );
    expect(found.severity).toBe("error");
    // Outside an entry, or with its quoted name, it's no finding of this kind.
    expect(read(`${chart}\nContract price\n  x\n`).diagnostics.map((d) => d.code)).not.toContain("keyword-in-entry");
    expect(read(`${chart}\nJan 5 x\n  Cash 100\ncontract "Boat" price 3\n`).diagnostics.map((d) => d.code)).not.toContain("keyword-in-entry");
  });

  it("tells a line missing its quotes and the keyword's words, outside any entry, how to start the keyword's line", () => {
    expect(read("lease Van\n").diagnostics.map((d) => d.message)).toEqual([
      'This line isn\'t part of an entry. Start an entry with a date or "-", or put the name in double quotes to start a lease line: lease "Name".',
    ]);
  });

  it("leaves a keyword without named as it was: any line starting with it is the pack's", () => {
    registerPack(testPack);
    try {
      const result = read("Jan 5 x\n  Cash 5\nGadget Sales 5\n");
      expect(result.book.entries[0]!.lines).toHaveLength(1);
      expect(result.book.directives?.gadget).toHaveLength(1);
    } finally {
      unregisterPack("test");
    }
  });

  it("refuses words on a keyword that isn't named, and words that aren't lowercase letters", () => {
    const read = () => undefined;
    expect(() => registerPack({ id: "x", directives: [{ keyword: "bond", words: ["face"], read }] })).toThrow(/only a named keyword/);
    expect(() => registerPack({ id: "y", directives: [{ keyword: "bond", named: true, words: ["Face"], read }] })).toThrow(/lowercase/);
    expect(registeredPacks().map((p) => p.id)).toEqual(["lease"]);
  });

  it("reads the same lines as postings, or as lines outside an entry, once the pack is gone", () => {
    unregisterPack("lease");
    expect(lines(`${chart}\nJan 5 x\nLease Liability 1,000\n    Cash 1,000\n`)).toEqual([["dr lease-liability 1000", "cr cash 1000"]]);
    expect(read('lease "Van" payment 500\n').diagnostics.map((d) => d.message)).toEqual(['This line isn\'t part of an entry. Start an entry with a date or "-".']);
  });
});

/** A pack whose directive can write a changed value back to its line. */
const dialPack: Pack = {
  id: "dial",
  directives: [
    {
      keyword: "dial",
      read: (line) => {
        const m = /^dial (\w+) (\d+)$/.exec(line.text.slice(line.start, line.end));
        if (!m) return undefined;
        const at = line.from + line.start + `dial ${m[1]} `.length;
        return { name: m[1], value: Number(m[2]), valueSource: { from: at, to: at + m[2]!.length } };
      },
      rewrite: (_text, was, next) => {
        const w = was as { value: number; valueSource: { from: number; to: number } };
        const n = next as { value: number };
        return w.value === n.value ? [] : [{ ...w.valueSource, insert: String(n.value) }];
      },
    },
  ],
};

describe("bookChanges with a pack directive", () => {
  beforeEach(() => registerPack(dialPack));
  afterEach(() => unregisterPack("dial"));

  const text = `book "Dials"\n\ndial volume 3\ndial bass 10\n\n1/2 Start\n  Cash 100\n    Common Stock\n`;

  it("rewrites only the changed value of a directive line, through the reader's hook", () => {
    const { book } = parse(text);
    const dials = book.directives!.dial as { value: number }[];
    const after = { ...book, directives: { dial: [dials[0], { ...dials[1]!, value: 12 }] } };
    const changes = bookChanges(text, book, after);
    expect(changes).toHaveLength(1);
    expect(applyChanges(text, changes)).toBe(text.replace("dial bass 10", "dial bass 12"));
  });

  it("leaves the text alone when nothing changed, or when a value is added", () => {
    const { book } = parse(text);
    expect(bookChanges(text, book, { ...book })).toEqual([]);
    const dials = book.directives!.dial!;
    expect(bookChanges(text, book, { ...book, directives: { dial: [...dials, dials[0]] } })).toEqual([]);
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
