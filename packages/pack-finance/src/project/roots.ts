/**
 * Every rate at which a project's NPV is zero, found exactly.
 *
 * NPV at a rate r is the sum of CF_t / (1 + r)^t. With y = 1 + r and n the
 * last time, y^n times NPV is the polynomial R(y) = sum of CF_t y^(n - t),
 * whose coefficients are the cash flows in cents, and for y above 0 it has
 * NPV's sign. Rates are counted here in half basis points, h, so y is
 * (20,000 + h) / 20,000: the rates from -99.99% to 1,000% are the h from
 * -19,998 to 200,000.
 *
 * The roots are found with Descartes' rule of signs: a polynomial has as
 * many positive roots as its coefficients change sign, or fewer by an even
 * number. When the cash flows change sign once, NPV is zero at exactly one
 * rate, and bisection on NPV's sign finds it. Otherwise R is first made
 * square-free, Q = R / gcd(R, R'), so a repeated root (where NPV touches
 * zero without changing sign) becomes a simple root of Q: NPV is exactly
 * zero there, so it is an IRR like any other. Then the range is searched by
 * the Vincent-Collins-Akritas method. A change of variable maps a range of
 * rates onto all the positive numbers, where the rule's count is an upper
 * bound that is exact when it is 0 or 1; a range whose count is higher is
 * halved, always at a whole half basis point, until each range is settled.
 * The roots inside a range between neighbouring half basis points all round
 * to the same basis point, so there it only matters whether one exists. A
 * root found to lie alone in a wider range is narrowed down by bisection on
 * Q's sign. Each IRR is the nearest basis point, a root exactly on a half
 * basis point rounding away from zero, as `roundHalfUp` rounds.
 *
 * Everything is BigInt arithmetic, and a range is only ever ruled out or in
 * by an exact count or an exact sign, so no root is missed or invented.
 */

/** A polynomial with integer coefficients, lowest power first, without trailing zeros. */
type Poly = bigint[];

const abs = (n: bigint) => (n < 0n ? -n : n);
const sgn = (n: bigint): -1 | 0 | 1 => (n < 0n ? -1 : n > 0n ? 1 : 0);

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

/** How often the coefficients change sign, zeros skipped. */
function signChanges(p: Poly): number {
  let count = 0;
  let last = 0n;
  for (const c of p) {
    if (c === 0n) continue;
    if (last !== 0n && c < 0n !== last < 0n) count++;
    last = c;
  }
  return count;
}

// ---------------------------------------------------------------------------
// The square-free part.

/** The remainder of a divided by b, up to a constant factor, as a primitive polynomial. */
function remainder(a: Poly, b: Poly): Poly {
  let r = [...a];
  const db = degree(b);
  const lb = lead(b);
  while (r.length && degree(r) >= db) {
    const shift = degree(r) - db;
    const lr = lead(r);
    r = r.map((c) => c * lb);
    for (let i = 0; i <= db; i++) r[i + shift]! -= lr * b[i]!;
    r = trim(r);
  }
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

/** Primes for the square-free test: each must be prime, and larger than any degree here. */
const PRIMES = [2_147_483_647n, 2_305_843_009_213_693_951n, 1_000_000_007n];

/**
 * True when p has no repeated factor, proved by working modulo a prime.
 * If gcd(p, p') had a factor g of degree 1 or more, g's leading coefficient
 * would divide p's, so when the prime doesn't divide p's leading coefficient
 * times its degree, g would survive modulo the prime, and the gcd there
 * would have degree 1 or more too. A gcd of degree 0 modulo the prime so
 * proves p square-free. False means only that this prime can't tell.
 */
function provedSquareFree(p: Poly, prime: bigint): boolean {
  const m = degree(p);
  if ((lead(p) * BigInt(m)) % prime === 0n) return false;
  const mod = (x: bigint) => ((x % prime) + prime) % prime;
  const inverse = (x: bigint) => {
    let result = 1n;
    let base = mod(x);
    for (let e = prime - 2n; e; e >>= 1n) {
      if (e & 1n) result = (result * base) % prime;
      base = (base * base) % prime;
    }
    return result;
  };
  let a = trim(p.map(mod));
  let b = trim(derivative(p).map(mod));
  while (b.length) {
    const lb = inverse(lead(b));
    const db = degree(b);
    while (a.length && degree(a) >= db) {
      const f = (lead(a) * lb) % prime;
      const shift = degree(a) - db;
      for (let i = 0; i <= db; i++) a[i + shift] = mod(a[i + shift]! - f * b[i]!);
      a = trim(a);
    }
    [a, b] = [b, a];
  }
  return degree(a) === 0;
}

/** p without repeated factors: p itself when that can be proved quickly, else p / gcd(p, p'). */
function squareFree(p: Poly): Poly {
  if (PRIMES.some((prime) => provedSquareFree(p, prime))) return p;
  return primitive(divideExactly(p, polyGcd(p, derivative(p))));
}

// ---------------------------------------------------------------------------
// Descartes' rule on a range.

/** p(t + 1), by repeated synthetic division. */
function shiftByOne(p: Poly): Poly {
  const a = [...p];
  const m = a.length - 1;
  for (let i = 0; i < m; i++) for (let j = m - 1; j >= i; j--) a[j]! += a[j + 1]!;
  return a;
}

/**
 * Descartes' bound on the roots of T strictly between 0 and 1: the sign
 * changes of (1 + t)^m T(1 / (1 + t)), which maps (0, 1) onto (0, infinity).
 */
const boundBetween0And1 = (T: Poly) => signChanges(shiftByOne([...T].reverse()));

/** 2^m T(t / 2): the left half of T's range, stretched back over (0, 1). */
const leftHalf = (T: Poly): Poly => T.map((c, j) => c << BigInt(T.length - 1 - j));

/** T(1). */
const atOne = (T: Poly) => T.reduce((s, c) => s + c, 0n);

/** Whether T has a root strictly between 0 and 1. T must be square-free. */
function hasRootBetween0And1(T: Poly): boolean {
  const bound = boundBetween0And1(T);
  if (bound < 2) return bound === 1;
  const left = leftHalf(T);
  return atOne(left) === 0n || hasRootBetween0And1(left) || hasRootBetween0And1(shiftByOne(left));
}

// ---------------------------------------------------------------------------
// The search.

/** y = 1 + r is (H + h) / H for a rate of h half basis points. */
const H = 20_000n;

/** The IRRs already found, by coefficients and range: a project's checks and its visual ask for the same ones. */
const found = new Map<string, readonly number[]>();
const KEEP = 64;

/**
 * Every IRR from `low` to `high` basis points (both included), each to the
 * nearest basis point, rounded half away from zero, in ascending order. Two
 * distinct roots that round to the same basis point are shown once.
 */
export function allRoots(flows: readonly { t: number; amount: number }[], low: number, high: number): number[] {
  const last = Math.max(0, ...flows.map((f) => f.t));
  const coefficients: Poly = Array.from({ length: last + 1 }, () => 0n);
  for (const f of flows) coefficients[f.t]! += BigInt(f.amount);
  const key = `${low} ${high} ${coefficients.join(" ")}`;
  let roots = found.get(key);
  if (!roots) {
    roots = search(coefficients, low, high);
    if (found.size >= KEEP) found.clear();
    found.set(key, roots);
  }
  return [...roots];
}

function search(coefficients: Poly, low: number, high: number): number[] {
  // P(x) = sum of CF_t x^t with x = 1 / y. A power of x dividing P is a root
  // at x = 0, which is no rate, so it goes; what is left is R's coefficients
  // in reverse.
  let p = primitive(trim(coefficients));
  const zeros = p.findIndex((c) => c !== 0n);
  if (zeros > 0) p = p.slice(zeros);
  if (p.length < 2) return [];

  const out = new Set<number>();
  /** A root exactly on half basis point h. */
  const onPoint = (h: number) => out.add(h % 2 === 0 ? h / 2 : h > 0 ? (h + 1) / 2 : (h - 1) / 2);
  /** A root strictly between half basis points a and a + 1, which all round to the same basis point. */
  const between = (a: number) => out.add(Math.ceil(a / 2));
  const sorted = () => [...out].sort((x, y) => x - y);

  const lo = 2 * low;
  const hi = 2 * high;
  /**
   * The sign of NPV at h half basis points, from q's coefficients (in powers
   * of x) by homogeneous Horner: H^m R((H + h) / H) = sum of q_i (H + h)^(m - i) H^i.
   */
  const signer = (q: Poly) => {
    const powers = [1n];
    for (let i = 1; i < q.length; i++) powers.push(powers[i - 1]! * H);
    return (h: number) => {
      const d = H + BigInt(h);
      let total = q[0]!;
      for (let i = 1; i < q.length; i++) total = total * d + q[i]! * powers[i]!;
      return sgn(total);
    };
  };
  /**
   * Narrows down the one simple root strictly between a and b (half basis
   * points) by bisection on NPV's sign, measured against an end where NPV
   * isn't zero: it differs on either side of the root.
   */
  const bisect = (sign: (h: number) => number, a: number, b: number, sa: number, sb: number) => {
    while (b - a > 1) {
      const mid = Math.floor((a + b) / 2);
      const s = sign(mid);
      if (s === 0) return onPoint(mid);
      if (sa !== 0 ? s === sa : s !== sb) a = mid;
      else b = mid;
    }
    between(a);
  };

  if (signChanges(p) === 1) {
    // Exactly one positive root, and a simple one: inside the range when
    // NPV's sign differs at its ends.
    const sign = signer(p);
    const sa = sign(lo);
    const sb = sign(hi);
    if (sa === 0) onPoint(lo);
    else if (sb === 0) onPoint(hi);
    else if (sa !== sb) bisect(sign, lo, hi, sa, sb);
    return sorted();
  }

  const q = squareFree(p);
  if (q.length < 2) return [];
  const sign = signer(q);
  if (sign(lo) === 0) onPoint(lo);
  if (sign(hi) === 0) onPoint(hi);

  // The range [lo, lo + 2^k] covers [lo, hi]; T(t) = S(lo + 2^k t), where S(h)
  // is H^m R((H + h) / H), built by homogeneous Horner in polynomials.
  let width = 1;
  while (lo + width < hi) width *= 2;
  const start = H + BigInt(lo);
  const stretch = BigInt(width);
  let T: Poly = [q[0]!];
  let power = 1n;
  for (let i = 1; i < q.length; i++) {
    power *= H;
    const next: Poly = Array.from({ length: T.length + 1 }, () => 0n);
    for (let j = 0; j < T.length; j++) {
      next[j]! += T[j]! * start;
      next[j + 1]! += T[j]! * stretch;
    }
    next[0]! += q[i]! * power;
    T = next;
  }

  /** Every root of T strictly inside the range (a, a + w) half basis points. */
  const visit = (T: Poly, a: number, w: number) => {
    if (a >= hi) return;
    if (a + w <= hi) {
      const bound = boundBetween0And1(T);
      if (bound === 0) return;
      if (w === 1) {
        if (bound === 1 || hasRootBetween0And1(T)) between(a);
        return;
      }
      if (bound === 1) {
        const sa = sgn(T[0]!);
        const sb = sgn(atOne(T));
        if (sa !== 0 || sb !== 0) return bisect(sign, a, a + w, sa, sb);
      }
    }
    const left = leftHalf(T);
    const mid = a + w / 2;
    if (mid <= hi && atOne(left) === 0n) onPoint(mid);
    visit(left, a, w / 2);
    visit(shiftByOne(left), mid, w / 2);
  };
  visit(T, lo, width);
  return sorted();
}
