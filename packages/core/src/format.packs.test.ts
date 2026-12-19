import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// Test-only imports: core never depends on the packs.
import { financePack } from "../../pack-finance/src/index.ts";
import { intermediatePack } from "../../pack-intermediate/src/index.ts";
import { managerialPack } from "../../pack-managerial/src/index.ts";
import { format } from "./format.js";
import { unregisterPack } from "./packs.js";
import { parse } from "./parse/parse.js";
import { registerPack } from "./register.js";

const packs = [financePack, intermediatePack, managerialPack];
beforeAll(() => packs.forEach(registerPack));
afterAll(() => packs.forEach((p) => unregisterPack(p.id)));

const today = new Date(2026, 5, 1);
const dir = new URL("../../../examples/", import.meta.url);
const books = readdirSync(dir).filter((f) => f.endsWith(".entrypad"));

/** A value with every place in the text (an object of just `from` and `to`) left out, so values read from two texts compare. */
function placeless(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(placeless);
  if (value === null || typeof value !== "object") return value;
  const keys = Object.keys(value);
  if (keys.length === 2 && keys.includes("from") && keys.includes("to")) return "place";
  return Object.fromEntries(keys.filter((k) => k !== "source" && k !== "sources").map((k) => [k, placeless((value as Record<string, unknown>)[k])]));
}

const read = (text: string) => parse(text, undefined, { today });

describe("format with the text the book was read from", () => {
  it("has sample books with pack lines and blocks to try", () => {
    const withPacks = books.filter((f) => {
      const r = read(readFileSync(new URL(f, dir), "utf8"));
      return r.models.length > 0 || Object.keys(r.book.directives ?? {}).length > 0;
    });
    expect(withPacks.length).toBeGreaterThan(10);
  });

  it.each(books)("keeps every pack line and block of %s, and reads back as the same book", (file) => {
    const text = readFileSync(new URL(file, dir), "utf8");
    const r = read(text);
    const out = format(r.book, { settings: r.resolved, shows: r.shows, source: text });
    const back = read(out);
    expect(placeless(back.book.directives ?? {})).toEqual(placeless(r.book.directives ?? {}));
    expect(placeless(back.models)).toEqual(placeless(r.models));
    expect(placeless(back.book.entries)).toEqual(placeless(r.book.entries));
    expect(back.diagnostics.map((d) => d.code).sort()).toEqual(r.diagnostics.map((d) => d.code).sort());
    // Formatting the result again changes nothing.
    expect(format(back.book, { settings: back.resolved, shows: back.shows, source: out })).toBe(out);
  });

  it("puts each pack line or block in front of the entry that followed it", () => {
    const text = [
      'book "B" period 2026-01-01..2026-12-31',
      'loan "Van loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03',
      "",
      "Jan 3 Borrow",
      "  Cash 6,000",
      "      Notes Payable 6,000",
      "",
      'project "Oven" rate 9%',
      "  # The purchase",
      "  2026 (8,000)",
      "  2027 5,000",
      "",
      "Jan 9 Rent: Rent Expense 1,200 / Cash 1,200",
      "",
    ].join("\n");
    const r = read(text);
    const out = format(r.book, { settings: r.resolved, source: text });
    const at = (s: string) => out.indexOf(s);
    expect(at('book "B"')).toBe(0);
    expect(at('\n\nloan "Van loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03\n\nJan 3')).toBeGreaterThan(0);
    expect(at('\n\nproject "Oven" rate 9%\n  # The purchase\n  2026 (8,000)\n  2027 5,000\n\nJan 9')).toBeGreaterThan(at("Jan 3"));
    // Without the text, the book's loan and project can't be written, so they are left out.
    expect(format(r.book, { settings: r.resolved })).not.toContain("loan");
  });
});
