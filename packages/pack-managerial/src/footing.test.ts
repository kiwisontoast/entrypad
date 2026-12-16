import { describe, expect, it } from "vitest";
import { fraction, mul } from "./exact.js";
import type { Fraction } from "./exact.js";
import { favorability, footGrid, footTo, roundTo } from "./footing.js";

/** Whole dollars as a fraction of cents. */
const dollars = (num: bigint | number, den: bigint | number = 1n): Fraction => mul(fraction(num, den), fraction(100));

describe("roundTo", () => {
  it("rounds an exact amount once, half up, to the cent or the dollar", () => {
    // Fernwood Candles: Pillar's share of break-even sales, 52,416,000 / 343 dollars.
    const pillar = dollars(52_416_000, 343);
    expect(roundTo(pillar, "cent")).toBe(15_281_633);
    expect(roundTo(pillar, "dollar")).toBe(15_281_600);
  });

  it("rounds halves away from zero, without a negative zero", () => {
    expect(roundTo(dollars(5_175, 2), "dollar")).toBe(258_800);
    expect(roundTo(dollars(-5_175, 2), "dollar")).toBe(-258_800);
    expect(roundTo(fraction(-1, 4), "cent")).toBe(0);
    expect(Object.is(roundTo(fraction(-1, 4), "cent"), -0)).toBe(false);
    expect(Object.is(roundTo(dollars(-1, 4), "dollar"), -0)).toBe(false);
  });
});

describe("footTo", () => {
  it("foots the multi-product break-even sales to the cent (CVP golden 2)", () => {
    const parts = [dollars(52_416_000, 343), dollars(52_416_000, 343), dollars(6_552_000, 343)];
    // Each rounds to 152,816.33, 152,816.33 and 19,102.04: one cent over 324,734.69.
    // The upward roundings tie, and so do the parts' sizes, so the earlier gives it back.
    expect(footTo(parts, "cent")).toEqual({ parts: [15_281_632, 15_281_633, 1_910_204], total: 32_473_469 });
  });

  it("prorates underapplied overhead on applied overhead (job golden 1)", () => {
    const share = (weight: number) => dollars(720 * weight, 476);
    expect(footTo([share(60), share(176), share(240)], "cent", 72_000)).toEqual({ parts: [9_076, 26_622, 36_302], total: 72_000 });
  });

  it("prorates it on ending balances (job golden 1)", () => {
    const share = (balance: number) => dollars(720 * balance, 44_980);
    expect(footTo([share(6_400), share(14_880), share(23_700)], "cent", 72_000)).toEqual({ parts: [10_244, 23_819, 37_937], total: 72_000 });
  });

  it("prorates a third-of-a-cent rate's overapplied overhead (job golden 3)", () => {
    // 33.33 overapplied, shared on applied overhead of 633.33, 933.33 and 1,566.67.
    const share = (applied: number) => fraction(3_333 * applied, 313_333);
    expect(footTo([share(63_333), share(93_333), share(156_667)], "cent", 3_333)).toEqual({ parts: [674, 993, 1_666], total: 3_333 });
  });

  it("foots the unit product cost to its parts (budget golden 1)", () => {
    const parts = [fraction(1_000), fraction(1_200), fraction(381_300, 271)];
    expect(footTo(parts, "cent")).toEqual({ parts: [1_000, 1_200, 1_407], total: 3_607 });
  });

  it("foots to whole dollars, giving back a dollar on a tie from the earliest part", () => {
    const half = dollars(1, 2);
    expect(footTo([half, half, half], "dollar")).toEqual({ parts: [0, 100, 100], total: 200 });
  });

  it("leaves parts alone when they already add to the total", () => {
    expect(footTo([dollars(5_175, 2), dollars(29_000)], "dollar")).toEqual({ parts: [258_800, 2_900_000], total: 3_158_800 });
  });

  it("takes a total already shown elsewhere", () => {
    expect(footTo([fraction(10), fraction(10)], "cent", 21)).toEqual({ parts: [11, 10], total: 21 });
  });

  it("refuses a total that isn't in the unit, and a total with nothing to foot", () => {
    expect(() => footTo([dollars(1)], "dollar", 150)).toThrow(RangeError);
    expect(() => footTo([], "cent", 5)).toThrow(RangeError);
    expect(footTo([], "cent")).toEqual({ parts: [], total: 0 });
  });
});

describe("footGrid", () => {
  it("foots every column to its rounded total and adds the rows across as printed", () => {
    // Whole dollars. Column 1 rounds both halves up, a dollar over, and the
    // larger part gives it back; column 2 rounds both parts down, a dollar
    // short, and the larger part takes it; column 3 has a subtracted part;
    // column 4 ties outright, so the earlier row takes the dollar.
    const grid = footGrid(
      [
        [dollars(2_001, 2), dollars(41, 4), dollars(-11, 2), dollars(1, 3)],
        [dollars(4_001, 2), dollars(81, 4), dollars(11, 2), dollars(1, 3)],
      ],
      "dollar",
    );
    expect(grid.cells).toEqual([
      [100_100, 1_000, -600, 100],
      [200_000, 2_100, 600, 0],
    ]);
    expect(grid.columnTotals).toEqual([300_100, 3_100, 0, 100]);
    expect(grid.rowTotals).toEqual([100_600, 202_700]);
    expect(grid.total).toBe(303_300);
  });

  it("adds both ways for a grid of thirds of a cent", () => {
    const third = fraction(1, 3);
    const grid = footGrid([Array(4).fill(third), Array(4).fill(third), Array(4).fill(third)], "cent");
    expect(grid.columnTotals).toEqual([1, 1, 1, 1]);
    expect(grid.cells).toEqual([
      [1, 1, 1, 1],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    expect(grid.rowTotals).toEqual([4, 0, 0]);
    expect(grid.total).toBe(4);
  });

  it("matches budget golden 1's overhead schedule, which needs no footing", () => {
    const grid = footGrid(
      [
        [dollars(3_120), dollars(3_960), dollars(5_160), dollars(4_020)],
        [dollars(15_000), dollars(15_000), dollars(15_000), dollars(15_000)],
      ],
      "dollar",
    );
    expect(grid.columnTotals).toEqual([1_812_000, 1_896_000, 2_016_000, 1_902_000]);
    expect(grid.total).toBe(7_626_000);
  });

  it("checks every row has the same columns", () => {
    expect(() => footGrid([[fraction(1)], [fraction(1), fraction(2)]], "cent")).toThrow(/Row 2 has 2 columns/);
    expect(footGrid([], "cent")).toEqual({ cells: [], columnTotals: [], rowTotals: [], total: 0 });
  });
});

describe("favorability", () => {
  it("labels a figure by its effect on operating income", () => {
    expect(favorability(125_000)).toBe("F");
    expect(favorability(-224_000)).toBe("U");
    expect(favorability(0)).toBe("");
    expect(favorability(-0)).toBe("");
    expect(favorability(fraction(1, 3))).toBe("F");
    expect(favorability(fraction(-1, 3))).toBe("U");
    expect(favorability(fraction(0))).toBe("");
  });
});
