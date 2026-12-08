import { describe, expect, it } from "vitest";
import { applyChanges, bookChanges } from "./edit.js";
import { parse } from "./parse/parse.js";
import type { Asset, Book, EntryTag } from "./types.js";

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, undefined, { today }).book;
const write = (text: string, change: (book: Book) => Book) => {
  const before = read(text);
  return applyChanges(text, bookChanges(text, before, change(before), undefined, { today }));
};
const retag = (id: string, tags: EntryTag[]) => (b: Book) => ({
  ...b,
  entries: b.entries.map((e) => (e.id === id ? { ...e, tags } : e)),
});
const changeAsset = (id: string, change: Partial<Asset>) => (b: Book) => ({
  ...b,
  assets: b.assets!.map((a) => (a.id === id ? { ...a, ...change } : a)),
});

describe("bookChanges for tags", () => {
  const text = `book "Shop" period 2026-01-01..2026-01-31

Jan 2  Pay January rent: Rent Expense 1,800 / Cash 1,800

Jan 3  Buy ovens, half cash, half note   [investing]
  Equipment            12,000
      Cash                            6,000
      Notes Payable                   6,000

Jan 4 Wages [adjusting]
  Wages Expense   300
      Cash              300
`;

  it("adds a tag to a header without one and leaves the rest of the entry as written", () => {
    const out = write(text, retag("e1", ["operating"]));
    expect(out).toBe(text.replace("Pay January rent:", "Pay January rent [operating]:"));
    expect(read(out).entries[0]!.tags).toEqual(["operating"]);
  });

  it("replaces the tag group of a multi-line entry in place", () => {
    const out = write(text, retag("e2", ["financing"]));
    expect(out).toBe(text.replace("half note   [investing]", "half note   [financing]"));
  });

  it("keeps the other tags, and removes the group when no tags are left", () => {
    expect(write(text, retag("e3", ["adjusting", "operating"]))).toBe(text.replace("Wages [adjusting]", "Wages [adjusting, operating]"));
    expect(write(text, retag("e2", []))).toBe(text.replace("half note   [investing]", "half note"));
  });

  it("adds a group after the memo with the spacing the formatter uses", () => {
    const src = "Jan 5 Pay wages\n  Wages Expense 300\n      Cash 300\n";
    expect(write(src, retag("e1", ["operating"]))).toBe("Jan 5 Pay wages   [operating]\n  Wages Expense 300\n      Cash 300\n");
  });

  it("rewrites the whole entry when its postings change too", () => {
    const out = write(text, (b) => ({
      ...b,
      entries: b.entries.map((e) => (e.id === "e1" ? { ...e, tags: ["operating" as const], lines: e.lines.map((l) => ({ ...l, amount: 190_000 })) } : e)),
    }));
    const e1 = read(out).entries[0]!;
    expect(e1.tags).toEqual(["operating"]);
    expect(e1.lines.map((l) => l.amount)).toEqual([190_000, 190_000]);
  });
});

describe("bookChanges for assets", () => {
  const text = `# The shop's equipment
book "Shop" period 2026-01-01..2026-01-31
asset "Ovens" account Equipment cost 12,000 life 5 years from 2026-01-03
asset "Van" account Equipment cost $30k salvage 3,000 life 60 months method double-declining from 2026-01-01

Jan 3 Buy ovens [investing]
  Equipment 12,000
      Cash 12,000
`;
  const lines = (out: string) => out.split("\n");

  it("rewrites only the cost on the asset's own line", () => {
    const out = write(text, changeAsset("ovens", { cost: 1_350_000 }));
    expect(out).toBe(text.replace("cost 12,000 life", "cost 13,500 life"));
    expect(read(out).assets![0]!.cost).toBe(1_350_000);
  });

  it("rewrites a salvage value, or adds one after the cost", () => {
    expect(write(text, changeAsset("van", { salvage: 250_000 }))).toBe(text.replace("salvage 3,000", "salvage 2,500"));
    const out = write(text, changeAsset("ovens", { salvage: 50_050 }));
    expect(lines(out)[2]).toBe('asset "Ovens" account Equipment cost 12,000 salvage 500.50 life 5 years from 2026-01-03');
    expect(read(out).assets![0]!.salvage).toBe(50_050);
  });

  it("rewrites a life in years or months", () => {
    expect(lines(write(text, changeAsset("ovens", { life: 72 })))[2]).toContain("life 6 years from");
    expect(lines(write(text, changeAsset("ovens", { life: 61 })))[2]).toContain("life 61 months from");
    expect(read(write(text, changeAsset("van", { life: 48 }))).assets![1]!.life).toBe(48);
  });

  it("changes several values at once and leaves the other lines untouched", () => {
    const out = write(text, changeAsset("van", { cost: 3_200_000, salvage: 0, life: 36 }));
    const [before, after] = [lines(text), lines(out)];
    expect(after[3]).toBe('asset "Van" account Equipment cost 32,000 salvage 0 life 3 years method double-declining from 2026-01-01');
    expect(after.filter((_, i) => i !== 3)).toEqual(before.filter((_, i) => i !== 3));
    const { assets } = read(out);
    expect(assets!.map(({ source: _s, ...a }) => a)).toEqual(
      read(text).assets!.map(({ source: _s, ...a }) => (a.id === "van" ? { ...a, cost: 3_200_000, salvage: 0, life: 36 } : a)),
    );
  });

  it("writes the whole line afresh for other changes", () => {
    const out = write(text, changeAsset("ovens", { method: "double-declining" }));
    expect(lines(out)[2]).toBe('asset "Ovens" account Equipment cost 12,000 salvage 0 life 5 years method double-declining from 2026-01-03');
  });

  it("adds and removes asset lines", () => {
    const laptop: Asset = { id: "laptops", name: "Laptops", account: "equipment", cost: 480_000, salvage: 0, life: 36, method: "straight-line", from: "2026-01-10" };
    const added = write(text, (b) => ({ ...b, assets: [...b.assets!, laptop] }));
    expect(lines(added)[4]).toBe('asset "Laptops" account Equipment cost 4,800 salvage 0 life 3 years method straight-line from 2026-01-10');
    expect(read(added).assets!.map((a) => a.id)).toEqual(["ovens", "van", "laptops"]);
    const removed = write(text, (b) => ({ ...b, assets: b.assets!.filter((a) => a.id !== "ovens") }));
    expect(removed).toBe(text.replace(/asset "Ovens".*\n/, ""));
  });

  it("adds the first asset line before the first entry", () => {
    const src = 'book "Shop"\n\nJan 3 x\n  Cash 1\n      Common Stock 1\n';
    const laptop: Asset = { id: "laptops", name: "Laptops", account: "equipment", cost: 480_000, salvage: 0, life: 36, method: "straight-line", from: "2026-01-10" };
    const out = write(src, (b) => ({ ...b, assets: [laptop] }));
    expect(out).toBe('book "Shop"\n\nasset "Laptops" account Equipment cost 4,800 salvage 0 life 3 years method straight-line from 2026-01-10\n\nJan 3 x\n  Cash 1\n      Common Stock 1\n');
  });

  it("returns nothing when only the source ranges differ", () => {
    const before = read(text);
    const after = { ...before, assets: before.assets!.map((a) => ({ ...a, source: { from: 0, to: 1 } })) };
    expect(bookChanges(text, before, after)).toEqual([]);
  });

  it("keeps CRLF line endings", () => {
    const crlf = text.replace(/\n/g, "\r\n");
    const out = write(crlf, changeAsset("ovens", { cost: 1_000_000 }));
    expect(out).toBe(crlf.replace("cost 12,000", "cost 10,000"));
  });
});

describe("bookChanges for assets written with non-breaking spaces", () => {
  const book = 'book "B" period 2026-01-01..2026-12-31\n';
  const changed = (text: string, change: Partial<Asset>) => read(write(text, changeAsset("oven", change))).assets?.[0];

  it("keeps the salvage value when the cost is dragged", () => {
    const text = `${book}asset "Oven" account Equipment cost 12,000 salvage 2,000 life 5 years from 2026-01-01\n`;
    expect(changed(text, { cost: 1_500_000 })).toMatchObject({ cost: 1_500_000, salvage: 200_000 });
  });

  it("keeps the method when the life is dragged", () => {
    const text = `${book}asset "Oven" account Equipment cost 12,000 life 5 years method double-declining from 2026-01-01\n`;
    expect(changed(text, { life: 72 })).toMatchObject({ life: 72, method: "double-declining" });
  });

  it("keeps the asset when the life is dragged", () => {
    const text = `${book}asset "Oven" account Equipment cost 12,000 life 5 years from 2026-01-01\n`;
    expect(changed(text, { life: 72 })).toMatchObject({ life: 72, from: "2026-01-01" });
  });
});

describe("bookChanges for tags written with non-breaking spaces", () => {
  it("replaces a tag group that follows a non-breaking space in place", () => {
    const text = "Jan 5 Pay wages [adjusting]\n  Wages Expense 300\n      Cash 300\n";
    expect(write(text, retag("e1", ["operating"]))).toBe(text.replace("[adjusting]", "[operating]"));
  });
});
