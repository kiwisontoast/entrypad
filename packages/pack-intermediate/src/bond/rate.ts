/**
 * A bond's price and effective rate, worked out exactly.
 *
 * The price from a yield is the present value of the coupons and the face
 * at the yield per period, as one fraction over a common denominator,
 * rounded to the cent once. The effective rate behind a price or a
 * carrying amount after issue costs is found by bisection on the exact
 * present value, to 10^-14 a period: m / 10^14, with m the largest whole
 * number at which the present value is still at least the carrying amount.
 * Present value falls as the rate rises, so there is one such m, and the
 * true rate r lies in [m, m + 1) / 10^14. That bracket is what the rate is
 * shown from; each period's interest is rounded at r itself
 * (`interestAtSolvedRate`), so no figure depends on where the bisection
 * stopped.
 */
import { fraction, roundHalfUp } from "../rates.js";
import type { Fraction, Rate } from "../rates.js";

/** Millionths in a whole: a rate is a whole number of them. */
const WHOLE = 1_000_000n;
/** The bisection's unit: rates are m / 10^14 a period. */
export const RATE_SCALE = 10n ** 14n;

/** The coupon on a face amount for one period, in cents: face × coupon / q, rounded half up once. */
export function couponPayment(face: number, coupon: Rate, perYear: number): number {
  return roundHalfUp(fraction(BigInt(face) * BigInt(coupon), WHOLE * BigInt(perYear)));
}

/**
 * The present value at a rate of r = num / den a period of a coupon c paid
 * at the end of each of n periods and the face F with the last, as an
 * exact fraction: the sum of c × den^k × (den + num)^(n - k) for k = 1 to
 * n, plus F × den^n, all over (den + num)^n.
 */
export function presentValueAt(c: number, F: number, n: number, num: bigint, den: bigint): Fraction {
  const up = den + num;
  let total = 0n;
  let power = 1n;
  // Horner's rule in powers of (den + num): each step multiplies what came before by one more period of growth.
  for (let k = 1; k <= n; k++) {
    power *= den;
    total = total * up + BigInt(c) * power;
  }
  total += BigInt(F) * power;
  return fraction(total, up ** BigInt(n));
}

/** The price from a yield a year: the coupons and face discounted at the yield over q, rounded once. */
export function priceFromYield(c: number, F: number, n: number, yieldRate: Rate, perYear: number): number {
  return roundHalfUp(presentValueAt(c, F, n, BigInt(yieldRate), WHOLE * BigInt(perYear)));
}

/** Whether the present value at num / den a period (den positive, num above -den) is at least the carrying amount, compared exactly. */
function worthAtLeast(c: number, F: number, n: number, num: bigint, den: bigint, carrying: bigint): boolean {
  const up = den + num;
  let total = 0n;
  let power = 1n;
  for (let k = 1; k <= n; k++) {
    power *= den;
    total = total * up + BigInt(c) * power;
  }
  total += BigInt(F) * power;
  return total >= carrying * up ** BigInt(n);
}

export type SolvedRate = { ok: true; m: bigint } | { ok: false; problem: "negative" | "too-high" };

/**
 * The effective rate per period at which n coupons of c and the face F are
 * worth the carrying amount, as m / 10^14: bisection on m from
 * 0 to 10^14 (0% to 100% a period), keeping the lower end while the exact
 * present value there is at least the carrying amount, until the interval
 * is one unit wide. A carrying amount above the undiscounted payments would
 * need a negative rate, and one at or below their value at 100% a period a
 * rate beyond it; both are refused.
 */
export function solveRate(c: number, F: number, n: number, carrying: number): SolvedRate {
  const C = BigInt(carrying);
  let lo = 0n;
  let hi = RATE_SCALE;
  if (!worthAtLeast(c, F, n, lo, RATE_SCALE, C)) return { ok: false, problem: "negative" };
  if (worthAtLeast(c, F, n, hi, RATE_SCALE, C)) return { ok: false, problem: "too-high" };
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (worthAtLeast(c, F, n, mid, RATE_SCALE, C)) lo = mid;
    else hi = mid;
  }
  return { ok: true, m: lo };
}

/**
 * A bracket on the true effective rate r of a bond: low / den <= r <
 * (low + 1) / den, where r is the rate at which n coupons of c and the face
 * F are worth `carrying` exactly.
 */
export interface RateBracket {
  c: number;
  F: number;
  n: number;
  carrying: number;
  low: bigint;
  den: bigint;
}

/**
 * `solveRate`'s bracket, [m, m + 1) / 10^14, halved by the same exact
 * comparison until it is at most a thousandth of a cent wide on `largest`
 * cents, the largest carrying amount a period's interest will be worked out
 * on. The rounding of a period's interest then seldom needs a present value
 * of its own (see `interestAtSolvedRate`). Up to $1 billion it is left as it
 * is; the most Entrypad can show, $90,071,992,547,409.91, takes 17 halvings.
 */
export function rateBracket(c: number, F: number, n: number, carrying: number, m: bigint, largest: number): RateBracket {
  const C = BigInt(carrying);
  let low = m;
  let den = RATE_SCALE;
  while (BigInt(Math.max(0, largest)) * 1000n > den) {
    // [low, low + 1] / den is [2 low, 2 low + 2] / 2 den; r is in the half on its side of the middle.
    low *= 2n;
    den *= 2n;
    if (worthAtLeast(c, F, n, low + 1n, den, C)) low += 1n;
  }
  return { c, F, n, carrying, low, den };
}

/**
 * One period's interest on `opening` cents at the true effective rate r:
 * opening × r rounded half up to the cent, decided exactly. r is seldom a
 * fraction with a short decimal, so it is never written out. The bracket
 * holds it, and when both its ends round alike, r rounds the same way.
 * Otherwise each half cent between them, (2i - 1) / 2 cents, is the rate
 * (2i - 1) / (2 × opening), and r is at or above that rate exactly when the
 * present value there is at least the carrying amount (present value falls
 * as the rate rises); a binary search over those half cents settles the
 * cent. Nothing is cut short, so this holds for any face and term. Only the
 * work grows: one present value, or a few, for a period whose bracket holds
 * a half cent, which is rare once `rateBracket` has narrowed it.
 */
export function interestAtSolvedRate(opening: number, bracket: RateBracket): number {
  const C = BigInt(opening);
  const low = roundHalfUp(fraction(C * bracket.low, bracket.den));
  if (C <= 0n) return low;
  let high = roundHalfUp(fraction(C * (bracket.low + 1n), bracket.den));
  if (high === low) return low;
  // opening × r is at least low - 1/2 (it is at least opening × low / den, which rounds to low) and below high + 1/2.
  const carrying = BigInt(bracket.carrying);
  let i = low;
  while (i < high) {
    const mid = i + Math.ceil((high - i) / 2);
    if (worthAtLeast(bracket.c, bracket.F, bracket.n, 2n * BigInt(mid) - 1n, 2n * C, carrying)) i = mid;
    else high = mid - 1;
  }
  return i;
}
