/**
 * Exact rate arithmetic, shared by the packs (`@entrypad/core/exact`).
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
  const rounded = roundIfSafe(value);
  if (rounded === undefined) throw new RangeError("The amount is too large to show");
  return rounded;
}

/**
 * The most cents a figure can show: the largest whole number a JavaScript
 * number holds exactly, so $90,071,992,547,409.91.
 */
export const MAX_CENTS = Number.MAX_SAFE_INTEGER;

/**
 * True when every number in a value worked out in cents (a number, or the
 * arrays and objects it holds, walked through) is at most `MAX_CENTS`
 * either way, so none has lost precision and each can be shown exactly.
 * BigInts, as in a `Fraction`, are exact at any size and aren't checked.
 */
export function withinMaxCents(value: unknown): boolean {
  const seen = new Set<object>();
  const walk = (v: unknown): boolean => {
    if (typeof v === "number") return Math.abs(v) <= MAX_CENTS;
    if (v === null || typeof v !== "object" || seen.has(v)) return true;
    seen.add(v);
    if (Array.isArray(v)) return v.every(walk);
    if (v instanceof Map) return [...v.values()].every(walk);
    if (v instanceof Set) return [...v].every(walk);
    return Object.values(v).every(walk);
  };
  return walk(value);
}

/** Rounds as `roundHalfUp` does, or gives undefined when the result is more than `MAX_CENTS` either way. */
export function roundIfSafe(value: Fraction): number | undefined {
  const q = (2n * abs(value.num) + value.den) / (2n * value.den);
  if (q > BigInt(MAX_CENTS)) return undefined;
  const rounded = Number(value.num < 0n ? -q : q);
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

/** Decimal places the square root of a growth factor is carried to, for mid-year discounting. */
export const ROOT_PLACES = 30;

/** The largest integer whose square is at most n, for n of any size. */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new RangeError("No square root of a negative number");
  if (n < 2n) return n;
  // Newton's method from above: start at a power of two no smaller than the root.
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/**
 * (1 + r)^0.5, which is no fraction, carried to `ROOT_PLACES` decimal places
 * (truncated). The error is below 10^-30, far beneath a cent on any amount
 * Entrypad can hold, so a figure rounded once from it is the same as one
 * rounded from the true value.
 */
export function halfGrowthFactor(bp: number): Fraction {
  return halfGrowthBounds(bp).low;
}

/**
 * Bounds on (1 + r)^0.5: `low` is the root truncated to `places` decimal
 * places and `high` one unit in the last place above it, so the true root
 * is at least `low` and below `high`. When the root is exact to that many
 * places, `high` is `low` itself.
 */
export function halfGrowthBounds(bp: number, places: number = ROOT_PLACES): { low: Fraction; high: Fraction } {
  if (!Number.isSafeInteger(bp) || bp <= -10_000) throw new RangeError(`A rate must be a whole number of basis points above -100%: ${bp}`);
  const scale = 10n ** BigInt(places);
  // sqrt((10000 + bp) / 10000) = sqrt(10000 + bp) / 100.
  const square = (WHOLE + BigInt(bp)) * scale * scale;
  const root = isqrt(square);
  const low = fraction(root, scale * 100n);
  return { low, high: root * root === square ? low : fraction(root + 1n, scale * 100n) };
}

/**
 * The mid-year discount factor, 1 / (1 + r)^(t - 0.5): cash that arrives in
 * the middle of year t rather than at its end.
 */
export function midYearDiscountFactor(bp: number, periods: number): Fraction {
  return mul(halfGrowthFactor(bp), discountFactor(bp, periods));
}

/**
 * Rounds parts to cents so they add up exactly to their total rounded once:
 * each part is rounded half up, then any difference is spread a cent at a
 * time over the parts whose rounding went furthest the other way (the
 * largest remainder method, as `footColumn` in core does for dollars). On a
 * tie the larger part goes first, then the earlier. The total is the exact
 * sum of the parts rounded once, unless a rounded total is given (one
 * already shown elsewhere, which the parts must reach). With no parts the
 * total is 0: a rounded total other than 0 throws a RangeError, since no
 * parts can reach it.
 */
export function footCents(parts: readonly Fraction[], total: number = roundHalfUp(sum(parts))): { parts: number[]; total: number } {
  if (!parts.length && total !== 0) throw new RangeError(`There are no parts to foot to a total of ${total}`);
  const rounded = parts.map(roundHalfUp);
  let diff = total - rounded.reduce((a, b) => a + b, 0);
  if (diff !== 0) {
    const step = diff > 0 ? 1 : -1;
    // What rounding took away from each part: positive when it rounded down.
    // These and the comparisons below skip reducing to lowest terms, which on
    // long columns of large fractions is most of the work; the order is exact.
    const lost = parts.map((p, i): Fraction => ({ num: p.num - BigInt(rounded[i]!) * p.den, den: p.den }));
    const order = parts
      .map((_, i) => i)
      .sort((i, j) => {
        const byLoss = crossCompare(lost[j]!, lost[i]!) * step;
        if (byLoss) return byLoss;
        const size = crossCompare(absFraction(parts[j]!), absFraction(parts[i]!));
        return size || i - j;
      });
    for (let k = 0; diff !== 0; k = (k + 1) % order.length) {
      rounded[order[k]!]! += step;
      diff -= step;
    }
  }
  return { parts: rounded, total };
}

/**
 * As `footCents`, or undefined when a part, the total or a part once footed
 * is more than `MAX_CENTS` either way, so too large to show, or when there
 * are no parts and the total given isn't 0.
 */
export function footCentsIfSafe(parts: readonly Fraction[], total?: number): { parts: number[]; total: number } | undefined {
  if (!parts.length && total !== undefined && total !== 0) return undefined;
  if (parts.some((p) => roundIfSafe(p) === undefined)) return undefined;
  const reached = total ?? roundIfSafe(sum(parts));
  if (reached === undefined || !Number.isSafeInteger(reached)) return undefined;
  const footed = footCents(parts, reached);
  return footed.parts.every(Number.isSafeInteger) ? footed : undefined;
}

const absFraction = (a: Fraction): Fraction => (a.num < 0n ? neg(a) : a);

/** Compares two fractions with positive denominators, in lowest terms or not, as `compare` does. */
function crossCompare(a: Fraction, b: Fraction): -1 | 0 | 1 {
  const d = a.num * b.den - b.num * a.den;
  return d < 0n ? -1 : d > 0n ? 1 : 0;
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
