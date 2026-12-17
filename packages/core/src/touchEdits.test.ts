import { describe, expect, it } from "vitest";
import { samples } from "../../../examples/generate.ts";
import { applyChanges, editEntry, entryChanges, keepYears, lineSideChange } from "./edit.js";
import type { TextChange } from "./edit.js";
import { importHledger } from "./hledger.js";
import { defaultSettings } from "./settings.js";
import { OPENING_ENTRY_ID, parse } from "./parse/parse.js";
import type { Entry, Side } from "./types.js";

const today = new Date(2026, 5, 1);
const read = (text: string, s = defaultSettings()) => parse(text, s, { today }).book;
const meaning = (e: Entry) =>
  JSON.stringify({ date: e.date, memo: e.memo || undefined, tags: e.tags?.length ? e.tags : undefined, lines: e.lines.map((l) => [l.account, l.side, l.blank ? null : l.amount]) });

// A small seeded generator, so a failure can be replayed.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const ACCOUNTS = ["Cash", "Supplies", "Rent Expense", "Accounts Payable", "Service Revenue", "Equipment", "Notes Payable", "Wages Expense"];

/** A random book: comments above, below and inside entries, one-line entries, dr and cr words, blank lines or none. */
function randomBook(seed: number, nl = "\n") {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const out: string[] = ['book "Random" period 2026-01-01..2026-12-31', ""];
  const n = 3 + Math.floor(r() * 8);
  let month = 1;
  for (let i = 0; i < n; i++) {
    if (r() < 0.3) month = Math.min(12, month + 1);
    const day = 1 + Math.floor(r() * 28);
    const date = r() < 0.5 ? `${month}/${day}` : `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][month - 1]} ${day}`;
    if (r() < 0.25) out.push(`# about entry ${i}`);
    const a = pick(ACCOUNTS);
    let b = pick(ACCOUNTS);
    if (b === a) b = "Cash" === a ? "Supplies" : "Cash";
    const amt = 1 + Math.floor(r() * 5000);
    const style = r();
    if (style < 0.2) out.push(`${date} Memo ${i}: ${a} ${amt} / ${b} ${amt}`);
    else if (style < 0.4) out.push(`${date} Memo ${i}`, `dr ${a} ${amt}`, `cr ${b} ${amt}`);
    else {
      out.push(`${date}  Memo ${i}`, `  ${a}   ${amt}`);
      if (r() < 0.3) out.push(`  # inside entry ${i}`);
      out.push(`      ${b}      ${amt}`);
    }
    if (r() < 0.2) out.push(`# after entry ${i}`);
    if (r() < 0.8) out.push("");
  }
  return out.join(nl) + nl;
}

const comments = (t: string) => t.split(/\r?\n/).filter((l) => /^\s*#/.test(l));

describe("date-order insertion on random books", () => {
  for (const nl of ["\n", "\r\n"]) {
    it(`is a pure insertion that leaves every other entry and comment alone (${JSON.stringify(nl)})`, () => {
      for (let seed = 1; seed <= 300; seed++) {
        const text = randomBook(seed, nl);
        const before = read(text).entries.filter((e) => e.id !== OPENING_ENTRY_ID);
        const r = rng(seed * 7);
        const date = `2026-${String(1 + Math.floor(r() * 12)).padStart(2, "0")}-${String(1 + Math.floor(r() * 28)).padStart(2, "0")}`;
        const entry: Entry = { id: "new", date, memo: "Added", lines: [{ account: "cash", side: "dr", amount: 100 }, { account: "service-revenue", side: "cr", amount: 100 }] };
        const changes = entryChanges(text, "new", entry, undefined, { today, position: "date-order" });
        expect(changes, `seed ${seed}`).toHaveLength(1);
        expect(changes[0]!.from, `seed ${seed}`).toBe(changes[0]!.to);
        const out = applyChanges(text, changes);
        const after = read(out).entries.filter((e) => e.id !== OPENING_ENTRY_ID);
        const added = after.findIndex((e) => e.memo === "Added");
        expect(after.filter((_, i) => i !== added).map(meaning), `seed ${seed}`).toEqual(before.map(meaning));
        expect(comments(out), `seed ${seed}`).toEqual(comments(text));
        // Line endings are kept.
        if (nl === "\r\n") expect(out.replace(/\r\n/g, "").includes("\n"), `seed ${seed}`).toBe(false);
      }
    });
  }
});

describe("lineSideChange on random books", () => {
  it("changes exactly one posting's side, nothing else, and keeps comments", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const text = randomBook(seed);
      const book = read(text);
      for (const e of book.entries) {
        if (e.id === OPENING_ENTRY_ID) continue;
        e.lines.forEach((l, i) => {
          const want: Side = l.side === "dr" ? "cr" : "dr";
          const out = applyChanges(text, lineSideChange(text, l.source!.line.from, want, undefined, { today }));
          const back = read(out);
          const expected = book.entries.map((x) => (x === e ? { ...x, lines: x.lines.map((y, j) => (j === i ? { ...y, side: want } : y)) } : x));
          expect(back.entries.map(meaning), `seed ${seed} ${e.id} line ${i}`).toEqual(expected.map(meaning));
          expect(comments(out), `seed ${seed} ${e.id} line ${i}`).toEqual(comments(text));
        });
      }
    }
  });
});

describe("the touch edits keep what the person wrote", () => {
  const text = `book "Shop" period 2026-01-01..2026-01-31

Jan 2  Rent
  Rent Expense  1,800
  # paid by cheque 1041
      Cash             1,800

Jan 9  Sales
  Cash  900
      Sales Revenue  900
`;

  it("keeps a comment inside an entry when the entry is rewritten in place", () => {
    const e = read(text).entries[0]!;
    // The form's save with only the memo changed.
    const out = editEntry(text, e.id, { ...e, memo: "January rent" }, undefined, { today });
    expect(out).toContain("# paid by cheque 1041");
  });

  it("leaves an entry's text alone when nothing about it changed", () => {
    const e = read(text).entries[0]!;
    expect(editEntry(text, e.id, { ...e }, undefined, { today })).toBe(text);
  });

  it("leaves an end-of-line comment on its own line when inserting in date order", () => {
    const eol = `set parsing.endOfLineComments on

Jan 2  Rent
  Rent Expense  1,800
      Cash             1,800   ; cheque 1041

Jan 9  Sales
  Cash  900
      Sales Revenue  900
`;
    const entry: Entry = { id: "new", date: "2026-01-05", memo: "Added", lines: [{ account: "cash", side: "dr", amount: 100 }, { account: "service-revenue", side: "cr", amount: 100 }] };
    const out = editEntry(eol, "new", entry, undefined, { today, position: "date-order" });
    expect(out).toContain("      Cash             1,800   ; cheque 1041\n");
  });
});

describe("lineSideChange on the sample books", () => {
  for (const sample of samples()) {
    it(`lineSideChange round-trips every posting of ${sample.slug}`, () => {
      const book = read(sample.text);
      for (const e of book.entries) {
        if (e.id === OPENING_ENTRY_ID) continue;
        e.lines.forEach((l, i) => {
          const want: Side = l.side === "dr" ? "cr" : "dr";
          const changes = lineSideChange(sample.text, l.source!.line.from, want, undefined, { today });
          const out = applyChanges(sample.text, changes);
          const back = read(out);
          const expected = book.entries.map((x) => (x === e ? { ...x, lines: x.lines.map((y, j) => (j === i ? { ...y, side: want } : y)) } : x));
          expect(back.entries.map(meaning), `${e.id} ${i}`).toEqual(expected.map(meaning));
          // Only the entry's own lines change.
          for (const c of changes) {
            expect(c.from, `${e.id} ${i}`).toBeGreaterThanOrEqual(e.source!.from - 1);
            expect(c.to, `${e.id} ${i}`).toBeLessThanOrEqual(e.source!.to + 1);
          }
        });
      }
    }, 60_000);
  }
});

describe("memos with non-breaking spaces, as pasted from a web page", () => {
  const text = 'book "B" period 2026-01-01..2026-12-31\n\nJan 2 Sale\n  Cash 100\n      Service Revenue 100\n';
  const nbsp = (memo: string) => memo.replace(/ /g, " ");
  const added = (memo: string): Entry => ({
    id: "new-entry",
    date: "2026-01-05",
    memo,
    lines: [
      { account: "cash", side: "dr", amount: 50000 },
      { account: "service-revenue", side: "cr", amount: 50000 },
    ],
  });

  it("are quoted when the parser would read them as the one-line form or a tag, so a new entry from the form keeps its lines", () => {
    for (const memo of ["Transfer: checking / savings", "Rent [March]", "Pay: Cash 5 / Bank 5"]) {
      const out = editEntry(text, "new-entry", added(nbsp(memo)), undefined, { today, position: "date-order" });
      const back = parse(out, defaultSettings(), { today });
      const entry = back.book.entries[1]!;
      expect(out, memo).toContain(`Jan 5  "${nbsp(memo)}"\n`);
      expect([entry.memo, entry.tags, entry.lines.length], memo).toEqual([memo, undefined, 2]);
      expect(back.diagnostics, memo).toEqual([]);
    }
  });

  it("are quoted when an existing entry's memo changes, and only the memo is rewritten", () => {
    const sale = read(text).entries[0]!;
    const out = editEntry(text, sale.id, { ...sale, memo: nbsp("Rent [March]") }, undefined, { today });
    expect(out).toBe(`book "B" period 2026-01-01..2026-12-31\n\nJan 2 "${nbsp("Rent [March]")}"\n  Cash 100\n      Service Revenue 100\n`);
    const back = parse(out, defaultSettings(), { today });
    expect([back.book.entries[0]!.memo, back.book.entries[0]!.tags]).toEqual(["Rent [March]", undefined]);
    expect(back.diagnostics).toEqual([]);
  });

  it("an ordinary memo with one is written as it is", () => {
    const out = editEntry(text, "new-entry", added(nbsp("Paid rent")), undefined, { today, position: "date-order" });
    expect(out).toContain(`Jan 5  ${nbsp("Paid rent")}\n`);
    expect(read(out).entries[1]!.memo).toBe("Paid rent");
  });
});

describe("keepYears: text inserted above an entry leaves its year alone", () => {
  const book = "Dec 1, 2025 A\n  Cash 1\n      Service Revenue 1\n\nDec 15 B\n  Cash 1\n      Service Revenue 1\n";
  const entry2024 = "Mar 1, 2024 x\n  Cash 1\n      Service Revenue 1\n\n";
  const dates = (text: string) => read(text).entries.map((e) => [e.memo, e.date]);
  const insert = (at: number, what: string): TextChange[] => [{ from: at, to: at, insert: what }];
  const made = (text: string, changes: TextChange[]) => applyChanges(text, [...changes, ...keepYears(text, changes, undefined, { today })]);

  it("writes the year into the entry below an import from another year", () => {
    const imported = importHledger("2024-03-01 Imported\n    assets:cash  $5\n    income:sales\n", undefined, { today }).text;
    const at = book.indexOf("Dec 15");
    const changes = insert(at, `${imported}\n`);
    // Without it, B would be read in 2024.
    expect(dates(applyChanges(book, changes))).toEqual([
      ["A", "2025-12-01"],
      ["Imported", "2024-03-01"],
      ["B", "2024-12-15"],
    ]);
    expect(keepYears(book, changes, undefined, { today })).toEqual([{ from: at + "Dec 15".length, to: at + "Dec 15".length, insert: ", 2025" }]);
    const out = made(book, changes);
    expect(out).toContain("\nDec 15, 2025 B\n");
    expect(dates(out)).toEqual([
      ["A", "2025-12-01"],
      ["Imported", "2024-03-01"],
      ["B", "2025-12-15"],
    ]);
  });

  it("writes the year into the entry below a new entry's date line, as the key bar inserts one", () => {
    // The key bar's New with the cursor in A, a new entry dated today: a date line after A.
    const changes = insert(book.indexOf("\n\nDec 15"), "\n\nDec 17, 2026 ");
    expect(dates(applyChanges(book, changes))[2]).toEqual(["B", "2026-12-15"]);
    expect(made(book, changes)).toBe("Dec 1, 2025 A\n  Cash 1\n      Service Revenue 1\n\nDec 17, 2026 \n\nDec 15, 2025 B\n  Cash 1\n      Service Revenue 1\n");
  });

  it("writes it only into the first entry that would change, since those below it then follow it", () => {
    const three = `${book}\n12/20 C\n  Cash 1\n      Service Revenue 1\n`;
    const changes = insert(three.indexOf("Dec 15"), entry2024);
    expect(keepYears(three, changes, undefined, { today }).map((c) => c.insert)).toEqual([", 2025"]);
    expect(dates(made(three, changes))).toEqual([
      ["A", "2025-12-01"],
      ["x", "2024-03-01"],
      ["B", "2025-12-15"],
      ["C", "2025-12-20"],
    ]);
  });

  it("writes a slash date's year after a slash, and keeps CRLF", () => {
    const crlf = book.replace("Dec 15", "12/15").replace(/\n/g, "\r\n");
    const out = made(crlf, insert(crlf.indexOf("12/15"), entry2024.replace(/\n/g, "\r\n")));
    expect(out).toContain("\r\n12/15/2025 B\r\n");
    expect(dates(out)[2]).toEqual(["B", "2025-12-15"]);
  });

  it("changes nothing when the period decides the year, when the entry has its year, or when no year changes", () => {
    const period = `book "B" period 2025-01-01..2025-12-31\n\n${book}`;
    expect(keepYears(period, insert(period.indexOf("Dec 15"), entry2024), undefined, { today })).toEqual([]);
    const written = book.replace("Dec 15", "Dec 15, 2025");
    expect(keepYears(written, insert(written.indexOf("Dec 15"), entry2024), undefined, { today })).toEqual([]);
    expect(keepYears(book, insert(book.indexOf("Dec 15"), "Dec 3 x\n  Cash 1\n      Service Revenue 1\n\n"), undefined, { today })).toEqual([]);
  });

  it("works when the text replaces a selection, and leaves alone an entry whose header the change rewrites", () => {
    const replaced: TextChange[] = [{ from: 0, to: book.indexOf("\n\nDec 15"), insert: entry2024.trimEnd() }];
    expect(dates(made(book, replaced))).toEqual([
      ["x", "2024-03-01"],
      ["B", "2025-12-15"],
    ]);
    const header = book.indexOf("B\n");
    expect(keepYears(book, [...replaced, { from: header, to: header + 1, insert: "Renamed" }], undefined, { today })).toEqual([]);
  });
});
