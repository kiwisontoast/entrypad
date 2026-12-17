import { readFileSync } from "node:fs";
import { cashFlow, diagnose, diagnoseModels, ledger, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Book, Entry, ParseResult } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { jobSamples } from "../../../../examples/jobs.ts";
import type { ExpectedJobCase } from "../../../../examples/jobs.ts";
import { managerialPack } from "../index.js";
import { disposeOf, jobAt, jobCosts } from "./costs.js";
import { jobEntries } from "./entries.js";
import { formatRate } from "./rate.js";
import { isComplete, jobSetOf } from "./show.js";

/**
 * The three job shops against the figures `examples/jobs.ts` works out
 * without Entrypad's code: every job's cost, the control totals, applied and
 * actual overhead, its disposal both ways, and the entries the jobs imply.
 */
const dir = new URL("../../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8").replace(/\r\n/g, "\n");
const expected = (JSON.parse(read("jobs.expected.json")) as { cases: ExpectedJobCase[] }).cases;

/** "12,345.67" or "-550.00" to cents, without the code under test. */
const cents = (dollars: string) => {
  const negative = dollars.startsWith("-");
  const [whole, frac = "00"] = dollars.replace(/[-,]/g, "").split(".");
  const value = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return negative ? -value : value;
};

// Registered as the file loads, since each case reads its file while the tests are collected.
registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

function costsOf(r: ParseResult, settings = r.resolved) {
  const set = jobSetOf(r.models);
  if (!isComplete(set)) throw new Error("The jobs didn't read in full");
  return jobCosts(
    set.jobs.map((j) => j.data),
    set.rate.data,
    r.book,
    settings,
  );
}

const nameOf = (book: Book, id: string) => book.chart.find((a) => a.id === id)?.name ?? id;
const sides = (book: Book, entry: Entry) => ({
  debits: entry.lines.filter((l) => l.side === "dr").map((l) => [nameOf(book, l.account), l.amount]),
  credits: entry.lines.filter((l) => l.side === "cr").map((l) => [nameOf(book, l.account), l.amount]),
});

describe("the job shop samples", () => {
  it("are checked in exactly as the generator writes them", () => {
    const { files, expected: worked } = jobSamples();
    for (const f of files) expect(read(`${f.slug}.entrypad`), f.slug).toBe(f.text);
    expect(expected).toEqual(worked.cases);
  });
});

describe.each(expected.map((c) => [c.business, c] as const))("%s", (_name, want) => {
  const r = parse(read(`${want.slug}.entrypad`));

  it("reads without findings, and its book draws none of core's", () => {
    expect(r.diagnostics).toEqual([]);
    expect(r.book.period).toEqual(want.period);
    // Closing or prorating overapplied overhead credits Cost of Goods Sold outside a closing
    // entry. Core's odd-side check leaves it alone, since the same entry debits Manufacturing
    // Overhead, which can fall on either side.
    expect(diagnose(r.book).map((d) => d.code)).toEqual([]);
    if (cents(want.underapplied) < 0) {
      const disposals = r.book.entries.filter(
        (e) =>
          e.lines.some((l) => l.account === "cost-of-goods-sold" && l.side === "cr") &&
          e.lines.some((l) => l.account === "manufacturing-overhead" && l.side === "dr"),
      );
      expect(disposals.map((e) => e.tags)).toEqual([["adjusting"]]);
    }
  });

  it("has the expected statement of cash flows, with the depreciation charged to overhead added back and nothing noncash", () => {
    const want$ = want.cashFlow;
    const direct = cashFlow(r.book, "direct");
    const indirect = cashFlow(r.book, "indirect").operating;
    expect([direct.operating.total, direct.investing.total, direct.financing.total, direct.beginningCash, direct.endingCash]).toEqual(
      [want$.operating, want$.investing, want$.financing, want$.beginningCash, want$.endingCash].map(cents),
    );
    expect(direct.nonCashActivities).toEqual([]);
    expect(indirect.netIncome).toBe(cents(want$.indirect.netIncome));
    expect(indirect.adjustments.map((l) => [l.account.name, l.label, l.amount])).toEqual([
      ["Accumulated Depreciation, Equipment", "Depreciation, Equipment", cents(want$.indirect.depreciation)],
    ]);
    const byName = (lines: typeof indirect.currentAssets) => Object.fromEntries(lines.map((l) => [l.account.name, l.amount]));
    const allCents = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, cents(v)]));
    expect(byName(indirect.currentAssets)).toEqual(allCents(want$.indirect.currentAssets));
    expect(byName(indirect.currentLiabilities)).toEqual(allCents(want$.indirect.currentLiabilities));
    expect(indirect.total).toBe(cents(want$.indirect.operating));
    // Both methods agree after every entry, and reach the cash in the ledger.
    for (let at = 0; at <= r.book.entries.length; at++) {
      expect(cashFlow(r.book, "indirect", at).operating.total, `after ${at}`).toBe(cashFlow(r.book, "direct", at).operating.total);
      expect(cashFlow(r.book, "direct", at).endingCash, `after ${at}`).toBe(ledger(r.book, at).get("cash")!.balance);
      expect(cashFlow(r.book, "direct", at).nonCashActivities, `after ${at}`).toEqual([]);
    }
  });

  it("follows its jobs, so the reconciliation finds nothing and only the expected hints remain", () => {
    expect(diagnoseModels(r.models, r.book, r.resolved).map((d) => d.code)).toEqual(want.findings);
  });

  it("has the rate and every job's cost and status", () => {
    const c = costsOf(r);
    expect(formatRate(c.rate)).toBe(want.rate);
    expect(c.end).toBe(want.period.end);
    expect(
      c.sheets.map((s) => {
        const at = jobAt(s, c.end);
        return { number: s.number, materials: at.materials, labor: at.labor, overhead: at.overhead, cost: at.cost, status: at.status.replace("-", " ") };
      }),
    ).toEqual(
      want.jobs.map((j) => ({ number: j.number, materials: cents(j.materials), labor: cents(j.labor), overhead: cents(j.overhead), cost: cents(j.cost), status: j.status })),
    );
  });

  it("has the control totals, actual and applied overhead, and what is under- or overapplied", () => {
    const c = costsOf(r);
    expect({ wip: c.atEnd.workInProcess, fg: c.atEnd.finishedGoods, cogs: c.atEnd.costOfGoodsSold, applied: c.atEnd.applied }).toEqual({
      wip: cents(want.atEnd.workInProcess),
      fg: cents(want.atEnd.finishedGoods),
      cogs: cents(want.atEnd.costOfGoodsSold),
      applied: cents(want.atEnd.applied),
    });
    expect(c.applied).toBe(cents(want.atEnd.applied));
    expect(c.actual).toBe(cents(want.actual));
    expect(c.underapplied).toBe(cents(want.underapplied));
  });

  it("disposes of it to cost of goods sold, or prorates it on either basis, footed to the cent", () => {
    const c = costsOf(r);
    const toCogs = disposeOf(c.underapplied, c.sheets, c.end, "cogs", "applied-overhead");
    expect(c.atEnd.costOfGoodsSold + toCogs.shares.costOfGoodsSold).toBe(cents(want.toCostOfGoodsSold.costOfGoodsSold));
    for (const [basis, key] of [
      ["applied-overhead", "appliedOverhead"],
      ["ending-balances", "endingBalances"],
    ] as const) {
      const d = disposeOf(c.underapplied, c.sheets, c.end, "prorate", basis);
      const w = want.prorated[key];
      expect(d.shares, basis).toEqual({ workInProcess: cents(w.shares.workInProcess), finishedGoods: cents(w.shares.finishedGoods), costOfGoodsSold: cents(w.shares.costOfGoodsSold) });
      expect(d.shares.workInProcess + d.shares.finishedGoods + d.shares.costOfGoodsSold).toBe(c.underapplied);
      expect({
        workInProcess: c.atEnd.workInProcess + d.shares.workInProcess,
        finishedGoods: c.atEnd.finishedGoods + d.shares.finishedGoods,
        costOfGoodsSold: c.atEnd.costOfGoodsSold + d.shares.costOfGoodsSold,
      }).toEqual({ workInProcess: cents(w.after.workInProcess), finishedGoods: cents(w.after.finishedGoods), costOfGoodsSold: cents(w.after.costOfGoodsSold) });
      // The settings reach the same figures.
      const set = resolveSettings({ "job.disposal": "prorate", "job.prorateBasis": basis }).settings;
      expect(costsOf(r, set).disposal.shares).toEqual(d.shares);
    }
  });

  it("implies the entries the book records, one per kind and date, then the disposal", () => {
    const c = costsOf(r);
    const got = jobEntries(c).map((e) => ({ date: e.date, kind: e.kind, ...sides(r.book, e.entry) }));
    expect(got).toEqual(
      want.entries.map((e) => ({
        date: e.date,
        kind: e.kind,
        debits: e.debits.map(([a, d]) => [a, cents(d)]),
        credits: e.credits.map(([a, d]) => [a, cents(d)]),
      })),
    );
    for (const e of jobEntries(c)) {
      const dr = e.entry.lines.filter((l) => l.side === "dr").reduce((t, l) => t + l.amount, 0);
      const cr = e.entry.lines.filter((l) => l.side === "cr").reduce((t, l) => t + l.amount, 0);
      expect(dr, e.entry.id).toBe(cr);
    }
    expect(jobEntries(c).find((e) => e.kind === "disposal")?.entry.tags).toEqual(["adjusting"]);
  });
});
