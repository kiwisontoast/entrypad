import { readFileSync } from "node:fs";
import { bookChanges, resolveSettings } from "@entrypad/core";
import type { Book } from "@entrypad/core";
import { describe, expect, it } from "vitest";
import { analyse, forVisuals } from "./analyse.js";
import { keep, sameContent, share } from "./stable.js";

const year = readFileSync(new URL("../../../../examples/sunrise-bakery-2026.entrypad", import.meta.url), "utf8").replace(/\r\n?/g, "\n");
const settings = resolveSettings().settings;

/** A project whose cash flows change sign twice, so it has two IRRs and a hint on its project line. */
const QUARRY = `project "Quarry extension" rate 8%
  2026  -50,000
  2027   40,000
  2028   40,000
  2029  -20,000
show npv
`;
const MODEL = `model "Shop DCF" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
wacc 9%
terminal growth 2.5%
show dcf
`;

/** A value with every `source` key taken out, written independently of `sameContent`. */
const withoutSources = (value: unknown): string =>
  JSON.stringify(value, (key, v: unknown) => (key === "source" ? undefined : v));

/** A small seeded generator (mulberry32), so a failure can be replayed. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One line's amount changed, as a drag in a visual would change it. */
function nudged(book: Book, entry: number): Book {
  return {
    ...book,
    entries: book.entries.map((e, i) => (i !== entry ? e : { ...e, lines: e.lines.map((l, j) => (j === 0 ? { ...l, amount: l.amount + 100 } : l)) })),
  };
}

describe("sameContent", () => {
  const entry = { id: "e1", date: "2026-01-02", lines: [{ account: "cash", side: "dr", amount: 100, source: { line: { from: 10, to: 20 }, account: { from: 10, to: 14 } } }], source: { from: 0, to: 20 } };

  it("ignores where things sit in the text", () => {
    const moved = { ...entry, lines: [{ ...entry.lines[0]!, source: { line: { from: 30, to: 40 }, account: { from: 30, to: 34 }, amount: { from: 36, to: 40 } } }], source: { from: 20, to: 40 } };
    expect(sameContent(entry, moved)).toBe(true);
  });

  it("notices any other difference", () => {
    expect(sameContent(entry, { ...entry, date: "2026-01-03" })).toBe(false);
    expect(sameContent(entry, { ...entry, memo: "Rent" })).toBe(false);
    expect(sameContent(entry, { ...entry, memo: undefined })).toBe(false);
    expect(sameContent(entry, { ...entry, lines: [{ ...entry.lines[0]!, amount: 101 }] })).toBe(false);
    expect(sameContent(entry, { ...entry, lines: [...entry.lines, entry.lines[0]!] })).toBe(false);
    expect(sameContent([1, 2], [2, 1])).toBe(false);
    expect(sameContent([], {})).toBe(false);
    expect(sameContent(0, -0)).toBe(false);
    expect(sameContent(NaN, NaN)).toBe(true);
  });

  it("only ignores a source that is a position", () => {
    expect(sameContent({ source: "bank" }, { source: "card" })).toBe(false);
    expect(sameContent({ source: { from: 1, to: 2, note: "a" } }, { source: { from: 1, to: 2, note: "b" } })).toBe(false);
    expect(sameContent({ source: { from: 1, to: 2 } }, { source: undefined })).toBe(false);
  });

  it("ignores sources given as a list of positions, one for each year of a model", () => {
    const pretax = (at: number, second = 200) => ({ values: [100, second], sources: [{ from: at, to: at + 3 }, { from: at + 4, to: at + 7 }] });
    expect(sameContent(pretax(10), pretax(40))).toBe(true);
    expect(sameContent(pretax(10), pretax(40, 201))).toBe(false);
    expect(sameContent({ sources: [{ from: 1, to: 2 }, "b"] }, { sources: [{ from: 1, to: 2 }, "c"] })).toBe(false);
  });

  it("compares functions and other objects by identity", () => {
    const f = () => 1;
    expect(sameContent({ f }, { f })).toBe(true);
    expect(sameContent({ f }, { f: () => 1 })).toBe(false);
    expect(sameContent(new Map(), new Map())).toBe(false);
    expect(sameContent(new Date(0), new Date(0))).toBe(false);
  });

  it("keeps the earlier value only when the content matches", () => {
    const a = { x: [1, { source: { from: 0, to: 1 } }] };
    const b = { x: [1, { source: { from: 5, to: 6 } }] };
    expect(keep(a, b)).toBe(a);
    expect(keep(a, { x: [2] })).toEqual({ x: [2] });
    expect(keep(undefined, b)).toBe(b);
  });
});

describe("share", () => {
  const before = {
    chart: [{ id: "cash", name: "Cash" }],
    entries: [
      { id: "e1", amount: 1, source: { from: 0, to: 5 } },
      { id: "e2", amount: 2, source: { from: 6, to: 9 } },
    ],
    name: "Bakery",
  };

  it("keeps every unchanged part and takes the changed ones", () => {
    const after = {
      chart: [{ id: "cash", name: "Cash" }],
      entries: [
        { id: "e1", amount: 5, source: { from: 0, to: 5 } },
        { id: "e2", amount: 2, source: { from: 7, to: 10 } },
      ],
      name: "Bakery",
    };
    const shared = share(before, after);
    expect(shared).not.toBe(before);
    expect(shared.chart).toBe(before.chart);
    expect(shared.entries[0]).toEqual(after.entries[0]);
    expect(shared.entries[1]).toBe(before.entries[1]);
    expect(withoutSources(shared)).toBe(withoutSources(after));
  });

  it("follows the new value's keys and length", () => {
    const after = { chart: [{ id: "cash", name: "Cash" }], entries: [{ id: "e1", amount: 1 }, before.entries[1]!, { id: "e3", amount: 3 }], period: "2026" };
    const shared = share<object>(before, after);
    expect(Object.keys(shared)).toEqual(["chart", "entries", "period"]);
    expect(withoutSources(shared)).toBe(withoutSources(after));
    expect(share(before, before)).toBe(before);
    expect(share(undefined, after)).toBe(after);
  });
});

describe("forVisuals", () => {
  it("gives the visuals the same objects after a keystroke that changes nothing they draw", () => {
    const first = forVisuals(analyse(year, settings));
    for (const text of [`${year} `, `# A note\n${year}`, year.replace("Owner invests cash", "Owner invests cash ")]) {
      const next = forVisuals(analyse(text, settings));
      expect(next.book).toBe(first.book);
      expect(next.findings).toBe(first.findings);
      expect(next.resolved).toBe(first.resolved);
    }
    const changed = forVisuals(analyse(year.replace("Supplies         2,350", "Supplies         2,351"), settings));
    expect(changed.book).not.toBe(first.book);
  });

  // A run of random edits to the full-year book, as a reader might make them:
  // characters typed anywhere (amounts, names, dates, comments, new lines) and
  // stretches deleted. After each one, what the visuals get must match a
  // fresh reading of the text in everything but positions, and a drag in a
  // visual must write the same changes as one made on the fresh book.
  it("always matches a fresh reading of the text, through random edits of the year book", () => {
    const next = random(20261207);
    const typed = "0123456789,.  \n\nabcxyzACDJan#:/[]-";
    let text = year;
    const history: string[] = [];
    let kept = 0;
    let previous: ReturnType<typeof forVisuals> | undefined;
    for (let step = 0; step < 300; step++) {
      const at = Math.floor(next() * (text.length + 1));
      const roll = next();
      // Now and then an edit is undone, which brings back content seen before.
      if (roll < 0.15 && history.length) text = history.pop()!;
      else {
        history.push(text);
        if (roll < 0.65) text = text.slice(0, at) + typed[Math.floor(next() * typed.length)] + text.slice(at);
        else text = text.slice(0, at) + text.slice(Math.min(text.length, at + 1 + Math.floor(next() * 6)));
      }
      const analysis = analyse(text, settings);
      const visual = forVisuals(analysis);

      expect(withoutSources(visual.book)).toBe(withoutSources(analysis.book));
      // The findings are kept with the text's own positions, so they match a fresh reading exactly.
      expect(visual.findings).toEqual(analysis.findings.map(({ fixes: _f, ...f }) => f));
      expect(visual.resolved).toEqual(analysis.resolved);
      expect(bookChanges(text, analysis.book, visual.book, settings)).toEqual([]);
      if (analysis.book.entries.length) {
        const entry = Math.floor(next() * analysis.book.entries.length);
        if (analysis.book.entries[entry]!.lines.length) {
          expect(bookChanges(text, analysis.book, nudged(visual.book, entry), settings)).toEqual(
            bookChanges(text, analysis.book, nudged(analysis.book, entry), settings),
          );
        }
      }
      // Every part that reads the same as before is the object the visuals already have.
      if (previous) {
        if (sameContent(previous.book.chart, analysis.book.chart)) expect(visual.book.chart).toBe(previous.book.chart);
        analysis.book.entries.forEach((entry, i) => {
          const was = previous!.book.entries[i];
          if (was && sameContent(was, entry)) expect(visual.book.entries[i]).toBe(was);
        });
      }
      previous = visual;
      if (visual.book !== analysis.book) kept++;
    }
    // The run must exercise both cases: some edits kept the earlier book.
    expect(kept).toBeGreaterThan(10);
    // Each check of a drag reads the whole year book again, a few times.
  }, 120_000);
});

describe("what the visuals get, with the positions of the text as it now reads", () => {
  it("keep the same findings, with the positions of the text as it now reads, after an edit above them", () => {
    const first = forVisuals(analyse(QUARRY, settings));
    expect(first.findings.map((f) => f.code)).toContain("project-multiple-irr");
    const moved = analyse(`; A note above the project, long enough to move it well down the text\n${QUARRY}`, settings);
    const next = forVisuals(moved);
    expect(next.findings).toBe(first.findings);
    expect(next.findings.map((f) => f.target.source)).toEqual(moved.findings.map((f) => f.target.source));
  });

  it("keep a model the same object while its block reads the same, with the text's own positions", () => {
    const text = `${QUARRY}\n${MODEL}`;
    const reading = analyse(text, settings);
    const before = reading.models.map((m) => structuredClone(m));
    const first = forVisuals(reading);
    expect(first.models).toEqual(reading.models);
    const moved = analyse(`; A note\n${text}`, settings);
    const next = forVisuals(moved);
    expect(next.models).toBe(first.models);
    expect(next.models).toEqual(moved.models);
    // The kept models are the visuals' own: the earlier reading still has its positions.
    expect(reading.models).toEqual(before);
    // A change in one block gives that model anew and keeps the other.
    const edited = forVisuals(analyse(`; A note\n${text.replace("wacc 9%", "wacc 9.5%")}`, settings));
    expect(edited.models[0]).toBe(first.models[0]);
    expect(edited.models[1]).not.toBe(first.models[1]);
    // 9.5%, in millionths.
    expect(edited.models[1]!.data).toMatchObject({ wacc: 95_000 });
  });

  it("always match a fresh reading of the text, positions too, through random edits around two blocks", () => {
    const next = random(20261213);
    const typed = "0123456789,.%  \n\n#;abcxyz";
    const start = `book "Shop" period 2026-01-01..2026-12-31\n\nJan 2 Owner invests: Cash 5,000 / Common Stock 5,000\n\n${QUARRY}\n${MODEL}`;
    let text = start;
    let kept = 0;
    let previous: ReturnType<typeof forVisuals> | undefined;
    for (let step = 0; step < 300; step++) {
      // Every few edits the text goes back to the start, so the blocks are often whole and readable.
      if (step % 4 === 0) text = start;
      const at = Math.floor(next() * (text.length + 1));
      if (next() < 0.7) text = text.slice(0, at) + typed[Math.floor(next() * typed.length)] + text.slice(at);
      else text = text.slice(0, at) + text.slice(Math.min(text.length, at + 1 + Math.floor(next() * 4)));
      const analysis = analyse(text, settings);
      const visual = forVisuals(analysis);
      expect(visual.models).toEqual(analysis.models);
      expect(visual.findings).toEqual(analysis.findings.map(({ fixes: _f, ...f }) => f));
      if (previous) {
        analysis.models.forEach((model, i) => {
          const was = previous!.models[i];
          if (was && sameContent(was, model)) {
            expect(visual.models[i]).toBe(was);
            kept++;
          }
        });
      }
      previous = visual;
    }
    expect(kept).toBeGreaterThan(50);
  });
});
