import { readFileSync } from "node:fs";
import { diagnose, parse, registerPack, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leaseSamples, leaseShorthand } from "../../../../examples/leases.ts";
import type { LeaseSample } from "../../../../examples/leases.ts";
import { intermediatePack } from "../index.js";
import { formatShare } from "./classify.js";
import { leasesOf } from "./read.js";
import { leaseSchedule, leaseYears } from "./schedule.js";
import { roundHalfUp } from "../rates.js";

/**
 * The four leases of examples/leases.entrypad against the figures
 * examples/leases.ts works out by its own route (closed-form annuities),
 * without the pack's code: PwC's "Delivery van" and
 * "Company car", and two worked by hand.
 */
const dir = new URL("../../../../examples/", import.meta.url);
const text = readFileSync(new URL("leases.entrypad", dir), "utf8");
const golden = JSON.parse(readFileSync(new URL("leases.expected.json", dir), "utf8")) as LeaseSample["expected"];

/** Cents as the generator writes them: "3,725.93". */
const dollars = (cents: number) => {
  const a = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(a % 100).padStart(2, "0")}`;
};

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

describe("the lease goldens in examples/leases.entrypad", () => {
  it("is what the generator writes", () => {
    expect(text.replace(/\r\n/g, "\n")).toBe(leaseShorthand());
  });

  it("has the figures the generator works out", () => {
    const [sample] = leaseSamples();
    expect(sample!.slug).toBe("leases");
    expect(golden).toEqual(sample!.expected);
  });

  it("reads every lease without a problem, and raises no hint", () => {
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    expect(leasesOf(r.book).map((l) => l.name)).toEqual(golden.leases.map((l) => l.name));
    expect(diagnose(r.book).filter((d) => d.code.startsWith("lease-"))).toEqual([]);
    expect(r.shows.map((s) => s.visual)).toEqual(["lease", "lease", "lease", "lease"]);
  });

  for (const [i, want] of golden.leases.entries()) {
    it(`agrees with the independent figures for ${want.name}, to the cent in every period`, () => {
      const lease = leasesOf(parse(text).book)[i]!;
      const s = leaseSchedule(lease);
      const c = s.classification;
      expect({
        tests: {
          transfersOwnership: c.transfersOwnership,
          purchaseOption: c.purchaseOption,
          term: c.term ? formatShare(c.term) : null,
          presentValue: c.presentValue ? formatShare(c.presentValue) : null,
          specialized: c.specialized,
        },
        classifiedAs: c.classifiedAs,
        type: s.type,
        yearPayments: s.yearPayments.map(dollars),
        totalPayments: dollars(s.totalPayments),
        presentValue: dollars(roundHalfUp(s.presentValue)),
        liability: dollars(s.liability),
        rightOfUse: dollars(s.rightOfUse),
        totalExpense: dollars(s.type === "finance" ? s.rows.reduce((t, r) => t + r.amortization, 0) : s.totalExpense),
      }).toEqual({
        tests: want.tests,
        classifiedAs: want.classifiedAs,
        type: want.type,
        yearPayments: want.yearPayments,
        totalPayments: want.totalPayments,
        presentValue: want.presentValue,
        liability: want.liability,
        rightOfUse: want.rightOfUse,
        totalExpense: want.totalExpense,
      });
      expect(
        s.rows.map((r) => ({
          period: r.period,
          date: r.date,
          opening: dollars(r.opening),
          interest: dollars(r.interest),
          payment: dollars(r.payment),
          closing: dollars(r.closing),
          amortization: dollars(r.amortization),
          asset: dollars(r.asset),
          expense: dollars(r.expense),
        })),
      ).toEqual(want.rows);
      expect(
        leaseYears(s).map((y) => ({
          year: y.year,
          interest: dollars(y.interest),
          payments: dollars(y.payments),
          amortization: dollars(y.amortization),
          expense: dollars(y.expense),
          liability: dollars(y.closing),
          asset: dollars(y.asset),
        })),
      ).toEqual(want.years);
    });
  }

  it("matches the hand-worked figures (PwC LG 4-2 and 4-4, and the two own cases)", () => {
    const [van, car, shop, kiln] = golden.leases;
    expect([van!.liability, van!.rightOfUse, van!.tests.presentValue, van!.tests.term]).toEqual(["3,725.93", "4,825.93", "96.52%", "83.33%"]);
    expect(van!.rows.map((r) => r.interest)).toEqual(["260.82", "202.07", "139.22", "71.96", "0.00"]);
    expect(van!.rows.map((r) => r.amortization)).toEqual(["965.18", "965.18", "965.18", "965.18", "965.21"]);
    expect(van!.years[0]!.expense).toBe("1,226.00");
    expect([car!.liability, car!.rightOfUse, car!.tests.presentValue, car!.tests.term]).toEqual(["16,017.69", "16,517.69", "55.06%", "50.00%"]);
    expect([car!.rows[0]!.interest, car!.rows[0]!.closing, car!.rows[34]!.interest]).toEqual(["80.09", "15,597.78", "2.45"]);
    expect(car!.years.map((y) => [y.interest, y.amortization, y.asset, y.liability])).toEqual([
      ["820.17", "5,179.83", "11,337.86", "10,837.86"],
      ["500.68", "5,499.32", "5,838.54", "5,338.54"],
      ["161.46", "5,838.54", "0.00", "0.00"],
    ]);
    expect(shop!.yearPayments).toEqual(["2,000.00", "2,060.00", "2,121.80", "2,185.45", "2,251.02"]);
    expect([shop!.totalPayments, shop!.liability, shop!.rightOfUse, shop!.totalExpense]).toEqual(["127,419.24", "112,202.63", "107,702.63", "122,919.24"]);
    expect(shop!.years.map((y) => [y.expense, y.interest, y.amortization, y.liability, y.asset])).toEqual([
      ["24,583.80", "5,182.80", "19,401.00", "93,385.43", "88,301.63"],
      ["24,583.80", "4,203.33", "20,380.47", "72,868.76", "67,921.16"],
      ["24,583.80", "3,136.43", "21,447.37", "50,543.59", "46,473.79"],
      ["24,583.80", "1,976.48", "22,607.32", "26,294.67", "23,866.47"],
      ["24,584.04", "717.57", "23,866.47", "0.00", "0.00"],
    ]);
    expect([shop!.rows[0]!.interest, shop!.rows[0]!.closing, shop!.rows[59]!.interest, shop!.rows[59]!.expense]).toEqual(["467.51", "110,670.14", "9.34", "2,048.89"]);
    expect(kiln!.rows.map((r) => [r.opening, r.interest, r.closing, r.amortization, r.expense])).toEqual([
      ["25,770.97", "2,061.68", "17,832.65", "6,442.74", "8,504.42"],
      ["17,832.65", "1,426.61", "9,259.26", "6,442.74", "7,869.35"],
      ["9,259.26", "740.74", "0.00", "6,442.74", "7,183.48"],
      ["0.00", "0.00", "0.00", "6,442.75", "6,442.75"],
    ]);
  });

  it("agrees with Excel's PV and NPV to the cent", () => {
    // Excel's formulas, in floating point (a test only: no figure shown comes from them).
    const pv = (r: number, n: number, p: number, due: boolean) => (p * (1 - (1 + r) ** -n)) / r * (due ? 1 + r : 1);
    const cents = (x: number) => Math.round(x * 100);
    const [van, car, shop, kiln] = golden.leases.map((l) => l.liability);
    expect(dollars(cents(pv(0.07, 5, 1_100, true) - 1_100))).toBe(van);
    expect(dollars(cents(pv(0.06 / 12, 36, 500, true) - 500))).toBe(car);
    expect(dollars(cents(pv(0.08, 3, 10_000, false)))).toBe(kiln);
    // NPV(rate/12, C2:C61) over the escalating payments.
    const payments = Array.from({ length: 60 }, (_, k) => Number(golden.leases[2]!.yearPayments[Math.floor(k / 12)]!.replace(/,/g, "")));
    const npv = payments.reduce((s, p, k) => s + p / (1 + 0.05 / 12) ** (k + 1), 0);
    expect(dollars(cents(npv))).toBe(shop);
  });
});
