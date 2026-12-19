import { readFileSync } from "node:fs";
import { diagnose, parse, registerPack, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bondSamples } from "../../../../examples/bonds.ts";
import type { ExpectedBond, ExpectedRow } from "../../../../examples/bonds.ts";
import { intermediatePack } from "../index.js";
import { formatDecimal, fraction, mul } from "../rates.js";
import { bondsOf } from "./read.js";
import { accruedAtIssue, annualRate, bondSchedule } from "./schedule.js";
import type { BondRow } from "./schedule.js";

/**
 * The bonds in examples/bonds.entrypad against the figures
 * examples/bonds.ts works out without Entrypad's code, by other routes: the
 * closed-form price, Newton's method for the effective rate, its own day
 * counts.
 */
const dir = new URL("../../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8").replace(/\r\n/g, "\n");
const expected = (JSON.parse(read("bonds.expected.json")) as { bonds: ExpectedBond[] }).bonds;

/** "12,345.67" to cents, without the code under test. */
const cents = (dollars: string) => {
  const negative = dollars.startsWith("-");
  const [whole, frac = "00"] = dollars.replace(/[-,]/g, "").split(".");
  const c = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return negative ? -c : c;
};

const rowOf = (r: ExpectedRow): Partial<BondRow> => ({
  number: r.number,
  date: r.date,
  opening: cents(r.opening),
  coupon: cents(r.coupon),
  interest: cents(r.interest),
  amortization: cents(r.amortization),
  retired: cents(r.retired),
  closing: cents(r.closing),
});
const shownRow = (r: BondRow): Partial<BondRow> => ({
  number: r.number,
  date: r.date,
  opening: r.opening,
  coupon: r.coupon,
  interest: r.interest,
  amortization: r.amortization,
  retired: r.retired,
  closing: r.closing,
});

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

describe("examples/bonds.entrypad", () => {
  it("is what the generator writes, and reads with no findings", () => {
    expect(read("bonds.entrypad")).toBe(bondSamples()[0]!.text);
    expect(JSON.parse(read("bonds.expected.json"))).toEqual(JSON.parse(JSON.stringify(bondSamples()[0]!.expected)));
    const { book, diagnostics } = parse(read("bonds.entrypad"));
    expect(diagnostics).toEqual([]);
    expect(diagnose(book)).toEqual([]);
    expect(bondsOf(book).map((b) => b.name)).toEqual(expected.map((e) => e.name));
  });

  const bonds = () => bondsOf(parse(read("bonds.entrypad")).book);

  for (const [i, want] of expected.entries()) {
    describe(want.name, () => {
      it("has the generator's price, carrying amount and effective rate", () => {
        const s = bondSchedule(bonds()[i]!)!;
        expect(s.coupon).toBe(cents(want.coupon));
        expect(s.price).toBe(cents(want.price));
        expect(s.carrying).toBe(cents(want.carrying));
        expect(s.periods).toBe(want.periods);
        expect(`${formatDecimal(fraction(BigInt(s.price) * 100n, BigInt(s.bond.face)), 2)}%`).toBe(want.priceOfFace);
        expect(s.solved?.toString() ?? null).toBe(want.rate.m);
        expect(formatDecimal(s.rate, 14)).toBe(want.rate.perPeriod);
        expect(`${formatDecimal(mul(annualRate(s), fraction(100)), 2)}%`).toBe(want.rate.annual);
      });

      it("has the generator's schedule to the cent in every row", () => {
        const s = bondSchedule(bonds()[i]!)!;
        expect(s.rows.map(shownRow)).toEqual(want.rows.map(rowOf));
        expect(s.totalInterest).toBe(cents(want.totalInterest));
        expect(
          s.retirements.map((r) => ({
            date: r.date,
            face: r.face,
            price: r.price,
            carrying: r.carrying,
            retiredCarrying: r.retiredCarrying,
            couponToDate: r.couponToDate,
            amortizationToDate: r.amortizationToDate,
            interestToDate: r.interestToDate,
            gain: r.gain,
          })),
        ).toEqual(
          want.retirements.map((r) => ({
            date: r.date,
            face: cents(r.face),
            price: cents(r.price),
            carrying: cents(r.carrying),
            retiredCarrying: cents(r.retiredCarrying),
            couponToDate: cents(r.couponToDate),
            amortizationToDate: cents(r.amortizationToDate),
            interestToDate: cents(r.interestToDate),
            gain: cents(r.gain),
          })),
        );
      });

      if (want.straightLine) {
        it("has the generator's straight-line schedule", () => {
          const s = bondSchedule(bonds()[i]!, { method: "straight-line" })!;
          expect(s.rows.map(shownRow)).toEqual(want.straightLine!.rows.map(rowOf));
        });
      }

      if (want.accruedInterest) {
        it("has the generator's accrued interest at issue under both day counts", () => {
          const bond = bonds()[i]!;
          expect(accruedAtIssue(bond, "30/360")).toBe(cents(want.accruedInterest!["30/360"]));
          expect(accruedAtIssue(bond, "actual/actual")).toBe(cents(want.accruedInterest!["actual/actual"]));
          expect(shownRow(bondSchedule(bond, { dayCount: "actual/actual" })!.rows[0]!)).toEqual(rowOf(want.actualFirstRow!));
        });
      }
    });
  }
});

describe("the hand-worked figures", () => {
  const byName = (name: string) => expected.find((e) => e.name === name)!;

  it("price the Series A discount at 92,278.27 and the premium at 105,154.19", () => {
    expect(byName("Series A notes").price).toBe("92,278.27");
    expect(byName("Premium notes").price).toBe("105,154.19");
  });

  it("find the term bonds' effective rate as 3.311241213133% a period, 6.62% a year", () => {
    expect(byName("Term bonds").rate).toEqual({ perPeriod: "0.03311241213133", m: "3311241213133", annual: "6.62%" });
    const rows = byName("Term bonds").rows;
    expect(rows.slice(0, 3).map((r) => r.interest)).toEqual(["6,324.47", "6,335.21", "6,346.31"]);
    expect([rows[18]!.opening, rows[18]!.interest, rows[19]!.opening, rows[19]!.interest]).toEqual(["198,814.24", "6,583.22", "199,397.46", "6,602.54"]);
  });

  it("retire the Series A notes at a loss of 2,329.47 on 1 July 2028, or 2,068.29 on 1 September", () => {
    expect(byName("Series A notes, called").retirements[0]!.gain).toBe("-2,329.47");
    expect(byName("Series A notes, called between coupons").retirements[0]).toMatchObject({
      carrying: "95,931.71",
      amortizationToDate: "261.18",
      interestToDate: "1,594.51",
      gain: "-2,068.29",
    });
  });

  it("take 750.00 of accrued interest on the mortgage bonds sold on 1 April", () => {
    expect(byName("Mortgage bonds").accruedInterest!["30/360"]).toBe("750.00");
    expect(byName("Mortgage bonds").rows[0]!.interest).toBe("750.00");
  });
});

describe("Excel's PV and RATE, in floating point (a test only: no figure shown comes from them)", () => {
  const pv = (rate: number, n: number, pmt: number, fv: number) => (pmt * (1 - (1 + rate) ** -n)) / rate + fv * (1 + rate) ** -n;

  it("agree with every price from a yield to the cent", () => {
    for (const [i, bond] of bondsOf(parse(read("bonds.entrypad")).book).entries()) {
      if (bond.yield === undefined) continue;
      const q = bond.payments === "semiannually" ? 2 : 1;
      const n = bond.term / (12 / q);
      const c = (bond.face * bond.coupon) / 1_000_000 / q;
      expect(Math.round(pv(bond.yield / 1_000_000 / q, n, c, bond.face)), expected[i]!.name).toBe(cents(expected[i]!.price));
    }
  });

  it("give the price ROUND(PV()) gives for coupons and yields to four places of a percent", () => {
    // =ROUND(PV(5.125%/2, 20, -2437.5, -100000), 2) is 98,062.81; worked with exact fractions, 98,062.8100,
    // 608,677.6407 and 231,749.9803.
    const priced = (line: string) => bondSchedule(bondsOf(parse(`${line}\n`).book)[0]!)!.price;
    expect(priced('bond "A" face 100,000 coupon 4.875% yield 5.125% term 10 years payments semiannually from 2026-01-01')).toBe(9_806_281);
    expect(priced('bond "B" face 500,000 coupon 6.875% yield 5.125% term 20 years payments semiannually from 2026-01-01')).toBe(60_867_764);
    expect(priced('bond "C" face 250,000 coupon 5.125% yield 6.875% term 5 years payments semiannually from 2026-01-01')).toBe(23_174_998);
    // And the floating point PV agrees to the cent.
    const pv = (rate: number, n: number, pmt: number, fv: number) => (pmt * (1 - (1 + rate) ** -n)) / rate + fv * (1 + rate) ** -n;
    expect(Math.round(pv(0.05125 / 2, 20, 2437.5, 100_000) * 100)).toBe(9_806_281);
  });

  it("agree with RATE for the term bonds to well within a basis point", () => {
    const s = bondSchedule(bondsOf(parse(read("bonds.entrypad")).book).find((b) => b.name === "Term bonds")!)!;
    // RATE(20, 6000, -191000, 200000) by bisection in floating point.
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 200; k++) {
      const mid = (lo + hi) / 2;
      if (pv(mid, 20, 6000, 200_000) >= 191_000) lo = mid;
      else hi = mid;
    }
    expect(Math.abs(Number(s.solved!) / 1e14 - lo)).toBeLessThan(1e-12);
  });
});
