/**
 * Reading and writing the numbers managerial blocks use besides money
 * totals: quantities (3.2 lb, 862.5 hours), amounts per unit ($0.8425 a
 * pound), whole units, ratios and percentages.
 *
 * Quantities are plain exact fractions. Amounts per unit are exact
 * fractions of cents, like every amount in the finance pack's arithmetic:
 * $6.40 is 640 and $0.8425 is 84.25. A quantity times an amount per unit is
 * therefore cents, ready for `roundHalfUp` or `footCents`.
 *
 * Money totals (fixed costs, opening balances, actual costs) are read by
 * core's `parseAmount` into integer cents, and rates by `parsePercent` into
 * basis points, as everywhere else.
 */
import { formatCents } from "@entrypad/core";
import { fraction } from "./exact.js";
import type { Fraction } from "./exact.js";

/** The most decimal places a quantity or an amount per unit can be written to. */
export const MAX_PLACES = 4;

/** The most digits before the decimal point, which keeps every figure built from one well inside a safe integer of cents. */
const MAX_WHOLE_DIGITS = 12;

export type QuantityResult = { ok: true; value: Fraction } | { ok: false; problem: string };
export type WholeResult = { ok: true; value: number } | { ok: false; problem: string };

/** Optional $, digits with commas, an optional decimal part. Anything else is flagged by what it has. */
const SHAPE = /^(\$)?((?:[0-9][0-9,]*)?)(?:(\.)([0-9]*))?$/;

/**
 * Reads the shared shape. `problem` completes the sentence "<text> ...",
 * as core's `parseAmount` does, so readers can build their messages the
 * same way.
 */
function readDecimal(text: string, allowDollar: boolean): { ok: true; digits: bigint; places: number } | { ok: false; problem: string } {
  if (/^[-(]|\)$/.test(text)) return { ok: false, problem: "can't be negative here" };
  if (/[0-9][kK]$/.test(text)) return { ok: false, problem: "can't use k for thousands here" };
  const m = SHAPE.exec(text);
  if (!m || !/[0-9]/.test(text)) return { ok: false, problem: "isn't a number" };
  const [, dollar, whole = "", dot, fractionDigits = ""] = m;
  if (dollar && !allowDollar) return { ok: false, problem: "is a quantity, so it can't have a dollar sign" };
  if (dot && fractionDigits === "") return { ok: false, problem: "ends with a decimal point" };
  if (whole.includes(",") && !/^[0-9]{1,3}(,[0-9]{3})+$/.test(whole)) return { ok: false, problem: "has misplaced commas" };
  if (fractionDigits.length > MAX_PLACES) return { ok: false, problem: `has more than ${MAX_PLACES} decimal places` };
  const plain = whole.replace(/,/g, "").replace(/^0+(?=[0-9])/, "");
  if (plain.length > MAX_WHOLE_DIGITS) return { ok: false, problem: "is too large" };
  return { ok: true, digits: BigInt((plain || "0") + fractionDigits), places: fractionDigits.length };
}

/** Reads a quantity, such as 3.2, 1,000, 0.75 or 862.5, exactly. No sign, no $, no k; up to four decimal places. */
export function parseQuantity(text: string): QuantityResult {
  const read = readDecimal(text, false);
  return read.ok ? { ok: true, value: fraction(read.digits, 10n ** BigInt(read.places)) } : read;
}

/** Reads an amount per unit, such as 6.40, $0.8425 or 22, exactly, in cents: 6.40 is 640. Up to four decimal places of a dollar. */
export function parseUnitAmount(text: string): QuantityResult {
  const read = readDecimal(text, true);
  return read.ok ? { ok: true, value: fraction(read.digits * 100n, 10n ** BigInt(read.places)) } : read;
}

/** Reads a whole number of units, such as 1,000. No decimal point at all. */
export function parseWhole(text: string): WholeResult {
  const read = readDecimal(text, false);
  if (!read.ok) return read;
  if (text.includes(".")) return { ok: false, problem: "must be a whole number" };
  return { ok: true, value: Number(read.digits) };
}

/** Thousands separators on a run of digits. */
function group(digits: string): string {
  return digits.replace(/\B(?=([0-9]{3})+(?![0-9]))/g, ",");
}

/**
 * A fraction rounded half up (on its absolute value, as `roundHalfUp`
 * rounds) to a number of places, as a sign and the digits either side of the
 * point. Done on BigInts, so no figure passes through floating point.
 */
function rounded(value: Fraction, places: number): { negative: boolean; whole: string; decimals: string } {
  const scale = 10n ** BigInt(places);
  const num = value.num < 0n ? -value.num : value.num;
  const q = (2n * num * scale + value.den) / (2n * value.den);
  const digits = q.toString().padStart(places + 1, "0");
  return {
    negative: value.num < 0n && q !== 0n,
    whole: places ? digits.slice(0, -places) : digits,
    decimals: places ? digits.slice(-places) : "",
  };
}

function writeDecimal(value: Fraction, places: number, trimZeros: boolean): { negative: boolean; text: string } {
  const r = rounded(value, places);
  const decimals = trimZeros ? r.decimals.replace(/0+$/, "") : r.decimals;
  return { negative: r.negative, text: group(r.whole) + (decimals ? `.${decimals}` : "") };
}

/** A quantity to at most two decimal places, half up, trailing zeros dropped: 862.5, 4,715.45, 1,040; a minus sign when negative. */
export function formatQuantity(value: Fraction): string {
  const w = writeDecimal(value, 2, true);
  return w.negative ? `-${w.text}` : w.text;
}

/**
 * An amount per unit, given in cents, to a fixed number of dollar places
 * (two unless asked for more, up to four), half up: 36.07, 14.07. Negative
 * amounts are in parentheses, as `formatCents` writes them. A value the
 * user wrote is better echoed from its source text, as written.
 */
export function formatUnitAmount(cents: Fraction, places = 2): string {
  if (!Number.isInteger(places) || places < 0 || places > MAX_PLACES) throw new RangeError(`Places must be a whole number from 0 to ${MAX_PLACES}: ${places}`);
  const w = writeDecimal({ num: cents.num, den: cents.den * 100n }, places, false);
  return w.negative ? `(${w.text})` : w.text;
}

/** Integer cents as money, to whole dollars (0) or cents (2): core's `formatCents`, named here so each area has one import. */
export function formatMoney(cents: number, decimals: 0 | 2): string {
  return formatCents(cents, decimals);
}

/** A plain ratio to a fixed number of places, half up: operating leverage 3.50. A minus sign when negative. */
export function formatRatio(value: Fraction, places: number): string {
  if (!Number.isInteger(places) || places < 0) throw new RangeError(`Places must be a whole number: ${places}`);
  const w = writeDecimal(value, places, false);
  return w.negative ? `-${w.text}` : w.text;
}

/** A ratio as a percentage to 0.01%, half up, trailing zeros dropped: 2/7 is 28.57%, 1 is 100%, -1/9 is -11.11%. */
export function formatPercentOf(value: Fraction): string {
  const w = writeDecimal({ num: value.num * 100n, den: value.den }, 2, true);
  return `${w.negative ? "-" : ""}${w.text}%`;
}
