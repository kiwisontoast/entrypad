import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { samples } from "../../../examples/generate.ts";
import type { Expected } from "../../../examples/generate.ts";
import { cashFlow } from "./cashflow.js";
import { diagnose } from "./diagnose.js";
import { parse } from "./parse/parse.js";
import { balanceSheet, incomeStatement, retainedEarnings, trialBalance } from "./statements.js";
import { depreciationSchedule } from "./schedules.js";
import type { ScheduleRow } from "./schedules.js";
import { equation, ledger } from "./views.js";
// The full-year bakery has a loan line, which the finance pack reads. A test-only import: core never depends on the pack.
import { financePack } from "../../pack-finance/src/index.ts";
import { registerPack } from "./register.js";
import { defaultSettings, setSetting } from "./settings.js";

registerPack(financePack);

const dir = new URL("../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8").replace(/\r\n/g, "\n");

/** "12,345.67" or "-200.00" to cents, without using the code under test. */
const cents = (dollars: string) => {
  const negative = dollars.startsWith("-");
  const [whole, frac = "00"] = dollars.replace(/[-,]/g, "").split(".");
  const value = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return negative ? -value : value;
};

describe.each(samples().map((s) => [s.slug, s] as const))("sample book %s", (slug, sample) => {
  const text = read(`${slug}.entrypad`);
  const expected = JSON.parse(read(`${slug}.expected.json`)) as Expected;
  const { book, diagnostics } = parse(text);

  it("is checked in exactly as the generator writes it", () => {
    expect(text).toBe(sample.text);
    expect(expected).toEqual(sample.expected);
  });

  it("reads without errors or warnings", () => {
    expect(diagnostics).toEqual([]);
    const findings = diagnose(book).filter((d) => d.severity !== "hint");
    expect(findings).toEqual([]);
  });

  it("has the expected name, period and number of entries", () => {
    expect(book.name).toBe(expected.book);
    expect(book.period).toEqual(expected.period);
    expect(book.entries).toHaveLength(expected.entries);
    // Between 10 and 26 entries a month.
    const months = Number(expected.period.end.slice(5, 7)) - Number(expected.period.start.slice(5, 7)) + 1;
    expect(book.entries.length).toBeGreaterThanOrEqual(10 * months);
    expect(book.entries.length).toBeLessThanOrEqual(26 * months);
  });

  it("gives every account the expected balance, and leaves the rest at zero", () => {
    const actual = ledger(book);
    for (const row of actual.values()) {
      const want = expected.balances[row.account.name];
      expect(row.balance, row.account.name).toBe(want === undefined ? 0 : cents(want));
    }
    for (const name of Object.keys(expected.balances)) {
      expect([...actual.values()].some((r) => r.account.name === name), name).toBe(true);
    }
  });

  it("has the expected trial balance totals", () => {
    let debits = 0;
    let credits = 0;
    for (const row of ledger(book).values()) {
      const net = row.debits - row.credits;
      if (net > 0) debits += net;
      else credits -= net;
    }
    expect({ debits, credits }).toEqual({ debits: cents(expected.trialBalance.debits), credits: cents(expected.trialBalance.credits) });
  });

  it("has the expected accounting equation", () => {
    const eq = equation(book);
    expect(eq.balanced).toBe(true);
    expect({ assets: eq.assets, liabilities: eq.liabilities, equity: eq.equity, netIncome: eq.netIncome }).toEqual({
      assets: cents(expected.equation.assets),
      liabilities: cents(expected.equation.liabilities),
      equity: cents(expected.equation.equity),
      netIncome: cents(expected.equation.netIncome),
    });
  });

  const allCents = (figures: Record<string, string>) => Object.fromEntries(Object.entries(figures).map(([k, v]) => [k, cents(v)]));

  it("has the expected trial balance, account by account", () => {
    const tb = trialBalance(book);
    expect(tb.balanced).toBe(true);
    expect({ debits: tb.debits, credits: tb.credits }).toEqual({ debits: cents(expected.trialBalance.debits), credits: cents(expected.trialBalance.credits) });
    const rows = Object.fromEntries(tb.rows.map((r) => [r.account.name, r.debit ? { debit: r.debit } : { credit: r.credit }]));
    const want = Object.fromEntries(
      Object.entries(expected.trialBalance.rows).map(([name, row]) => [name, "debit" in row ? { debit: cents(row.debit) } : { credit: cents(row.credit) }]),
    );
    expect(rows).toEqual(want);
  });

  it("has the expected income statement", () => {
    const is = incomeStatement(book);
    expect({
      revenue: is.revenue.total,
      costOfSales: is.costOfSales.total,
      grossProfit: is.grossProfit,
      operatingExpenses: is.operatingExpenses.total,
      operatingIncome: is.operatingIncome,
      otherExpenses: is.otherExpenses.total,
      incomeBeforeTaxes: is.incomeBeforeTaxes,
      incomeTaxes: is.incomeTaxes.total,
      netIncome: is.netIncome,
    }).toEqual(allCents(expected.incomeStatement));
    expect(is.otherRevenue.total).toBe(0);
  });

  it("has the expected statement of retained earnings", () => {
    expect(retainedEarnings(book)).toEqual(allCents(expected.retainedEarnings));
  });

  it("has the expected balance sheet", () => {
    const bs = balanceSheet(book);
    const section = (sections: typeof bs.assets, id: string) => sections.find((s) => s.id === id)?.total ?? 0;
    expect(bs.balanced).toBe(true);
    for (const s of bs.assets) expect(["current-assets", "property-plant-equipment"]).toContain(s.id);
    // A scheduled loan's principal due after the next 12 months is the only long-term liability in the samples.
    const longTerm = cents(expected.balanceSheet.longTermLiabilities) !== 0;
    expect(bs.liabilities.map((s) => s.id)).toEqual(longTerm ? ["current-liabilities", "long-term-liabilities"] : ["current-liabilities"]);
    expect({
      currentAssets: section(bs.assets, "current-assets"),
      propertyPlantEquipment: section(bs.assets, "property-plant-equipment"),
      totalAssets: bs.totalAssets,
      currentLiabilities: section(bs.liabilities, "current-liabilities"),
      longTermLiabilities: section(bs.liabilities, "long-term-liabilities"),
      totalLiabilities: bs.totalLiabilities,
      contributedCapital: bs.contributedCapital.total,
      retainedEarnings: bs.retainedEarnings,
      totalEquity: bs.totalEquity,
      totalLiabilitiesAndEquity: bs.totalLiabilitiesAndEquity,
    }).toEqual(allCents(expected.balanceSheet));
  });

  it("has the expected cash flow statement by the direct method", () => {
    const cf = cashFlow(book, "direct");
    const want = expected.cashFlow;
    expect({
      operating: cf.operating.total,
      investing: cf.investing.total,
      financing: cf.financing.total,
      netChange: cf.netChange,
      beginningCash: cf.beginningCash,
      endingCash: cf.endingCash,
    }).toEqual(allCents({ operating: want.operating, investing: want.investing, financing: want.financing, netChange: want.netChange, beginningCash: want.beginningCash, endingCash: want.endingCash }));
    expect(cf.nonCashActivities.map((a) => ({ date: a.date, memo: a.memo, amount: a.amount }))).toEqual(
      want.nonCash.map((a) => ({ ...a, amount: cents(a.amount) })),
    );
  });

  it("has the expected classes of operating cash by the direct method, with suppliers and employees together or apart", () => {
    const want = expected.cashFlow.direct;
    const byClass = (flow: ReturnType<typeof cashFlow>) =>
      flow.method === "direct" ? flow.operating.classes.map((c) => [c.class, c.total, c.items.length]) : [];
    const fromWant = (entries: [string, { amount: string; entries: number }][]) => entries.map(([c, v]) => [c, cents(v.amount), v.entries]);
    expect(byClass(cashFlow(book, "direct"))).toEqual(fromWant(Object.entries(want.classes)));
    const apart = cashFlow(book, "direct", undefined, setSetting(defaultSettings(), "cashFlow.suppliersAndEmployees", "separate"));
    const parts = Object.entries(want.classes).flatMap(([c, v]): [string, { amount: string; entries: number }][] =>
      c !== "suppliers-and-employees"
        ? [[c, v]]
        : ([["suppliers", want.suppliers], ["employees", want.employees]] as [string, { amount: string; entries: number }][]).filter(([, p]) => p.entries > 0),
    );
    expect(byClass(apart)).toEqual(fromWant(parts));
  });

  it("carries the indirect method's operating section as the direct method's reconciliation", () => {
    const direct = cashFlow(book, "direct");
    expect(direct.reconciliation).toBe(cashFlow(book, "indirect").operating);
    expect(direct.reconciliation.total).toBe(cents(expected.cashFlow.indirect.operating));
  });

  it("has the expected cash flow statement by the indirect method", () => {
    const op = cashFlow(book, "indirect").operating;
    const byName = (lines: typeof op.adjustments) => Object.fromEntries(lines.map((l) => [l.account.name, l.amount]));
    const want = expected.cashFlow.indirect;
    expect(op.netIncome).toBe(cents(want.netIncome));
    // Depreciation is the samples' only noncash item, when a book has any.
    expect(byName(op.adjustments)).toEqual(cents(want.depreciation) ? { "Depreciation Expense": cents(want.depreciation) } : {});
    expect(op.depreciationAndAmortization).toBe(cents(want.depreciation));
    expect(byName(op.currentAssets)).toEqual(allCents(want.currentAssets));
    expect(byName(op.currentLiabilities)).toEqual(allCents(want.currentLiabilities));
    expect(op.total).toBe(cents(want.operating));
  });

  it("discloses the interest and income taxes paid with the indirect method", () => {
    expect(cashFlow(book, "indirect").supplemental).toEqual(allCents(expected.cashFlow.supplemental));
  });

  it("gives the same net change in cash by both methods, after every entry", () => {
    for (let at = 0; at <= book.entries.length; at++) {
      const direct = cashFlow(book, "direct", at);
      const indirect = cashFlow(book, "indirect", at);
      expect(indirect.operating.total, `after ${at}`).toBe(direct.operating.total);
      expect(indirect.netChange, `after ${at}`).toBe(direct.netChange);
      expect(direct.endingCash, `after ${at}`).toBe(ledger(book, at).get("cash")!.balance);
    }
  });

  it("has the expected depreciation schedules, and its entries agree with them", () => {
    const wanted = expected.schedules ?? [];
    const toCents = (r: (typeof wanted)[number]["years"][number]) => ({
      start: r.start,
      end: r.end,
      opening: cents(r.opening),
      depreciation: cents(r.depreciation),
      accumulated: cents(r.accumulated),
      closing: cents(r.closing),
    });
    const strip = ({ number: _n, units: _u, ...r }: ScheduleRow) => r;
    const period = book.period!;
    expect(book.assets?.map((a) => a.name) ?? []).toEqual(wanted.map((s) => s.asset));
    for (const want of wanted) {
      const monthly = depreciationSchedule(book, want.asset)!;
      expect(monthly.asset.method).toBe(want.method);
      expect(monthly.depreciable).toBe(cents(want.depreciable));
      expect(monthly.rows.filter((r) => r.start >= period.start && r.end <= period.end).map(strip)).toEqual(want.period.map(toCents));
      expect(depreciationSchedule(book, want.asset, { grain: "year" })!.rows.map(strip)).toEqual(want.years.map(toCents));
    }
    expect(diagnose(book).filter((d) => d.code === "depreciation-mismatch")).toEqual([]);
  });
});
