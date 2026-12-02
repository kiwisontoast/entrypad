/**
 * Exact rate arithmetic for the finance pack.
 *
 * Rates are written to a hundredth of a percent (8.25%) and held as integer
 * basis points (825). A growth or discount factor, (1 + r)^t or its
 * inverse, is an exact fraction of BigInts, and so is every sum and product
 * built from one. A figure is rounded to cents once, at the end, half up on
 * its absolute value as `formatCents` rounds (so -0.5 cents becomes -1).
 * Floating point never decides a figure.
 */

/** Basis points in one whole (100%). */
const WHOLE = 10_000n;

/** An exact fraction: `den` is positive and the fraction is in lowest terms. */
export interface Fraction {
  readonly num: bigint;
  readonly den: bigint;
}

const abs = (n: bigint) => (n < 0n ? -n : n);

function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Builds a fraction in lowest terms with a positive denominator. Throws on a zero denominator. */
export function fraction(num: bigint | number, den: bigint | number = 1n): Fraction {
  let n = BigInt(num);
  let d = BigInt(den);
  if (d === 0n) throw new RangeError("A fraction can't have a zero denominator");
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d);
  return g > 1n ? { num: n / g, den: d / g } : { num: n, den: d };
}

export const ZERO: Fraction = { num: 0n, den: 1n };
export const ONE: Fraction = { num: 1n, den: 1n };

export const add = (a: Fraction, b: Fraction): Fraction =>
  a.den === b.den ? fraction(a.num + b.num, a.den) : fraction(a.num * b.den + b.num * a.den, a.den * b.den);
export const sub = (a: Fraction, b: Fraction): Fraction => add(a, neg(b));
export const neg = (a: Fraction): Fraction => ({ num: -a.num, den: a.den });
export const mul = (a: Fraction, b: Fraction): Fraction => fraction(a.num * b.num, a.den * b.den);
/** Throws when dividing by zero. */
export const div = (a: Fraction, b: Fraction): Fraction => fraction(a.num * b.den, a.den * b.num);
export const sign = (a: Fraction): -1 | 0 | 1 => (a.num < 0n ? -1 : a.num > 0n ? 1 : 0);
export const compare = (a: Fraction, b: Fraction): -1 | 0 | 1 => sign(sub(a, b));

/** Adds up a list of fractions exactly. */
export function sum(values: Iterable<Fraction>): Fraction {
  let total = ZERO;
  for (const v of values) total = add(total, v);
  return total;
}

/** Integer cents as a fraction. Throws unless they are a safe integer. */
export function cents(amount: number): Fraction {
  if (!Number.isSafeInteger(amount)) throw new RangeError(`Cents must be a whole number: ${amount}`);
  return { num: BigInt(amount), den: 1n };
}

/** A rate in basis points as a fraction of one: 825 is 825/10000. */
export function rate(bp: number): Fraction {
  if (!Number.isSafeInteger(bp)) throw new RangeError(`Basis points must be a whole number: ${bp}`);
  return fraction(BigInt(bp), WHOLE);
}

/**
 * Rounds a fraction to whole units (cents, for an amount), half up on the
 * absolute value: 2.5 becomes 3 and -2.5 becomes -3, as `formatCents` and
 * `roundToUnit` round. Throws if the result isn't a safe integer.
 */
export function roundHalfUp(value: Fraction): number {
  const q = (2n * abs(value.num) + value.den) / (2n * value.den);
  const rounded = Number(value.num < 0n ? -q : q);
  if (!Number.isSafeInteger(rounded)) throw new RangeError("The amount is too large to show");
  return rounded === 0 ? 0 : rounded;
}

/**
 * Writes a fraction as a decimal with a fixed number of places, rounded the
 * same way as `roundHalfUp`: a discount factor of 10000/12950 to 4 places
 * is "0.7722".
 */
export function formatDecimal(value: Fraction, places: number): string {
  if (!Number.isInteger(places) || places < 0) throw new RangeError(`Places must be a whole number: ${places}`);
  const scale = 10n ** BigInt(places);
  const q = (2n * abs(value.num) * scale + value.den) / (2n * value.den);
  const digits = q.toString().padStart(places + 1, "0");
  const text = places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
  return value.num < 0n && q !== 0n ? `-${text}` : text;
}

/**
 * (1 + r)^t for a rate in basis points and a whole number of periods; a
 * negative t gives the discount factor. Throws for a rate of -100% or
 * lower, where the factor is zero or has no meaning.
 */
export function growthFactor(bp: number, periods: number): Fraction {
  if (!Number.isSafeInteger(bp) || bp <= -10_000) throw new RangeError(`A rate must be a whole number of basis points above -100%: ${bp}`);
  if (!Number.isSafeInteger(periods)) throw new RangeError(`Periods must be a whole number: ${periods}`);
  const t = BigInt(Math.abs(periods));
  const up = fraction((WHOLE + BigInt(bp)) ** t, WHOLE ** t);
  return periods < 0 ? div(ONE, up) : up;
}

/** 1 / (1 + r)^t: what one dollar t periods from now is worth today. */
export function discountFactor(bp: number, periods: number): Fraction {
  return growthFactor(bp, -periods);
}

/** The exact present value of integer cents received `periods` from now, discounted at `bp`. */
export function presentValue(amount: number, bp: number, periods: number): Fraction {
  return mul(cents(amount), discountFactor(bp, periods));
}

/** The exact share of an amount at a rate: 15% of 1,200,000.00 is 180,000.00. */
export function applyRate(amount: Fraction | number, bp: number): Fraction {
  return mul(typeof amount === "number" ? cents(amount) : amount, rate(bp));
}

export type PercentResult = { ok: true; bp: number } | { ok: false; problem: string };

const PERCENT = /^([+-]?)(\d+)(?:\.(\d+))?%$/;

/**
 * Reads a percentage as written in a model, e.g. 8%, 8.25%, 2.5% or -2%,
 * into basis points. A rate goes to a hundredth of a percent at most.
 */
export function parsePercent(text: string): PercentResult {
  const t = text.trim();
  if (!t.endsWith("%")) return { ok: false, problem: "needs a % sign, e.g. 8%" };
  const m = PERCENT.exec(t);
  if (!m) return { ok: false, problem: "isn't a percentage, e.g. 8% or 8.25%" };
  const [, minus, whole, decimals = ""] = m;
  if (decimals.length > 2) return { ok: false, problem: "goes beyond a hundredth of a percent; write it to two places at most, e.g. 8.25%" };
  const bp = Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(bp)) return { ok: false, problem: "is too large" };
  return { ok: true, bp: minus === "-" && bp !== 0 ? -bp : bp };
}

/** Writes basis points as a percentage with no trailing zeros: 825 is "8.25%", 250 is "2.5%", 800 is "8%". */
export function formatPercent(bp: number): string {
  if (!Number.isSafeInteger(bp)) throw new RangeError(`Basis points must be a whole number: ${bp}`);
  const a = Math.abs(bp);
  const frac = String(a % 100).padStart(2, "0").replace(/0+$/, "");
  return `${bp < 0 ? "-" : ""}${Math.floor(a / 100)}${frac ? `.${frac}` : ""}%`;
}
