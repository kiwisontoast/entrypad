import { describe, expect, it } from "vitest";
import { usGaapIntroChart } from "./charts/usGaapIntro.js";
import { applyChanges, bookChanges, editEntry, entryChanges } from "./edit.js";
import { format, formatAmount, formatEntry, quoteName } from "./format.js";
import { groupsFor } from "./groups.js";
import { accountId, parse } from "./parse/parse.js";
import { defaultSettings, setSetting } from "./settings.js";
import type { Account, Asset, Book, Entry, EntryTag, Line } from "./types.js";

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, undefined, { today });

const bakery = `# Sunrise Bakery, January
book "Sunrise Bakery" period 2026-01-01..2026-01-31

Jan 1  Owner invests cash
  Cash                    10,000
      Common Stock                 10,000

Jan 3  Buy oven, half cash, half note   [investing]
  Equipment                8,000
      Cash                          4,000
      Notes Payable                 4,000

Jan 9  Pay January rent: Rent Expense 1,200 / Cash 1,200

Jan 15 Bill a catering client
  Accounts Receivable      3,000
      Service Revenue

Jan 31 Record depreciation   [adjusting]
  Depreciation Expense       200
      Accumulated Depreciation, Equipment   200

show t-accounts: Cash, Equipment, Notes Payable
show equation
`;

describe("formatAmount", () => {
  it("writes cents exactly, with decimals only when there are cents", () => {
    expect(formatAmount(1_000_000)).toBe("10,000");
    expect(formatAmount(120_050)).toBe("1,200.50");
    expect(formatAmount(5)).toBe("0.05");
    expect(formatAmount(0)).toBe("0");
  });
});

describe("quoteName", () => {
  it("quotes names that would otherwise be misread", () => {
    expect(quoteName("Cash")).toBe("Cash");
    expect(quoteName("Accumulated Depreciation, Equipment")).toBe("Accumulated Depreciation, Equipment");
    expect(quoteName("Series 2027")).toBe('"Series 2027"');
    expect(quoteName("Cr Union Loan")).toBe('"Cr Union Loan"');
    expect(quoteName("#1 Supplies")).toBe('"#1 Supplies"');
    expect(quoteName("Loan cr", { sideWordLast: true })).toBe('"Loan cr"');
  });

  it("quotes a name holding a comment mark after a space when end-of-line comments are on", () => {
    expect(quoteName("Loan #2")).toBe("Loan #2");
    expect(quoteName("Loan #2", { endOfLineComments: true })).toBe('"Loan #2"');
    expect(quoteName("Fees ; old", { endOfLineComments: true })).toBe('"Fees ; old"');
    expect(quoteName("Fees;old #", { endOfLineComments: true })).toBe('"Fees;old #"');
    expect(quoteName("A#B", { endOfLineComments: true })).toBe("A#B");
  });

  it("counts a non-breaking space as a space, as the parser reads it", () => {
    expect(quoteName("Supplies, Office", { inList: true })).toBe('"Supplies, Office"');
    expect(quoteName("Loan #2", { endOfLineComments: true })).toBe('"Loan #2"');
    expect(quoteName("Cash ")).toBe('"Cash "');
    expect(quoteName("Petty Cash")).toBe("Petty Cash");
  });

  it("writes a book with end-of-line comments on so that it reads back", () => {
    const settings = setSetting(defaultSettings(), "parsing.endOfLineComments", true);
    const chart = [...usGaapIntroChart, { id: "loan-2", name: "Loan #2", type: "liability" as const, normal: "credit" as const }];
    const book: Book = {
      chart,
      entries: [
        { id: "opening", memo: "Opening balances", lines: [{ account: "loan-2", side: "cr", amount: 100 }, { account: "cash", side: "dr", amount: 100 }] },
        { id: "e1", date: "2026-01-05", lines: [{ account: "cash", side: "dr", amount: 500 }, { account: "loan-2", side: "cr", amount: 500 }] },
      ],
      settings: { standard: "us-gaap", currency: "USD", decimals: 0 },
    };
    const back = parse(format(book, { settings }), settings, { today }).book;
    expect(back.entries.map((e) => e.lines.map((l) => [l.account, l.amount]))).toEqual([
      [["loan-2", 100], ["cash", 100]],
      [["cash", 500], ["loan-2", 500]],
    ]);
  });
});

describe("format", () => {
  it("writes the spec's example as canonical shorthand", () => {
    const r = read(bakery);
    expect(format(r.book, { shows: r.shows })).toBe(`book "Sunrise Bakery" period 2026-01-01..2026-01-31

Jan 1  Owner invests cash
  Cash              10,000
      Common Stock          10,000

Jan 3  Buy oven, half cash, half note   [investing]
  Equipment          8,000
      Cash                  4,000
      Notes Payable         4,000

Jan 9  Pay January rent
  Rent Expense  1,200
      Cash             1,200

Jan 15 Bill a catering client
  Accounts Receivable  3,000
      Service Revenue

Jan 31 Record depreciation   [adjusting]
  Depreciation Expense                     200
      Accumulated Depreciation, Equipment       200

show t-accounts: Cash, Equipment, Notes Payable
show equation
`);
  });

  it("writes opening balances, custom accounts and file settings", () => {
    const text = `book "B" period 2026-01-01..2026-01-31
set autofix.inferBlankAmount off
account "Delivery Vans" asset alias "Vans"
account "Accumulated Depreciation, Vans" asset contra "Delivery Vans"
account "Cash" asset alias "Bank"
open Cash 5,000
open Accounts Payable dr 100
open Common Stock 5,100
`;
    const r = read(text);
    expect(format(r.book, { settings: r.resolved })).toBe(`book "B" period 2026-01-01..2026-01-31
set autofix.inferBlankAmount off
account "Cash" asset alias "Bank"
account "Delivery Vans" asset alias "Vans"
account "Accumulated Depreciation, Vans" asset contra "Delivery Vans"

open Cash 5,000
open Accounts Payable dr 100
open Common Stock 5,100
`);
  });

  it("writes a group only when it differs from the one the account would keep", () => {
    const text = `account "Delivery Vans" asset group property-plant-equipment
account "Notes Payable" liability group long-term-liabilities
account "Equipment" asset alias "Kit"
`;
    expect(format(read(text).book)).toBe(`account "Equipment" asset alias "Kit"
account "Notes Payable" liability group long-term-liabilities
account "Delivery Vans" asset group property-plant-equipment
`);
  });

  it("spells out every side when an entry starts with a credit", () => {
    const book = read("Jan 1 x\ncr Common Stock 100\ndr Cash 100\n").book;
    const text = format(book);
    expect(text).toContain("  cr Common Stock  100\n  dr Cash          100");
    expect(read(text).book.entries[0]!.lines.map((l) => l.side)).toEqual(["cr", "dr"]);
  });

  it("writes the year only when a reader couldn't infer it", () => {
    const book = read("Mar 1, 2026 a\n\nMar 2 b\n\nJan 5, 2027 c\n\n- d\n\nFeb 1 e\n\nMar 3, 2029 f\n\nFeb 1, 2029 g\n").book;
    expect(book.entries.map((e) => e.date)).toEqual(["2026-03-01", "2026-03-02", "2027-01-05", undefined, "2027-02-01", "2029-03-03", "2029-02-01"]);
    // Jan 5 below Mar 2, 2026 is read in 2027, the next year; Mar 3 below Feb 1, 2027 would be read in 2027, and Feb 1 below Mar 3, 2029 in 2030.
    expect(format(book).split("\n").filter((l) => /^\S/.test(l))).toEqual([
      "Mar 1, 2026 a",
      "Mar 2  b",
      "Jan 5  c",
      "-      d",
      "Feb 1  e",
      "Mar 3, 2029 f",
      "Feb 1, 2029 g",
    ]);
  });

  it("writes a year before 1000 with four digits, so it reads back", () => {
    const book = read("Jan 3, 0999 Old\n  Cash 1\n      Common Stock 1\n\nMar 1, 2026 New\n  Cash 1\n      Common Stock 1\n").book;
    expect(book.entries.map((e) => e.date)).toEqual(["0999-01-03", "2026-03-01"]);
    const text = format(book);
    expect(text).toContain("Jan 3, 0999 Old");
    expect(read(text).book.entries.map((e) => e.date)).toEqual(["0999-01-03", "2026-03-01"]);
  });

  it("writes opening balances left blank as blank, as postings are", () => {
    expect(format(read("open Cash 5,000\nopen Accounts Payable\nopen Retained Earnings dr\n").book)).toBe("open Cash 5,000\nopen Accounts Payable\nopen Retained Earnings dr\n");
    expect(format(read("open Cash 5,000\nopen Common Stock\n").book)).toBe("open Cash 5,000\nopen Common Stock\n");
    expect(format(read('open Cash 5,000\nopen "Petty Cash dr"\nopen Cash Over\n').book)).toBe('open Cash 5,000\nopen "Petty Cash dr"\nopen Cash Over\n');
  });

  it("writes each double quote in the book's name twice, so it reads back", () => {
    const text = 'book "Joe ""Big"" Books" period 2026-01-01..2026-12-31\n';
    const book = read(text).book;
    expect(book.name).toBe('Joe "Big" Books');
    expect(format(book)).toBe(text);
    expect(format({ ...book, name: '"Quoted"' })).toBe('book """Quoted""" period 2026-01-01..2026-12-31\n');
  });

  it("uses CRLF when asked", () => {
    expect(format(read("Jan 1 x\n  Cash 1\n    Common Stock 1\n").book, { newline: "\r\n" })).toContain("\r\n  Cash");
  });
});

/** A small seeded generator, so a failure always reproduces. */
function random(seed: number) {
  let state = seed;
  const next = () => (state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  return {
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!,
    chance: (p: number) => next() < p,
  };
}

const WORDS = ["Pay", "rent", "Buy", "oven", "Bill", "client", "Owner", "invests", "cash", "January", "supplies", "on", "account", "half", "note"];
const CUSTOM = ["Series 2027 Notes", "Cr Union Loan", "Delivery Vans", "#2 Oven", "Loan dr"];
const TAGS: EntryTag[] = ["adjusting", "closing", "operating", "investing", "financing"];

function randomBook(seed: number): Book {
  const r = random(seed);
  let chart: Account[] = [...usGaapIntroChart];
  for (const name of CUSTOM) {
    if (!r.chance(0.3)) continue;
    const type = r.pick(["asset", "liability", "expense"] as const);
    chart = [...chart, { id: accountId(name, chart), name, type, normal: "debit", ...(r.chance(0.5) && { group: r.pick(groupsFor(type)) }) }];
  }
  chart = chart.map((a) => (r.chance(0.05) ? { ...a, group: r.pick(groupsFor(a.type)) } : a));
  chart = chart.map((a) => (a.type === "liability" && !usGaapIntroChart.includes(a) ? { ...a, normal: "credit" } : a));
  const period = r.pick([undefined, { start: "2026-01-01", end: "2026-12-31" }, { start: "2025-07-01", end: "2026-06-30" }]);
  const year = () => (period ? +r.pick([period.start, period.end]).slice(0, 4) : r.int(2024, 2027));
  const line = (blank: boolean): Line => ({
    account: r.pick(chart).id,
    side: r.pick(["dr", "cr"] as const),
    amount: blank ? 0 : r.chance(0.3) ? r.int(1, 99_999_999) : r.int(1, 50_000) * 100,
    ...(blank && { blank: true }),
  });
  const entries: Entry[] = [];
  if (r.chance(0.3)) {
    entries.push({ id: "opening", ...(period && { date: period.start }), memo: "Opening balances", lines: Array.from({ length: r.int(1, 3) }, () => line(false)) });
  }
  for (let n = r.int(0, 8), i = 1; i <= n; i++) {
    const blankAt = r.chance(0.2) ? r.int(0, 3) : -1;
    const lines = Array.from({ length: r.int(0, 4) }, (_, k) => line(k === blankAt));
    const memo = Array.from({ length: r.int(0, 4) }, () => r.pick(WORDS)).join(" ");
    const tags = TAGS.filter(() => r.chance(0.15));
    const dated = r.chance(0.9);
    const month = r.int(1, 12);
    const day = r.int(1, 28);
    entries.push({
      id: `e${i}`,
      ...(dated && { date: `${year()}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` }),
      ...(memo && { memo }),
      ...(tags.length && { tags }),
      lines,
    });
  }
  const assets = randomAssets(r, chart);
  return {
    name: "Generated",
    chart,
    entries,
    ...(period && { period }),
    settings: { standard: "us-gaap", currency: "USD", decimals: 0 },
    ...(assets.length && { assets }),
  };
}

const ASSET_NAMES = ["Ovens", "Delivery van", "Used cost machine", "Ovens"];

/** Assets on any plain asset account, including custom ones whose names need quotes. */
function randomAssets(r: ReturnType<typeof random>, chart: Account[]): Asset[] {
  const accounts = chart.filter((a) => a.type === "asset" && a.contraOf === undefined);
  const assets: Asset[] = [];
  const ids = new Set<string>();
  for (let n = r.chance(0.4) ? r.int(1, 3) : 0; n > 0; n--) {
    const name = r.pick(ASSET_NAMES);
    let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    for (let k = 2; ids.has(id); k++) id = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${k}`;
    ids.add(id);
    const cost = r.int(1, 5_000) * 100 + (r.chance(0.3) ? r.int(0, 99) : 0);
    const salvage = r.chance(0.5) ? 0 : r.int(0, cost);
    const from = `${r.int(2020, 2026)}-${String(r.int(1, 12)).padStart(2, "0")}-${String(r.int(1, 28)).padStart(2, "0")}`;
    const method = r.pick(["straight-line", "double-declining", "units"] as const);
    const base = { id, name, account: r.pick(accounts).id, cost, salvage, method, from };
    if (method !== "units") {
      assets.push({ ...base, life: r.chance(0.5) ? r.int(1, 40) * 12 : r.int(1, 480) });
      continue;
    }
    const months = new Set<string>();
    for (let k = r.int(0, 3); k > 0; k--) {
      const year = +from.slice(0, 4) + r.int(0, 2);
      const month = `${year}-${String(r.int(year === +from.slice(0, 4) ? +from.slice(5, 7) : 1, 12)).padStart(2, "0")}`;
      months.add(month);
    }
    const usage = [...months].sort().map((month) => ({ month, units: r.int(0, 50_000) }));
    assets.push({ ...base, units: r.int(1, 1_000_000), usage });
  }
  return assets;
}

const meaning = (book: Book) =>
  book.entries.map((e) => ({
    id: e.id,
    date: e.date,
    memo: e.memo,
    tags: e.tags,
    lines: e.lines.map((l) => ({ account: l.account, side: l.side, amount: l.blank ? null : l.amount })),
  }));

describe("parse after format", () => {
  it("gives back the same book, and formatting it again gives the same text", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const book = randomBook(seed);
      const text = format(book);
      const back = read(text);
      expect(back.diagnostics, `seed ${seed}\n${text}`).toEqual([]);
      expect(meaning(back.book), `seed ${seed}\n${text}`).toEqual(meaning(book));
      expect(back.book.chart).toEqual(book.chart);
      expect(back.book.assets?.map(({ source: _source, ...a }) => a), `seed ${seed}
${text}`).toEqual(book.assets);
      expect(format(back.book), `seed ${seed}`).toBe(text);
    }
  });

  it("is stable for the spec's example", () => {
    const once = format(read(bakery).book);
    expect(format(read(once).book)).toBe(once);
  });
});

describe("bookChanges", () => {
  const text = "# notes\nJan 1 a\n  Cash 100\n    Common Stock 100\n\nJan 2 b\n  Supplies 50\n    Cash 50\n";

  it("rewrites only the entries a change touched", () => {
    const before = read(text).book;
    const after = { ...before, entries: before.entries.map((e) => (e.id === "e2" ? { ...e, lines: e.lines.map((l, i) => (i === 0 ? { ...l, account: "supplies-expense" } : l)) } : e)) };
    const changes = bookChanges(text, before, after, undefined, { today });
    expect(changes).toHaveLength(1);
    const out = applyChanges(text, changes);
    expect(out.startsWith("# notes\nJan 1 a\n  Cash 100\n    Common Stock 100\n\nJan 2 b\n")).toBe(true);
    expect(read(out).book.entries[1]!.lines[0]!.account).toBe("supplies-expense");
  });

  it("returns nothing when only source ranges or filled-in amounts differ", () => {
    const src = "Jan 1 a\n  Cash 100\n    Common Stock\n";
    const before = read(src).book;
    const after = { ...before, entries: before.entries.map((e) => ({ ...e, source: { from: 0, to: 1 }, lines: e.lines.map((l) => ({ ...l, amount: l.blank ? 999 : l.amount })) })) };
    expect(bookChanges(src, before, after)).toEqual([]);
  });

  it("adds new entries and removes deleted ones", () => {
    const before = read(text).book;
    const added: Entry = { id: "new", date: "2026-01-03", memo: "c", lines: [{ account: "cash", side: "dr", amount: 1 }, { account: "common-stock", side: "cr", amount: 1 }] };
    const after = { ...before, entries: [before.entries[1]!, added] };
    const out = applyChanges(text, bookChanges(text, before, after, undefined, { today }));
    expect(read(out).book.entries.map((e) => e.memo)).toEqual(["b", "c"]);
    expect(out.startsWith("# notes\nJan 2 b\n")).toBe(true);
  });
});

describe("editEntry", () => {
  const text = `# Notes at the top
book "B" period 2026-01-01..2026-01-31

Jan 1   Owner invests:   Cash 10000 / Common Stock 10000

# a comment between entries
Jan 3 Buy oven [investing]
  Equipment 8,000
        Cash 4,000
        Notes Payable 4,000

Jan 9 Pay rent: Rent Expense 1200 / Cash 1200
`;

  it("rewrites only the entry it is given", () => {
    const e2 = read(text).book.entries[1]!;
    const moved: Entry = { ...e2, lines: e2.lines.map((l) => (l.account === "notes-payable" ? { ...l, account: "accounts-payable" } : l)) };
    const out = editEntry(text, "e2", moved, undefined, { today });
    const [before, after] = [text.indexOf("Jan 3"), text.indexOf("\n\nJan 9")];
    expect(out.slice(0, before)).toBe(text.slice(0, before));
    expect(out.slice(out.indexOf("\n\nJan 9"))).toBe(text.slice(after));
    // Only the account's name changes; the other lines stay as written.
    expect(out).toContain("Jan 3 Buy oven [investing]\n  Equipment 8,000\n        Cash 4,000\n        Accounts Payable 4,000\n");
    expect(read(out).book.entries[1]!.lines.map((l) => l.account)).toEqual(["equipment", "cash", "accounts-payable"]);
  });

  it("rewrites only the part of the header that changed", () => {
    const src = "Jan 3   Buy oven, finally  [investing]\n  Equipment 8,000\n        Cash 8,000\n";
    const e1 = read(src).book.entries[0]!;
    expect(editEntry(src, "e1", e1, undefined, { today }).split("\n")[0]).toBe("Jan 3   Buy oven, finally  [investing]");
    expect(editEntry(src, "e1", { ...e1, memo: "Buy oven" }, undefined, { today }).split("\n")[0]).toBe("Jan 3   Buy oven  [investing]");
    expect(editEntry(src, "e1", { ...e1, date: "2026-01-04" }, undefined, { today }).split("\n")[0]).toBe("Jan 4, 2026   Buy oven, finally  [investing]");
    const oneLine = "Jan 9 Pay rent: Rent Expense 1200 / Cash 1200\n";
    const e = read(oneLine).book.entries[0]!;
    expect(read(editEntry(oneLine, "e1", e, undefined, { today })).book.entries[0]!.lines).toHaveLength(2);
  });

  it("returns a single change to the memo when only the memo changes", () => {
    const e1 = read(text).book.entries[0]!;
    const changes = entryChanges(text, "e1", { ...e1, memo: "Owner invests more" });
    expect(changes).toHaveLength(1);
    expect(text.slice(changes[0]!.from, changes[0]!.to)).toBe("Owner invests");
    expect(applyChanges(text, changes)).toContain("Jan 1   Owner invests more:   Cash 10000 / Common Stock 10000\n");
  });

  it("deletes an entry with the blank line after it", () => {
    const out = editEntry(text, "e2", null);
    expect(out).toBe(text.replace("Jan 3 Buy oven [investing]\n  Equipment 8,000\n        Cash 4,000\n        Notes Payable 4,000\n\n", ""));
  });

  it("adds an entry it doesn't find at the end", () => {
    const entry: Entry = { id: "new", date: "2026-01-20", memo: "Buy supplies", lines: [
      { account: "supplies", side: "dr", amount: 30_000 },
      { account: "cash", side: "cr", amount: 30_000 },
    ] };
    const out = editEntry(text, "new", entry);
    expect(out.startsWith(text)).toBe(true);
    expect(out.slice(text.length)).toBe("\nJan 20 Buy supplies\n  Supplies  300\n      Cash       300\n");
    expect(read(out).book.entries).toHaveLength(4);
  });

  it("rewrites scattered open lines where each one is", () => {
    const src = "open Cash 5,000\n\nJan 1 x\n  Cash 1\n    Common Stock 1\n\nopen Common Stock 5,000\n";
    const opening = read(src).book.entries[0]!;
    const out = editEntry(src, "opening", { ...opening, lines: opening.lines.map((l) => ({ ...l, amount: 600_000 })) });
    expect(out).toBe("open Cash 6,000\n\nJan 1 x\n  Cash 1\n    Common Stock 1\n\nopen Common Stock 6,000\n");
  });

  it("adds opening balances before the first entry when there are none", () => {
    const src = 'book "B"\n\nJan 1 x\n  Cash 1\n    Common Stock 1\n';
    const out = editEntry(src, "opening", { id: "opening", lines: [{ account: "cash", side: "dr", amount: 100 }] });
    expect(out).toBe('book "B"\n\nopen Cash 1\n\nJan 1 x\n  Cash 1\n    Common Stock 1\n');
  });

  it("keeps CRLF line endings", () => {
    const crlf = text.replace(/\n/g, "\r\n");
    const e2 = read(crlf).book.entries[1]!;
    const out = editEntry(crlf, "e2", e2);
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("reads the file with its own settings", () => {
    const src = "set parsing.dateOrder day-first\n\n3/1 x\n  Cash 1\n    Common Stock 1\n";
    const e1 = read(src).book.entries[0]!;
    expect(e1.date).toBe("2026-01-03");
    const out = editEntry(src, "e1", e1, setSetting(defaultSettings(), "parsing.tabWidth", 2), { today });
    expect(read(out).book.entries[0]!.date).toBe("2026-01-03");
  });
});

describe("writing memos and names the shorthand must hold exactly", () => {
  const ctx = { chart: usGaapIntroChart, settings: defaultSettings(), period: { start: "2026-01-01", end: "2026-12-31" } };
  const entry = (memo: string, account = "rent-expense"): Entry => ({
    id: "e1",
    date: "2026-03-05",
    memo,
    lines: [
      { account, side: "dr", amount: 500 },
      { account: "cash", side: "cr", amount: 500 },
    ],
  });
  const back = (e: Entry, settings = defaultSettings()) =>
    parse(`book "" period 2026-01-01..2026-12-31\n${formatEntry(e, { ...ctx, settings })}\n`, settings, { today }).book.entries[0]!;

  it("writes a memo in double quotes only when it would otherwise read back differently", () => {
    expect(formatEntry(entry("Invoice #12: March"), ctx).split("\n")[0]).toBe("Mar 5  Invoice #12: March");
    expect(formatEntry(entry("Rent [March]"), ctx).split("\n")[0]).toBe('Mar 5  "Rent [March]"');
    expect(formatEntry(entry('"Final"'), ctx).split("\n")[0]).toBe('Mar 5  """Final"""');
    const eol = setSetting(defaultSettings(), "parsing.endOfLineComments", true);
    expect(formatEntry(entry("Invoice #12"), { ...ctx, settings: eol }).split("\n")[0]).toBe('Mar 5  "Invoice #12"');
  });

  it("reads back every memo and name it writes", () => {
    for (const memo of ["Transfer: checking / savings", "Rent [March]", ", Payroll", " padded ", 'a "b" c', '"x"', "a / b: c", "x [a] [b]"]) {
      expect(back(entry(memo)).memo, memo).toBe(memo);
      expect(back(entry(memo)).lines, memo).toHaveLength(2);
    }
    expect(back(entry("x", '"Big" Co')).lines[0]!.account).toBe('"Big" Co');
  });

  it("writes aliases and contra names holding double quotes so the account line reads back", () => {
    const chart: Account[] = [
      ...usGaapIntroChart,
      { id: "the-big-one", name: 'The "Big" One', type: "asset", normal: "debit", aliases: ['"B"'] },
      { id: "less-big", name: "Less Big", type: "asset", normal: "credit", contraOf: "the-big-one" },
    ];
    const book: Book = { chart, entries: [], settings: { standard: "us-gaap", currency: "USD", decimals: 0 } };
    expect(read(format(book)).book.chart.slice(-2)).toEqual(chart.slice(-2));
  });
});

describe("names with a carriage return in them", () => {
  it("quotes a name ending in a carriage return, and reads a quoted one trimmed of spaces and tabs only", () => {
    expect(quoteName("Petty Cash 12,000\r")).toBe('"Petty Cash 12,000\r"');
    expect(quoteName("\rdr AR")).toBe("\rdr AR");
    // A carriage return ends a line even inside quotes, so the name is flagged rather than misread.
    const split = read('Jan 5 x\n  " Widget\r " 5\n      Common Stock 5\n');
    expect(split.diagnostics.map((d) => d.code)).toContain("unreadable-line");
    const text = 'Jan 5 x\n  " Widget\f " 5\n      Common Stock 5\n';
    expect(read(text).book.entries[0]!.lines[0]!.account).toBe("Widget\f");
  });
});
