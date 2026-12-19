/**
 * A bond's price and effective rate, worked out exactly.
 *
 * The price from a yield is the present value of the coupons and the face
 * at the yield per period, as one fraction over a common denominator,
 * rounded to the cent once. The effective rate behind a price or a
 * carrying amount after issue costs is found by bisection on the exact
 * present value, to 10^-14 a period: the rate is m / 10^14,
 * with m the largest whole number at which the present value is still at
 * least the carrying amount. Present value falls as the rate rises, so
 * there is one such m, and the schedule uses that exact fraction.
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

/** Whether the present value at m / 10^14 a period is at least the carrying amount, compared exactly. */
function worthAtLeast(c: number, F: number, n: number, m: bigint, carrying: bigint): boolean {
  const up = RATE_SCALE + m;
  let total = 0n;
  let power = 1n;
  for (let k = 1; k <= n; k++) {
    power *= RATE_SCALE;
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
  if (!worthAtLeast(c, F, n, lo, C)) return { ok: false, problem: "negative" };
  if (worthAtLeast(c, F, n, hi, C)) return { ok: false, problem: "too-high" };
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (worthAtLeast(c, F, n, mid, C)) lo = mid;
    else hi = mid;
  }
  return { ok: true, m: lo };
}
