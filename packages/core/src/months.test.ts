import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { entryMonths, monthOfEntry } from "./months.js";
import { parse } from "./parse/parse.js";
import type { Entry } from "./types.js";

const entry = (id: string, date?: string): Entry => ({ id, ...(date && { date }), lines: [] });
const ids = (entries: Entry[]) => entries.map((e) => e.id);

describe("entryMonths", () => {
  it("returns nothing for a book with no entries", () => {
    expect(entryMonths([])).toEqual([]);
  });

  it("puts a book within one month in a single group, in book order", () => {
    const months = entryMonths([entry("a", "2026-01-09"), entry("b", "2026-01-03"), entry("c", "2026-01-31")]);
    expect(months.map((m) => m.key)).toEqual(["2026-01"]);
    expect(ids(months[0]!.entries)).toEqual(["a", "b", "c"]);
  });

  it("orders months by date, not by where they first appear", () => {
    const months = entryMonths([entry("mar", "2026-03-01"), entry("jan", "2026-01-15"), entry("feb", "2026-02-02"), entry("jan2", "2026-01-20")]);
    expect(months.map((m) => m.key)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(ids(months[0]!.entries)).toEqual(["jan", "jan2"]);
  });

  it("keeps the same month of different years apart", () => {
    const months = entryMonths([entry("a", "2025-12-31"), entry("b", "2026-01-01"), entry("c", "2026-12-01")]);
    expect(months.map((m) => m.key)).toEqual(["2025-12", "2026-01", "2026-12"]);
  });

  it("puts an undated entry with the dated entry above it", () => {
    const months = entryMonths([entry("jan", "2026-01-31"), entry("typing"), entry("feb", "2026-02-01")]);
    expect(ids(months[0]!.entries)).toEqual(["jan", "typing"]);
    expect(ids(months[1]!.entries)).toEqual(["feb"]);
  });

  it("puts undated entries at the top with the first dated entry", () => {
    const months = entryMonths([entry("x"), entry("y"), entry("mar", "2026-03-05"), entry("apr", "2026-04-05")]);
    expect(months.map((m) => m.key)).toEqual(["2026-03", "2026-04"]);
    expect(ids(months[0]!.entries)).toEqual(["x", "y", "mar"]);
  });

  it("has no months when no entry has a date", () => {
    expect(entryMonths([entry("x"), entry("y")])).toEqual([]);
  });

  it("splits the full-year sample book into its twelve months, losing no entry", () => {
    const text = readFileSync(new URL("../../../examples/sunrise-bakery-2026.entrypad", import.meta.url), "utf8");
    const { book } = parse(text);
    const months = entryMonths(book.entries);
    expect(months.map((m) => m.key)).toEqual(Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`));
    expect(months.reduce((n, m) => n + m.entries.length, 0)).toBe(book.entries.length);
    for (const m of months) for (const e of m.entries) expect(e.date?.slice(0, 7), e.id).toBe(m.key);
  });
});

describe("monthOfEntry", () => {
  const entries = [entry("x"), entry("jan", "2026-01-31"), entry("typing"), entry("feb", "2026-02-01")];

  it("gives the month an entry is grouped under", () => {
    expect(monthOfEntry(entries, "feb")).toBe("2026-02");
    expect(monthOfEntry(entries, "typing")).toBe("2026-01");
    expect(monthOfEntry(entries, "x")).toBe("2026-01");
  });

  it("gives nothing for an entry that isn't there", () => {
    expect(monthOfEntry(entries, "nope")).toBeUndefined();
  });
});
