import { readFileSync } from "node:fs";
import { diagnose, parse, registerPack, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import { loansOf } from "./loan.js";
import { loanSchedule } from "./schedule.js";

/**
 * The full-year bakery's loan against the figures `examples/generate.ts`
 * works out by hand, without Entrypad's code.
 */
const dir = new URL("../../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8").replace(/\r\n/g, "\n");

interface ExpectedLoan {
  name: string;
  principal: string;
  rate: string;
  periods: number;
  payment: string;
  totalInterest: string;
  atBookEnd: { date: string; balance: string; current: string; longTerm: string };
  rows: { number: number; date: string; opening: string; payment: string; interest: string; principal: string; closing: string }[];
}

/** "12,345.67" to cents, without using the code under test. */
const cents = (dollars: string) => {
  const [whole, frac = "00"] = dollars.replace(/,/g, "").split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
};

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

describe("the full-year bakery's loan", () => {
  const expected = (JSON.parse(read("sunrise-bakery-2026.expected.json")) as { loans: ExpectedLoan[] }).loans;

  it("has the schedule worked out in the generator, payment by payment", () => {
    const { book, diagnostics } = parse(read("sunrise-bakery-2026.entrypad"));
    expect(diagnostics).toEqual([]);
    const loans = loansOf(book);
    expect(loans.map((l) => l.name)).toEqual(expected.map((e) => e.name));
    for (const [i, want] of expected.entries()) {
      const s = loanSchedule(loans[i]!, book.period!.end);
      expect(s.portions).toEqual({
        asOf: want.atBookEnd.date,
        balance: cents(want.atBookEnd.balance),
        current: cents(want.atBookEnd.current),
        longTerm: cents(want.atBookEnd.longTerm),
      });
      expect(s.loan.principal).toBe(cents(want.principal));
      expect(s.periods).toBe(want.periods);
      expect(s.payment).toBe(cents(want.payment));
      expect(s.totalInterest).toBe(cents(want.totalInterest));
      expect(s.rows).toEqual(
        want.rows.map((r) => ({
          number: r.number,
          date: r.date,
          opening: cents(r.opening),
          payment: cents(r.payment),
          interest: cents(r.interest),
          principal: cents(r.principal),
          closing: cents(r.closing),
        })),
      );
    }
  });

  it("is followed by the book's entries, so loan-mismatch is quiet", () => {
    const { book } = parse(read("sunrise-bakery-2026.entrypad"));
    expect(diagnose(book).filter((d) => d.code === "loan-mismatch")).toEqual([]);
  });

  it("agrees with Excel's PMT to the cent, and with IPMT and PPMT within a few cents", () => {
    // Excel's formulas, in floating point (a test only: no figure shown comes from them).
    const pmt = (r: number, n: number, pv: number) => (pv * r) / (1 - (1 + r) ** -n);
    const ipmt = (r: number, k: number, n: number, pv: number) => {
      const p = pmt(r, n, pv);
      const balance = pv * (1 + r) ** (k - 1) - (p * ((1 + r) ** (k - 1) - 1)) / r;
      return balance * r;
    };
    const { book } = parse(read("sunrise-bakery-2026.entrypad"));
    const s = loanSchedule(loansOf(book)[0]!);
    const r = 0.06 / 12;
    expect(Math.round(pmt(r, 36, 6000) * 100)).toBe(s.payment);
    let worst = 0;
    for (const row of s.rows) {
      const interest = Math.round(ipmt(r, row.number, 36, 6000) * 100);
      const principal = Math.round((pmt(r, 36, 6000) - ipmt(r, row.number, 36, 6000)) * 100);
      worst = Math.max(worst, Math.abs(interest - row.interest), Math.abs(principal - row.principal));
    }
    // The schedule rounds each period's interest on the balance owed; Excel carries the unrounded balance.
    expect(worst).toBeLessThanOrEqual(6);
    // In the first year the interest agrees exactly.
    for (const row of s.rows.slice(0, 12)) expect(Math.round(ipmt(r, row.number, 36, 6000) * 100)).toBe(row.interest);
  });
});
