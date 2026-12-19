import { describe, expect, it } from "vitest";
import { defaultSettings, setSetting } from "../settings.js";
import { readBookLine } from "./bookLine.js";
import { parse } from "./parse.js";

const today = new Date(2026, 5, 1);

/**
 * The expression the book line was read with until December 2026, with the name
 * taking doubled quotes as it has since. It backtracks quadratically; the tests
 * compare against it on short lines only.
 */
const OLD_BOOK_LINE = /^book[ \t]+"((?:[^"]|"")*)"(?:[ \t]+period[ \t]+(.+?)[ \t]*\.\.[ \t]*(.+?))?[ \t]*$/i;

const old = (text: string) => {
  const m = OLD_BOOK_LINE.exec(text);
  return m ? { name: m[1]!.replace(/""/g, '"'), start: m[2], end: m[3] } : undefined;
};
const now = (text: string) => {
  const m = readBookLine(text);
  return m ? { name: m.name, start: m.start, end: m.end } : undefined;
};

/** A seeded generator, so a failure can be reproduced. */
function random(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}

describe("readBookLine", () => {
  it("reads the usual forms", () => {
    expect(readBookLine('book "Sunrise Bakery" period 2026-01-01..2026-01-31')).toEqual({ name: "Sunrise Bakery", start: "2026-01-01", end: "2026-01-31" });
    expect(readBookLine('Book "B"\tPERIOD  Jan 1, 2026 .. Jan 31, 2026  ')).toEqual({ name: "B", start: "Jan 1, 2026", end: "Jan 31, 2026" });
    expect(readBookLine('book "B"')).toEqual({ name: "B" });
    expect(readBookLine('book "B" period 2026-01-01')).toBeUndefined();
    expect(readBookLine('book B period 2026-01-01..2026-01-31')).toBeUndefined();
  });

  it("reads two double quotes in the name as one, as every quoted name does", () => {
    expect(readBookLine('book "Joe ""Big"" Books" period 2026-01-01..2026-12-31')).toEqual({ name: 'Joe "Big" Books', start: "2026-01-01", end: "2026-12-31" });
    expect(readBookLine('book """Quoted"""')).toEqual({ name: '"Quoted"' });
    expect(readBookLine('book "a"b"')).toBeUndefined();
  });

  it("gives exactly what the old expression gave, on awkward lines", () => {
    const lines = [
      'book "x" period a..b',
      'book "x" period ..b',
      'book "x" period  ..b',
      'book "x" period \t..b',
      'book "x" period a..',
      'book "x" period a...',
      'book "x" period a.. ',
      'book "x" period a..  \t',
      'book "x" period a .. b ..c',
      'book "x" period ....',
      'book "x" period .....',
      'book "x" period   ...',
      'book "x" period a\u2028..b',
      'book "x" period a..b\u2028',
      'book "x\u2028" period a..b',
      'book "x" period a..b\r',
      'book "x" periods a..b',
      'book "x"period a..b',
      'book "x" period',
      'book "x" period   ',
      'book "x"  \t ',
      'book "x" y',
      'book ""',
      'book "a"b"',
      'book "a""b"',
      'book """" period a..b',
      'book "a""" x',
      'book\t"x"\tperiod\ta\t..\tb\t',
      'BOOK "x" Period a..b',
      'bookx "x"',
      "",
    ];
    for (const line of lines) expect(now(line), JSON.stringify(line)).toEqual(old(line));
  });

  it("gives exactly what the old expression gave, on 50,000 generated lines", () => {
    const next = random(20261207);
    const pieces = ["book", "Book", "BOOK", " ", " ", "\t", '"', '"x"', '""',"period", "PERIOD", ".", "..", "...", "a", "1", "2026-01-01", "-", "\u2028", "\r", ","];
    const pick = () => pieces[Math.floor(next() * pieces.length)]!;
    for (let n = 0; n < 50_000; n++) {
      // Half the lines start like a real book line, so most of them reach the period.
      let line = next() < 0.5 ? `book "N"${next() < 0.8 ? " period " : ""}` : "";
      const length = Math.floor(next() * 10);
      for (let i = 0; i < length; i++) line += pick();
      expect(now(line), JSON.stringify(line)).toEqual(old(line));
    }
  });
});

describe("reading time", () => {
  /**
   * Milliseconds to parse the text: the quickest of up to three runs,
   * stopping at the first under the 250 ms bound, so one run slowed by a busy
   * machine doesn't fail the test. The bound is generous: a quadratic reader
   * takes over a second on these lines every time.
   */
  const time = (text: string, settings = defaultSettings()) => {
    let best = Infinity;
    for (let run = 0; run < 3 && best >= 250; run++) {
      const t = performance.now();
      parse(text, settings, { today });
      best = Math.min(best, performance.now() - t);
    }
    return best;
  };
  const spaces = " ".repeat(40_000);

  it("reads a long book line in linear time", () => {
    expect(time(`book "x" period a${spaces}b\n`)).toBeLessThan(250);
  });

  it("reads a long book line with spaces after the period's dots in linear time", () => {
    expect(time(`book "x" period a..b${spaces}c\n`)).toBeLessThan(250);
  });

  it("reads every other long line in linear time", () => {
    const shapes: Record<string, string> = {
      "book name": `book "x"${spaces}y\n`,
      "book period without dots": `book "x" period ${"a ".repeat(20_000)}\n`,
      "book period of dots": `book "x" period ${".".repeat(40_000)}\n`,
      "unclosed book name": `book "${spaces}\n`,
      "book name of quotes": `book ${'"'.repeat(40_001)}\n`,
      account: `account "A"${spaces}asset${spaces}x\n`,
      "account name unclosed": `account "${spaces}\n`,
      asset: `asset "Oven" account Equipment cost 1${spaces}x\n`,
      open: `open Cash${spaces}x\n`,
      "open amounts": `open ${"1 ".repeat(20_000)}\n`,
      show: `show t-accounts:${", ".repeat(20_000)}x\n`,
      set: `set parsing.tabWidth${spaces}4\n`,
      header: `Jan 5 Rent${spaces}/${spaces}x\n`,
      "one-line form": `Jan 5 Memo: Cash 1,${spaces}/ x\n`,
      "one-line commas": `Jan 5 Memo: ${"Cash 1, ".repeat(10_000)}/ Revenue\n`,
      "one-line colons": `Jan 5 ${": ".repeat(20_000)}/ x\n`,
      tags: `Jan 5 Memo ${"[".repeat(20_000)}${"]".repeat(20_000)}\n`,
      "tag groups": `Jan 5 Memo ${"[x] ".repeat(10_000)}\n`,
      date: `Jan${spaces}5 Rent\n`,
      posting: `Jan 5 Rent\n  Cash${spaces}x\n`,
      "posting amounts": `Jan 5 Rent\n  ${"1,".repeat(20_000)}x\n`,
      "posting quotes": `Jan 5 Rent\n  ${'"'.repeat(40_000)}\n`,
      "slashes and spaces": `Jan 5 ${"/ ".repeat(20_000)}\n`,
    };
    for (const [shape, text] of Object.entries(shapes)) expect(time(text), shape).toBeLessThan(250);
    const comments = setSetting(defaultSettings(), "parsing.endOfLineComments", true);
    expect(time(`Jan 5 Rent\n  "Cash${spaces}# x\n`, comments), "end-of-line comment").toBeLessThan(250);
  });
});
