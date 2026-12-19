import { describe, expect, it } from "vitest";
import {
  add,
  applyRate,
  cents,
  compare,
  discountFactor,
  footCents,
  footCentsIfSafe,
  formatDecimal,
  halfGrowthBounds,
  halfGrowthFactor,
  isqrt,
  midYearDiscountFactor,
  formatPercent,
  fraction,
  growthFactor,
  mul,
  parsePercent,
  presentValue,
  rate,
  roundHalfUp,
  RATE_SCALE,
  sum,
  toRate,
} from "./exact.js";

/** A rate in basis points, as these tests write most rates: bp(825) is 8.25%. */
const bp = (n: number) => toRate(n * 100);

describe("parsePercent", () => {
  it("reads rates to a ten-thousandth of a percent, as millionths of one", () => {
    expect(parsePercent("8%")).toEqual({ ok: true, rate: 80_000 });
    expect(parsePercent("8.25%")).toEqual({ ok: true, rate: 82_500 });
    expect(parsePercent("6.875%")).toEqual({ ok: true, rate: 68_750 });
    expect(parsePercent("4.875%")).toEqual({ ok: true, rate: 48_750 });
    expect(parsePercent("5.1255%")).toEqual({ ok: true, rate: 51_255 });
    expect(parsePercent("2.5%")).toEqual({ ok: true, rate: 25_000 });
    expect(parsePercent("0.05%")).toEqual({ ok: true, rate: 500 });
    expect(parsePercent("0.0001%")).toEqual({ ok: true, rate: 1 });
    expect(parsePercent("0%")).toEqual({ ok: true, rate: 0 });
    expect(parsePercent("-2%")).toEqual({ ok: true, rate: -20_000 });
    expect(parsePercent("+1.5%")).toEqual({ ok: true, rate: 15_000 });
    expect(parsePercent(" 120% ")).toEqual({ ok: true, rate: 1_200_000 });
    expect(parsePercent("-0%")).toEqual({ ok: true, rate: 0 });
    expect(Object.is((parsePercent("-0%") as { rate: number }).rate, 0)).toBe(true);
  });

  it("explains what's wrong with anything else", () => {
    expect(parsePercent("8.25551%")).toMatchObject({ ok: false, problem: expect.stringMatching(/ten-thousandth of a percent; write it to four places at most/) });
    expect(parsePercent("8")).toMatchObject({ ok: false, problem: expect.stringMatching(/% sign/) });
    expect(parsePercent("8.%")).toMatchObject({ ok: false });
    expect(parsePercent("eight%")).toMatchObject({ ok: false });
    expect(parsePercent("%")).toMatchObject({ ok: false });
  });

  it("writes them back without trailing zeros", () => {
    expect([82_500, 80_000, 25_000, 500, 0, -15_000, 1_200_000, 68_750, 51_255, 1].map((r) => formatPercent(toRate(r)))).toEqual([
      "8.25%", "8%", "2.5%", "0.05%", "0%", "-1.5%", "120%", "6.875%", "5.1255%", "0.0001%",
    ]);
    for (const r of [-99_999, -1, 0, 1, 10, 99, 100, 101, 1234, 9_999, 10_000, 10_001, 68_750]) expect(parsePercent(formatPercent(toRate(r)))).toEqual({ ok: true, rate: r });
  });

  it("can't take a plain number for a rate: a whole number of millionths must be made one", () => {
    // @ts-expect-error A number in basis points isn't a Rate, so old code that passed one fails to compile.
    expect(formatPercent(825)).toBe("0.0825%");
    // @ts-expect-error The same goes for every helper that takes a rate.
    expect(() => discountFactor(8.25, 1)).toThrow(RangeError);
    expect(() => toRate(8.25)).toThrow(RangeError);
    expect(toRate(68_750)).toBe(68_750);
    expect(RATE_SCALE).toBe(1_000_000);
  });
});

describe("fractions", () => {
  it("keep lowest terms and a positive denominator", () => {
    expect(fraction(6, -4)).toEqual({ num: -3n, den: 2n });
    expect(fraction(0, 5)).toEqual({ num: 0n, den: 1n });
    expect(() => fraction(1, 0)).toThrow(RangeError);
    expect(add(fraction(1, 6), fraction(1, 3))).toEqual(fraction(1, 2));
    expect(compare(fraction(2, 3), fraction(3, 5))).toBe(1);
  });
});

describe("roundHalfUp", () => {
  it("rounds halves away from zero, as formatCents does", () => {
    expect(roundHalfUp(fraction(1, 2))).toBe(1);
    expect(roundHalfUp(fraction(3, 2))).toBe(2);
    expect(roundHalfUp(fraction(-1, 2))).toBe(-1);
    expect(roundHalfUp(fraction(-5, 2))).toBe(-3);
    expect(roundHalfUp(fraction(5, 4))).toBe(1);
    expect(roundHalfUp(fraction(-7, 4))).toBe(-2);
    expect(roundHalfUp(fraction(-1, 3))).toBe(0);
    expect(Object.is(roundHalfUp(fraction(-1, 3)), -0)).toBe(false);
  });

  it("refuses an amount too large to be safe", () => {
    expect(() => roundHalfUp(fraction(2n ** 60n))).toThrow(RangeError);
  });
});

describe("discount factors", () => {
  it("are exact fractions", () => {
    expect(discountFactor(bp(1000), 1)).toEqual(fraction(10, 11));
    expect(discountFactor(bp(1000), 2)).toEqual(fraction(100, 121));
    expect(growthFactor(bp(1000), 2)).toEqual(fraction(121, 100));
    expect(growthFactor(bp(825), 0)).toEqual(fraction(1));
    expect(mul(growthFactor(bp(637), 7), discountFactor(bp(637), 7))).toEqual(fraction(1));
  });

  it("match a present value table to four places", () => {
    // Standard tables of 1 / (1 + r)^n.
    expect(formatDecimal(discountFactor(bp(900), 3), 4)).toBe("0.7722");
    expect(formatDecimal(discountFactor(bp(1000), 5), 4)).toBe("0.6209");
    expect(formatDecimal(discountFactor(bp(1200), 10), 4)).toBe("0.3220");
    expect(formatDecimal(discountFactor(bp(800), 30), 4)).toBe("0.0994");
    expect(formatDecimal(discountFactor(bp(500), 1), 4)).toBe("0.9524");
  });

  it("refuse a rate of -100% or less, and part periods", () => {
    expect(() => discountFactor(bp(-10_000), 1)).toThrow(RangeError);
    expect(() => discountFactor(bp(825), 0.5)).toThrow(RangeError);
    expect(() => discountFactor(8.25 as never, 1)).toThrow(RangeError);
    expect(formatDecimal(discountFactor(bp(-5000), 1), 2)).toBe("2.00");
  });
});

describe("present value", () => {
  it("works out hand-worked cases to the cent", () => {
    // $1,100 a year from now at 10% is exactly $1,000.
    expect(presentValue(110_000, bp(1000), 1)).toEqual(cents(100_000));
    // $1,000 three years out at 9%: 1,000 / 1.295029 = 772.1835...
    expect(roundHalfUp(presentValue(100_000, bp(900), 3))).toBe(77_218);
    // $50,000 five years out at 6%: 50,000 / 1.3382255776 = 37,362.9086...
    expect(roundHalfUp(presentValue(5_000_000, bp(600), 5))).toBe(3_736_291);
    // A negative flow rounds the same way on its absolute value.
    expect(roundHalfUp(presentValue(-5_000_000, bp(600), 5))).toBe(-3_736_291);
  });

  it("rounds a total once, not each part", () => {
    // Half a cent three times: 1.5 cents in all, which rounds to 2, while
    // rounding each part first would give 3.
    const parts = [presentValue(1, bp(10_000), 1), presentValue(1, bp(10_000), 1), presentValue(1, bp(10_000), 1)];
    expect(roundHalfUp(sum(parts))).toBe(2);
    expect(parts.map(roundHalfUp).reduce((a, b) => a + b)).toBe(3);
  });

  it("stays exact over long horizons and large amounts", () => {
    const amount = 100_000_000_000; // $1 billion
    const pv = presentValue(amount, bp(825), 50);
    // Growing the exact present value back gives the amount exactly.
    expect(mul(pv, growthFactor(bp(825), 50))).toEqual(cents(amount));
    // The rounded present value is within half a cent of exact.
    const rounded = roundHalfUp(pv);
    const error = add(cents(rounded), { num: -pv.num, den: pv.den });
    expect(compare(error, fraction(1, 2))).toBeLessThanOrEqual(0);
    expect(compare(error, fraction(-1, 2))).toBeGreaterThanOrEqual(0);
  });
});

describe("mid-year factors", () => {
  it("take integer square roots exactly", () => {
    expect([0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n].map(isqrt)).toEqual([0n, 1n, 1n, 1n, 2n, 3n, 4n, 4n]);
    expect(isqrt(10n ** 60n)).toBe(10n ** 30n);
    expect(isqrt(10n ** 60n - 1n)).toBe(10n ** 30n - 1n);
  });

  it("give the half-year growth factor to 30 places", () => {
    // 1.21 is 1.1 squared, so 21% gives exactly 1.1.
    expect(halfGrowthFactor(bp(2100))).toEqual(fraction(11, 10));
    // The square root of 1.09 is 1.04403065089105501...
    expect(formatDecimal(halfGrowthFactor(bp(900)), 17)).toBe("1.04403065089105502");
    expect(formatDecimal(midYearDiscountFactor(bp(900), 1), 4)).toBe("0.9578");
    expect(formatDecimal(midYearDiscountFactor(bp(1000), 5), 4)).toBe("0.6512");
  });

  it("bound the square root from both sides, a unit in the last place apart, and meet where it is exact", () => {
    for (const r of [90_000, 112_500, 1, 68_750, 999_999, -500_000, 10_000_000]) {
      const { low, high } = halfGrowthBounds(toRate(r));
      const square = fraction(1_000_000 + r, 1_000_000);
      expect(compare(mul(low, low), square)).toBe(-1);
      expect(compare(mul(high, high), square)).toBe(1);
      expect(compare(high, low)).toBe(1);
      expect(high).toEqual(add(low, fraction(1, 10n ** 33n)));
      expect(low).toEqual(halfGrowthFactor(toRate(r)));
    }
    for (const r of [0, 210_000, -190_000]) {
      const { low, high } = halfGrowthBounds(toRate(r));
      expect(high).toBe(low);
    }
    // More places narrow the bounds.
    const { low, high } = halfGrowthBounds(bp(900), 60);
    expect(high).toEqual(add(low, fraction(1, 10n ** 63n)));
    expect(compare(low, halfGrowthBounds(bp(900)).low)).toBe(1);
  });
});

describe("footCents", () => {
  it("makes rounded parts add up to their total rounded once", () => {
    const half = fraction(1, 2);
    // Three halves round to 1 each, a cent over their total of 2; on a tie the earliest part gives it back.
    expect(footCents([half, half, half])).toEqual({ parts: [0, 1, 1], total: 2 });
    expect(footCents([fraction(-1, 2), fraction(-1, 2), fraction(-1, 2)])).toEqual({ parts: [0, -1, -1], total: -2 });
    expect(footCents([fraction(10, 3), fraction(10, 3), fraction(10, 3)])).toEqual({ parts: [4, 3, 3], total: 10 });
  });

  it("reaches a total given from elsewhere", () => {
    expect(footCents([fraction(5, 2), fraction(5, 2)], 6)).toEqual({ parts: [3, 3], total: 6 });
  });

  it("gives no parts a total of 0, and refuses any other total for them", () => {
    expect(footCents([])).toEqual({ parts: [], total: 0 });
    expect(footCents([], 0)).toEqual({ parts: [], total: 0 });
    expect(() => footCents([], 5)).toThrow(RangeError);
    expect(footCentsIfSafe([])).toEqual({ parts: [], total: 0 });
    expect(footCentsIfSafe([], 0)).toEqual({ parts: [], total: 0 });
    expect(footCentsIfSafe([], 5)).toBeUndefined();
  });

  it("always gives parts that add up to the total", () => {
    for (let n = 1; n <= 6; n++) {
      for (let seed = 1; seed <= 40; seed++) {
        const parts = Array.from({ length: n }, (_, i) => fraction((seed * 7919 + i * 104729) % 100_003 - 50_000, 1 + ((seed + i) % 7)));
        const footed = footCents(parts);
        expect(footed.parts.reduce((a, b) => a + b, 0)).toBe(footed.total);
        const shifted = footCents(parts, footed.total + 3);
        expect(shifted.parts.reduce((a, b) => a + b, 0)).toBe(footed.total + 3);
        expect(Object.keys(shifted.parts)).toHaveLength(n);
      }
    }
  });
});

describe("rates to four places of a percent", () => {
  it("give exact growth and discount factors", () => {
    // 6.875% is 11/160 exactly.
    expect(growthFactor(toRate(68_750), 1)).toEqual(fraction(171, 160));
    expect(discountFactor(toRate(48_750), 2)).toEqual(fraction(160_000 * 160_000 / 64, 167_800 * 167_800 / 64));
    expect(applyRate(100_000_000, toRate(51_250))).toEqual(cents(5_125_000));
    expect(formatDecimal(rate(toRate(68_751)), 6)).toBe("0.068751");
  });
});

describe("applyRate", () => {
  it("takes an exact share", () => {
    expect(applyRate(120_000_000, bp(1500))).toEqual(cents(18_000_000));
    expect(roundHalfUp(applyRate(33_333, bp(2500)))).toBe(8333);
    expect(applyRate(fraction(1, 3), bp(5000))).toEqual(fraction(1, 6));
  });
});

describe("formatDecimal", () => {
  it("rounds half up on the absolute value", () => {
    expect(formatDecimal(fraction(-2, 3), 2)).toBe("-0.67");
    expect(formatDecimal(fraction(1, 8), 2)).toBe("0.13");
    expect(formatDecimal(fraction(-1, 8), 2)).toBe("-0.13");
    expect(formatDecimal(fraction(-1, 1000), 2)).toBe("0.00");
    expect(formatDecimal(fraction(5, 2), 0)).toBe("3");
    expect(formatDecimal(fraction(12_345, 1), 1)).toBe("12345.0");
  });
});
