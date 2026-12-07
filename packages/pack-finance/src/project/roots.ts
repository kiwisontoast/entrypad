/**
 * Every rate at which a project's NPV is zero (decision 19), found exactly.
 *
 * With x = 1 / (1 + r), NPV is the polynomial P(x) = sum of CF_t x^t, with
 * integer coefficients (the cash flows in cents). A rate from -99.99% to
 * 1,000% is an x from 1/11 to 10,000, and as the rate rises x falls.
 *
 * P is first made square-free, Q = P / gcd(P, P'), so a repeated root (where
 * NPV touches zero without changing sign) becomes a simple root of Q: NPV is
 * exactly zero there, so it is an IRR like any other. Sturm's theorem on Q
 * counts the distinct roots in any range exactly, which isolates every root
 * to a whole basis point by bisection, and Q's sign at the half basis point
 * then rounds it, half away from zero. All of it is BigInt arithmetic.
 */

/** A polynomial with integer coefficients, lowest power first, without trailing zeros. */
type Poly = bigint[];

const abs = (n: bigint) => (n < 0n ? -n : n);

function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

function trim(p: Poly): Poly {
  let n = p.length;
  while (n > 0 && p[n - 1] === 0n) n--;
  return p.slice(0, n);
}

const degree = (p: Poly) => p.length - 1;
const lead = (p: Poly) => p[p.length - 1]!;

/** Divides out the coefficients' common factor, keeping the sign of every value of the polynomial. */
function primitive(p: Poly): Poly {
  const g = p.reduce((a, c) => gcd(a, c), 0n);
  return g > 1n ? p.map((c) => c / g) : p;
}

function derivative(p: Poly): Poly {
  return trim(p.slice(1).map((c, i) => c * BigInt(i + 1)));
}

/**
 * The remainder of a divided by b, up to a positive factor: the pseudo
 * remainder lc(b)^(da - db + 1) * a mod b, negated when that power of lc(b)
 * is negative, so its sign everywhere matches the true remainder's.
 */
function remainder(a: Poly, b: Poly): Poly {
  let r = [...a];
  const db = degree(b);
  const lb = lead(b);
  let steps = 0;
  while (r.length && degree(r) >= db) {
    const shift = degree(r) - db;
    const lr = lead(r);
    r = r.map((c) => c * lb);
    for (let i = 0; i <= db; i++) r[i + shift]! -= lr * b[i]!;
    r = trim(r);
    steps++;
  }
  // r is now lb^steps times the remainder; flip it back if that factor is negative.
  if (lb < 0n && steps % 2 === 1) r = r.map((c) => -c);
  return primitive(r);
}

/** Exact division of polynomials with integer coefficients, where b divides a. */
function divideExactly(a: Poly, b: Poly): Poly {
  const r = [...a];
  const q: Poly = Array.from({ length: Math.max(0, degree(a) - degree(b) + 1) }, () => 0n);
  for (let k = degree(a) - degree(b); k >= 0; k--) {
    const c = r[k + degree(b)]!;
    if (c % lead(b) !== 0n) throw new Error("The polynomial division isn't exact");
    const f = c / lead(b);
    q[k] = f;
    for (let i = 0; i <= degree(b); i++) r[k + i]! -= f * b[i]!;
  }
  if (trim(r).length) throw new Error("The polynomial division isn't exact");
  return trim(q);
}

/** The greatest common divisor of two polynomials, up to a constant factor. */
function polyGcd(a: Poly, b: Poly): Poly {
  while (b.length) [a, b] = [b, remainder(a, b)];
  return primitive(a);
}

/** The sign of p at x = n / d (d > 0): the sign of the sum of c_i n^i d^(deg - i). */
function signAt(p: Poly, n: bigint, d: bigint): -1 | 0 | 1 {
  let total = 0n;
  const k = degree(p);
  for (let i = 0; i <= k; i++) total += p[i]! * n ** BigInt(i) * d ** BigInt(k - i);
  return total < 0n ? -1 : total > 0n ? 1 : 0;
}

/** Sign changes along a Sturm chain at a point, zeros skipped. */
function variations(chain: readonly Poly[], n: bigint, d: bigint): number {
  let count = 0;
  let last = 0;
  for (const p of chain) {
    const s = signAt(p, n, d);
    if (s === 0) continue;
    if (last !== 0 && s !== last) count++;
    last = s;
  }
  return count;
}

/** x = 1 / (1 + r) for a rate in half basis points: 20000 / (20000 + h). */
const xOf = (halves: number): [bigint, bigint] => [20_000n, BigInt(20_000 + halves)];

export interface RootFinder {
  /** Distinct rates, in half basis points, where NPV is zero, counted in (from, to]. */
  count(from: number, to: number): number;
  /** The sign of NPV's square-free part at a rate in half basis points: it changes at every IRR. */
  sign(halves: number): -1 | 0 | 1;
}

/**
 * Prepares to find the roots of NPV for cash flows at whole times. Returns
 * undefined when every flow is zero (NPV is zero at every rate).
 */
export function rootFinder(flows: readonly { t: number; amount: number }[]): RootFinder | undefined {
  const last = Math.max(0, ...flows.map((f) => f.t));
  const coefficients: Poly = Array.from({ length: last + 1 }, () => 0n);
  for (const f of flows) coefficients[f.t]! += BigInt(f.amount);
  const p = primitive(trim(coefficients));
  if (!p.length) return undefined;
  if (degree(p) === 0) return { count: () => 0, sign: () => (p[0]! < 0n ? -1 : 1) };

  const q = divideExactly(p, polyGcd(p, derivative(p)));
  // The Sturm chain of the square-free part: Q, Q', then each negated remainder.
  const chain: Poly[] = [q, primitive(derivative(q))];
  while (degree(chain[chain.length - 1]!) > 0) {
    const r = remainder(chain[chain.length - 2]!, chain[chain.length - 1]!);
    if (!r.length) break;
    chain.push(r.map((c) => -c));
  }

  /**
   * Roots with x strictly above a point are V(point) - V(infinity), and Q is
   * square-free, so V at a root of Q equals V just above it. A rate range
   * (from, to] is the x range [x(to), x(from)).
   */
  const v = (halves: number) => {
    const [n, d] = xOf(halves);
    return variations(chain, n, d);
  };
  const zero = (halves: number) => {
    const [n, d] = xOf(halves);
    return signAt(q, n, d) === 0 ? 1 : 0;
  };
  return {
    count: (from, to) => v(to) + zero(to) - v(from) - zero(from),
    sign: (halves) => {
      const [n, d] = xOf(halves);
      return signAt(q, n, d);
    },
  };
}

/**
 * Every IRR from `low` to `high` basis points (both included), each to the
 * nearest basis point, rounded half away from zero, in ascending order. Two
 * distinct roots that round to the same basis point are shown once.
 */
export function allRoots(flows: readonly { t: number; amount: number }[], low: number, high: number): number[] {
  const finder = rootFinder(flows);
  if (!finder) return [];
  const found = new Set<number>();
  if (finder.sign(2 * low) === 0) found.add(low);

  /** Roots in (a, b] basis points. */
  const search = (a: number, b: number) => {
    const n = finder.count(2 * a, 2 * b);
    if (n === 0) return;
    if (b - a > 1) {
      const mid = Math.floor((a + b) / 2);
      search(a, mid);
      search(mid, b);
      return;
    }
    // Between neighbouring basis points, the half point sorts the roots: those
    // below it round down to a, those above it up to b, and one exactly on it
    // rounds away from zero.
    const half = 2 * a + 1;
    const onHalf = finder.sign(half) === 0;
    if (finder.count(2 * a, half) - (onHalf ? 1 : 0) > 0) found.add(a);
    if (onHalf) found.add(a >= 0 ? b : a);
    if (finder.count(half, 2 * b) > 0) found.add(b);
  };
  search(low, high);
  return [...found].sort((x, y) => x - y);
}
