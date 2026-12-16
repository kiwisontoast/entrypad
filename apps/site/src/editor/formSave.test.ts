// Edge cases of saving through the form: blank opening balances, typed dates, decimal commas, minus signs and unchanged entries.
import { applyChanges, defaultSettings, entryChanges, OPENING_ENTRY_ID, parse, parseAmount } from "@entrypad/core";
import { describe, expect, it } from "vitest";
import { decimalCommaHint, draftFromEntry, draftToEntry, inferredAmount, readAmount, readDateText, resolveAccounts } from "./entryDraft.js";

const settings = defaultSettings();
const today = new Date(2026, 5, 1);

/** What the form's save does, without the dialog: draft to entry, then core's entryChanges. */
function save(text: string, entryId: string, edit: (d: ReturnType<typeof draftFromEntry>) => void, s = settings) {
  const { book, resolved } = parse(text, s, { today });
  const existing = book.entries.find((e) => e.id === entryId)!;
  const draft = draftFromEntry(existing, book.chart);
  edit(draft);
  const written = draftToEntry(draft, entryId, book.chart, resolved, book);
  return applyChanges(text, entryChanges(text, entryId, resolveAccounts(written, book.chart, resolved), s, { today, position: "date-order" }));
}

describe("the entry form's save path", () => {
  it("writes an opening balance left blank as the amount the form showed", () => {
    const text = `open Cash 5,000\nopen Equipment 3,000\nopen Common Stock 8,000\n\nJan 2 Rent\n  Rent Expense 100\n      Cash 100\n`;
    const { book, resolved } = parse(text, settings, { today });
    const opening = book.entries.find((e) => e.id === OPENING_ENTRY_ID)!;
    const draft = draftFromEntry(opening, book.chart);
    draft.lines[0]!.amount = ""; // the person clears Cash, expecting it to balance
    const entry = draftToEntry(draft, OPENING_ENTRY_ID, book.chart, resolved, book);
    const shown = inferredAmount(entry, book.chart, resolved);
    expect(shown).toBe(500_000); // the placeholder says 5,000.00
    const out = applyChanges(text, entryChanges(text, OPENING_ENTRY_ID, entry, settings, { today }));
    const cash = parse(out, settings, { today }).book.entries.find((e) => e.id === OPENING_ENTRY_ID)!.lines.find((l) => l.account === "cash")!;
    expect(cash.amount).toBe(shown);
  });

  it("gives a typed date without a year the year a reader of the text would, not today's", () => {
    // No period: the text reads 1/8 as 2025, from the entry above.
    const text = `1/3/2025 Rent\n  Rent Expense 100\n      Cash 100\n`;
    const { book, resolved } = parse(text, settings, { today });
    const typedInText = parse(`${text}\n1/8 Supplies\n  Supplies 5\n      Cash 5\n`, settings, { today }).book.entries[1]!.date;
    expect(typedInText).toBe("2025-01-08");
    expect(readDateText("1/8", book, resolved)).toBe(typedInText);
  });

  it("hints at a decimal comma on the amounts it covers, with a sensible suggestion", () => {
    // 1,5 must not silently read as 15: either it is refused, or the hint is shown.
    const r = parseAmount("1,5", settings);
    expect(r.ok ? decimalCommaHint("1,5") : "refused").toBeTruthy();
    // A European thousands point and decimal comma: the suggestion should not be 1.234.56.
    expect(decimalCommaHint("1.234,56")).not.toContain("1.234.56");
  });

  it("keeps the minus of a negative amount, which the text would flag", () => {
    // Under the default parsing.negativeAmounts (same-side), the text keeps -500 and flags it.
    const read = readAmount("-500", settings);
    expect("cents" in read && read.negative).toBe(true);
  });

  it("leaves an entry's text as written when it is saved unchanged", () => {
    const text = `Jan 2  Rent\n  dr Rent Expense  $1.8k\n  # cheque 1041\n  cr Cash\n`;
    expect(save(text, "e1", () => {})).toBe(text);
  });

  it("leaves the other entries' dates alone when one entry's year changes in the form", () => {
    // A book without a period: entries below take their year from the nearest dated entry above.
    const text = `1/3/2025 Opening sale\n  Cash 100\n      Service Revenue 100\n\n1/5 Supplies\n  Supplies 20\n      Cash 20\n\n1/9 Rent\n  Rent Expense 50\n      Cash 50\n`;
    const before = parse(text, settings, { today }).book.entries.map((e) => e.date);
    expect(before).toEqual(["2025-01-03", "2025-01-05", "2025-01-09"]);
    // The person corrects the first entry's year with the date picker.
    const out = save(text, "e1", (d) => (d.date = "2026-01-03"));
    const after = parse(out, settings, { today }).book.entries.map((e) => e.date);
    expect(after).toEqual(["2026-01-03", "2025-01-05", "2025-01-09"]);
  });
});
