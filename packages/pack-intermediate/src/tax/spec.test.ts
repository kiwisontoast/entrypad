import { readFileSync } from "node:fs";
import { diagnoseModels, formatCents, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { deferredTax, effectiveRate, formatRatio } from "./deferred.js";
import type { DeferredTaxYear } from "./deferred.js";
import { differenceTracks, reversalSchedule } from "./differences.js";
import { MACRS_TABLE_A1 } from "./macrs.js";
import type { MacrsClass } from "./macrs.js";
import type { DeferredTaxInputs } from "./read.js";

const doc = readFileSync(new URL("../../../../docs/intermediate.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = doc.indexOf("## Deferred tax");
const section = doc.slice(start, doc.indexOf("\n## ", start + 3));
const examples = [...section.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);
/** The section's tables, each as rows of cells, the header row first. */
const tables = section
  .split(/\n\n+/)
  .filter((b) => b.startsWith("| "))
  .map((b) =>
    b
      .split("\n")
      .filter((l) => !l.startsWith("| ---"))
      .map((l) =>
        l
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim()),
      ),
  );
const tablesStarting = (head: string) => tables.filter((t) => t[0]!.join(" | ").startsWith(head));
const tableStarting = (head: string) => tablesStarting(head)[0]!;

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const read = (text: string) => {
  const r = parse(text);
  const model = r.models.find((m): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax")!;
  return { r, model, result: deferredTax(model.data, r.book, r.resolved) };
};
const shown = (cents: number) => formatCents(cents, 2);

/** Every example in the deferred tax section of docs/intermediate.md, checked against what the pack makes of it. */
describe("docs/intermediate.md: deferred tax", () => {
  it("has the examples and tables these tests expect", () => {
    expect(examples).toHaveLength(6);
    expect(tables.length).toBeGreaterThanOrEqual(7);
  });

  it("works out the first example's table", () => {
    const { r, result } = read(examples[0]!);
    expect(r.diagnostics).toEqual([]);
    expect(r.shows.map((s) => s.visual)).toEqual(["deferred-tax"]);
    const rows = (y: DeferredTaxYear) => [String(y.year), shown(y.taxableIncome), shown(y.current), shown(y.liability), shown(y.deferred), shown(y.total), formatRatio(effectiveRate(y))];
    expect(tableStarting("Year | Taxable income | Current tax | Deferred tax liability").slice(1)).toEqual(result.years.map(rows));
    expect(result.years.every((y) => y.rateChange === 0)).toBe(true);
    for (const t of ["110,000", "23,100.00", "6,300 + 7,500 + 7,500 = 21,300.00", "44,400.00", "22.20%"]) expect(section).toContain(t);
  });

  it("works out the rate change example's table and its parts", () => {
    const { r, result } = read(examples[1]!);
    expect(r.diagnostics).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    const rows = (y: DeferredTaxYear) => [
      String(y.year),
      shown(y.taxableIncome),
      shown(y.current),
      shown(y.liability),
      shown(y.asset),
      shown(y.allowance),
      shown(y.deferred),
      shown(y.rateChange),
      shown(y.total),
      formatRatio(effectiveRate(y)),
    ];
    expect(tableStarting("Year | Taxable income | Current tax | Liability | Asset | Allowance").slice(1)).toEqual(result.years.map(rows));
    const y2027 = result.years[1]!;
    expect([y2027.rateChange, y2027.allowanceChange, y2027.originationReversal]).toEqual([40_000, 100_000, 150_000]);
    expect(section).toContain("is 400.00. The rest of 2027's deferred tax expense is the 1,000.00 increase in the allowance and 1,500.00 of origination and reversal");
  });

  it("schedules reversals first in, first out, as the text and the rise and fall example say", () => {
    // The text's case: 100, then 150, 120 and 0.
    const track = { name: "D", kind: "difference" as const, start: 2025, balances: [0, 100, 150, 120, 0], lastKnown: 2029 };
    expect(reversalSchedule(track, 2026)).toEqual([
      { year: 2028, amount: 30 },
      { year: 2029, amount: 70 },
    ]);
    expect(section).toContain("a balance of 100 followed by 150, 120 and then 0 reverses 30 in the year the balance falls to 120 and the other 70 in the year it reaches 0");
    const { r, result } = read(examples[2]!);
    expect(r.diagnostics).toEqual([]);
    expect(result.years[0]!.differenceYears[0]!.reversals.map((v) => [v.year, v.amount, v.rate])).toEqual([
      [2028, 300_000, 2100],
      [2029, 700_000, 3000],
    ]);
    expect(section).toContain("630 + 2,100 = 2,730.00");
    const rows = (y: DeferredTaxYear) => [String(y.year), shown(y.taxableIncome), shown(y.current), shown(y.liability), shown(y.deferred), shown(y.total), formatRatio(effectiveRate(y))];
    expect(tablesStarting("Year | Taxable income | Current tax | Deferred tax liability")[1]!.slice(1)).toEqual(result.years.map(rows));
    expect(section).toContain("ASC 740 doesn't prescribe one: it asks for a method that is systematic and logical and applied consistently");
  });

  it("works out the linked press brake as the text and its table say", () => {
    const { r, model, result } = read(examples[3]!);
    expect(r.diagnostics).toEqual([]);
    const rows = (y: DeferredTaxYear) => [String(y.year), shown(y.pretax), shown(y.taxableIncome), shown(y.current), shown(y.liability), shown(y.asset), shown(y.deferred), shown(y.total)];
    expect(tableStarting("Year | Pretax income | Taxable income").slice(1)).toEqual(result.years.map(rows));
    const [track] = differenceTracks(model.data, r.book, r.resolved);
    expect(track!.depreciation!.map((d) => [d.book, d.tax])).toEqual([
      [1_000_000, 1_000_000],
      [1_000_000, 1_600_000],
      [1_000_000, 960_000],
      [1_000_000, 576_000],
      [1_000_000, 576_000],
      [0, 288_000],
    ]);
    expect(section).toContain("10,000.00 a year, 833.33 a month with 833.37 in December");
    expect(section).toContain("10,000.00, 16,000.00, 9,600.00, 5,760.00, 5,760.00 and 2,880.00");
    expect(result.years.map((y) => shown(y.differenceYears[0]!.balance))).toEqual(["0.00", "6,000.00", "5,600.00", "1,360.00", "(2,880.00)", "0.00"]);
    expect(section).toContain("0.00, 6,000.00, 5,600.00 and 1,360.00 at the ends of 2026 to 2029, turns deductible at (2,880.00) at the end of 2030");
  });

  it("prints the MACRS table as the pack holds it", () => {
    const table = tableStarting("Tax year | 3-year | 5-year");
    for (const [c, recovery] of ([[1, 3], [2, 5], [3, 7], [4, 10]] as [number, MacrsClass][])) {
      const column = table.slice(1).map((row) => row[c]).filter((v) => v);
      expect(column, `${recovery}-year`).toEqual(MACRS_TABLE_A1[recovery].map((bp) => `${(bp / 100).toFixed(2)}%`));
    }
  });

  it("carries the startup's loss forward as its text and table say", () => {
    const { r, result } = read(examples[4]!);
    expect(r.diagnostics).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    const rows = (y: DeferredTaxYear) => [
      String(y.year),
      shown(y.taxableIncome),
      shown(y.lossUsed),
      shown(y.lossCarryforward),
      shown(y.current),
      shown(y.asset),
      shown(y.deferred),
      shown(y.total),
      formatRatio(effectiveRate(y)),
    ];
    expect(tableStarting("Year | Taxable income | Loss used").slice(1)).toEqual(result.years.map(rows));
    for (const t of ["40,000 in 2027 (80% of 50,000), 48,000 in 2028 and the last 12,000 in 2029", "40,000 × 21% + 60,000 × 25% = 23,400.00"]) expect(section).toContain(t);
    for (const cite of ["section 172(b)(1)(A)(ii)", "section 172(a)(2)", "section 172(a)(1)", "section 172(b)(2)", "section 172(b)(1)(D)"]) expect(section).toContain(cite);
  });

  it("uses a loss arising before 2018 in full, and a later one up to 80% of what is left, as the text says", () => {
    const r = parse('deferred-tax "L" years 2016..2021\npretax-income -100,000 0 -200,000 0 0 150,000\nrate 21%\n');
    expect(r.diagnostics).toEqual([]);
    const year2021 = deferredTax(r.models[0]!.data as DeferredTaxInputs, r.book, r.resolved).years[5]!;
    expect([year2021.lossUsed, year2021.taxableIncome - year2021.lossUsed]).toEqual([14_000_000, 1_000_000]);
    expect(section).toContain("uses all of the 2016 loss in 2021, and 40,000 of the 2018 loss (80% of the 50,000 left), so 10,000 is taxed");
    for (const cite of ["section 172(a)(2)(A)", "section 172(a)(2)(B)", "section 172(b)(1)(A)(ii)(I)"]) expect(section).toContain(cite);
  });

  it("flags the matching example's book as the text says, and its fix records the deferred tax", () => {
    const { r } = read(examples[5]!);
    expect(r.diagnostics).toEqual([]);
    const [d, ...rest] = diagnoseModels(r.models, r.book, r.resolved);
    expect(rest).toEqual([]);
    expect(d!.code).toBe("deferred-tax-mismatch");
    expect(d!.message).toBe(
      "At December 31, 2026, the deferred tax liability is $21,300.00, and the book's Deferred Tax Liability shows $0.00; income tax expense for 2026 is $44,400.00, and the book's Income Tax Expense shows $23,100.00",
    );
    const added = d!.fixes![0]!.apply(r.book).entries.at(-1)!;
    expect(added.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["income-tax-expense", "dr", 2_130_000],
      ["deferred-tax-liability", "cr", 2_130_000],
    ]);
    expect(section).toContain("a debit of 21,300.00 to Income Tax Expense and a credit of 21,300.00 to Deferred Tax Liability");
  });
});
