import { Text } from "@codemirror/state";
import { applyChanges, defaultSettings, importHledger, parse, setSetting } from "@entrypad/core";
import { describe, expect, it } from "vitest";
import { newEntryChanges } from "./keyBar.js";
import { importChanges } from "./paste.js";

// An import or the key bar's New puts text above entries whose dates have no year: those keep their years.
const today = new Date(2026, 11, 17);
const settings = defaultSettings();
const book = "Dec 1, 2025 A\n  Cash 1\n      Service Revenue 1\n\nDec 15 B\n  Cash 1\n      Service Revenue 1\n";
const doc = (text: string) => Text.of(text.split("\n"));
const dates = (text: string) => parse(text, settings, { today }).book.entries.map((e) => [e.memo, e.date]);

describe("inserting text keeps the years of the entries below it", () => {
  it("an hledger import from 2024 between two 2025 entries leaves the second in 2025", () => {
    const imported = importHledger("2024-03-01 Imported\n    assets:cash  $5\n    income:sales\n", settings, { today });
    const at = book.indexOf("Dec 15");
    const { changes, start } = importChanges(doc(book), at, at, imported, settings);
    const out = applyChanges(book, changes);
    expect(out.slice(start, start + imported.text.length)).toBe(imported.text);
    expect(out).toContain("\nDec 15, 2025 B\n");
    expect(dates(out)).toEqual([
      ["A", "2025-12-01"],
      ["Imported", "2024-03-01"],
      ["B", "2025-12-15"],
    ]);
  });

  it("the key bar's New, dated today, after the entry the cursor is in leaves the entry below in its year", () => {
    const today2026 = setSetting(settings, "entryForm.newEntryDate", "today");
    const read = parse(book, today2026, { today }).book;
    const { changes, cursor } = newEntryChanges(doc(book), book.indexOf("Cash 1"), read, today2026);
    const out = applyChanges(book, changes);
    const year = new Date().getFullYear();
    // The new date line, with the cursor after it, ready for the memo.
    expect(out.slice(0, cursor)).toMatch(/\n\n[A-Z][a-z]{2} \d{1,2}, \d{4} $/);
    const shown = dates(out);
    expect(shown[0]).toEqual(["A", "2025-12-01"]);
    expect(shown[2]).toEqual(["B", "2025-12-15"]);
    expect(out).toContain(year === 2025 ? "\nDec 15 B\n" : "\nDec 15, 2025 B\n");
  });
});
