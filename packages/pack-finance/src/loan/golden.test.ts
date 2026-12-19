import { readFileSync } from "node:fs";
import { diagnose, parse, registerPack, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import { loansOf } from "./loan.js";
import { parsePercent, toRate } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";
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

  it("agrees with the PMT formula to the cent, and with IPMT and PPMT within a few cents", () => {
    // The level payment, and the interest on the balance the exact payments leave, in floating point (a test only: no figure shown comes from them).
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
    // The schedule rounds each period's interest on the balance owed; IPMT works on the unrounded balance.
    expect(worst).toBeLessThanOrEqual(6);
    // In the first year the interest agrees exactly.
    for (const row of s.rows.slice(0, 12)) expect(Math.round(ipmt(r, row.number, 36, 6000) * 100)).toBe(row.interest);
  });
});

/**
 * Cross-checks that don't repeat the schedule's own steps, so the goldens
 * can't pass merely by sharing its algorithm with the generator.
 */
describe("loan schedules against figures worked another way", () => {
  /** `rate` in basis points: 800 is 8%. */
  const loan = (principal: number, rate: number, term: number, payments: "monthly" | "annually" = "monthly") =>
    loanSchedule({ id: "l", name: "L", account: "notes-payable", principal, rate: toRate(rate * 100), term, payments, from: "2026-01-01" });

  it("matches a five-year annual amortisation table worked by hand", () => {
    // $10,000 at 8% a year over five years, as a table of opening balance, payment, interest, principal and closing balance:
    // payment 10,000 x 0.08 / (1 - 1.08^-5) = 2,504.56, each year's interest 8% of the balance.
    const table = [
      [1_000_000, 250_456, 80_000, 170_456, 829_544],
      [829_544, 250_456, 66_364, 184_092, 645_452],
      [645_452, 250_456, 51_636, 198_820, 446_632],
      [446_632, 250_456, 35_731, 214_725, 231_907],
      [231_907, 250_460, 18_553, 231_907, 0],
    ];
    const s = loan(1_000_000, 800, 60, "annually");
    expect(s.rows.map((r) => [r.opening, r.payment, r.interest, r.principal, r.closing])).toEqual(table);
  });

  it("matches ROUND(PMT()) for rates to four places of a percent", () => {
    // =ROUND(PMT(6.875%/12, 360, -300000), 2) is 1,970.79, the familiar payment on a $300,000 mortgage at 6.875%;
    // worked to the cent with exact fractions: 1,970.7864, 1,960.7436, 757.1422, 656.9355 and 2,301.7727.
    const at = (principal: number, rate: string, term: number, payments: "monthly" | "annually" = "monthly") =>
      loanSchedule({ id: "l", name: "L", account: "notes-payable", principal, rate: (parsePercent(rate) as { rate: Rate }).rate, term, payments, from: "2026-01-01" });
    expect(at(30_000_000, "6.875%", 360).payment).toBe(197_079);
    expect(at(25_000_000, "4.875%", 180).payment).toBe(196_074);
    expect(at(4_000_000, "5.125%", 60).payment).toBe(75_714);
    expect(at(10_000_000, "6.8751%", 360).payment).toBe(65_694);
    expect(at(1_000_000, "4.875%", 60, "annually").payment).toBe(230_177);
    // The first month's interest is the balance times 6.875% / 12, rounded: 300,000 x 0.0057291666... is 1,718.75.
    expect(at(30_000_000, "6.875%", 360).rows[0]).toMatchObject({ interest: 171_875, principal: 25_204 });
  });

  it("matches the level payments on familiar mortgages and a car loan", () => {
    // Worked to the cent with the PMT formula on a decimal calculator: $599.55 a month on $100,000 at 6%,
    // and $1,264.14 on $200,000 at 6.5%.
    expect(loan(10_000_000, 600, 360).payment).toBe(59_955);
    expect(loan(20_000_000, 650, 360).payment).toBe(126_414);
    expect(loan(25_000_000, 450, 360).payment).toBe(126_671);
    expect(loan(15_000_000, 500, 180).payment).toBe(118_619);
    expect(loan(2_500_000, 390, 60).payment).toBe(45_929);
    // $100,000 at 6% over 30 years: the first month's interest is half a percent of the balance, $500.00; the second, $499.50.
    const s = loan(10_000_000, 600, 360);
    expect(s.rows.slice(0, 2).map((r) => [r.interest, r.principal, r.closing])).toEqual([
      [50_000, 9_955, 9_990_045],
      [49_950, 10_005, 9_980_040],
    ]);
  });

  it("discounts the bakery's payments back to the amount borrowed, within the rounding of its interest", () => {
    // Each period's interest is rounded by at most half a cent, so the present value of the payments at the
    // loan's own rate can differ from the principal by at most half a cent times the sum of the discount factors.
    const { book } = parse(read("sunrise-bakery-2026.entrypad"));
    const s = loanSchedule(loansOf(book)[0]!);
    const v = 1 / 1.005;
    const pv = s.rows.reduce((t, r, k) => t + r.payment * v ** (k + 1), 0);
    const bound = 0.5 * s.rows.reduce((t, _r, k) => t + v ** (k + 1), 0);
    expect(Math.abs(pv - 600_000)).toBeLessThanOrEqual(bound);
  });
});
