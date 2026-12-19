import { diagnoseModels, formatAmount, parse, registerPack, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import { IRR_HIGH, IRR_LOW, irrs, projectFigures } from "./figures.js";
import type { TimedFlow } from "./figures.js";
import type { ProjectInputs } from "./read.js";
import { allRoots } from "./roots.js";

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

// ---------------------------------------------------------------------------
// The search this file's tests compare against: the Sturm's theorem version
// that came before, kept here only. It is exact but slow on long projects.

const sturm = (() => {
  type Poly = bigint[];
  const abs = (n: bigint) => (n < 0n ? -n : n);
  const gcd = (a: bigint, b: bigint): bigint => {
    a = abs(a);
    b = abs(b);
    while (b) [a, b] = [b, a % b];
    return a;
  };
  const trim = (p: Poly): Poly => {
    let n = p.length;
    while (n > 0 && p[n - 1] === 0n) n--;
    return p.slice(0, n);
  };
  const degree = (p: Poly) => p.length - 1;
  const lead = (p: Poly) => p[p.length - 1]!;
  const primitive = (p: Poly): Poly => {
    const g = p.reduce((a, c) => gcd(a, c), 0n);
    return g > 1n ? p.map((c) => c / g) : p;
  };
  const derivative = (p: Poly): Poly => trim(p.slice(1).map((c, i) => c * BigInt(i + 1)));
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
    if (lb < 0n && steps % 2 === 1) r = r.map((c) => -c);
    return primitive(r);
  }
  function divideExactly(a: Poly, b: Poly): Poly {
    const r = [...a];
    const q: Poly = Array.from({ length: Math.max(0, degree(a) - degree(b) + 1) }, () => 0n);
    for (let k = degree(a) - degree(b); k >= 0; k--) {
      const f = r[k + degree(b)]! / lead(b);
      q[k] = f;
      for (let i = 0; i <= degree(b); i++) r[k + i]! -= f * b[i]!;
    }
    return trim(q);
  }
  function polyGcd(a: Poly, b: Poly): Poly {
    while (b.length) [a, b] = [b, remainder(a, b)];
    return primitive(a);
  }
  function signAt(p: Poly, n: bigint, d: bigint): -1 | 0 | 1 {
    let total = 0n;
    const k = degree(p);
    for (let i = 0; i <= k; i++) total += p[i]! * n ** BigInt(i) * d ** BigInt(k - i);
    return total < 0n ? -1 : total > 0n ? 1 : 0;
  }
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
  const xOf = (halves: number): [bigint, bigint] => [20_000n, BigInt(20_000 + halves)];

  function roots(flows: readonly TimedFlow[], low: number, high: number): number[] {
    const last = Math.max(0, ...flows.map((f) => f.t));
    const coefficients: Poly = Array.from({ length: last + 1 }, () => 0n);
    for (const f of flows) coefficients[f.t]! += BigInt(f.amount);
    const p = primitive(trim(coefficients));
    if (!p.length) return [];
    let count: (from: number, to: number) => number;
    let sign: (halves: number) => number;
    if (degree(p) === 0) {
      count = () => 0;
      sign = () => (p[0]! < 0n ? -1 : 1);
    } else {
      const q = divideExactly(p, polyGcd(p, derivative(p)));
      const chain: Poly[] = [q, primitive(derivative(q))];
      while (degree(chain[chain.length - 1]!) > 0) {
        const r = remainder(chain[chain.length - 2]!, chain[chain.length - 1]!);
        if (!r.length) break;
        chain.push(r.map((c) => -c));
      }
      const v = (halves: number) => variations(chain, ...xOf(halves));
      sign = (halves) => signAt(q, ...xOf(halves));
      const zero = (halves: number) => (sign(halves) === 0 ? 1 : 0);
      count = (from, to) => v(to) + zero(to) - v(from) - zero(from);
    }
    const found = new Set<number>();
    if (sign(2 * low) === 0) found.add(low);
    const search = (a: number, b: number) => {
      if (count(2 * a, 2 * b) === 0) return;
      if (b - a > 1) {
        const mid = Math.floor((a + b) / 2);
        search(a, mid);
        search(mid, b);
        return;
      }
      const half = 2 * a + 1;
      const onHalf = sign(half) === 0;
      if (count(2 * a, half) - (onHalf ? 1 : 0) > 0) found.add(a);
      if (onHalf) found.add(a >= 0 ? b : a);
      if (count(half, 2 * b) > 0) found.add(b);
    };
    search(low, high);
    return [...found].sort((x, y) => x - y);
  }
  return { roots };
})();

// ---------------------------------------------------------------------------

/** A repeatable stream of numbers from 0 up to 1. */
function stream(seed: number) {
  return () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
}

const timed = (amounts: readonly (number | bigint)[]): TimedFlow[] => amounts.map((amount, t) => ({ t, amount: Number(amount) }));

const times = (a: readonly bigint[], b: readonly bigint[]) => {
  const out = Array.from({ length: a.length + b.length - 1 }, () => 0n);
  a.forEach((x, i) => b.forEach((y, j) => (out[i + j]! += x * y)));
  return out;
};
/** Cash flows whose only IRR is the rate p / q exactly: -q, then q + p. */
const rootAt = (p: number, q: number): bigint[] => [BigInt(-q), BigInt(q + p)];

describe("IRRs that sit on or beside the rounding points", () => {
  const cases: [string, bigint[], number[]][] = [
    ["a root exactly on 10.005% rounds up", rootAt(2_001, 20_000), [1_001]],
    ["a root exactly on -10.005% rounds away from zero", rootAt(-2_001, 20_000), [-1_001]],
    ["a double root on 10.005%", times(rootAt(2_001, 20_000), rootAt(2_001, 20_000)), [1_001]],
    ["a triple root on 10.005%", times(times(rootAt(2_001, 20_000), rootAt(2_001, 20_000)), rootAt(2_001, 20_000)), [1_001]],
    ["two roots, 10.001% and 10.003%, within one basis point", times(rootAt(10_001, 100_000), rootAt(10_003, 100_000)), [1_000]],
    ["two roots, 10.004% and 10.006%, either side of the half", times(rootAt(10_004, 100_000), rootAt(10_006, 100_000)), [1_000, 1_001]],
    ["a root at -99.99%, the bottom of the range", [-10_000n, 1n], [-9_999]],
    ["a root at 1,000%, the top of the range", [-1n, 11n], [100_000]],
    ["a root at 1,000.004%, just above the range", rootAt(1_000_004, 100_000), []],
    ["a root at -99.994%, just below the range", rootAt(-99_994, 100_000), []],
    ["a double root on -50.005%", times(rootAt(-10_001, 20_000), rootAt(-10_001, 20_000)), [-5_001]],
    ["a double root on 10.005% beside a simple one on 10.003%", times(times(rootAt(2_001, 20_000), rootAt(2_001, 20_000)), rootAt(10_003, 100_000)), [1_000, 1_001]],
    ["a root on 0.005%", rootAt(1, 20_000), [1]],
    ["a root on -0.005%", rootAt(-1, 20_000), [-1]],
    ["a root at 0%", [-1n, 1n], [0]],
    ["a double root just off the grid at 7.00001%", times(rootAt(700_001, 10_000_000), rootAt(700_001, 10_000_000)), [700]],
    ["a root at both ends of the range at once", times(rootAt(-9_999, 10_000), rootAt(10, 1)), [-9_999, 100_000]],
    ["no cash flow at time 0", [0n, -10_000n, 11_000n], [1_000]],
  ];

  it.each(cases)("%s", (_name, coefficients, want) => {
    const flows = timed(coefficients);
    expect(irrs(flows).map((r) => r / 100)).toEqual(want);
    expect(sturm.roots(flows, IRR_LOW / 100, IRR_HIGH / 100)).toEqual(want);
  });
});

describe("the search by Descartes' rule of signs", () => {
  it("finds exactly what the Sturm's theorem search found, for 200 random projects", () => {
    const random = stream(2_026);
    let checked = 0;
    for (let i = 0; i < 200; i++) {
      // Up to 16 years, which the Sturm's theorem search handles quickly.
      const years = 2 + Math.floor(random() * 15);
      const kind = i % 5;
      const amounts = Array.from({ length: years }, (_, t) => {
        // Outlays then income, flows of either sign, small and huge amounts, and gaps.
        if (kind === 0) return t === 0 ? -Math.round(random() * 1e8) : Math.round((random() - 0.2) * 3e7);
        if (kind === 1) return Math.round((random() - 0.5) * 1e6) * 100;
        if (kind === 2) return Math.round((random() - 0.5) * 20);
        if (kind === 3) return random() < 0.3 ? 0 : Math.round((random() - 0.5) * 9e15);
        return Math.round((random() - 0.5) * 2_000);
      });
      const flows = timed(amounts);
      expect(allRoots(flows, IRR_LOW / 100, IRR_HIGH / 100), JSON.stringify(amounts)).toEqual(sturm.roots(flows, IRR_LOW / 100, IRR_HIGH / 100));
      checked++;
    }
    expect(checked).toBe(200);
  }, 120_000);

  it("agrees with it on projects built to have roots near the rounding points", () => {
    const random = stream(19);
    for (let i = 0; i < 60; i++) {
      let p: bigint[] = [BigInt(1 + Math.floor(random() * 5))];
      for (let k = 1 + Math.floor(random() * 3); k > 0; k--) {
        const q = random() < 0.5 ? 20_000 : 200_000;
        const r = Math.floor((random() - 0.3) * 40_000) * (q / 20_000) + Math.floor(random() * 3) - 1;
        if (q + r <= 0) continue;
        p = times(p, rootAt(r, q));
        if (random() < 0.2) p = times(p, rootAt(r, q));
      }
      if (p.some((c) => !Number.isSafeInteger(Number(c)))) continue;
      const flows = timed(p);
      expect(allRoots(flows, IRR_LOW / 100, IRR_HIGH / 100), p.join(" ")).toEqual(sturm.roots(flows, IRR_LOW / 100, IRR_HIGH / 100));
    }
  }, 60_000);
});

describe("the cost of a project's checks on every keystroke", () => {
  const block = (name: string, amounts: number[]) => `project "${name}" rate 8%\n${amounts.map((a, i) => `  ${2026 + i}  ${formatAmount(a)}`).join("\n")}\n`;
  /**
   * The quickest of five runs of the checks, each on cash flows not seen
   * before, in milliseconds: the quickest is the one least slowed by
   * whatever else the machine is doing.
   */
  const quickest = (name: string, amounts: (run: number) => number[]) => {
    let best = Infinity;
    for (let run = 0; run < 5; run++) {
      const r = parse(block(name, amounts(run)));
      expect(r.diagnostics).toEqual([]);
      const start = performance.now();
      diagnoseModels(r.models, r.book, r.resolved);
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };
  const mine = (years: number) => (run: number) => [
    -2_000_000_000,
    ...Array.from({ length: years - 2 }, (_, i) => 150_000_000 + ((i * 37) % 11) * 100_000 + run),
    -6_000_000_000,
  ];

  it("takes under half a second for a 100-year mine with a closing cost", () => {
    expect(quickest("Mine", mine(100))).toBeLessThan(500);
  });

  it("takes under half a second for a 60-year mine", () => {
    expect(quickest("Mine", mine(60))).toBeLessThan(500);
  });

  it("takes under half a second for 100 years of flows of random sign", () => {
    expect(
      quickest("Random", (run) => {
        const random = stream(11 + run);
        return Array.from({ length: 100 }, () => Math.round((random() - 0.5) * 1e6) * 100);
      }),
    ).toBeLessThan(500);
  });

  it("works a project's IRRs out once, for its checks and then its figures", () => {
    const amounts = mine(100)(7);
    const r = parse(block("Mine", amounts));
    const searching = performance.now();
    diagnoseModels(r.models, r.book, r.resolved);
    const searched = performance.now() - searching;
    // Asked again, the IRRs come from what the checks kept: the quickest of five asks takes a tenth of the search
    // at most, or 5 ms when the search itself was quick, however busy the machine is.
    let again: number[] = [];
    let best = Infinity;
    for (let run = 0; run < 5; run++) {
      const start = performance.now();
      again = irrs(timed(amounts));
      best = Math.min(best, performance.now() - start);
    }
    expect(best).toBeLessThan(Math.max(5, searched / 10));
    expect(projectFigures(r.models[0]!.data as ProjectInputs).irrs).toEqual(again);
  });
});
