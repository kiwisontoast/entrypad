import { describe, expect, it } from "vitest";
import { samples } from "../../../examples/generate.ts";
import { accountChanges, applyChanges, bookChanges, editEntry, lineSideChange } from "./edit.js";
import type { EntryPlacement } from "./edit.js";
import { format } from "./format.js";
import { defaultSettings, setSetting } from "./settings.js";
import { OPENING_ENTRY_ID, parse } from "./parse/parse.js";
import type { AccountType, Asset, Book, Entry, EntryTag, Line, Side } from "./types.js";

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

  it("adds a group to a header with a CRLF line ending, before the line ending", () => {
    const src = 'book "Shop" period 2026-01-01..2026-01-31\r\n\r\nJan 4 Wages\r\n  Wages Expense   300\r\n      Cash              300\r\n';
    expect(write(src, retag("e1", ["operating"]))).toBe(src.replace("Jan 4 Wages\r\n", "Jan 4 Wages   [operating]\r\n"));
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

/** A T-account style amount drag: one line of one entry gets a new amount, written out. */
const drag = (text: string, entryId: string, line: number, cents: number, settings = defaultSettings()) => {
  const before = parse(text, settings, { today }).book;
  const after: Book = {
    ...before,
    entries: before.entries.map((e) =>
      e.id !== entryId ? e : { ...e, lines: e.lines.map((l, i) => (i === line ? { ...l, amount: cents, blank: false, inferred: false } : l)) },
    ),
  };
  return applyChanges(text, bookChanges(text, before, after, settings, { today }));
};
/** The same entry with its lines changed. */
const relines = (id: string, change: (lines: Line[]) => Line[]) => (b: Book) => ({
  ...b,
  entries: b.entries.map((e) => (e.id === id ? { ...e, lines: change(e.lines) } : e)),
});

describe("bookChanges for postings", () => {
  it("keeps a comment line inside the entry", () => {
    const text = "Jan 5 Rent\n  Rent Expense 500\n  # paid by cheque 1042\n      Cash 500\n";
    expect(drag(text, "e1", 0, 60_000)).toBe("Jan 5 Rent\n  Rent Expense 600\n  # paid by cheque 1042\n      Cash 500\n");
  });

  it("keeps a posting line it couldn't read", () => {
    const text = "Jan 5 Rent\n  Rent Expense 500\n  500\n      Cash 500\n";
    expect(drag(text, "e1", 0, 60_000)).toContain("\n  500\n");
  });

  it("keeps an amount it couldn't read on another line as written", () => {
    const text = "Jan 5 Rent\n  Rent Expense 500\n      Cash 1,00\n";
    expect(drag(text, "e1", 0, 60_000)).toBe("Jan 5 Rent\n  Rent Expense 600\n      Cash 1,00\n");
  });

  it("keeps an amount's right edge when the amounts are lined up", () => {
    const text = "Jan 5 Rent\n  Rent Expense        500\n      Cash                    500\n";
    expect(drag(text, "e1", 0, 1_250_000)).toBe("Jan 5 Rent\n  Rent Expense     12,500\n      Cash                    500\n");
  });

  it("keeps an entry in the one-line form on its one line", () => {
    const text = "Jan 2 Pay rent: Rent Expense 1,800 / Cash 1,800\n";
    const out = write(text, relines("e1", (ls) => ls.map((l) => ({ ...l, amount: 181_000 }))));
    expect(out).toBe("Jan 2 Pay rent: Rent Expense 1,810 / Cash 1,810\n");
    expect(write(text, relines("e1", (ls) => ls.map((l, i) => (i === 0 ? { ...l, account: "supplies-expense" } : l))))).toBe(
      "Jan 2 Pay rent: Supplies Expense 1,800 / Cash 1,800\n",
    );
  });

  it("keeps a one-line entry on its line when a posting is added, and writes it out when a side is left empty", () => {
    const text = "Jan 2 Pay rent: Rent Expense 1,800 / Cash 1,800\n";
    const added = write(text, relines("e1", (ls) => [...ls, { account: "accounts-payable", side: "cr", amount: 10_000 }]));
    expect(added).toBe("Jan 2 Pay rent: Rent Expense 1,800 / Cash 1,800, Accounts Payable 100\n");
    const flipped = write(text, relines("e1", (ls) => ls.map((l) => ({ ...l, side: "dr" as const }))));
    expect(flipped).toBe("Jan 2 Pay rent\n  Rent Expense  1,800\n  Cash          1,800\n");
  });

  it("moves a posting to the other side by its indentation, or by dr and cr on the first line", () => {
    const text = "Jan 5 Rent\n  Rent Expense 500\n  Cash 500\n";
    expect(write(text, relines("e1", (ls) => ls.map((l, i) => (i === 1 ? { ...l, side: "cr" as const } : l))))).toBe(
      "Jan 5 Rent\n  Rent Expense 500\n      Cash 500\n",
    );
    const bakery = "Jan 1  Owner invests cash   [financing]\n  Cash                25,000\n      Common Stock                  25,000\n";
    expect(write(bakery, relines("e1", (ls) => ls.map((l, i) => (i === 0 ? { ...l, side: "cr" as const } : l))))).toBe(
      "Jan 1  Owner invests cash   [financing]\n  cr Cash             25,000\n      Common Stock                  25,000\n",
    );
  });

  it("adds a posting after the others, in the layout of its side, and removes one with its line", () => {
    const text = "Jan 3 Buy oven\n  Equipment       8,000\n      Cash               4,000\n      Notes Payable      4,000\n";
    const added = write(text, relines("e1", (ls) => [...ls.slice(0, 2), { account: "accounts-payable", side: "cr", amount: 400_000 }]));
    expect(added).toBe("Jan 3 Buy oven\n  Equipment       8,000\n      Cash               4,000\n      Accounts Payable   4,000\n");
    const extra = write(text, relines("e1", (ls) => [...ls, { account: "supplies", side: "dr", amount: 5_000 }]));
    expect(extra).toBe(text + "  Supplies           50\n");
    const removed = write(text, relines("e1", (ls) => ls.filter((_, i) => i !== 2)));
    expect(removed).toBe("Jan 3 Buy oven\n  Equipment       8,000\n      Cash               4,000\n");
  });

  it("names every side when removing the first posting would move the column that decides sides", () => {
    const text = "Jan 3 Buy oven\n  Equipment 8,000\n  # the oven\n      Cash 8,000\n      Notes Payable 0\n";
    const out = write(text, relines("e1", (ls) => [{ ...ls[1]!, side: "cr" }, { account: "equipment", side: "dr", amount: 800_000 }]));
    expect(read(out).entries[0]!.lines.map((l) => `${l.side} ${l.account} ${l.amount}`)).toEqual(["cr cash 800000", "dr equipment 800000"]);
    expect(out).toContain("# the oven");
  });

  it("keeps the header as written when only its memo changes", () => {
    const text = "1/5   Rent, January  [operating]\n  Rent Expense 500\n  # cheque\n      Cash 500\n";
    const out = write(text, (b) => ({ ...b, entries: b.entries.map((e) => ({ ...e, memo: "Rent for January" })) }));
    expect(out).toBe(text.replace("Rent, January", "Rent for January"));
  });

  it("writes negative amounts from a visual as the same postings on the other side", () => {
    const text = 'book "B" period 2026-01-01..2026-01-31\n\nJan 2 Refund\n  Cash   100\n      Sales Revenue   100\n';
    const e = read(text).entries[0]!;
    const out = editEntry(text, e.id, { ...e, lines: e.lines.map((l) => ({ ...l, amount: -l.amount })) }, undefined, { today });
    const again = parse(out, undefined, { today });
    expect(again.diagnostics).toEqual([]);
    expect(again.book.entries[0]!.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["cash", "cr", 10_000],
      ["sales-revenue", "dr", 10_000],
    ]);
  });

  it("keeps CRLF line endings when it adds a posting", () => {
    const text = "Jan 5 Rent\r\n  Rent Expense 500\r\n      Cash 500\r\n";
    const out = write(text, relines("e1", (ls) => [...ls, { account: "supplies", side: "dr", amount: 100 }]));
    expect(out).toBe("Jan 5 Rent\r\n  Rent Expense 500\r\n      Cash 500\r\n  Supplies 1\r\n");
  });
});

describe("bookChanges for opening balances", () => {
  const book = 'book "B" period 2026-01-01..2026-12-31\n';

  it("keeps a mistyped opening amount rather than writing the inferred one", () => {
    const text = `${book}open Cash 1,00\nopen Common Stock 500\n`;
    expect(drag(text, "opening", 1, 60_000)).toBe(`${book}open Cash 1,00\nopen Common Stock 600\n`);
  });

  it("keeps two mistyped opening amounts rather than writing 0", () => {
    const text = `${book}open Cash 1,00\nopen Land 2,00\nopen Common Stock 500\n`;
    expect(drag(text, "opening", 2, 60_000)).toBe(`${book}open Cash 1,00\nopen Land 2,00\nopen Common Stock 600\n`);
  });

  it("rewrites each changed open line where it is, keeping its column", () => {
    const text = `${book}open Cash          5,000\n\nJan 1 x\n  Cash 1\n      Common Stock 1\n\nopen Common Stock  5,000 \n`;
    const out = write(text, relines("opening", (ls) => ls.map((l) => ({ ...l, amount: 1_250_000 }))));
    expect(out).toBe(`${book}open Cash         12,500\n\nJan 1 x\n  Cash 1\n      Common Stock 1\n\nopen Common Stock 12,500 \n`);
  });

  it("rewrites an open line whose account or side changes, and adds and removes open lines", () => {
    const eol = `${book}set parsing.endOfLineComments on\n`;
    const text = `${eol}open Cash 5,000 # till\nopen Common Stock 5,000\n`;
    expect(write(text, relines("opening", (ls) => ls.map((l, i) => (i === 0 ? { ...l, side: "cr" as const } : l))))).toBe(
      `${eol}open Cash cr 5,000 # till\nopen Common Stock 5,000\n`,
    );
    const added = write(text, relines("opening", (ls) => [...ls, { account: "land", side: "dr", amount: 100_000 }]));
    expect(added).toBe(`${eol}open Cash 5,000 # till\nopen Common Stock 5,000\nopen Land 1,000\n`);
    expect(write(text, relines("opening", (ls) => ls.slice(1)))).toBe(`${eol}open Common Stock 5,000\n`);
  });

  it("removes every open line when the opening entry is deleted", () => {
    const text = `${book}open Cash 5,000\nopen Common Stock 5,000\n\nJan 2 Rent: Rent Expense 100 / Cash 100\n`;
    expect(editEntry(text, "opening", null, undefined, { today })).toBe(`${book}\nJan 2 Rent: Rent Expense 100 / Cash 100\n`);
  });
});

describe("opening balances left blank", () => {
  const book = 'book "B" period 2026-01-01..2026-12-31\n\n# January\nJan 2 Sale\n  Cash 100\n      Service Revenue 100\n';
  const opening = (lines: Line[]) => editEntry(book, OPENING_ENTRY_ID, { id: OPENING_ENTRY_ID, lines }, undefined, { today });

  it("puts the first open lines above the comment that introduces the first entry", () => {
    const out = opening([
      { account: "cash", side: "dr", amount: 500_000 },
      { account: "common-stock", side: "cr", amount: 500_000 },
    ]);
    expect(out).toBe('book "B" period 2026-01-01..2026-12-31\n\nopen Cash 5,000\nopen Common Stock 5,000\n\n# January\nJan 2 Sale\n  Cash 100\n      Service Revenue 100\n');
  });

  it("writes two blank balances blank, so ambiguous-blank still flags them, rather than as 0", () => {
    const out = opening([
      { account: "cash", side: "dr", amount: 500_000 },
      { account: "accounts-payable", side: "cr", amount: 0, blank: true },
      { account: "retained-earnings", side: "cr", amount: 0, blank: true },
    ]);
    expect(out).toContain("open Cash 5,000\nopen Accounts Payable\nopen Retained Earnings\n");
    const r = parse(out, undefined, { today });
    const lines = r.book.entries.find((e) => e.id === OPENING_ENTRY_ID)!.lines;
    expect(lines.map((l) => [l.account, l.side, l.blank ?? false])).toEqual([
      ["cash", "dr", false],
      ["accounts-payable", "cr", true],
      ["retained-earnings", "cr", true],
    ]);
    expect(r.diagnostics).toEqual([]);
  });

  it("still writes the one blank balance as the amount that balances the others", () => {
    const out = opening([
      { account: "cash", side: "dr", amount: 500_000 },
      { account: "common-stock", side: "cr", amount: 0, blank: true },
    ]);
    expect(out).toContain("open Cash 5,000\nopen Common Stock 5,000\n");
  });
});

describe("a byte order mark at the start of the text", () => {
  const BOM = "﻿";
  const text = `${BOM}Jan 3 Sale\n  Cash 1\n      Service Revenue 1\n`;

  it("stays first when accountChanges adds a line at the top", () => {
    const out = applyChanges(text, accountChanges(text, { name: "Vans", type: "asset" }));
    expect(out).toBe(`${BOM}account "Vans" asset\n\nJan 3 Sale\n  Cash 1\n      Service Revenue 1\n`);
    expect(read(out).entries.map((e) => e.memo)).toEqual(["Sale"]);
    expect(applyChanges(BOM, accountChanges(BOM, { name: "Vans", type: "asset" }))).toBe(`${BOM}account "Vans" asset\n`);
  });

  it("stays first when the first open lines go above the first entry", () => {
    const out = editEntry(text, OPENING_ENTRY_ID, { id: OPENING_ENTRY_ID, lines: [{ account: "cash", side: "dr", amount: 100 }, { account: "common-stock", side: "cr", amount: 100 }] }, undefined, { today });
    expect(out).toBe(`${BOM}open Cash 1\nopen Common Stock 1\n\nJan 3 Sale\n  Cash 1\n      Service Revenue 1\n`);
    const r = parse(out, undefined, { today });
    expect(r.diagnostics).toEqual([]);
    expect(r.book.entries.map((e) => e.memo)).toEqual(["Opening balances", "Sale"]);
  });

  it("stays first when an asset line goes above the first entry", () => {
    const asset: Asset = { id: "van", name: "Van", account: "equipment", cost: 100_000, salvage: 0, life: 60, method: "straight-line", from: "2026-01-01" };
    const out = write(text, (b) => ({ ...b, assets: [asset] }));
    expect(out.startsWith(`${BOM}asset "Van"`)).toBe(true);
    expect(read(out).assets?.map((a) => a.name)).toEqual(["Van"]);
  });
});

describe("bookChanges with end-of-line comments on", () => {
  const settings = setSetting(defaultSettings(), "parsing.endOfLineComments", true);
  const head = 'set parsing.endOfLineComments on\naccount "Loan #2" liability\n';

  it("keeps a name holding a comment mark quoted", () => {
    const text = `${head}Jan 5 Borrow\n  Cash 500\n      "Loan #2" 500\n`;
    const lines = parse(drag(text, "e1", 0, 60_000, settings), settings, { today }).book.entries[0]!.lines;
    expect(lines[1]).toMatchObject({ account: "loan-2", amount: 50_000 });
    expect(lines[1]!.blank).toBeFalsy();
  });

  it("quotes a name holding a comment mark when a posting or an opening balance moves to it", () => {
    const text = `${head}open Notes Payable 500\n\nJan 5 Borrow\n  Cash 500\n      Notes Payable 500\n`;
    const before = parse(text, settings, { today }).book;
    const after: Book = {
      ...before,
      entries: before.entries.map((e) => ({ ...e, lines: e.lines.map((l) => (l.account === "notes-payable" ? { ...l, account: "loan-2" } : l)) })),
    };
    const out = applyChanges(text, bookChanges(text, before, after, settings, { today }));
    expect(out).toBe(`${head}open "Loan #2" 500\n\nJan 5 Borrow\n  Cash 500\n      "Loan #2" 500\n`);
    for (const e of parse(out, settings, { today }).book.entries) expect(e.lines.find((l) => l.account === "loan-2")).toMatchObject({ amount: 50_000 });
  });
});

describe("bookChanges for added and deleted entries", () => {
  const entry = (id: string, memo: string, date = "2026-01-06"): Entry => ({
    id,
    date,
    memo,
    lines: [
      { account: "cash", side: "dr", amount: 100 },
      { account: "service-revenue", side: "cr", amount: 100 },
    ],
  });

  it("writes two new entries in the order given, a blank line apart", () => {
    const text = "Jan 5 A\n  Cash 100\n      Service Revenue 100\n\n";
    const out = write(text, (b) => ({ ...b, entries: [...b.entries, entry("e2", "Second"), entry("e3", "Third")] }));
    expect(read(out).entries.map((e) => e.memo)).toEqual(["A", "Second", "Third"]);
    expect(out).toMatch(/\n {2}Cash +1\n {6}Service Revenue +1\n\nJan 6  Third\n/);
  });

  it("writes a new entry after the entry before it, ahead of show lines and the entries after it", () => {
    const text = "Jan 5 A\n  Cash 100\n      Service Revenue 100\n\n# Rent\nJan 9 B\n  Rent Expense 5\n      Cash 5\n\nshow equation\n";
    const middle = write(text, (b) => ({ ...b, entries: [b.entries[0]!, entry("new", "Middle"), b.entries[1]!] }));
    expect(read(middle).entries.map((e) => e.memo)).toEqual(["A", "Middle", "B"]);
    expect(middle).toContain("\n\n# Rent\nJan 9 B");
    const last = write(text, (b) => ({ ...b, entries: [...b.entries, entry("new", "Last", "2026-01-10")] }));
    expect(last).toMatch(/\n {6}Cash 5\n\nJan 10 Last\n {2}Cash +1\n {6}Service Revenue +1\n\nshow equation\n$/);
  });

  it("keeps the inferred year of the entry below a deleted one", () => {
    const text = "2027-03-01 Late\n  Cash 1\n      Service Revenue 1\n\nApr 1 Next\n  Cash 1\n      Service Revenue 1\n\n4/2 Then\n  Cash 1\n      Service Revenue 1\n";
    expect(read(text).entries[1]!.date).toBe("2027-04-01");
    const out = write(text, (b) => ({ ...b, entries: b.entries.slice(1) }));
    expect(out).toBe("Apr 1, 2027 Next\n  Cash 1\n      Service Revenue 1\n\n4/2 Then\n  Cash 1\n      Service Revenue 1\n");
    expect(read(out).entries.map((e) => e.date)).toEqual(["2027-04-01", "2027-04-02"]);
  });

  it("keeps the inferred year of the entries below an added one", () => {
    const text = "2027-03-01 Late\n  Cash 1\n      Service Revenue 1\n\nApr 1 Next\n  Cash 1\n      Service Revenue 1\n";
    const out = write(text, (b) => ({ ...b, entries: [b.entries[0]!, entry("new", "Earlier", "2025-03-15"), b.entries[1]!] }));
    expect(read(out).entries.map((e) => e.date)).toEqual(["2027-03-01", "2025-03-15", "2027-04-01"]);
    expect(out).toContain("Apr 1, 2027 Next");
  });
});

describe("bookChanges keeps lines from joining the entry above", () => {
  it("leaves a blank line where a removed open line separated an entry from postings below it", () => {
    const text = "Jan 5 Rent\n  Rent Expense 5\n      Cash 5\nopen Cash 100\n# stray\n  Supplies 5\n";
    const out = write(text, relines("opening", () => []));
    expect(out).toBe("Jan 5 Rent\n  Rent Expense 5\n      Cash 5\n\n# stray\n  Supplies 5\n");
    expect(read(out).entries[0]!.lines).toHaveLength(2);
  });
});

describe("bookChanges in a file whose lines end in a lone CR", () => {
  const text = "Jan 5 Rent\r  Rent Expense 500\r      Cash 500\r\rJan 6 Sale\r  Cash 200\r      Sales Revenue 200\r";

  it("deletes an entry without touching the next one, and adds one with the same line ending", () => {
    const deleted = write(text, (b) => ({ ...b, entries: b.entries.filter((e) => e.memo !== "Rent") }));
    expect(deleted).toBe("Jan 6 Sale\r  Cash 200\r      Sales Revenue 200\r");
    const added = write(text, (b) => ({
      ...b,
      entries: [...b.entries, { id: "new", date: "2026-01-07", memo: "Fee", lines: [{ account: "cash", side: "dr", amount: 100 }, { account: "service-revenue", side: "cr", amount: 100 }] }],
    }));
    expect(added).not.toContain("\n");
    expect(read(added).entries.map((e) => e.memo)).toEqual(["Rent", "Sale", "Fee"]);
  });
});

describe("entryChanges in date order", () => {
  const text = `book "Shop" period 2026-01-01..2026-01-31

Jan 2  Rent
  Rent Expense  1,800
      Cash             1,800

Jan 5  Supplies
  Supplies  400
      Cash        400

Jan 9  Sales
  Cash  900
      Sales Revenue  900
`;
  const entry = (date: string, memo: string): Entry => ({
    id: "new",
    date,
    memo,
    lines: [
      { account: "cash", side: "dr", amount: 10_000 },
      { account: "sales-revenue", side: "cr", amount: 10_000 },
    ],
  });
  // As formatEntry writes it: the date padded to six columns, amounts lined up in two columns.
  const block = (memo: string, day: number) => `${`Jan ${day}`.padEnd(6)} ${memo}\n  Cash${" ".repeat(15)}100\n      Sales Revenue${" ".repeat(7)}100`;
  const add = (src: string, e: Entry, placement: EntryPlacement = { position: "date-order" }) => editEntry(src, e.id, e, undefined, { today, ...placement });

  it("puts a new entry after the last entry dated on or before it, with a blank line each side", () => {
    expect(add(text, entry("2026-01-06", "Cash sale"))).toBe(text.replace("\n\nJan 9", `\n\n${block("Cash sale", 6)}\n\nJan 9`));
  });

  it("puts it after entries of the same date", () => {
    const out = add(text, entry("2026-01-05", "Cash sale"));
    expect(out).toBe(text.replace("\n\nJan 9", `\n\n${block("Cash sale", 5)}\n\nJan 9`));
    expect(read(out).entries.map((e) => e.memo)).toEqual(["Rent", "Supplies", "Cash sale", "Sales"]);
  });

  it("puts the earliest entry before the first one, after the book line", () => {
    expect(add(text, entry("2026-01-01", "Cash sale"))).toBe(text.replace("\n\nJan 2", `\n\n${block("Cash sale", 1)}\n\nJan 2`));
  });

  it("puts the latest entry at the end", () => {
    expect(add(text, entry("2026-01-20", "Cash sale"))).toBe(`${text}\n${block("Cash sale", 20)}\n`);
  });

  it("adds at the end with position end, as before", () => {
    expect(add(text, entry("2026-01-01", "Cash sale"), { position: "end" })).toBe(`${text}\n${block("Cash sale", 1)}\n`);
    expect(add(text, entry("2026-01-01", "Cash sale"), {})).toBe(add(text, entry("2026-01-01", "Cash sale"), { position: "end" }));
  });

  it("adds an undated entry, or one to a book without dates, at the end", () => {
    const { date: _date, ...undated } = entry("2026-01-06", "Cash sale");
    expect(add(text, undated)).toBe(add(text, undated, { position: "end" }));
    const dashes = "- Rent\n  Rent Expense 1,800\n      Cash 1,800\n";
    expect(add(dashes, entry("2026-01-06", "Cash sale"))).toBe(add(dashes, entry("2026-01-06", "Cash sale"), { position: "end" }));
  });

  it("works with one-line entries", () => {
    const src = 'book "Shop" period 2026-01-01..2026-01-31\n\nJan 2 Rent: Rent Expense 1,800 / Cash 1,800\n\nJan 9 Sale: Cash 900 / Sales Revenue 900\n';
    const out = add(src, entry("2026-01-03", "Cash sale"));
    expect(out).toBe(src.replace("Cash 1,800\n\n", `Cash 1,800\n\n${block("Cash sale", 3)}\n\n`));
  });

  it("adds the blank lines a text without them lacks", () => {
    const src = "Jan 2 Rent\n  Rent Expense 1,800\n      Cash 1,800\nJan 9 Sale\n  Cash 900\n      Sales Revenue 900\n";
    const out = add(src, entry("2026-01-03", "Cash sale"));
    expect(out).toBe(src.replace("Cash 1,800\nJan 9", `Cash 1,800\n\n${block("Cash sale", 3)}\n\nJan 9`));
    expect(read(out).entries.map((e) => e.memo)).toEqual(["Rent", "Cash sale", "Sale"]);
  });

  it("keeps comments with the entry they belong to", () => {
    const src = `Jan 2 Rent
  Rent Expense 1,800
      Cash 1,800
# paid by cheque 1043

# The second week
Jan 9 Sale
  Cash 900
      Sales Revenue 900
`;
    const out = add(src, entry("2026-01-03", "Cash sale"));
    const lines = out.split("\n");
    expect(lines.slice(0, 6)).toEqual(["Jan 2 Rent", "  Rent Expense 1,800", "      Cash 1,800", "# paid by cheque 1043", "", "Jan 3  Cash sale"]);
    expect(out).toContain("Sales Revenue       100\n\n# The second week\nJan 9 Sale");
    // Before the first entry, it goes above that entry's comment.
    const first = add(src.replace("Jan 2 Rent", "# Opening week\nJan 2 Rent"), entry("2026-01-01", "Cash sale"));
    // Without a period, a reader can't infer its year from anything above it.
    expect(first.startsWith("Jan 1, 2026 Cash sale\n")).toBe(true);
    expect(first).toContain("\n\n# Opening week\nJan 2 Rent");
  });

  it("a comment that runs straight into the next header stays with that entry", () => {
    const src = "Jan 2 Rent\n  Rent Expense 1,800\n      Cash 1,800\n# Sale to Ada\nJan 9 Sale\n  Cash 900\n      Sales Revenue 900\n";
    const out = add(src, entry("2026-01-03", "Cash sale"));
    expect(out).toContain("      Cash 1,800\n\nJan 3  Cash sale");
    expect(out).toContain("100\n\n# Sale to Ada\nJan 9 Sale");
  });

  it("writes the year only when a reader would infer a different one", () => {
    const src = "Dec 30, 2025 Rent\n  Rent Expense 1,800\n      Cash 1,800\n\nJan 9, 2026 Sale\n  Cash 900\n      Sales Revenue 900\n";
    const out = add(src, entry("2025-12-31", "Cash sale"));
    expect(out).toContain("\n\nDec 31 Cash sale\n");
    expect(read(out).entries.map((e) => e.date)).toEqual(["2025-12-30", "2025-12-31", "2026-01-09"]);
    // Below Dec 30, 2025, Jan 2 is read in 2026, so it needs no year.
    expect(add(src, entry("2026-01-02", "Cash sale"))).toContain("\n\nJan 2  Cash sale\n");
    // Below Jan 9, 2026, Jan 2 is read in 2027, so a sale in 2028 needs its year.
    expect(add(src, entry("2027-01-02", "Cash sale"))).toContain("\n\nJan 2  Cash sale\n");
    expect(add(src, entry("2028-01-02", "Cash sale"))).toContain("\n\nJan 2, 2028 Cash sale\n");
  });

  it("keeps CRLF line endings", () => {
    const crlf = text.replace(/\n/g, "\r\n");
    expect(add(crlf, entry("2026-01-06", "Cash sale"))).toBe(add(text, entry("2026-01-06", "Cash sale")).replace(/\n/g, "\r\n"));
  });

  it("quotes a memo that would otherwise read as tags, and still puts it in date order", () => {
    const odd = { ...entry("2026-01-06", "Cash sale [misc]") };
    const out = add(text, odd);
    expect(read(out).entries.map((e) => e.memo)).toEqual(["Rent", "Supplies", "Cash sale [misc]", "Sales"]);
  });

  it("rewrites an existing entry in place, even when its date changes, unless asked to move it", () => {
    const e1 = read(text).entries[0]!;
    const out = add(text, { ...e1, id: "e1", date: "2026-01-07" });
    expect(out.split("\n")[2]).toBe("Jan 7  Rent");
    expect(read(out).entries.map((e) => e.memo)).toEqual(["Rent", "Supplies", "Sales"]);
  });

  it("moves an entry whose date changes into date order when asked", () => {
    const e1 = read(text).entries[0]!;
    const out = add(text, { ...e1, date: "2026-01-07" }, { position: "date-order", moveOnDateChange: true });
    expect(read(out).entries.map((e) => `${e.date} ${e.memo}`)).toEqual(["2026-01-05 Supplies", "2026-01-07 Rent", "2026-01-09 Sales"]);
    expect(out).toBe(`book "Shop" period 2026-01-01..2026-01-31

Jan 5  Supplies
  Supplies  400
      Cash        400

Jan 7  Rent
  Rent Expense  1,800
      Cash             1,800

Jan 9  Sales
  Cash  900
      Sales Revenue  900
`);
  });

  it("moves an entry earlier, and leaves one alone that is still in order", () => {
    const e3 = read(text).entries[2]!;
    const moved = add(text, { ...e3, date: "2026-01-01" }, { position: "date-order", moveOnDateChange: true });
    expect(read(moved).entries.map((e) => e.memo)).toEqual(["Sales", "Rent", "Supplies"]);
    const stays = add(text, { ...e3, date: "2026-01-08" }, { position: "date-order", moveOnDateChange: true });
    expect(stays.slice(0, text.indexOf("Jan 9"))).toBe(text.slice(0, text.indexOf("Jan 9")));
    expect(read(stays).entries.map((e) => `${e.date} ${e.memo}`)).toEqual(["2026-01-02 Rent", "2026-01-05 Supplies", "2026-01-08 Sales"]);
  });

  describe.each(samples().map((s) => [s.slug, s] as const))("round trip on the sample book %s", (_slug, sample) => {
    // The samples line their columns up by hand, so start from the canonical text.
    const original = parse(sample.text, undefined, { today }).book;
    const canonical = format(original);
    const book = read(canonical);
    const entries = book.entries.filter((e) => e.id !== OPENING_ENTRY_ID);

    it("comes back identical with each entry deleted and added again in date order", () => {
      expect(entries.length).toBeGreaterThan(0);
      for (const e of entries) {
        const back = add(editEntry(canonical, e.id, null, undefined, { today }), { ...e, id: "new" });
        // Among entries of the same date, a new one goes after the others.
        const lastOfDate = entries.filter((o) => o.date === e.date).pop()!;
        const expected =
          lastOfDate === e ? canonical : format({ ...book, entries: book.entries.filter((o) => o !== e).flatMap((o) => (o === lastOfDate ? [o, e] : [o])) });
        // Deleting the last entry leaves the blank line above it, so the text may end in one more line break.
        expect(back.replace(/\n+$/, "\n"), `${e.id} ${e.date} ${e.memo}`).toBe(expected);
      }
      // The full-year book has over 200 entries, each read three or four times.
    }, 30_000);

    it("leaves every other entry of the hand-aligned text as written", () => {
      const parsed = read(sample.text);
      const blocksOf = (t: string) => t.split(/\n\n+/);
      const before = blocksOf(sample.text);
      for (const e of parsed.entries.filter((x) => x.id !== OPENING_ENTRY_ID)) {
        const after = blocksOf(add(editEntry(sample.text, e.id, null, undefined, { today }), { ...e, id: "new" }));
        expect(after).toHaveLength(before.length);
        // Exactly one block differs: the entry added again, now in canonical form.
        expect(after.filter((b) => !before.includes(b)), e.id).toHaveLength(1);
      }
    }, 30_000);
  });
});

describe("accountChanges", () => {
  const add = (src: string, name: string, type: AccountType = "asset") => applyChanges(src, accountChanges(src, { name, type }, undefined, { today }));

  it("adds the line after the last account line", () => {
    const src = 'book "Shop"\naccount "Ovens" asset\naccount "Catering Revenue" revenue\n\nJan 1 a\n  Cash 1\n      Common Stock 1\n';
    expect(add(src, "Delivery Van")).toBe(src.replace('revenue\n', 'revenue\naccount "Delivery Van" asset\n'));
    expect(read(add(src, "Delivery Van")).chart.find((a) => a.name === "Delivery Van")?.type).toBe("asset");
  });

  it("adds it after the book line when there are no account lines", () => {
    const src = 'book "Shop" period 2026-01-01..2026-01-31\n\nJan 1 a\n  Cash 1\n      Common Stock 1\n';
    expect(add(src, "Delivery Van")).toBe(src.replace("..2026-01-31\n", '..2026-01-31\naccount "Delivery Van" asset\n'));
  });

  it("adds it at the top otherwise, apart from an entry below", () => {
    expect(add("Jan 1 a\n  Cash 1\n      Common Stock 1\n", "Tips", "revenue")).toBe('account "Tips" revenue\n\nJan 1 a\n  Cash 1\n      Common Stock 1\n');
    expect(add("", "Tips", "revenue")).toBe('account "Tips" revenue\n');
    expect(add("\nJan 1 a\n", "Tips", "revenue")).toBe('account "Tips" revenue\n\nJan 1 a\n');
  });

  it("leaves an account the chart already has alone, but redefines its type when asked", () => {
    expect(accountChanges("", { name: "cash", type: "asset" })).toEqual([]);
    expect(accountChanges("", { name: "Accounts Receivable", type: "asset" })).toEqual([]);
    expect(add("", "Supplies", "expense")).toBe('account "Supplies" expense\n');
  });

  it("refuses an empty name", () => {
    expect(accountChanges("", { name: "  ", type: "asset" })).toEqual([]);
  });

  it("writes each double quote in a name twice, so the line reads back as that name", () => {
    const out = add('book "Shop"\n', 'The "Big" Van');
    expect(out).toBe('book "Shop"\naccount "The ""Big"" Van" asset\n');
    expect(read(out).chart.find((a) => a.name === 'The "Big" Van')?.type).toBe("asset");
  });

  it("tidies spaces in the name and keeps CRLF line endings", () => {
    const src = 'book "Shop"\r\n\r\nJan 1 a\r\n';
    expect(add(src, "  Delivery   Van ")).toBe('book "Shop"\r\naccount "Delivery Van" asset\r\n\r\nJan 1 a\r\n');
  });

  it("is not fooled by an account line inside a comment", () => {
    const src = 'book "Shop"\n# account "Old" asset\n';
    expect(add(src, "Van")).toBe('book "Shop"\naccount "Van" asset\n# account "Old" asset\n');
  });
});

describe("lineSideChange", () => {
  const text = `Jan 3 Buy oven
  Equipment        8,000
      Cash                 4,000
      Notes Payable        4,000
`;
  const at = (src: string, find: string) => src.indexOf(find) + 1;
  const side = (src: string, find: string, s: Side, settings?: Parameters<typeof lineSideChange>[3]) =>
    applyChanges(src, lineSideChange(src, at(src, find), s, settings, { today }));
  const sides = (src: string) => read(src).entries[0]!.lines.map((l) => `${l.account} ${l.side} ${l.amount}`);

  it("makes a credit a debit by moving it to the first line's column", () => {
    const out = side(text, "Notes Payable", "dr");
    expect(out).toBe(text.replace("      Notes Payable", "  Notes Payable"));
    expect(sides(out)).toEqual(["equipment dr 800000", "cash cr 400000", "notes-payable dr 400000"]);
  });

  it("makes a debit a credit at the column the other credits use", () => {
    const src = "Jan 3 Buy\n  Equipment 8,000\n  Supplies 500\n        Cash 8,500\n";
    const out = side(src, "Supplies", "cr");
    expect(out).toBe("Jan 3 Buy\n  Equipment 8,000\n        Supplies 500\n        Cash 8,500\n");
  });

  it("moves a debit four columns right when the entry has no other credit", () => {
    const src = "Jan 3 Buy\n  Equipment 8,000\n  Cash 8,000\n";
    expect(side(src, "Cash", "cr")).toBe("Jan 3 Buy\n  Equipment 8,000\n      Cash 8,000\n");
  });

  it("spells every side out when the first line becomes a credit", () => {
    const out = side(text, "Equipment", "cr");
    expect(out).toBe("Jan 3 Buy oven\n  cr Equipment        8,000\n      cr Cash                 4,000\n      cr Notes Payable        4,000\n");
    expect(sides(out)).toEqual(["equipment cr 800000", "cash cr 400000", "notes-payable cr 400000"]);
  });

  it("changes a dr or cr word in the case it was written", () => {
    const src = "Jan 3 Buy\nDR Equipment 8,000\nCr Cash 4,000\ncr Notes Payable 4,000\n";
    expect(side(src, "Equipment", "cr")).toBe(src.replace("DR Equipment", "CR Equipment"));
    expect(side(src, "Cash 4", "dr")).toBe(src.replace("Cr Cash", "Dr Cash"));
    expect(side(src, "Notes", "dr")).toBe(src.replace("cr Notes", "dr Notes"));
  });

  it("adds the word to a line without one when the entry spells its sides out", () => {
    const src = "Jan 3 Buy\ndr Equipment 8,000\n   Cash 8,000\n";
    expect(sides(src)).toEqual(["equipment dr 800000", "cash cr 800000"]);
    expect(side(src, "Cash", "dr")).toBe("Jan 3 Buy\ndr Equipment 8,000\n   dr Cash 8,000\n");
  });

  it("keeps the account and the amount exactly as written", () => {
    const src = "Jan 3 Bill\n  A/R   $1,250\n      Service Revenue   1.25k\n";
    expect(side(src, "Service", "dr")).toBe("Jan 3 Bill\n  A/R   $1,250\n  Service Revenue   1.25k\n");
  });

  it("works on a line with a blank amount", () => {
    const src = "Jan 3 Bill\n  A/R 1,250\n      Service Revenue\n";
    const out = side(src, "Service", "dr");
    expect(out).toBe("Jan 3 Bill\n  A/R 1,250\n  Service Revenue\n");
  });

  it("replaces tabs in the indentation with spaces at the right column", () => {
    const src = "Jan 3 Buy\n\tEquipment 8,000\n\t\tCash 8,000\n";
    expect(side(src, "Cash", "dr")).toBe("Jan 3 Buy\n\tEquipment 8,000\n    Cash 8,000\n");
  });

  it("writes the entry afresh when the smallest change would read back as something else", () => {
    // Moved to the first line's column, the first one, "Open Orders 8,000" would be an `open` line, and the posting
    // would be lost; the read-back check catches it, and the sides are spelled out instead.
    const src = 'account "Open Orders" liability\n\nJan 3 Buy\nEquipment 8,000\n    Open Orders 8,000\n';
    const out = side(src, "Open Orders 8", "dr");
    expect(out).toBe('account "Open Orders" liability\n\nJan 3 Buy\ndr Equipment 8,000\n    dr Open Orders 8,000\n');
    expect(read(out).entries.at(-1)!.lines.map((l) => `${l.account} ${l.side} ${l.amount}`)).toEqual(["equipment dr 800000", "open-orders dr 800000"]);
  });

  it("rewrites a one-line entry, which has no indentation to change", () => {
    const src = "Jan 2 Rent: Rent Expense 1,800 / Cash 1,800\n";
    const out = side(src, "Cash", "dr");
    expect(sides(out)).toEqual(["rent-expense dr 180000", "cash dr 180000"]);
    expect(read(out).entries[0]!.memo).toBe("Rent");
  });

  it("keeps CRLF line endings", () => {
    const crlf = text.replace(/\n/g, "\r\n");
    expect(side(crlf, "Notes Payable", "dr")).toBe(side(text, "Notes Payable", "dr").replace(/\n/g, "\r\n"));
  });

  it("does nothing on the same side, or away from a posting", () => {
    expect(lineSideChange(text, at(text, "Cash"), "cr")).toEqual([]);
    expect(lineSideChange(text, at(text, "Buy oven"), "cr")).toEqual([]);
    expect(lineSideChange(`${text}\n# note\n`, text.length + 3, "cr")).toEqual([]);
  });

  it("changes only the one entry, among several", () => {
    const src = `${text}\nJan 4 Pay\n  Wages Expense 300\n      Cash 300\n`;
    const out = side(src, "Wages", "cr");
    expect(out.startsWith(text)).toBe(true);
    expect(read(out).entries[1]!.lines.map((l) => l.side)).toEqual(["cr", "cr"]);
  });
});
