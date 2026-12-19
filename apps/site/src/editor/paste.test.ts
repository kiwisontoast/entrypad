import { describe, expect, it } from "vitest";
import { importedMessage } from "./paste.js";
import type { RowImport } from "@entrypad/core";

/** A row import's result, as much of it as the message reads. */
const rows = (count: number) => ({ book: { entries: Array.from({ length: count }) }, diagnostics: [], rows: [["Date"], ...Array.from({ length: 3 }, () => ["x"])], headerRow: 0 }) as unknown as RowImport;

describe("the note after an import", () => {
  it("says to press the undo key on the desktop", () => {
    expect(importedMessage({ kind: "rows" }, rows(2))).toMatch(/^Converted 3 rows into 2 entries\. Press (Ctrl|Command)\+Z to undo\.$/);
  });

  it("points to the Undo button on a touch layout, which has no undo key", () => {
    expect(importedMessage({ kind: "rows", name: "january.csv" }, rows(2), true)).toBe("Converted 3 rows from january.csv into 2 entries. Tap Undo to take it out again.");
  });
});
