/**
 * MACRS percentages for tax depreciation (decision 59): IRS Publication
 * 946, How To Depreciate Property, Appendix A, Table A-1 (3-, 5-, 7-, 10-,
 * 15-, and 20-Year Property, Half-Year Convention), transcribed on
 * 7 December 2026 from https://www.irs.gov/pub/irs-pdf/p946.pdf (the
 * edition "For use in preparing 2025 Returns").
 *
 * Each column is held in basis points, one entry per tax year from the
 * year the asset is placed in service, and adds up to exactly 10,000
 * (100%). The half-year convention applies whatever the month placed in
 * service; the mid-quarter tables (A-2 to A-5) and the 15- and 20-year
 * columns are out of scope, so the reader refuses them.
 */
import { applyRate, roundHalfUp } from "../rates.js";

export type MacrsClass = 3 | 5 | 7 | 10;

export const MACRS_TABLE_A1: Readonly<Record<MacrsClass, readonly number[]>> = {
  3: [3333, 4445, 1481, 741],
  5: [2000, 3200, 1920, 1152, 1152, 576],
  7: [1429, 2449, 1749, 1249, 893, 892, 893, 446],
  10: [1000, 1800, 1440, 1152, 922, 737, 655, 655, 656, 655, 328],
};

export const MACRS_CLASSES: readonly MacrsClass[] = [3, 5, 7, 10];

/**
 * The tax depreciation of an asset costing `cost` cents, by tax year from
 * the year it is placed in service: each year is the cost times that
 * year's percentage, rounded half up to the cent, and the last year takes
 * what is left, so the total is the cost exactly.
 */
export function macrsAmounts(cost: number, recovery: MacrsClass): number[] {
  const table = MACRS_TABLE_A1[recovery];
  const out: number[] = [];
  let taken = 0;
  table.forEach((bp, i) => {
    const amount = i === table.length - 1 ? cost - taken : roundHalfUp(applyRate(cost, bp));
    out.push(amount);
    taken += amount;
  });
  return out;
}
