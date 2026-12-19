import { editEntry, parse, resolveSettings } from "@entrypad/core";
import { describe, expect, it } from "vitest";
import {
  blankDraft,
  chartWith,
  dateAbove,
  dateText,
  decimalCommaHint,
  draftFromEntry,
  draftToEntry,
  inferredAmount,
  lineProblems,
  newEntryDate,
  orderedAccounts,
  readAmount,
  readDateText,
  recentAccounts,
  searchAccounts,
  totals,
} from "./entryDraft.js";
import type { Draft } from "./entryDraft.js";

const settings = resolveSettings().settings;
const text = `book "Shop" period 2026-01-01..2026-01-31

Jan 2 Rent
  Rent Expense 1,800
      Cash 1,800

Jan 5 Bill a client
  A/R 1,250
      Service Revenue
`;
const book = parse(text, settings).book;

const draft = (lines: [string, string, "dr" | "cr"][], extra: Partial<Draft> = {}): Draft => ({
  ...blankDraft("2026-01-07"),
  lines: lines.map(([account, amount, side], key) => ({ key, account, amount, side })),
  ...extra,
});

describe("the entry form's draft", () => {
  it("copies an entry, keeping a blank amount blank and names as the chart writes them", () => {
    const d = draftFromEntry(book.entries[1]!, book.chart);
    expect(d.date).toBe("2026-01-05");
    expect(d.dateText).toBe("1/5/2026");
    expect(d.lines.map((l) => [l.account, l.amount, l.side])).toEqual([
      ["Accounts Receivable", "1,250", "dr"],
      ["Service Revenue", "", "cr"],
    ]);
  });

  it("writes back an entry core reads the same way as the text", () => {
    const entry = draftToEntry(draft([["a/r", "$1,200", "dr"], ["Service Revenue", "1.2k", "cr"]], { memo: "  Bill  ", tags: ["operating"] }), "new", book.chart, settings, book);
    expect(entry).toEqual({
      id: "new",
      date: "2026-01-07",
      memo: "Bill",
      tags: ["operating"],
      lines: [
        { account: "accounts-receivable", side: "dr", amount: 120_000 },
        { account: "service-revenue", side: "cr", amount: 120_000 },
      ],
    });
  });

  it("keeps an unknown account as typed, so the text squiggles it", () => {
    const entry = draftToEntry(draft([["Delivery  Van", "500", "dr"], ["Cash", "", "cr"]]), "new", book.chart, settings, book);
    expect(entry.lines.map((l) => l.account)).toEqual(["Delivery Van", "cash"]);
    expect(entry.lines[1]).toEqual({ account: "cash", side: "cr", amount: 0, blank: true });
  });

  it("reads a negative amount the way parsing.negativeAmounts says", () => {
    const d = draft([["Cash", "-500", "dr"], ["Sales Revenue", "500", "cr"]]);
    expect(draftToEntry(d, "x", book.chart, settings, book).lines[0]).toMatchObject({ side: "dr", amount: 50_000 });
    const other = resolveSettings({ parsing: { negativeAmounts: "other-side" } }).settings;
    expect(draftToEntry(d, "x", book.chart, other, book).lines[0]).toMatchObject({ side: "cr", amount: 50_000 });
  });

  it("reads typed dates month first, with the year from the period", () => {
    expect(readDateText("1/3", book, settings)).toBe("2026-01-03");
    expect(readDateText("Jan 9", book, settings)).toBe("2026-01-09");
    expect(readDateText("2/30", book, settings)).toBeUndefined();
    expect(readDateText("soon", book, settings)).toBeUndefined();
    const dayFirst = resolveSettings({ parsing: { dateOrder: "day-first" } }).settings;
    expect(readDateText("3/1", book, dayFirst)).toBe("2026-01-03");
    const textDates = resolveSettings({ entryForm: { datePicker: "text" } }).settings;
    expect(draftToEntry(draft([], { dateText: "1/4" }), "x", book.chart, textDates, book).date).toBe("2026-01-04");
    expect(dateText("2026-01-04")).toBe("1/4/2026");
  });

  it("gives a typed date without a year the year the text would: following the entry above, rolling into the next year", () => {
    const late = parse("Dec 30, 2025 Rent\n  Rent Expense 100\n      Cash 100\n\nJan 3 Sale\n  Cash 50\n      Sales Revenue 50\n", settings).book;
    expect(late.entries.map((e) => e.date)).toEqual(["2025-12-30", "2026-01-03"]);
    // A new entry follows the book's last dated entry, January 3, 2026, as it would at the end of the text.
    expect(readDateText("1/4", late, settings)).toBe("2026-01-04");
    expect(readDateText("1/2", late, settings)).toBe("2027-01-02");
    expect(readDateText("12/31", late, settings)).toBe("2026-12-31");
    expect(readDateText("1/2/27", late, settings)).toBe("2027-01-02");
    // An entry in the book follows the one above it.
    expect(readDateText("Jan 1", late, settings, dateAbove(late, late.entries[1]!.id))).toBe("2026-01-01");
    expect(readDateText("Dec 31", late, settings, dateAbove(late, late.entries[1]!.id))).toBe("2025-12-31");
    expect(dateAbove(late, late.entries[0]!.id)).toBeUndefined();
    // A period of two years bounds it, as it bounds the text.
    const two = parse('book "B" period 2025-01-01..2026-12-31\n\nDec 30 Rent\n  Rent Expense 100\n      Cash 100\n', settings).book;
    expect(two.entries[0]!.date).toBe("2025-12-30");
    expect(readDateText("1/3", two, settings)).toBe("2026-01-03");
    const textDates = resolveSettings({ entryForm: { datePicker: "text" } }).settings;
    const text = "Dec 30, 2025 Rent\n  Rent Expense 100\n      Cash 100\n\nJan 3 Sale\n  Cash 50\n      Sales Revenue 50\n";
    const typed = draftToEntry(draft([["Cash", "50", "dr"], ["Sales Revenue", "", "cr"]], { dateText: "Jan 4" }), "new", late.chart, textDates, late);
    expect(typed.date).toBe("2026-01-04");
    // Written into the text in date order, it reads back as the date the form showed.
    const out = editEntry(text, "new", typed, textDates, { position: "date-order" });
    expect(parse(out, textDates).book.entries.map((e) => e.date)).toEqual(["2025-12-30", "2026-01-03", "2026-01-04"]);
  });

  it("starts a new entry on the last entry's date, today or the period's start", () => {
    expect(newEntryDate(book, "last-entry")).toBe("2026-01-05");
    expect(newEntryDate(book, "period-start")).toBe("2026-01-01");
    expect(newEntryDate(book, "today")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(newEntryDate(parse("").book, "last-entry")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("reads amounts with core, and flags what it can't read", () => {
    expect(readAmount("10k", settings)).toEqual({ cents: 1_000_000, negative: false });
    expect(readAmount("", settings)).toEqual({ blank: true });
    expect(readAmount("1,5", settings)).toEqual({ problem: '"1,5" has misplaced commas' });
    expect(decimalCommaHint("1,5")).toBe("Amounts use a period for cents. Did you mean 1.5?");
    expect(decimalCommaHint("1,500")).toBeUndefined();
    const problems = lineProblems(draft([["", "12..5", "dr"], ["Cash", "5", "cr"]]), settings);
    expect([...problems.keys()]).toEqual([0]);
    expect(problems.get(0)!.account).toContain("Choose an account");
    expect(problems.get(0)!.amount).toContain("isn't a number");
  });

  it("shows the amount core fills in for the one blank line", () => {
    const entry = draftToEntry(draft([["Cash", "1,250.50", "dr"], ["Sales Revenue", "", "cr"]]), "x", book.chart, settings, book);
    expect(inferredAmount(entry, book.chart, settings)).toBe(125_050);
    const two = draftToEntry(draft([["Cash", "", "dr"], ["Sales Revenue", "", "cr"]]), "x", book.chart, settings, book);
    expect(inferredAmount(two, book.chart, settings)).toBeUndefined();
    expect(totals(entry)).toEqual({ debits: 125_050, credits: 0 });
  });

  it("orders the account list by recent use, the chart or name", () => {
    const recent = recentAccounts(book);
    expect(recent.slice(0, 2)).toEqual(["accounts-receivable", "service-revenue"]);
    expect(orderedAccounts(book.chart, "recent", recent).slice(0, 4).map((a) => a.id)).toEqual(["accounts-receivable", "service-revenue", "rent-expense", "cash"]);
    expect(orderedAccounts(book.chart, "chart", recent)[0]).toBe(book.chart[0]);
    const byName = orderedAccounts(book.chart, "name", recent).map((a) => a.name);
    expect(byName).toEqual([...byName].sort((a, b) => a.localeCompare(b, "en-US")));
  });

  it("searches by exact name or alias first, then by part of a name, then near misses", () => {
    const ordered = orderedAccounts(book.chart, "chart", []);
    const ar = searchAccounts("A/R", ordered, book.chart, settings);
    expect(ar.exact?.id).toBe("accounts-receivable");
    expect(ar.matches[0]!.id).toBe("accounts-receivable");
    const supplies = searchAccounts("suppl", ordered, book.chart, settings).matches.map((a) => a.id);
    expect(supplies).toContain("supplies");
    expect(supplies).toContain("supplies-expense");
    expect(searchAccounts("Cahs", ordered, book.chart, settings).matches[0]!.id).toBe("cash");
  });

  it("knows the accounts added from the picker before they are written", () => {
    const chart = chartWith(book.chart, [{ name: "Delivery Van", type: "asset" }]);
    expect(chart.at(-1)).toMatchObject({ name: "Delivery Van", type: "asset", normal: "debit" });
    expect(chartWith(book.chart, [{ name: "cash", type: "asset" }])).toHaveLength(book.chart.length);
  });
});
