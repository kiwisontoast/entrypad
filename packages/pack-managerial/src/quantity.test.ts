import { describe, expect, it } from "vitest";
import { fraction } from "./exact.js";
import type { Fraction } from "./exact.js";
import {
  MAX_PLACES,
  formatMoney,
  formatPercentOf,
  formatQuantity,
  formatRatio,
  formatUnitAmount,
  parseQuantity,
  parseUnitAmount,
  parseWhole,
} from "./quantity.js";

const value = (read: { ok: true; value: Fraction } | { ok: false; problem: string }) => {
  if (!read.ok) throw new Error(`Expected a value, got "${read.problem}"`);
  return read.value;
};
const problem = (read: { ok: boolean; problem?: string }) => (read.ok ? undefined : read.problem);

describe("parseQuantity", () => {
  it.each([
    ["3.2", fraction(16, 5)],
    ["1,000", fraction(1000)],
    ["0.75", fraction(3, 4)],
    ["862.5", fraction(1725, 2)],
    [".5", fraction(1, 2)],
    ["0", fraction(0)],
    ["007", fraction(7)],
    ["10,202.5", fraction(20405, 2)],
    ["1,234,567.8901", fraction(12_345_678_901n, 10_000n)],
    ["999,999,999,999", fraction(999_999_999_999)],
  ])("reads %s exactly", (text, expected) => {
    expect(value(parseQuantity(text))).toEqual(expected);
  });

  it("keeps the value in lowest terms", () => {
    expect(value(parseQuantity("2.50"))).toEqual({ num: 5n, den: 2n });
  });

  it.each([
    ["12.34567", `has more than ${MAX_PLACES} decimal places`],
    ["1,00", "has misplaced commas"],
    ["12,34", "has misplaced commas"],
    ["1,000,", "has misplaced commas"],
    ["5.", "ends with a decimal point"],
    ["$5", "is a quantity, so it can't have a dollar sign"],
    ["-3", "can't be negative here"],
    ["(3)", "can't be negative here"],
    ["3k", "can't use k for thousands here"],
    ["1.5K", "can't use k for thousands here"],
    ["abc", "isn't a number"],
    ["", "isn't a number"],
    ["$", "isn't a number"],
    ["1e3", "isn't a number"],
    ["5%", "isn't a number"],
    ["1.2.3", "isn't a number"],
    [",100", "isn't a number"],
    ["1,000,000,000,000", "is too large"],
  ])("flags %s: it %s", (text, expected) => {
    expect(problem(parseQuantity(text))).toBe(expected);
  });
});

describe("parseUnitAmount", () => {
  it.each([
    ["6.40", fraction(640)],
    ["$0.8425", fraction(337, 4)],
    ["22", fraction(2200)],
    ["$1,250.5", fraction(125_050)],
    ["0.84", fraction(84)],
    ["18.50", fraction(1850)],
    ["$.05", fraction(5)],
  ])("reads %s in cents", (text, expected) => {
    expect(value(parseUnitAmount(text))).toEqual(expected);
  });

  it.each([
    ["0.00001", `has more than ${MAX_PLACES} decimal places`],
    ["-1", "can't be negative here"],
    ["$-1", "isn't a number"],
    ["2.5k", "can't use k for thousands here"],
    ["$$1", "isn't a number"],
  ])("flags %s: it %s", (text, expected) => {
    expect(problem(parseUnitAmount(text))).toBe(expected);
  });
});

describe("parseWhole", () => {
  it.each([
    ["1,000", 1000],
    ["1,040", 1040],
    ["0", 0],
    ["20,800", 20_800],
  ])("reads %s", (text, expected) => {
    const read = parseWhole(text);
    expect(read).toEqual({ ok: true, value: expected });
  });

  it.each([
    ["1.5", "must be a whole number"],
    ["1.0", "must be a whole number"],
    ["1.", "ends with a decimal point"],
    ["$3", "is a quantity, so it can't have a dollar sign"],
    ["-2", "can't be negative here"],
  ])("flags %s: it %s", (text, expected) => {
    expect(problem(parseWhole(text))).toBe(expected);
  });
});

describe("formatQuantity", () => {
  it.each([
    [fraction(1725, 2), "862.5"],
    [fraction(728_000, 343), "2,122.45"],
    [fraction(1040), "1,040"],
    [fraction(1, 200), "0.01"],
    [fraction(4999, 1_000_000), "0"],
    [fraction(-580), "-580"],
    [fraction(-4, 1000), "0"],
    [fraction(20405, 2), "10,202.5"],
    [fraction(1_234_567), "1,234,567"],
  ])("writes %o as %s", (f, expected) => {
    expect(formatQuantity(f)).toBe(expected);
  });
});

describe("formatUnitAmount", () => {
  it("writes the budget's unit product cost to the cent", () => {
    // 9,775 / 271 dollars, in cents.
    expect(formatUnitAmount(fraction(977_500, 271))).toBe("36.07");
  });

  it.each([
    [fraction(640), 2, "6.40"],
    [fraction(337, 4), 4, "0.8425"],
    [fraction(337, 4), 2, "0.84"],
    [fraction(169, 2), 2, "0.85"],
    [fraction(-200), 2, "(2.00)"],
    [fraction(-1, 4), 2, "0.00"],
    [fraction(123_456_789), 2, "1,234,567.89"],
    [fraction(5000), 0, "50"],
  ])("writes %o cents to %i places as %s", (f, places, expected) => {
    expect(formatUnitAmount(f, places)).toBe(expected);
  });

  it("refuses more places than an amount per unit can be written to", () => {
    expect(() => formatUnitAmount(fraction(1), 5)).toThrow(RangeError);
  });
});

describe("formatMoney", () => {
  it("writes integer cents as core does", () => {
    expect(formatMoney(12_345, 2)).toBe("123.45");
    expect(formatMoney(-50_000, 0)).toBe("(500)");
    expect(formatMoney(32_473_469, 2)).toBe("324,734.69");
  });
});

describe("formatRatio", () => {
  it.each([
    [fraction(7, 2), 2, "3.50"],
    [fraction(222_950, 40_950), 2, "5.44"],
    [fraction(-3, 2), 1, "-1.5"],
    [fraction(10), 0, "10"],
  ])("writes %o to %i places as %s", (f, places, expected) => {
    expect(formatRatio(f, places)).toBe(expected);
  });
});

describe("formatPercentOf", () => {
  it.each([
    [fraction(240_000, 840_000), "28.57%"],
    [fraction(1), "100%"],
    [fraction(-1, 9), "-11.11%"],
    [fraction(819, 4459), "18.37%"],
    [fraction(8575, 15_300), "56.05%"],
    [fraction(7, 20), "35%"],
    [fraction(1, 20_000), "0.01%"],
    [fraction(1, 20_001), "0%"],
    [fraction(-1, 20_001), "0%"],
  ])("writes %o as %s", (f, expected) => {
    expect(formatPercentOf(f)).toBe(expected);
  });
});
