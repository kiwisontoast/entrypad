/**
 * Writing a changed `standard-cost` block back into its text, as a drag or
 * key press on the variance visual reports it: only the value tokens that
 * changed are rewritten, each in the form it was written in.
 */
import { formatAmount } from "@entrypad/core";
import type { Model, SourceRange, TextChange } from "@entrypad/core";
import { fraction, mul } from "../exact.js";
import type { Fraction } from "../exact.js";
import { MAX_PLACES } from "../quantity.js";
import type { StandardCostInputs } from "./read.js";

const same = (a: Fraction | undefined, b: Fraction | undefined) => (a === undefined || b === undefined ? a === b : a.num * b.den === b.num * a.den);

/** Thousands separators on a run of digits. */
const group = (digits: string) => digits.replace(/\B(?=([0-9]{3})+(?![0-9]))/g, ",");

/**
 * A fraction as a plain decimal with at least `min` and at most four places,
 * exact when it fits in four (a value read from the text always does),
 * otherwise rounded half up to four.
 */
export function decimalText(value: Fraction, min: number, commas = true): string {
  const scale = 10n ** BigInt(MAX_PLACES);
  const num = value.num < 0n ? -value.num : value.num;
  const q = (2n * num * scale + value.den) / (2n * value.den);
  const digits = q.toString().padStart(MAX_PLACES + 1, "0");
  const whole = digits.slice(0, -MAX_PLACES);
  let decimals = digits.slice(-MAX_PLACES).replace(/0+$/, "");
  if (decimals.length < min) decimals = decimals.padEnd(min, "0");
  return `${value.num < 0n && q !== 0n ? "-" : ""}${commas ? group(whole) : whole}${decimals ? `.${decimals}` : ""}`;
}

/** A quantity as the text writes quantities: commas kept unless the old value was written without them. */
export function quantityText(value: Fraction, was?: string): string {
  const commas = was === undefined || was.includes(",") || !/[0-9]{4}/.test(was);
  return decimalText(value, 0, commas);
}

/** An amount per unit (in cents) to at least two places of a dollar, with the `$` the old value had. */
export function unitAmountText(cents: Fraction, was?: string): string {
  return `${was?.startsWith("$") ? "$" : ""}${decimalText(mul(cents, fraction(1, 100)), 2)}`;
}

/** A money total (integer cents) as entries write amounts, with the `$` the old value had. */
export function amountText(cents: number, was?: string): string {
  return `${was?.startsWith("$") ? "$" : ""}${formatAmount(cents)}`;
}

/**
 * The changes that bring a `standard-cost` block's text in line with new
 * inputs: each changed quantity, price, rate or amount is rewritten where
 * it is written, and nothing else. Lines are matched by their place in the
 * block, so `next` must come from `model.data` with values changed, not
 * lines added or removed.
 */
export function standardCostChanges(text: string, model: Model<StandardCostInputs>, next: StandardCostInputs): TextChange[] {
  const was = model.data;
  const changes: TextChange[] = [];
  const old = (at: SourceRange) => text.slice(at.from, at.to);
  const quantity = (at: SourceRange | undefined, a: Fraction | undefined, b: Fraction | undefined) => {
    if (at && b && !same(a, b)) changes.push({ ...at, insert: quantityText(b, old(at)) });
  };
  const price = (at: SourceRange | undefined, a: Fraction | undefined, b: Fraction | undefined) => {
    if (at && b && !same(a, b)) changes.push({ ...at, insert: unitAmountText(b, old(at)) });
  };
  const amount = (at: SourceRange | undefined, a: number | undefined, b: number | undefined) => {
    if (at && b !== undefined && a !== b) changes.push({ ...at, insert: amountText(b, old(at)) });
  };

  quantity(was.sources.output, was.output, next.output);
  was.materials.forEach((m, i) => {
    const n = next.materials[i];
    quantity(m.sources.quantity, m.quantity, n?.quantity);
    price(m.sources.price, m.price, n?.price);
  });
  was.labor.forEach((l, i) => {
    const n = next.labor[i];
    quantity(l.sources.hours, l.hours, n?.hours);
    price(l.sources.rate, l.rate, n?.rate);
  });
  if (was.machine) quantity(was.machine.sources.hours, was.machine.hours, next.machine?.hours);
  if (was.variableOverhead) price(was.variableOverhead.sources.rate, was.variableOverhead.rate, next.variableOverhead?.rate);
  if (was.fixedOverhead) {
    amount(was.fixedOverhead.sources.budget, was.fixedOverhead.budget, next.fixedOverhead?.budget);
    quantity(was.fixedOverhead.sources.denominator, was.fixedOverhead.denominator, next.fixedOverhead?.denominator);
  }
  was.actual.materials.forEach((a, i) => {
    const n = next.actual.materials[i];
    if (!n) return;
    quantity(a.sources.bought, a.bought?.quantity, n.bought?.quantity);
    price(a.sources.boughtPrice, a.bought?.price, n.bought?.price);
    amount(a.sources.boughtAmount, a.bought?.amount, n.bought?.amount);
    quantity(a.sources.used, a.used, n.used);
    price(a.sources.usedPrice, a.usedPrice, n.usedPrice);
  });
  was.actual.labor.forEach((a, i) => {
    const n = next.actual.labor[i];
    if (!n) return;
    quantity(a.sources.hours, a.hours, n.hours);
    price(a.sources.rate, a.rate, n.rate);
    amount(a.sources.amount, a.amount, n.amount);
  });
  if (was.actual.machine) quantity(was.actual.machine.sources.value, was.actual.machine.value, next.actual.machine?.value);
  if (was.actual.variableOverhead) amount(was.actual.variableOverhead.sources.value, was.actual.variableOverhead.value, next.actual.variableOverhead?.value);
  if (was.actual.fixedOverhead) amount(was.actual.fixedOverhead.sources.value, was.actual.fixedOverhead.value, next.actual.fixedOverhead?.value);
  return changes.sort((x, y) => x.from - y.from);
}
