// Property tests for writing a book back into its text: random books (see
// fuzz.ts), random edits of the kind the visuals make, and the invariants
// every write-back must keep. A modest, fixed set of seeds runs with the
// suite; set ENTRYPAD_FUZZ_CASES to run more (and print the pass counts).
import { describe, expect, it } from "vitest";
import { applyChanges, bookChanges, keepYears } from "./edit.js";
import type { TextChange } from "./edit.js";
import { format } from "./format.js";
import { bookMeaning, bookText, entryMeaning, rng } from "./fuzz.js";
import type { Random } from "./fuzz.js";
import { OPENING_ENTRY_ID, parse } from "./parse/parse.js";
import { defaultSettings } from "./settings.js";
import type { Book, Entry, Line } from "./types.js";

const today = new Date(2026, 5, 1);
const CASES = Number(process.env.ENTRYPAD_FUZZ_CASES ?? 600);
/** ENTRYPAD_FUZZ_SEED runs one seed alone, to reproduce a failure. */
const ONLY = process.env.ENTRYPAD_FUZZ_SEED === undefined ? undefined : Number(process.env.ENTRYPAD_FUZZ_SEED);
const REPORT = process.env.ENTRYPAD_FUZZ_CASES !== undefined || process.env.ENTRYPAD_FUZZ_REPORT !== undefined;

type Failure = { seed: number; text: string; detail: string };

/** Pass counts and failures by invariant. */
function tally() {
  const passes = new Map<string, number>();
  const failures = new Map<string, Failure[]>();
  return {
    check(invariant: string, ok: boolean, failure: () => Failure) {
      if (ok) passes.set(invariant, (passes.get(invariant) ?? 0) + 1);
      else failures.set(invariant, [...(failures.get(invariant) ?? []), failure()]);
    },
    report() {
      const lines: string[] = [];
      for (const k of new Set([...passes.keys(), ...failures.keys()])) {
        lines.push(`${k}: ${passes.get(k) ?? 0} passed, ${failures.get(k)?.length ?? 0} failed`);
      }
      return lines.join("\n");
    },
    /** The shortest failing cases of each invariant, for the test's message. */
    shortest(count = 1) {
      return [...failures].flatMap(([k, list]) =>
        [...list]
          .sort((a, b) => a.text.length - b.text.length)
          .slice(0, count)
          .map((f) => `${k} (${list.length}): seed ${f.seed}\n  text ${JSON.stringify(f.text)}\n  ${f.detail}`),
      );
    },
  };
}

// A line break is LF, CRLF or a lone CR, as the parser reads it.
const lineStart = (text: string, at: number) => Math.max(text.lastIndexOf("\n", at - 1), text.lastIndexOf("\r", at - 1)) + 1;
const nextLineStart = (text: string, at: number) => {
  const m = /\r\n?|\n/g;
  m.lastIndex = at;
  const found = m.exec(text);
  return found ? found.index + found[0].length : text.length;
};
/** A blank line as the parser reads it, non-breaking spaces counting as spaces. */
const isBlank = (text: string, from: number) => /^[ \t   ]*(\r\n?|\n|$)/.test(text.slice(from, nextLineStart(text, from)));

/** Writing a year into a later entry's date, so deleting or adding an entry doesn't change the year that entry is read in. */
const isYearKept = (c: TextChange) => c.from === c.to && /^(, |\/)[0-9]{4}$/.test(c.insert);

/** A few stray characters typed into or deleted from a book, as happens mid-edit. */
function mutateText(r: Random, text: string): string {
  let t = text;
  const marks = ["\r", "\n", " ", "\t", " ", '"', "#", ";", "[", "]", ",", ":", " / ", "k", "(", ")", "$", "-", "\u0000", "😀", "  ", "dr ", "set ", "book ", "open "];
  for (let n = r.int(0, 4); n > 0; n--) {
    const at = r.int(0, t.length);
    t = r.chance(0.7) ? t.slice(0, at) + r.pick(marks) + t.slice(at) : t.slice(0, at) + t.slice(at + r.int(1, 3));
  }
  return t;
}

/** A random edit to one entry, as a drag, a key press or a fix in a visual would make it. */
function mutate(r: Random, e: Entry, book: Book): { entry: Entry | null; what: string } {
  const lines = e.lines.map((l) => ({ ...l }));
  const accounts = book.chart.map((a) => a.id);
  const written = (l: Line): Line => {
    const { source: _s, inferred: _i, blank: _b, ...rest } = l;
    return rest;
  };
  const op = e.id === OPENING_ENTRY_ID ? r.pick([0, 2, 6, 7]) : r.int(0, 7);
  const i = lines.length ? r.int(0, lines.length - 1) : -1;
  if (op === 0 && i >= 0) {
    lines[i] = { ...written(lines[i]!), amount: r.int(1, 99999) * 100 };
    return { entry: { ...e, lines }, what: `amount of line ${i}` };
  }
  if (op === 1 && i >= 0) {
    lines[i] = { ...lines[i]!, side: lines[i]!.side === "dr" ? "cr" : "dr" };
    return { entry: { ...e, lines }, what: `side of line ${i}` };
  }
  if (op === 2 && i >= 0) {
    lines[i] = { ...lines[i]!, account: r.pick(accounts) };
    return { entry: { ...e, lines }, what: `account of line ${i}` };
  }
  if (op === 3) return { entry: { ...e, memo: r.pick(["Paid rent", "Sold goods", "x"]) }, what: "memo" };
  if (op === 4) {
    const tags = r.pick([[], ["adjusting"], ["operating", "investing"], ["closing"]] as const);
    const next: Entry = { ...e, lines };
    if (tags.length) next.tags = [...tags];
    else delete next.tags;
    return { entry: next, what: `tags ${JSON.stringify(tags)}` };
  }
  if (op === 5) return { entry: null, what: "delete" };
  if (op === 7 && i >= 0) return { entry: { ...e, lines: lines.filter((_, k) => k !== i) }, what: `remove line ${i}` };
  lines.push({ account: r.pick(accounts), side: r.pick(["dr", "cr"] as const), amount: r.int(1, 999) * 100 });
  return { entry: { ...e, lines }, what: "add line" };
}

describe("writing a book back into its text", () => {
  it(`keeps its invariants over ${CASES} random books and edits`, { timeout: 600_000 }, () => {
    const t = tally();
    for (let seed = ONLY ?? 1; seed <= (ONLY ?? CASES); seed++) {
      const r = rng(seed);
      const text = r.chance(0.3) ? mutateText(r, bookText(r)) : bookText(r);
      const parsed = parse(text, defaultSettings(), { today });
      const book = parsed.book;

      // Formatting, then reading back, gives the same book; formatting again gives the same text.
      {
        const formatted = format(book, { settings: parsed.resolved, shows: parsed.shows });
        const back = parse(formatted, defaultSettings(), { today });
        const sameBook = JSON.stringify(bookMeaning(back.book)) === JSON.stringify(bookMeaning(book));
        const again = sameBook && format(back.book, { settings: back.resolved, shows: back.shows }) === formatted;
        t.check("format and parse round trip", sameBook && again, () => ({ seed, text, detail: `formatted ${JSON.stringify(formatted)}` }));
      }

      // An edit to one entry.
      const editable = book.entries.filter((e) => e.source);
      if (!editable.length) continue;
      const target = r.pick(editable);
      const { entry: next, what } = mutate(r, target, book);
      const after: Book = {
        ...book,
        entries: next ? book.entries.map((e) => (e.id === target.id ? next : e)) : book.entries.filter((e) => e.id !== target.id),
      };
      const changes = bookChanges(text, book, after, defaultSettings(), { today });
      const edited = applyChanges(text, changes);
      const detail = () => `${what} on ${target.id}\n  edited ${JSON.stringify(edited)}\n  changes ${JSON.stringify(changes)}`;

      // Locality: only the entry's own lines change (for the opening balances, only `open` lines).
      const ranges =
        target.id === OPENING_ENTRY_ID
          ? target.lines.map((l) => ({ from: lineStart(text, l.source!.line.from), to: nextLineStart(text, l.source!.line.to) }))
          : [{ from: lineStart(text, target.source!.from), to: nextLineStart(text, target.source!.to) }];
      if (!next && target.id !== OPENING_ENTRY_ID && ranges[0]!.to < text.length && isBlank(text, ranges[0]!.to)) {
        ranges[0]!.to = nextLineStart(text, ranges[0]!.to);
      }
      const local = changes.every((c) => isYearKept(c) || ranges.some((g) => c.from >= g.from && c.to <= g.to));
      t.check("edit locality", local, () => ({ seed, text, detail: detail() }));

      // Reading back: every entry means what was asked for.
      // Opening balances with no lines left have no `open` line to read back.
      const want = after.entries
        .filter((e) => e.id !== OPENING_ENTRY_ID || e.lines.length)
        .map((e) => (e.id === OPENING_ENTRY_ID ? "OPEN:" : "") + entryMeaning(e));
      const got = parse(edited, defaultSettings(), { today }).book.entries.map((e) => (e.id === OPENING_ENTRY_ID ? "OPEN:" : "") + entryMeaning(e));
      t.check("edit reads back as intended", JSON.stringify(want) === JSON.stringify(got), () => {
        const k = want.findIndex((w, j) => w !== got[j]);
        return { seed, text, detail: `${detail()}\n  want ${want[k] ?? want.length}\n  got  ${got[k] ?? got.length}` };
      });

      if (next) {
        // Comment lines survive an edit that doesn't delete the entry.
        const comments = (s: string) => s.split(/\r\n?|\n/).filter((l) => /^[ \t]*[#;]/.test(l)).length;
        t.check("comments survive", comments(edited) >= comments(text), () => ({ seed, text, detail: detail() }));
        // A file with CRLF line endings gets no bare LF.
        const crlf = /\r\n/.test(text) && !/(^|[^\r])\n/.test(text);
        t.check("CRLF preserved", !crlf || !/(^|[^\r])\n/.test(edited), () => ({ seed, text, detail: detail() }));
      }
    }
    if (REPORT) console.log([t.report(), ...t.shortest(Number(process.env.ENTRYPAD_FUZZ_REPORT) || 1)].join("\n"));
    expect(t.shortest()).toEqual([]);
  });

  it(`never changes a year when an entry is inserted between others, over ${CASES} random books`, { timeout: 600_000 }, () => {
    const t = tally();
    for (let seed = ONLY ?? 1; seed <= (ONLY ?? CASES); seed++) {
      const r = rng(seed);
      const text = bookText(r);
      const parsed = parse(text, defaultSettings(), { today });
      const entries = parsed.book.entries.filter((e) => e.id !== OPENING_ENTRY_ID && e.source);
      if (!entries.length) continue;
      // A new entry, its date written in full or without a year, goes above one of the entries, as the key bar or an import puts it.
      const below = r.pick(entries);
      const at = lineStart(text, below.source!.from);
      const year = r.pick([2024, 2025, 2026, 2027, 2028]);
      const month = r.int(1, 12);
      const day = r.int(1, 28);
      const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const date = r.pick([`${names[month - 1]} ${day}, ${year}`, `${month}/${day}/${String(year).slice(2)}`, `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, `${names[month - 1]} ${day}`]);
      const nl = text.includes("\r\n") ? "\r\n" : "\n";
      const changes: TextChange[] = [{ from: at, to: at, insert: `${date} Inserted${nl}  Cash 1${nl}      Service Revenue 1${nl}${nl}` }];
      const kept = keepYears(text, changes, defaultSettings(), { today });
      const edited = applyChanges(text, [...changes, ...kept]);
      const was = parsed.book.entries.filter((e) => e.id !== OPENING_ENTRY_ID).map((e) => e.date ?? null);
      const now = parse(edited, defaultSettings(), { today }).book.entries.filter((e) => e.id !== OPENING_ENTRY_ID && e.memo !== "Inserted").map((e) => e.date ?? null);
      t.check("years kept", JSON.stringify(was) === JSON.stringify(now), () => ({ seed, text, detail: `inserted ${JSON.stringify(date)} above ${below.id}\n  edited ${JSON.stringify(edited)}\n  was ${JSON.stringify(was)}\n  now ${JSON.stringify(now)}` }));
    }
    if (REPORT) console.log([t.report(), ...t.shortest(Number(process.env.ENTRYPAD_FUZZ_REPORT) || 1)].join("\n"));
    expect(t.shortest()).toEqual([]);
  });
});
