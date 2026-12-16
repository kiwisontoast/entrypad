import { formatAmount } from "@entrypad/core";
import type { Model, SourceRange, TextChange } from "@entrypad/core";
import { compare, formatPercent, fraction, mul, roundHalfUp } from "../exact.js";
import type { Fraction } from "../exact.js";
import type { CvpInputs, CvpSales } from "./read.js";

/** Thousands separators on a run of digits. */
const group = (digits: string) => digits.replace(/\B(?=([0-9]{3})+(?![0-9]))/g, ",");

/** A non-negative exact decimal with the fewest places (at least `min`, at most four), grouped: 7.5 with min 2 is "7.50". */
function decimal(value: Fraction, min: number): string {
  let places = min;
  while (places < 4 && (value.num * 10n ** BigInt(places)) % value.den !== 0n) places++;
  const scaled = (value.num * 10n ** BigInt(places) * 2n + value.den) / (2n * value.den);
  const digits = scaled.toString().padStart(places + 1, "0");
  const whole = places ? digits.slice(0, -places) : digits;
  return group(whole) + (places ? `.${digits.slice(-places)}` : "");
}

/**
 * An amount per unit (in cents) written in the style of the value it
 * replaces: a dollar sign if that had one, and at least as many decimal
 * places as it had, two at least once there are cents: 120 becomes 120.05,
 * 7.50 becomes 8.00.
 */
export function writeUnitAmount(cents: Fraction, was: string): string {
  const dollarsValue = mul(cents, fraction(1, 100));
  const wasPlaces = /\.([0-9]*)$/.exec(was)?.[1]?.length ?? 0;
  const whole = dollarsValue.den === 1n;
  const text = decimal(dollarsValue, whole ? wasPlaces : Math.max(2, wasPlaces));
  return (was.startsWith("$") ? "$" : "") + text;
}

/** A mix weight written as the one it replaces: a percentage, whole units, or a plain weight. */
export function writeMix(weight: Fraction, was: string): string {
  // To the nearest basis point, half up, as a percentage is written.
  if (was.endsWith("%")) return formatPercent(roundHalfUp(mul(weight, fraction(10_000))));
  return decimal(weight, 0);
}

/** A sales level as written: whole units, or dollars as amounts are written. */
function writeSales(sales: CvpSales): string {
  return sales.kind === "units" ? group(String(sales.units)) : formatAmount(sales.cents);
}

const same = (a: Fraction | undefined, b: Fraction | undefined) => (a && b ? compare(a, b) === 0 : a === b);

/**
 * The changes that bring a `cvp` block's text in line with new inputs, as a
 * drag or key press reports them: a changed price, variable cost, mix
 * weight, fixed costs or sales level rewrites only that value, in the form
 * it was written. Other differences are left alone. `text` is the file
 * the model was read from; the changes are ranges in it.
 */
export function cvpChanges(text: string, model: Model<CvpInputs>, next: CvpInputs): TextChange[] {
  if (model.source.to > text.length) return [];
  const was = model.data;
  const changes: TextChange[] = [];
  const put = (at: SourceRange, insert: string) => changes.push({ ...at, insert });
  was.products.forEach((p, i) => {
    const n = next.products[i];
    if (!n) return;
    if (!same(p.price, n.price)) put(p.sources.price, writeUnitAmount(n.price, p.written.price));
    if (!same(p.variableCost, n.variableCost)) put(p.sources.variableCost, writeUnitAmount(n.variableCost, p.written.variableCost));
    if (p.mix && n.mix && p.sources.mix && p.written.mix !== undefined && !same(p.mix, n.mix)) put(p.sources.mix, writeMix(n.mix, p.written.mix));
  });
  if (was.fixedCosts !== next.fixedCosts) put(was.sources.fixedCosts, formatAmount(next.fixedCosts));
  if (was.sales && next.sales && was.sources.sales && writeSales(was.sales) !== writeSales(next.sales) && was.sales.kind === next.sales.kind) {
    put(was.sources.sales, writeSales(next.sales));
  }
  return changes;
}
