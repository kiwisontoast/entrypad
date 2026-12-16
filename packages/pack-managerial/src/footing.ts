/**
 * Rounding and footing for the managerial pack (decision 122 of the
 * Phase 5 plan): every figure is exact until it is shown, rounded once,
 * half up, to the cent or to the whole dollar, and figures shown together
 * add up as printed.
 *
 * Money is exact fractions of cents going in and integer cents coming out,
 * as in the finance pack. Rounding to whole dollars gives whole multiples of
 * 100 cents.
 */
import { compare, footCents, fraction, mul, roundHalfUp, sum, ZERO } from "./exact.js";
import type { Fraction } from "./exact.js";

/** What a figure is rounded to: the cent, or the whole dollar (budgets, decision 134). */
export type Unit = "cent" | "dollar";

const HUNDREDTH = fraction(1n, 100n);

/** The fraction of cents in the unit's own terms: cents stay cents, dollars are cents over 100. */
const inUnit = (cents: Fraction, unit: Unit): Fraction => (unit === "cent" ? cents : mul(cents, HUNDREDTH));
const unitCents = (unit: Unit): number => (unit === "cent" ? 1 : 100);
/** Integer cents, without a negative zero. */
const toCents = (units: number, unit: Unit): number => units * unitCents(unit) || 0;

/** Rounds an exact amount in cents once, half up on its absolute value, to the unit; returns integer cents. */
export function roundTo(cents: Fraction, unit: Unit): number {
  return toCents(roundHalfUp(inUnit(cents, unit)), unit);
}

/**
 * Rounds parts to the unit so they add up exactly to their total: the
 * total is rounded once from the exact sum (or is the rounded total given,
 * in integer cents, when it is already shown elsewhere), and the parts are
 * footed to it by largest remainder with the finance pack's `footCents`
 * (on a tie, the larger part first, then the earlier). Returns integer cents.
 */
export function footTo(parts: readonly Fraction[], unit: Unit, total?: number): { parts: number[]; total: number } {
  const size = unitCents(unit);
  if (!parts.length && total) throw new RangeError("There are no parts to foot to a total");
  if (total !== undefined && (!Number.isSafeInteger(total) || total % size !== 0)) {
    throw new RangeError(`A total in whole ${unit === "cent" ? "cents" : "dollars"} was expected: ${total}`);
  }
  const footed = footCents(
    parts.map((p) => inUnit(p, unit)),
    total === undefined ? roundHalfUp(inUnit(sum(parts), unit)) : total / size,
  );
  return { parts: footed.parts.map((p) => toCents(p, unit)), total: toCents(footed.total, unit) };
}

/** A schedule footed both ways: every figure in integer cents. */
export interface FootedGrid {
  /** The parts, row by row, each column footed to its total. */
  cells: number[][];
  /** Each column's total, rounded once from its exact sum. */
  columnTotals: number[];
  /** Each row's total: the sum of its footed cells, so the total column adds across as printed. */
  rowTotals: number[];
  /** The grand total: the sum of the column totals, which is also the sum of the row totals. */
  total: number;
}

/**
 * Foots a schedule whose rows are parts that add up to each column's total,
 * such as the lines of a budget schedule (rows) by period (columns):
 *
 * - each column's total is its exact sum rounded once, and its cells are
 *   footed to it (rule 3 of the plan's rounding section);
 * - the total column is the sum of each row's footed cells, never rounded
 *   on its own, so rows and columns both add as printed (rule 4).
 *
 * A row that is subtracted (less depreciation, say) is a negative part.
 * Every row must have the same number of columns.
 */
export function footGrid(rows: readonly (readonly Fraction[])[], unit: Unit): FootedGrid {
  const width = rows[0]?.length ?? 0;
  rows.forEach((row, i) => {
    if (row.length !== width) throw new RangeError(`Row ${i + 1} has ${row.length} columns, but row 1 has ${width}`);
  });
  const cells: number[][] = rows.map(() => []);
  const columnTotals: number[] = [];
  for (let c = 0; c < width; c++) {
    const footed = footTo(
      rows.map((row) => row[c]!),
      unit,
    );
    footed.parts.forEach((value, r) => cells[r]!.push(value));
    columnTotals.push(footed.total);
  }
  const rowTotals = cells.map((row) => row.reduce((a, b) => a + b, 0));
  return { cells, columnTotals, rowTotals, total: columnTotals.reduce((a, b) => a + b, 0) };
}

/** F (favorable), U (unfavorable) or nothing, as a variance is labelled. */
export type Favorability = "F" | "U" | "";

/**
 * The label for a figure's effect on operating income: favorable when it
 * raises income, unfavorable when it lowers it, and no letter at zero.
 * Pass the figure as shown (rounded), so a variance that rounds to zero gets
 * no letter. For a cost variance worked out as actual less standard, pass
 * its negative.
 */
export function favorability(effect: Fraction | number): Favorability {
  const s = typeof effect === "number" ? Math.sign(effect) : compare(effect, ZERO);
  return s > 0 ? "F" : s < 0 ? "U" : "";
}
