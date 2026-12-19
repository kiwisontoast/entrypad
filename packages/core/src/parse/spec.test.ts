import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cashFlow, cashSections } from "../cashflow.js";
import { effectiveGroup } from "../groups.js";
import { defaultSettings, setSetting } from "../settings.js";
import type { Line } from "../types.js";
import { parse } from "./parse.js";
import type { ParseResult } from "./parse.js";

const doc = readFileSync(new URL("../../../../docs/shorthand.md", import.meta.url), "utf8");
const allBlocks = [...doc.matchAll(/^```(\w*)\r?\n([\s\S]*?)^```/gm)].map((m) => ({ lang: m[1]!, text: m[2]! }));
/** Spreadsheet paste examples (a `csv` or `tsv` block and the shorthand after it) are checked in rows.test.ts. */
const isRows = (b?: { lang: string }) => b?.lang === "csv" || b?.lang === "tsv";
const blocks = allBlocks.filter((b, i) => !isRows(b) && !isRows(allBlocks[i - 1]));
const today = new Date(2026, 5, 1);
const summary = (lines: Line[]) => lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`);

/**
 * Every code block in the spec, in order. A block is either checked against
 * what the parser makes of it, or skipped with the reason it isn't shorthand.
 */
const expectations: (((r: ParseResult) => void) | { skip: string })[] = [
  // A complete example
  (r) => {
    expect(r.book.name).toBe("Sunrise Bakery");
    expect(r.book.period).toEqual({ start: "2026-01-01", end: "2026-01-31" });
    expect(r.book.entries.map((e) => [e.date, e.memo, e.tags])).toEqual([
      ["2026-01-01", "Owner invests cash", undefined],
      ["2026-01-03", "Buy oven, half cash, half note", ["investing"]],
      ["2026-01-09", "Pay January rent", undefined],
      ["2026-01-15", "Bill a catering client", undefined],
      ["2026-01-31", "Record depreciation", ["adjusting"]],
    ]);
    expect(r.book.entries.map((e) => summary(e.lines))).toEqual([
      ["dr cash 10000", "cr common-stock 10000"],
      ["dr equipment 8000", "cr cash 4000", "cr notes-payable 4000"],
      ["dr rent-expense 1200", "cr cash 1200"],
      ["dr accounts-receivable 3000", "cr service-revenue 3000"],
      ["dr depreciation-expense 200", "cr accumulated-depreciation-equipment 200"],
    ]);
    expect(r.book.entries[3]!.lines[1]).toMatchObject({ blank: true, inferred: true });
    expect(r.shows.map((s) => [s.visual, s.options])).toEqual([
      ["t-accounts", ["Cash", "Equipment", "Notes Payable"]],
      ["equation", []],
    ]);
  },
  { skip: "header line template" },
  // Memos in double quotes
  (r) => {
    expect(r.book.entries.map((e) => [e.memo, e.tags, summary(e.lines)])).toEqual([
      ["Rent [March]", ["operating"], []],
      ["Transfer: checking / savings", undefined, ["dr Savings 500", "cr cash 500"]],
    ]);
    expect(r.diagnostics.filter((d) => d.code === "unknown-tag" || d.code === "unreadable-line")).toEqual([]);
  },
  { skip: "posting line template" },
  // dr and cr override indentation
  (r) => expect(summary(r.book.entries[0]!.lines)).toEqual(["dr equipment 8000", "cr cash 4000", "cr notes-payable 4000"]),
  // The one-line form
  (r) => {
    expect(r.book.entries.map((e) => [e.memo, e.tags, summary(e.lines)])).toEqual([
      ["Owner invests", undefined, ["dr cash 10000", "cr common-stock 10000"]],
      ["Buy oven", ["investing"], ["dr equipment 8000", "cr cash 4000", "cr notes-payable 4000"]],
    ]);
  },
  // book
  (r) => expect([r.book.name, r.book.period]).toEqual(["Sunrise Bakery", { start: "2026-01-01", end: "2026-01-31" }]),
  // open
  (r) => {
    expect(summary(r.book.entries[0]!.lines)).toEqual([
      "dr cash 5000",
      "cr accumulated-depreciation-equipment 1200",
      "cr cash 300",
      "cr common-stock 3500",
    ]);
    expect(r.book.entries[0]!.lines[3]).toMatchObject({ blank: true, inferred: true });
  },
  // account
  (r) =>
    expect(r.book.chart.slice(-3)).toEqual([
      { id: "delivery-vans", name: "Delivery Vans", type: "asset", normal: "debit" },
      { id: "accumulated-depreciation-vans", name: "Accumulated Depreciation, Vans", type: "asset", normal: "credit", contraOf: "delivery-vans" },
      { id: "catering-revenue", name: "Catering Revenue", type: "revenue", normal: "credit", aliases: ["Catering"] },
    ]),
  // asset
  (r) =>
    expect(r.book.assets?.map(({ source: _source, ...a }) => a)).toEqual([
      { id: "ovens", name: "Ovens", account: "equipment", cost: 1_200_000, salvage: 0, life: 60, method: "straight-line", from: "2026-01-03" },
      { id: "delivery-van", name: "Delivery van", account: "equipment", cost: 3_000_000, salvage: 300_000, life: 60, method: "double-declining", from: "2026-01-01" },
      {
        id: "packaging-line",
        name: "Packaging line",
        account: "equipment",
        cost: 5_000_000,
        salvage: 200_000,
        method: "units",
        units: 400_000,
        usage: [{ month: "2026-01", units: 9_000 }],
        from: "2026-01-01",
      },
    ]),
  // show
  (r) =>
    expect(r.shows.map((s) => [s.visual, s.options])).toEqual([
      ["t-accounts", ["Cash", "Equipment", "Notes Payable"]],
      ["equation", []],
      ["cash-flow", ["indirect"]],
    ]),
  // set
  (r) =>
    expect(r.settings).toEqual({
      "parsing.dateOrder": "day-first",
      "autofix.inferBlankAmount": false,
      "diagnostics.zero-amount": "off",
    }),
  // Statement groups
  (r) =>
    expect(r.book.chart.slice(-4).map((a) => [a.name, a.group, effectiveGroup(a, r.book.chart)])).toEqual([
      ["Delivery Vans", "property-plant-equipment", "property-plant-equipment"],
      ["Accumulated Depreciation, Vans", undefined, "property-plant-equipment"],
      ["Term Loan", "long-term-liabilities", "long-term-liabilities"],
      ["Owner Drawings", "dividends", "dividends"],
    ]),
  // A loan payment, split between operating and financing
  (r) =>
    expect(cashSections(r.book).get("e1")!.shares.map((s) => [s.section, s.amount / 100])).toEqual([
      ["operating", -100],
      ["financing", -900],
    ]),
  // A payment that settles interest added to a finance lease liability, split between operating and financing
  (r) =>
    expect(cashSections(r.book).get("e2")!.shares.map((s) => [s.section, s.amount])).toEqual([
      ["operating", -353_22],
      ["financing", -1_096_78],
    ]),
  // Cash flow sections
  (r) =>
    expect([...cashSections(r.book)].map(([id, c]) => [id, c.section, c.inferred, c.basis?.name])).toEqual([
      ["e1", "investing", true, "Equipment"],
      ["e2", "operating", false, undefined],
    ]),
  // Classes by the direct method: wages owed, and paying them later, are both cash paid to employees
  (r) => {
    const separate = setSetting(defaultSettings(), "cashFlow.suppliersAndEmployees", "separate");
    expect(cashFlow(r.book, "direct", undefined, separate).operating.classes.map((c) => [c.class, c.items.map((i) => i.amount / 100)])).toEqual([["employees", [-2_000, -400]]]);
  },
  { skip: "the grammar, in EBNF" },
  { skip: "hledger and shorthand side by side; the hledger half is tested with the importer" },
];

describe("docs/shorthand.md examples", () => {
  it("has an expectation for every code block", () => {
    expect(blocks).toHaveLength(expectations.length);
  });

  blocks.forEach((block, i) => {
    const expectation = expectations[i];
    const first = block.text.split("\n")[0];
    if (!expectation || "skip" in expectation) {
      it.skip(`block ${i + 1} (${expectation?.skip ?? "no expectation"})`, () => {});
      return;
    }
    it(`block ${i + 1}: ${first}`, () => {
      const result = parse(block.text, undefined, { today });
      expect(result.diagnostics).toEqual([]);
      expectation(result);
    });
  });
});
