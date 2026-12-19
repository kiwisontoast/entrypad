import { applyChanges, bookChanges, diagnose, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Book, Diagnostic } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { addDays, bondWindows } from "./check.js";
import { bondLineChanges, bondsOf, bondValueSpans, formatBond, withBond } from "./read.js";
import type { Bond } from "./read.js";
import { fraction, roundHalfUp } from "../rates.js";
import { couponPayment, interestAtSolvedRate, priceFromYield, rateBracket, RATE_SCALE, solveRate } from "./rate.js";
import { bondAt, bondSchedule, periodFraction, spread } from "./schedule.js";
import { toRate } from "../rates.js";

/** A rate in basis points, as these tests write rates: bp(825) is 8.25%. */
const bp = (n: number) => toRate(n * 100);

const read = (text: string) => parse(text);
const SERIES_A = 'bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01';
const one = (line: string) => {
  const r = read(`${line}\n`);
  return { bond: bondsOf(r.book)[0], diagnostics: r.diagnostics, book: r.book };
};
const findings = (line: string) => read(`${line}\n`).diagnostics.map((d) => ({ code: d.code, message: d.message }));
/** The text a finding points at. */
const at = (text: string, d: Diagnostic) => text.slice(d.target.source!.from, d.target.source!.to);

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

describe("the bond line", () => {
  it("reads every part, in any order, with the accounts as written", () => {
    const { bond, diagnostics } = one(
      'bond "Term bonds" price 194,000 face 200,000 coupon 6% costs 3,000 payments semiannually term 10 years from 2026-01-01 account Bonds Payable discount "Discount on Bonds Payable" premium "Premium on Bonds Payable" interest "Interest Expense" retire 50,000 on 2030-03-01 for 49,000 retire 50,000 on 2031-01-01 for 51,000',
    );
    expect(diagnostics).toEqual([]);
    expect(bond).toMatchObject({
      id: "term-bonds",
      name: "Term bonds",
      face: 20_000_000,
      coupon: bp(600),
      price: 19_400_000,
      costs: 300_000,
      term: 120,
      payments: "semiannually",
      from: "2026-01-01",
      account: "bonds-payable",
      discount: "discount-on-bonds-payable",
      premium: "premium-on-bonds-payable",
      interest: "interest-expense",
      retire: [
        { face: 5_000_000, on: "2030-03-01", price: 4_900_000 },
        { face: 5_000_000, on: "2031-01-01", price: 5_100_000 },
      ],
    });
    expect(bond!.yield).toBeUndefined();
  });

  it("leaves out the accounts it doesn't name, so the defaults apply", () => {
    const { bond } = one(SERIES_A);
    expect(bond).toEqual({
      id: "series-a-notes",
      name: "Series A notes",
      face: 10_000_000,
      coupon: bp(800),
      yield: bp(1000),
      term: 60,
      payments: "semiannually",
      from: "2026-01-01",
      source: { from: 0, to: SERIES_A.length },
    });
  });

  it("reads a term in months, annual coupons, a zero coupon and a sale date between interest dates", () => {
    expect(one('bond "Notes" face 10,000 coupon 0% yield 6% term 36 months payments annually from 2026-01-31').bond).toMatchObject({ term: 36, coupon: bp(0), payments: "annually" });
    expect(one('bond "Mortgage bonds" face 50,000 coupon 6% price 50,000 term 10 years payments semiannually from 2026-01-01 issued 2026-04-01').bond).toMatchObject({ issued: "2026-04-01" });
    // A yield equal to the coupon rate prices the bonds at par, so they can be sold between interest dates.
    expect(one('bond "Mortgage bonds" face 50,000 coupon 6% yield 6% term 10 years payments semiannually from 2026-01-01 issued 2026-04-01').diagnostics).toEqual([]);
  });

  it("gives two bonds with one name different ids", () => {
    const r = read(`${SERIES_A}\n${SERIES_A}\n`);
    expect(bondsOf(r.book).map((b) => b.id)).toEqual(["series-a-notes", "series-a-notes-2"]);
  });

  const cases: [line: string, code: string, message: string, points?: string][] = [
    ['bond Series A notes face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01', "unreadable-line", 'A bond line starts with the bond\'s name in double quotes. Write it as: bond "Series A notes"'],
    ['bond "Notes" maturing face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01', "unreadable-line", '"maturing" isn\'t part of a bond line', "maturing"],
    ['bond "Notes" face 100,000 face 90,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01', "unreadable-line", "This bond line gives face more than once", "face 90,000"],
    ['bond "Notes" face coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01', "unreadable-line", "Write a value after face"],
    ['bond "Notes" face 0 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01', "invalid-amount", 'The face amount "0" is zero', "0"],
    ['bond "Notes" face -100 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01', "invalid-amount", 'The face amount "-100" is negative'],
    ['bond "Notes" face 100,000 coupon 8 yield 10% term 5 years payments semiannually from 2026-01-01', "invalid-amount", 'The coupon "8" needs a % sign', "8"],
    ['bond "Notes" face 100,000 coupon -1% yield 10% term 5 years payments semiannually from 2026-01-01', "invalid-amount", 'The coupon "-1%" is negative'],
    ['bond "Notes" face 100,000 coupon 8% yield 8.12555% term 5 years payments semiannually from 2026-01-01', "invalid-amount", "goes beyond a ten-thousandth of a percent"],
    ['bond "Notes" face 100,000 coupon 8% yield 10% price 92,000 term 5 years payments semiannually from 2026-01-01', "unreadable-line", "gives both a yield and a price", "92,000"],
    ['bond "Notes" face 100,000 coupon 8% term 5 years payments semiannually from 2026-01-01', "unreadable-line", "has no yield or price"],
    ['bond "Notes" face 100,000 coupon 8% price 0 term 5 years payments semiannually from 2026-01-01', "invalid-amount", 'The price "0" is zero'],
    ['bond "Notes" face 100,000 coupon 8% price 92,000 costs 92,000 term 5 years payments semiannually from 2026-01-01', "invalid-amount", "The issue costs (92,000) must be less than the price (92,000)", "92,000"],
    ['bond "Notes" face 100,000 coupon 8% yield 10% term 5 years from 2026-01-01', "unreadable-line", "This bond line has no payments"],
    ['bond "Notes" face 100,000 coupon 8% yield 10% term 7 months payments semiannually from 2026-01-01', "unreadable-line", "the term must be a whole number of half years", "7 months"],
    ['bond "Notes" face 100,000 coupon 8% yield 10% term 18 months payments annually from 2026-01-01', "unreadable-line", "the term must be a whole number of years"],
    ['bond "Notes" face 100,000 coupon 8% yield 10% term 51 years payments annually from 2026-01-01', "unreadable-line", "A bond's term can be 50 years at most"],
    ['bond "Notes" face 100,000 coupon 8% yield 10% term five years payments annually from 2026-01-01', "unreadable-line", "Write the term as a number of years or months"],
    ['bond "Notes" face 100,000 coupon 8% yield 10% term 5 years payments monthly from 2026-01-01', "unreadable-line", '"monthly" isn\'t a coupon frequency', "monthly"],
    ['bond "Notes" face 100,000 coupon 8% yield 10% term 5 years payments annually from 2026-02-30', "invalid-date", '"2026-02-30" isn\'t a real date', "2026-02-30"],
    ['bond "Notes" face 50,000 coupon 6% price 50,000 term 10 years payments semiannually from 2026-01-01 issued 2026-01-01', "invalid-date", "leave issued out", "2026-01-01"],
    ['bond "Notes" face 50,000 coupon 6% price 50,000 term 10 years payments semiannually from 2026-01-01 issued 2026-07-01', "invalid-date", "before the first coupon (July 1, 2026)"],
    ['bond "Notes" face 50,000 coupon 6% price 49,000 term 10 years payments semiannually from 2026-01-01 issued 2026-04-01', "invalid-amount", "read at par only: write price 50,000", "49,000"],
    ['bond "Notes" face 50,000 coupon 6% yield 7% term 10 years payments semiannually from 2026-01-01 issued 2026-04-01', "invalid-amount", "or a yield equal to the coupon rate, 6%", "7%"],
    ['bond "Notes" face 50,000 coupon 6% price 50,000 costs 500 term 10 years payments semiannually from 2026-01-01 issued 2026-04-01', "unreadable-line", "Issue costs on bonds sold between interest dates aren't supported", "500"],
    ['bond "Notes" face 100,000 coupon 8% price 150,000 term 5 years payments semiannually from 2026-01-01', "invalid-amount", "is more than the bond's coupons and face add up to (140,000), which would need a negative effective rate", "150,000"],
    ['bond "Notes" face 100,000 coupon 8% price 1 term 5 years payments semiannually from 2026-01-01', "invalid-amount", "the effective rate would be over 100% a period"],
    [`${SERIES_A} retire 100,000 at 2028-07-01 for 98,000`, "unreadable-line", "Write a retirement as: retire 100,000 on 2028-07-01 for 98,000"],
    [`${SERIES_A} retire 100,000 on 2031-01-01 for 100,000`, "invalid-date", "before the bonds mature on January 1, 2031", "retire 100,000 on 2031-01-01 for 100,000"],
    [`${SERIES_A} retire 100,000 on 2026-01-01 for 98,000`, "invalid-date", "after the bonds are issued on January 1, 2026"],
    [`${SERIES_A} retire 60,000 on 2028-07-01 for 58,000 retire 50,000 on 2029-01-01 for 49,000`, "invalid-amount", "only 40,000 is outstanding on January 1, 2029", "retire 50,000 on 2029-01-01 for 49,000"],
    [`${SERIES_A} retire 0 on 2028-07-01 for 98,000`, "invalid-amount", 'The face retired "0" is zero'],
    [`${SERIES_A} account Cash`, "unreadable-line", "Cash is an asset account. The account part needs the liability account the bonds are carried in, such as Bonds Payable.", "Cash"],
    [`${SERIES_A} interest "Interest Payable"`, "unreadable-line", "Interest Payable is a liability account. The interest part needs the expense account", '"Interest Payable"'],
    [`${SERIES_A} discount Discount on Bonds Payable`, "unreadable-line", 'The account name "Discount on Bonds Payable" contains "Discount", one of the bond line\'s words, so it needs double quotes: discount "Discount on Bonds Payable"'],
    [`${SERIES_A} interest Bond Interest Expense`, "unreadable-line", 'needs double quotes: interest "Bond Interest Expense"'],
    ['bond "Notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01 "Bonds"', "invalid-date", "isn't a real date with a year"],
    ['bond "Notes face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01', "unreadable-line", "A bond line starts with the bond's name in double quotes"],
  ];
  for (const [line, code, message, points] of cases) {
    it(`flags ${line.slice(line.indexOf('"') >= 0 ? 0 : 0, 90)}... with ${code}`, () => {
      const r = read(`${line}\n`);
      expect(r.diagnostics.map((d) => d.code)).toEqual([code]);
      expect(r.diagnostics[0]!.message).toContain(message);
      if (points) expect(at(`${line}\n`, r.diagnostics[0]!)).toBe(points);
      expect(bondsOf(r.book)).toEqual([]);
    });
  }

  it("keeps an account that isn't in the chart as written, and flags it", () => {
    const r = read(`${SERIES_A} account Series A Bonds\n`);
    expect(r.diagnostics.map((d) => [d.code, d.message])).toEqual([["unknown-account", '"Series A Bonds" isn\'t in the chart']]);
    expect(bondsOf(r.book)[0]!.account).toBe("Series A Bonds");
  });

  it("lists the missing parts", () => {
    expect(findings('bond "Notes" face 100,000 price 95,000')[0]!.message).toContain("This bond line has no coupon or term or payments or from");
  });
});

describe("a bond too large to show", () => {
  const BIG = "face 80,000,000,000,000";
  for (const [what, line] of [
    ["its price", `bond "X" ${BIG} coupon 20% yield 1% term 50 years payments semiannually from 2026-01-01`],
    ["its coupon", `bond "X" ${BIG} coupon 9999% price 80,000,000,000,000 term 5 years payments semiannually from 2026-01-01`],
    ["its total interest", `bond "X" ${BIG} coupon 10% yield 10% term 50 years payments semiannually from 2026-01-01`],
    ["a bond sold between interest dates", `bond "X" ${BIG} coupon 20% yield 1% term 50 years payments semiannually from 2026-01-01 issued 2026-03-01`],
  ] as const) {
    it(`is reported, not thrown, when ${what} is beyond what Entrypad can show`, () => {
      const text = `${line}\n`;
      let r: ReturnType<typeof parse> | undefined;
      expect(() => (r = parse(text))).not.toThrow();
      expect(r!.diagnostics.map((d) => [d.code, d.severity])).toEqual([["bond-too-large", "error"]]);
      expect(r!.diagnostics[0]!.message).toContain("more than $90,071,992,547,409.91, the most Entrypad can show");
      expect(at(text, r!.diagnostics[0]!)).toBe(line);
      expect(bondsOf(r!.book)).toEqual([]);
    });
  }

  it("has no schedule, rather than throwing, when a visual's change makes it too large", () => {
    const bond = one(SERIES_A).bond!;
    expect(() => bondSchedule({ ...bond, face: 8_000_000_000_000_000, coupon: bp(3000), yield: bp(0) })).not.toThrow();
    expect(bondSchedule({ ...bond, face: 8_000_000_000_000_000, coupon: bp(3000), yield: bp(0) })).toBeUndefined();
    expect(bondSchedule({ ...bond, face: 8_000_000_000_000_000, coupon: bp(2000), yield: bp(2000), term: 600 })).toBeUndefined();
  });
});

describe("writing a bond line back", () => {
  const LINE = 'bond "Series A notes" face 100,000 coupon 8% yield 10% term 60 months payments semiannually from 2026-01-01 retire 40,000 on 2028-09-01 for 39,000';
  const text = `book "Notes" period 2026-01-01..2026-12-31\n${LINE}\n`;
  const was = () => bondsOf(read(text).book)[0]!;
  const rewrite = (next: Partial<Bond>) => applyChanges(text, bondLineChanges(text, was(), { ...was(), ...next }, read(text).book.chart));

  it("rewrites only the values that changed, keeping a term in months", () => {
    expect(rewrite({ yield: bp(1025) })).toBe(text.replace("yield 10%", "yield 10.25%"));
    expect(rewrite({ coupon: bp(750), face: 12_000_000 })).toBe(text.replace("coupon 8%", "coupon 7.5%").replace("face 100,000", "face 120,000"));
    expect(rewrite({ term: 72 })).toBe(text.replace("term 60 months", "term 72 months"));
    expect(bondLineChanges(text, was(), { ...was(), yield: bp(1025) }, []).length).toBe(1);
  });

  it("moves, adds and removes retirements in place", () => {
    expect(rewrite({ retire: [{ face: 4_000_000, on: "2028-10-01", price: 3_900_000 }] })).toBe(text.replace("on 2028-09-01", "on 2028-10-01"));
    expect(rewrite({ retire: [...was().retire!, { face: 1_000_000, on: "2029-07-01", price: 1_000_000 }] })).toBe(
      text.replace("for 39,000", "for 39,000 retire 10,000 on 2029-07-01 for 10,000"),
    );
    expect(rewrite({ retire: [] })).toBe(text.replace(" retire 40,000 on 2028-09-01 for 39,000", ""));
  });

  it("writes the whole line afresh when anything else changes", () => {
    expect(rewrite({ name: "Series B notes" })).toBe(
      text.replace(LINE, 'bond "Series B notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01 retire 40,000 on 2028-09-01 for 39,000'),
    );
  });

  it("formats a line that reads back as the same bond", () => {
    for (const line of [
      'bond "Term bonds" face 200,000 coupon 6% price 194,000 costs 3,000 term 10 years payments semiannually from 2026-01-01 retire 50,000 on 2030-03-01 for 49,000 discount "Discount on Bonds Payable" interest "Interest Expense"',
      'bond "Mortgage bonds" face 50,000 coupon 6% price 50,000 term 10 years payments semiannually from 2026-01-01 issued 2026-04-01 account Bonds Payable',
    ]) {
      const { bond, book } = one(line);
      expect(formatBond(bond!, book.chart)).toBe(line);
    }
  });

  it("keeps a name with double quotes in it, writing each one twice", () => {
    const line = 'bond "The ""Blue"" notes" face 50,000 coupon 6% price 50,000 term 10 years payments semiannually from 2026-01-01 account "Bonds ""A"" Payable"';
    const t = `book "Notes" period 2026-01-01..2026-12-31\naccount "Bonds ""A"" Payable" liability\n${line}\n`;
    const r = read(t);
    const bond = bondsOf(r.book)[0]!;
    expect(bond.name).toBe('The "Blue" notes');
    expect(formatBond(bond, r.book.chart)).toBe(line);
    const moved = applyChanges(t, bookChanges(t, r.book, withBond(r.book, { ...bond, from: "2026-02-01" })));
    expect(bondsOf(read(moved).book).map((b) => [b.name, b.from])).toEqual([['The "Blue" notes', "2026-02-01"]]);
  });

  it("carries a visual's change into the text through bookChanges", () => {
    const r = read(text);
    const after: Book = withBond(r.book, { ...bondsOf(r.book)[0]!, coupon: bp(825) });
    expect(applyChanges(text, bookChanges(text, r.book, after))).toBe(text.replace("coupon 8%", "coupon 8.25%"));
  });

  it("finds each part's value in the line's text", () => {
    const spans = bondValueSpans(LINE)!;
    expect(LINE.slice(spans.single.face!.from, spans.single.face!.to)).toBe("100,000");
    expect(LINE.slice(spans.retire[0]!.value.from, spans.retire[0]!.value.to)).toBe("40,000 on 2028-09-01 for 39,000");
    expect(bondValueSpans("bond Series A")).toBeUndefined();
  });
});

describe("the schedule", () => {
  const bond = (over: Partial<Bond> = {}): Bond => ({ ...one(SERIES_A).bond!, ...over });

  it("prices from the yield by discounting each payment, and agrees with the closed form", () => {
    // 4,000 × (1 - 1.05^-10) / 0.05 + 100,000 × 1.05^-10 = 92,278.27.
    expect(priceFromYield(400_000, 10_000_000, 10, bp(1000), 2)).toBe(9_227_827);
    expect(priceFromYield(400_000, 10_000_000, 10, bp(800), 2)).toBe(10_000_000);
    expect(priceFromYield(0, 1_000_000, 3, bp(0), 1)).toBe(1_000_000);
  });

  it("works out the coupon per period on the face, rounded once", () => {
    expect(couponPayment(10_000_000, bp(800), 2)).toBe(400_000);
    expect(couponPayment(333_333, bp(725), 2)).toBe(12_083);
  });

  it("solves the effective rate exactly at par, and refuses rates outside 0% to 100% a period", () => {
    expect(solveRate(150_000, 5_000_000, 20, 5_000_000)).toEqual({ ok: true, m: 3_000_000_000_000n });
    expect(solveRate(400_000, 10_000_000, 10, 14_000_000)).toEqual({ ok: true, m: 0n });
    expect(solveRate(400_000, 10_000_000, 10, 14_000_001)).toEqual({ ok: false, problem: "negative" });
    expect(solveRate(400_000, 10_000_000, 10, 100)).toEqual({ ok: false, problem: "too-high" });
  });

  describe("at the true solved rate", () => {
    /** The rate a period by bisection to 10^-40, worked out here without the code under test: lo / 10^40 <= r < (lo + 1) / 10^40. */
    const S = 10n ** 40n;
    const finely = (coupon: bigint, face: bigint, n: number, carrying: bigint) => {
      const worth = (m: bigint) => {
        let total = 0n;
        let power = 1n;
        for (let k = 1; k <= n; k++) {
          power *= S;
          total = total * (S + m) + coupon * power;
        }
        return total + face * power >= carrying * (S + m) ** BigInt(n);
      };
      let lo = 0n;
      let hi = S;
      while (hi - lo > 1n) {
        const mid = (lo + hi) / 2n;
        if (worth(mid)) lo = mid;
        else hi = mid;
      }
      return lo;
    };
    /** Each period's interest but the last, rounded half up at the true rate: the same at both ends of the fine bracket. */
    const checkRows = (rows: readonly { number: number; opening: number; interest: number }[], lo: bigint) => {
      const rounded = (x: bigint) => (2n * x + S) / (2n * S);
      for (const r of rows.slice(0, -1)) {
        const low = BigInt(r.opening) * lo;
        expect(rounded(low + BigInt(r.opening) - 1n), String(r.number)).toBe(rounded(low));
        expect(BigInt(r.interest), String(r.number)).toBe(rounded(low));
      }
    };

    it("rounds each period's interest at the true rate, however large the bonds", () => {
      // $10,000,000,000 of 8% bonds over 20 years, priced at 92.71234567% of face. The rate to 10^-14 a
      // period was a cent short in period 31: 9,689,863,840.27 times the true rate is 425,368,171.895 and a
      // little more, which rounds up, while times m / 10^14 it rounded down to 425,368,171.89.
      const s = bondSchedule(bond({ face: 1_000_000_000_000, yield: undefined, price: 927_123_456_700, term: 240 }))!;
      expect([s.coupon, s.carrying, s.periods]).toEqual([40_000_000_000, 927_123_456_700, 40]);
      checkRows(s.rows, finely(40_000_000_000n, 1_000_000_000_000n, 40, 927_123_456_700n));
      expect(s.rows[30]).toMatchObject({ opening: 968_986_384_027, interest: 42_536_817_190 });
      expect(s.rows[39]!.closing).toBe(1_000_000_000_000);
      // $20,000,000,000,000 at 1% over 50 years: the rate to 10^-14 a period spans 18 cents of interest on
      // this carrying amount, and rounding at it put the first period's interest 8 cents short of the true rate's.
      const big = bondSchedule(bond({ face: 2_000_000_000_000_000, coupon: bp(100), yield: undefined, price: 1_861_234_567_890_123, term: 600 }))!;
      expect(big.periods).toBe(100);
      checkRows(big.rows, finely(10_000_000_000_000n, 2_000_000_000_000_000n, 100, 1_861_234_567_890_123n));
    });

    it("decides the cent from present values alone, however wide the bracket", () => {
      const opening = 968_986_384_027;
      const from = { c: 40_000_000_000, F: 1_000_000_000_000, n: 40, carrying: 927_123_456_700 };
      const m = solveRate(from.c, from.F, from.n, from.carrying);
      expect(m.ok).toBe(true);
      // The bracket solveRate gives, [m, m + 1) / 10^14, holds the half cent; so does the widest, 0% to 100%.
      expect(interestAtSolvedRate(opening, { ...from, low: (m as { m: bigint }).m, den: RATE_SCALE })).toBe(42_536_817_190);
      expect(interestAtSolvedRate(opening, { ...from, low: 0n, den: 1n })).toBe(42_536_817_190);
      // Narrowed for this face, it no longer does.
      const narrowed = rateBracket(from.c, from.F, from.n, from.carrying, (m as { m: bigint }).m, from.F);
      expect(roundHalfUp(fraction(BigInt(opening) * narrowed.low, narrowed.den))).toBe(42_536_817_190);
      expect(roundHalfUp(fraction(BigInt(opening) * (narrowed.low + 1n), narrowed.den))).toBe(42_536_817_190);
    });
  });

  it("keeps a bond issued at par at face, with interest equal to the coupon", () => {
    const s = bondSchedule(bond({ yield: bp(800) }))!;
    expect(s.rows.every((r) => r.opening === 10_000_000 && r.interest === 400_000 && r.amortization === 0)).toBe(true);
  });

  it("absorbs rounding in the final period, within what half a cent a period can grow to", () => {
    for (const y of [1, 250, 499, 725, 1000, 1337, 1999]) {
      for (const [term, payments] of [[24, "semiannually"], [120, "semiannually"], [600, "semiannually"], [30 * 12, "annually"]] as const) {
        const b = bond({ yield: bp(y), term, payments, face: 12_345_678 });
        const s = bondSchedule(b)!;
        const last = s.rows[s.rows.length - 1]!;
        expect(last.closing).toBe(b.face);
        const j = y / 10_000 / (payments === "semiannually" ? 2 : 1);
        const byRate = Math.round(last.opening * j);
        // Each period's rounding moves the carrying amount by at most half a cent, which then earns interest: half a cent times the sum of (1 + j)^k.
        const bound = 0.5 * Array.from({ length: s.periods + 1 }, (_, k) => (1 + j) ** k).reduce((a, b) => a + b, 0) + 1;
        expect(Math.abs(last.interest - byRate)).toBeLessThanOrEqual(bound);
        if (y <= 1000 && s.periods <= 20) expect(Math.abs(last.interest - byRate)).toBeLessThanOrEqual(s.periods);
        // Every row ties: opening plus amortisation is closing, interest is coupon plus amortisation.
        for (const r of s.rows) {
          expect(r.opening + r.amortization - r.retired).toBe(r.closing);
          expect(r.coupon + r.amortization).toBe(r.interest);
        }
      }
    }
  });

  it("spreads straight-line amortisation in whole cents, the last period taking the rest", () => {
    expect(spread(772_173, 10)).toEqual([...Array(9).fill(77_217), 77_220]);
    expect(spread(-515_419, 3)).toEqual([-171_806, -171_806, -171_807]);
    const s = bondSchedule(bond(), { method: "straight-line" })!;
    expect(s.rows.map((r) => r.interest).slice(0, 2)).toEqual([477_217, 477_217]);
    expect(s.rows[9]!.closing).toBe(10_000_000);
  });

  it("restarts straight-line after a partial retirement, spreading what is left over the periods left", () => {
    const s = bondSchedule(bond({ retire: [{ face: 4_000_000, on: "2028-07-01", price: 3_900_000 }] }), { method: "straight-line" })!;
    const after = s.rows.slice(5);
    expect(after[after.length - 1]!.closing).toBe(6_000_000);
    const amounts = after.map((r) => r.amortization);
    expect(Math.max(...amounts.slice(0, -1)) - Math.min(...amounts.slice(0, -1))).toBe(0);
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(6_000_000 - s.rows[4]!.closing);
  });

  it("puts a date between coupons at its share of the period, by 30/360 or actual days", () => {
    expect(periodFraction("2026-07-01", "2027-01-01", "2026-10-01", 2, "30/360")).toEqual({ num: 1n, den: 2n });
    expect(periodFraction("2026-07-01", "2027-01-01", "2026-10-15", 2, "actual/actual")).toEqual({ num: 53n, den: 92n });
    expect(periodFraction("2026-07-01", "2027-01-01", "2027-01-01", 2, "30/360")).toEqual({ num: 1n, den: 1n });
    // 31 December counts as the 1st of January under 30/360, a whole period from 1 July.
    expect(periodFraction("2026-07-01", "2027-01-01", "2026-12-31", 2, "30/360")).toEqual({ num: 1n, den: 1n });
  });

  it("gives the carrying amount and accrued interest on any date, at the end of the day", () => {
    const s = bondSchedule(bond())!;
    expect(bondAt(s, "2025-12-31")).toMatchObject({ face: 0, carrying: 0, period: 0 });
    // Halfway through period 2 by the end of 30 September (90 days of 180): 644.61 / 2 = 322.305, so 322.31, and half the 4,000 coupon.
    expect(bondAt(s, "2026-09-30")).toMatchObject({ period: 2, carrying: 9_289_218 + 32_231, couponToDate: 200_000, amortizationToDate: 32_231, interestToDate: 232_231 });
    // By the end of the issue date, the first period has accrued that day: 1 day of 180.
    // 613.91 / 180 = 3.41 and 4,000 / 180 = 22.22.
    expect(bondAt(s, "2026-01-01")).toMatchObject({ period: 1, face: 10_000_000, carrying: 9_227_827 + 341, couponToDate: 2_222, interestToDate: 2_563 });
    // On a coupon date the coupon has just been paid: the bonds stand at that period's closing amount, with nothing of the next accrued.
    expect(bondAt(s, "2026-07-01")).toMatchObject({ period: 1, carrying: 9_289_218, couponToDate: 0, amortizationToDate: 0, interestToDate: 0 });
    // The end of the day before maturity has the final period's whole interest, and carries the bonds at face.
    expect(bondAt(s, "2030-12-31")).toMatchObject({ period: 10, carrying: 10_000_000, couponToDate: 400_000, amortizationToDate: 95_237, interestToDate: 495_237 });
    expect(bondAt(s, "2031-01-01")).toMatchObject({ carrying: 10_000_000, interestToDate: 0 });
    expect(bondAt(s, "2031-06-30")).toMatchObject({ carrying: 10_000_000 });
  });

  it("gives a settlement on a date the bonds as accrued to that date, not for it", () => {
    const s = bondSchedule(bond())!;
    expect(bondAt(s, "2026-01-01", { settlement: true })).toMatchObject({ face: 10_000_000, carrying: 9_227_827, interestToDate: 0 });
    expect(bondAt(s, "2026-07-01", { settlement: true })).toMatchObject({ carrying: 9_289_218, interestToDate: 0 });
    expect(bondAt(s, "2026-10-01", { settlement: true })).toMatchObject({ period: 2, carrying: 9_289_218 + 32_231, couponToDate: 200_000, amortizationToDate: 32_231 });
    // A retirement on 1 September 2028 takes the bonds as a settlement that day finds them: 60 days of 180
    // into period 6, carrying 95,931.71 with 261.18 amortised and 1,333.33 of coupon interest.
    const called = bondSchedule(bond({ retire: [{ face: 10_000_000, on: "2028-09-01", price: 9_800_000 }] }))!;
    expect(called.retirements[0]).toMatchObject({ carrying: 9_593_171, couponToDate: 133_333, amortizationToDate: 26_118 });
    expect(bondAt(s, "2028-09-01", { settlement: true })).toMatchObject({ carrying: 9_593_171, couponToDate: 133_333, amortizationToDate: 26_118 });
    // At the end of that day the bonds have earned it too: 61 days.
    expect(bondAt(s, "2028-09-01")).toMatchObject({ couponToDate: 135_556 });
  });

  it("has a coupon period's whole interest accrued by the end of its last day, by either day count", () => {
    // $1,000,000 of 6% bonds at par: 30,000.00 a half year.
    const par = (from: string) => bond({ face: 100_000_000, coupon: bp(600), yield: undefined, price: 100_000_000, term: 120, from });
    const accrued = (from: string, dayCount: "30/360" | "actual/actual", date: string, options = {}) => bondAt(bondSchedule(par(from), { dayCount })!, date, options).couponToDate;
    // The period from 1 July 2026 to the 1 January 2027 coupon ends with 31 December: 184 days, all accrued
    // by the end of it. Up to that day but not for it, as a settlement takes it, is 183/184: 29,836.96.
    expect(accrued("2026-01-01", "actual/actual", "2026-12-31")).toBe(3_000_000);
    expect(accrued("2026-01-01", "actual/actual", "2026-12-31", { settlement: true })).toBe(2_983_696);
    // The 1 January to 1 July period ends with 30 June: 181 days, or 180 by 30/360, all accrued.
    // Before this, both left out the last day: 180/181 (29,834.25) and 179/180 (29,833.33).
    expect(accrued("2026-01-01", "actual/actual", "2026-06-30")).toBe(3_000_000);
    expect(accrued("2026-01-01", "30/360", "2026-06-30")).toBe(3_000_000);
    expect(accrued("2026-01-01", "30/360", "2026-06-30", { settlement: true })).toBe(2_983_333);
    // 30/360 counts an end on the 31st as the 1st of the next month, so 31 December was already a whole period.
    expect(accrued("2026-01-01", "30/360", "2026-12-31")).toBe(3_000_000);
    expect(accrued("2026-01-01", "30/360", "2026-12-31", { settlement: true })).toBe(3_000_000);
    // Part way: 15 December 2026 to 15 June 2027 is 182 days, and the end of 31 December is 17 of them:
    // 30,000 × 17/182 = 2,802.20. By 30/360 it is 16 days of 180 by the end of either 30 or 31 December, 2,666.67.
    expect(accrued("2025-12-15", "actual/actual", "2026-12-31")).toBe(280_220);
    expect(accrued("2025-12-15", "30/360", "2026-12-30")).toBe(266_667);
    expect(accrued("2025-12-15", "30/360", "2026-12-31")).toBe(266_667);
    // On a coupon date the coupon has just been paid, so nothing of the next period has accrued yet.
    expect(accrued("2026-01-01", "actual/actual", "2026-07-01")).toBe(0);
  });

  it("reaches the face left at the end of the day before maturity after a retirement in the final period", () => {
    // At a yield of 3.42%, the rest of the final period's amortisation on the 60,000 left, pro rata, comes to a cent
    // short of face, 59,999.99; the final period takes the rounding, and so does the position.
    const s = bondSchedule(bond({ yield: bp(342), retire: [{ face: 4_000_000, on: "2030-09-01", price: 3_900_000 }] }), { dayCount: "actual/actual" })!;
    expect(s.rows[9]!.closing).toBe(6_000_000);
    expect(bondAt(s, "2030-12-31")).toMatchObject({ face: 6_000_000, carrying: 6_000_000, couponToDate: s.rows[9]!.coupon, interestToDate: s.rows[9]!.interest });
  });

  it("takes accrued interest at issue off the first period's interest", () => {
    const { bond: b } = one('bond "Mortgage bonds" face 50,000 coupon 6% price 50,000 term 10 years payments semiannually from 2026-01-01 issued 2026-04-01');
    const s = bondSchedule(b!)!;
    expect(s.accrued).toBe(75_000);
    expect(s.rows[0]).toMatchObject({ coupon: 150_000, interest: 75_000 });
    expect(s.events.slice(0, 2).map((e) => [e.kind, e.date, e.interest, e.carryingChange])).toEqual([
      ["issue", "2026-04-01", 0, 5_000_000],
      ["coupon", "2026-07-01", 75_000, 0],
    ]);
    // By the end of 30 April, 120 days of 180: 1,000.00 of coupon interest, less the 750.00 the buyers paid.
    expect(bondAt(s, "2026-04-30")).toMatchObject({ interestToDate: 100_000 - 75_000 });
  });

  it("lists the events in date order, each with what it recognises", () => {
    const s = bondSchedule(bond({ retire: [{ face: 4_000_000, on: "2028-09-01", price: 3_900_000 }] }))!;
    const kinds = s.events.map((e) => `${e.kind} ${e.date}`);
    expect(kinds.slice(0, 2)).toEqual(["issue 2026-01-01", "coupon 2026-07-01"]);
    expect(kinds.slice(5, 8)).toEqual(["coupon 2028-07-01", "retirement 2028-09-01", "coupon 2029-01-01"]);
    // Over the bond's life, the carrying amount rises from the price to what is left at maturity.
    const total = s.events.reduce((sum, e) => sum + e.carryingChange, 0);
    expect(total).toBe(6_000_000);
    expect(s.events.reduce((sum, e) => sum + e.interest, 0)).toBe(s.totalInterest);
  });
});

describe("bond-mismatch", () => {
  const BOOK = `book "Copperline Fabrication" period 2026-01-01..2026-12-31
${SERIES_A}

Jan 1 Issue the Series A notes
  Cash 92,278.27
  Discount on Bonds Payable 7,721.73
    Bonds Payable 100,000

Jul 1 Pay the coupon
  Interest Expense 4,613.91
    Discount on Bonds Payable 613.91
    Cash 4,000

Dec 31 Accrue interest [adjusting]
  Interest Expense 4,644.61
    Discount on Bonds Payable 644.61
    Interest Payable 4,000
`;
  const hints = (text: string) => {
    const r = read(text);
    expect(r.diagnostics).toEqual([]);
    return diagnose(r.book, r.resolved).filter((d) => d.code.startsWith("bond-"));
  };
  const fixed = (text: string, d: Diagnostic) => {
    const r = read(text);
    const after = d.fixes![0]!.apply(r.book);
    return diagnose(after, r.resolved).filter((x) => x.code.startsWith("bond-"));
  };

  it("is quiet for a book that follows the schedule", () => {
    expect(hints(BOOK)).toEqual([]);
  });

  it("flags interest that differs, and its fix moves the discount line with it", () => {
    const text = BOOK.replace("Interest Expense 4,613.91\n    Discount on Bonds Payable 613.91", "Interest Expense 4,600\n    Discount on Bonds Payable 600");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Series A notes schedule has $4,613.91 of interest expense for the coupon due July 1, 2026, and the book records $4,600.00 in Interest Expense for it",
      "The Series A notes schedule raises the carrying amount by $613.91 with the coupon due July 1, 2026, and the book's entries in Bonds Payable, Discount on Bonds Payable and Premium on Bonds Payable raise it by $600.00",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Change the interest expense to $4,613.91"]);
    expect(at(text, found[0]!)).toBe("4,600");
    expect(fixed(text, found[0]!)).toEqual([]);
  });

  it("flags amortisation that differs when the interest is right, and fixes it against the cash", () => {
    const text = BOOK.replace("Discount on Bonds Payable 613.91\n    Cash 4,000", "Discount on Bonds Payable 600\n    Cash 4,013.91");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Series A notes schedule raises the carrying amount by $613.91 with the coupon due July 1, 2026, and the book's entries in Bonds Payable, Discount on Bonds Payable and Premium on Bonds Payable raise it by $600.00",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Change the amortization to $613.91"]);
    expect(fixed(text, found[0]!)).toEqual([]);
  });

  it("flags a coupon not recorded once its window has closed, and offers to add it", () => {
    const text = BOOK.replace("Jul 1 Pay the coupon\n  Interest Expense 4,613.91\n    Discount on Bonds Payable 613.91\n    Cash 4,000\n", "");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Series A notes schedule has $4,613.91 of interest expense for the coupon due July 1, 2026, and the book records none of it",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Add an entry recording the coupon due July 1, 2026"]);
    expect(fixed(text, found[0]!)).toEqual([]);
  });

  it("counts a coupon recorded within the grace days, and not with none", () => {
    const late = BOOK.replace("Jul 1 Pay the coupon", "Jul 6 Pay the coupon");
    expect(hints(late)).toEqual([]);
    expect(hints(`set bond.graceDays 0\n${late}`).map((d) => d.message)[0]).toContain("and the book records none of it");
  });

  it("checks the issue: the face, the discount and the cash", () => {
    const discount = BOOK.replace("Cash 92,278.27\n  Discount on Bonds Payable 7,721.73", "Cash 92,000\n  Discount on Bonds Payable 8,000");
    const found = hints(discount);
    expect(found.map((d) => d.message)).toEqual([
      "The Series A notes schedule records a discount of $7,721.73 at issue on January 1, 2026, and the book records a discount of $8,000.00 in Discount on Bonds Payable and Premium on Bonds Payable",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Change the entry to the scheduled issue of the Series A notes"]);
    expect(fixed(discount, found[0]!)).toEqual([]);

    const face = BOOK.replace("    Bonds Payable 100,000", "    Bonds Payable 99,000\n    Interest Payable 1,000");
    expect(hints(face).map((d) => d.message)).toEqual([
      "The Series A notes schedule records $100,000.00 of face in Bonds Payable at issue on January 1, 2026, and the book records $99,000.00",
    ]);

    const missing = BOOK.replace("Jan 1 Issue the Series A notes\n  Cash 92,278.27\n  Discount on Bonds Payable 7,721.73\n    Bonds Payable 100,000\n", "Jan 2 Counter sales\n  Cash 50\n    Sales Revenue\n");
    const none = hints(missing);
    expect(none[0]!.message).toBe("The Series A notes schedule records $100,000.00 of face in Bonds Payable at issue on January 1, 2026, and the book records none of it");
    expect(none[0]!.fixes!.map((f) => f.label)).toEqual(["Add an entry issuing the Series A notes on January 1, 2026"]);
    expect(fixed(missing, none[0]!)).toEqual([]);
  });

  it("takes issue costs and accrued interest into the cash at issue", () => {
    const costs = `book "Term" period 2026-01-01..2026-12-31
bond "Term bonds" face 200,000 coupon 6% price 194,000 costs 3,000 term 10 years payments semiannually from 2026-01-01

Jan 1 Issue the term bonds
  Cash 194,000
  Discount on Bonds Payable 6,000
    Bonds Payable 200,000

Jan 1 Pay the issue costs
  Discount on Bonds Payable 3,000
    Cash 3,000

Jul 1 Pay the coupon
  Interest Expense 6,324.47
    Discount on Bonds Payable 324.47
    Cash 6,000
`;
    expect(hints(costs)).toEqual([]);
    expect(hints(costs.replace("Discount on Bonds Payable 3,000\n    Cash 3,000", "Bond Issue Costs 3,000\n    Cash 3,000").replace('book "Term"', 'account "Bond Issue Costs" asset\nbook "Term"'))[0]!.message).toContain(
      "records a discount of $9,000.00, after issue costs of $3,000.00, at issue on January 1, 2026, and the book records a discount of $6,000.00",
    );
  });

  describe("accrued interest at issue", () => {
    const MORTGAGE = (setting: string, issue: string, coupon: string) => `${setting}book "Mortgage" period 2026-01-01..2026-12-31
bond "Mortgage bonds" face 50,000 coupon 6% price 50,000 term 10 years payments semiannually from 2026-01-01 issued 2026-04-01

Apr 1 Sell the mortgage bonds between interest dates
  Cash 50,750
    Bonds Payable 50,000
    ${issue} 750

Jul 1 Pay the coupon
${coupon}
    Cash 1,500

Aug 1 Counter sales
  Cash 100
    Sales Revenue
`;
    it("is quiet when the interest goes to Interest Payable and the coupon pays it off", () => {
      expect(hints(MORTGAGE("", "Interest Payable", "  Interest Payable 750\n  Interest Expense 750"))).toEqual([]);
    });
    it("is quiet when the interest goes to Interest Expense with that setting", () => {
      expect(hints(MORTGAGE("set bond.accruedInterest interest-expense\n", "Interest Expense", "  Interest Expense 1,500"))).toEqual([]);
      // With the default, the issue's entry shouldn't touch Interest Expense. (The coupon's entry posts only to cash, so for bonds at par
      // in the shared account it isn't the bond's own entry, and its interest isn't compared.)
      expect(hints(MORTGAGE("", "Interest Expense", "  Interest Expense 1,500")).map((d) => d.message)).toEqual([
        "The Mortgage bonds schedule has no interest expense for the issue on April 1, 2026, and the book records a credit of $750.00 in Interest Expense",
      ]);
      // In an interest account of their own, every line is the bonds', so the coupon is compared too.
      const own = (setting: string) =>
        MORTGAGE(`${setting}account "Mortgage Bond Interest" expense\n`, "Mortgage Bond Interest", "  Mortgage Bond Interest 1,500").replace(
          "issued 2026-04-01",
          'issued 2026-04-01 interest "Mortgage Bond Interest"',
        );
      expect(hints(own("set bond.accruedInterest interest-expense\n"))).toEqual([]);
      expect(hints(own("")).map((d) => d.message)).toEqual([
        "The Mortgage bonds schedule has no interest expense for the issue on April 1, 2026, and the book records a credit of $750.00 in Mortgage Bond Interest",
        "The Mortgage bonds schedule has $750.00 of interest expense for the coupon due July 1, 2026, and the book records $1,500.00 in Mortgage Bond Interest for it",
      ]);
    });
  });

  describe("retirements", () => {
    const CALLED = (loss: string, cash: string) => `book "Called" period 2028-01-01..2028-12-31
bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01 retire 100,000 on 2028-07-01 for 98,000

Jan 1 Pay the coupon
  Interest Payable 4,000
    Cash 4,000

Jul 1 Pay the coupon
  Interest Expense 4,746.22
    Discount on Bonds Payable 746.22
    Cash 4,000

Jul 1 Call the Series A notes
  Bonds Payable 100,000
  Loss on Extinguishment of Debt ${loss}
    Discount on Bonds Payable 4,329.47
    Cash ${cash}

Aug 1 Counter sales
  Cash 100
    Sales Revenue
`;
    it("is quiet when the loss and the carrying amount retired follow the schedule", () => {
      expect(hints(CALLED("2,329.47", "98,000"))).toEqual([]);
    });
    it("flags a loss that differs, with a fix that rewrites the retirement", () => {
      const text = CALLED("2,000", "97,670.53");
      const found = hints(text);
      expect(found.map((d) => d.message)).toEqual([
        "The Series A notes schedule has a loss of $2,329.47 on the bonds retired July 1, 2028, and the book records a loss of $2,000.00",
      ]);
      expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Change the entry to the scheduled retirement, with a loss of $2,329.47"]);
      expect(fixed(text, found[0]!)).toEqual([]);
    });
  });

  it("leaves the carrying amount alone when two bonds share their accounts", () => {
    const two = BOOK.replace(SERIES_A, `${SERIES_A}\nbond "Series B notes" face 50,000 coupon 8% yield 8% term 5 years payments semiannually from 2026-01-01 interest "Bond Interest"`).replace('book "Copperline', 'account "Bond Interest" expense\nbook "Copperline');
    const text = two.replace("Discount on Bonds Payable 613.91\n    Cash 4,000", "Discount on Bonds Payable 600\n    Cash 4,013.91");
    expect(hints(text).filter((d) => d.message.startsWith("The Series A notes"))).toEqual([]);
  });

  describe("interest that isn't the bond's", () => {
    /** The book above, with a bank loan's interest paid in the first coupon's window: no loan line, just the entry. */
    const LOAN = BOOK.replace("Dec 31 Accrue interest", "Mar 31 Interest on the bank loan\n  Interest Expense 50\n    Cash 50\n\nDec 31 Accrue interest");
    const OWN = (text: string) =>
      text
        .replace(SERIES_A, `${SERIES_A} interest "Bond Interest"`)
        .replace('book "Copperline', 'account "Bond Interest" expense\nbook "Copperline')
        .replace("Interest Expense 4,613.91", "Bond Interest 4,613.91")
        .replace("Interest Expense 4,644.61", "Bond Interest 4,644.61");
    const interestHints = (book: Book, text: string) => diagnose(book, read(text).resolved).filter((d) => d.code === "bond-mismatch" && d.message.includes("of interest expense"));

    it("leaves out interest in entries that post to none of the bond's accounts, such as a bank loan's", () => {
      expect(hints(LOAN)).toEqual([]);
    });

    it("still finds the bond's own interest that differs beside it", () => {
      const text = LOAN.replace("Interest Expense 4,613.91\n    Discount on Bonds Payable 613.91", "Interest Expense 4,600\n    Discount on Bonds Payable 600");
      expect(hints(text).map((d) => d.message).find((m) => m.includes("of interest expense"))).toBe(
        "The Series A notes schedule has $4,613.91 of interest expense for the coupon due July 1, 2026, and the book records $4,600.00 in Interest Expense for it",
      );
    });

    it("counts every line in an interest account the bond names for itself", () => {
      expect(hints(OWN(BOOK))).toEqual([]);
      const extra = OWN(BOOK).replace("Dec 31 Accrue interest", "Mar 31 More interest\n  Bond Interest 50\n    Cash 50\n\nDec 31 Accrue interest");
      expect(hints(extra).map((d) => d.message)[0]).toBe(
        "The Series A notes schedule has $4,613.91 of interest expense for the coupon due July 1, 2026, and the book records $4,663.91 in Bond Interest for it",
      );
    });

    /** The bond's own interest account, with 50 more in it from an entry that posts to none of the bond's accounts. */
    const EXTRA = OWN(BOOK).replace("Dec 31 Accrue interest", "Mar 31 Interest on something else\n  Bond Interest 50\n    Cash 50\n\nDec 31 Accrue interest");
    /** A lease that names the bond's interest account, after the bond's line; `set` lines go first. */
    const LEASE = 'payment 1,000 monthly in arrears term 24 months rate 6% from 2026-01-01 interest "Bond Interest"';
    const withLease = (line: string, text = EXTRA, set = "") => {
      const own = `${SERIES_A} interest "Bond Interest"`;
      const t = set + text.replace(own, () => `${own}\n${line}`);
      expect(read(t).diagnostics).toEqual([]);
      return interestHints(read(t).book, t).map((d) => d.message);
    };
    /** The finance pack isn't registered here, so a loan is put in the book as the loan reader would leave it. */
    const withLoan = (loan: object) => {
      const book = read(EXTRA).book;
      return interestHints({ ...book, directives: { ...book.directives, loan: [loan] } }, EXTRA).map((d) => d.message);
    };

    it("still counts every line in the bond's interest account when an operating or short-term lease names it, since neither records interest", () => {
      expect(withLease(`lease "Shop" ${LEASE} type operating`)).toEqual([
        "The Series A notes schedule has $4,613.91 of interest expense for the coupon due July 1, 2026, and the book records $4,663.91 in Bond Interest for it",
      ]);
      // Operating by the classification tests, and with no facts to test, as the lease pack treats both.
      expect(withLease(`lease "Shop" ${LEASE} fair-value 100,000 life 10 years`)).toHaveLength(1);
      expect(withLease(`lease "Shop" ${LEASE}`)).toHaveLength(1);
      // A short-term lease kept off the balance sheet has no liability to accrue interest on.
      expect(withLease(`lease "Stand" ${LEASE.replace("24 months", "12 months")} type finance`, EXTRA, "set lease.shortTerm on\n")).toHaveLength(1);
    });

    it("counts only the bond's own entries when a finance lease or a loan names the same account", () => {
      expect(withLease(`lease "Truck" ${LEASE} type finance`)).toEqual([]);
      // Finance by the classification tests, with no type stated.
      expect(withLease(`lease "Truck" ${LEASE} transfers-ownership`)).toEqual([]);
      expect(withLoan({ id: "bank", name: "Bank", interest: "bond-interest" })).toEqual([]);
      // The bond's own entry is still compared.
      const wrong = EXTRA.replace("Bond Interest 4,613.91\n    Discount on Bonds Payable 613.91\n    Cash 4,000", "Bond Interest 4,600\n    Discount on Bonds Payable 613.91\n    Cash 3,986.09");
      expect(withLease(`lease "Truck" ${LEASE} type finance`, wrong)).toEqual([
        "The Series A notes schedule has $4,613.91 of interest expense for the coupon due July 1, 2026, and the book records $4,600.00 in Bond Interest for it",
      ]);
    });

    it("doesn't compare interest on bonds at par in the shared account, whose coupon entries post only to cash", () => {
      const par = `book "Par" period 2026-01-01..2026-12-31
bond "Par notes" face 50,000 coupon 6% yield 6% term 5 years payments semiannually from 2026-01-01

Jan 1 Issue the par notes [financing]
  Cash 50,000
    Bonds Payable 50,000

Mar 31 Interest on the bank loan
  Interest Expense 50
    Cash 50

Jul 1 Pay the coupon
  Interest Expense 1,500
    Cash 1,500

Aug 1 Counter sales
  Cash 100
    Sales Revenue
`;
      expect(hints(par)).toEqual([]);
    });
  });

  it("puts every day after issue in exactly one window", () => {
    const s = bondSchedule(one(`${SERIES_A} retire 40,000 on 2028-09-01 for 39,000 retire 20,000 on 2029-07-01 for 19,000`).bond!)!;
    for (const grace of [0, 7, 31]) {
      const w = bondWindows(s, grace);
      expect(addDays(w[0]!.after, 1)).toBe("2026-01-01");
      for (let i = 1; i < w.length; i++) expect(w[i]!.after).toBe(w[i - 1]!.upTo);
      for (const x of w) expect(x.upTo >= x.date && x.after < x.date).toBe(true);
      expect(w.map((x) => x.date)).toEqual([...new Set(s.events.map((e) => e.date))]);
    }
  });
});

describe("bond-straight-line", () => {
  const text = (setting: string) => `${setting}book "Notes" period 2026-01-01..2026-12-31\n${SERIES_A}\n`;
  const hints = (t: string) => {
    const r = read(t);
    return diagnose(r.book, r.resolved).filter((d) => d.code === "bond-straight-line");
  };

  it("fires when straight-line interest is more than 1% from effective interest", () => {
    const found = hints(text("set bond.amortization straight-line\n"));
    expect(found.map((d) => d.message)).toEqual([
      // The period that differs most, as a share of the effective interest figure: the last (period 1 is 3.43% away).
      "With straight-line amortization, interest expense on the Series A notes for the coupon due January 1, 2031 is $4,772.20, 3.64% away from $4,952.37 by the effective interest method and more than the 1% the bond.straightLineTolerance setting allows. Straight-line is acceptable only when the results aren't materially different (ASC 835-30-35-4).",
    ]);
  });

  it("is quiet with effective interest, or when the tolerance is wider than the difference", () => {
    expect(hints(text(""))).toEqual([]);
    expect(hints(text("set bond.amortization straight-line\nset bond.straightLineTolerance 5%\n"))).toEqual([]);
  });
});
