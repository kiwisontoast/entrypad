/**
 * Writes `projects.entrypad`, a handful of single projects for the finance
 * pack's `project` block, and `projects.expected.json`, their NPV, IRR,
 * payback and discounted payback worked out here with plain BigInt
 * arithmetic. Nothing in this file uses Entrypad's code, and the routes
 * differ from it: NPV is one integer fraction over a common denominator;
 * the IRRs come from the exact sign of NPV at every whole basis point from
 * -99.99% to 1,000% (an exact zero is an IRR, a sign change between two
 * neighbours is one, and the exact sign at the half basis point between
 * them rounds it); payback walks the cumulative flow backwards from the end
 * with integer fractions; the present values are footed by largest
 * remainder.
 *
 * The scan would miss two IRRs within one basis point of each other, or a
 * repeated IRR off the basis point grid. None of these projects has either:
 * the repeated IRR in "Break-even refit" falls exactly on 10%.
 *
 * Each project also carries the Excel formulas that cross-check it, for
 * cash flows in A1:An (one cell per year, 0 for a missing year) and the
 * rate in B1.
 */

export interface ProjectSpec {
  name: string;
  /** Basis points. */
  rate: number;
  /** Year and integer cents; negative for an outflow. */
  flows: [number, number][];
  note: string;
}

const $ = (dollars: number) => Math.round(dollars * 100);

const PROJECTS: ProjectSpec[] = [
  {
    name: "Second oven",
    rate: 900,
    flows: [[2026, $(-48_000)], [2027, $(14_000)], [2028, $(16_000)], [2029, $(18_000)], [2030, $(12_000)]],
    note: "The spec's example: one outlay, then four years of savings.",
  },
  {
    name: "Delivery van",
    rate: 850,
    flows: [[2026, $(-30_000)], [2027, $(9_250.75)], [2028, $(9_500)], [2030, $(10_000)], [2031, $(8_000)]],
    note: "No line for 2029 (the van is off the road for a refit), so that year has no cash flow; one amount has cents.",
  },
  {
    name: "Cafe fit-out",
    rate: 1000,
    flows: [[2026, $(-60_000)], [2027, $(10_000)], [2028, $(10_000)], [2029, $(10_000)]],
    note: "Never pays back: a negative NPV, a negative IRR, and no payback of either kind.",
  },
  {
    name: "Market stall",
    rate: 600,
    flows: [[2026, $(-2_000)], [2027, $(25_000)], [2028, $(-24_000)]],
    note: "Two sign changes. NPV is zero at about 4.8% and again at about 1,045%, outside the range, so one IRR is shown. The running total ends negative, so there is no payback.",
  },
  {
    name: "Quarry extension",
    rate: 800,
    flows: [[2026, $(-50_000)], [2027, $(40_000)], [2028, $(40_000)], [2029, $(-20_000)]],
    note: "Two sign changes, with restoration costs at the end: NPV is zero at two rates, so two IRRs are shown.",
  },
  {
    name: "Recipe license",
    rate: 1200,
    flows: [[2026, $(-1_000)], [2027, $(20_000)]],
    note: "IRR is 1,900%, above the 1,000% the search goes to, so no IRR is shown.",
  },
  {
    name: "Deferred start",
    rate: 500,
    flows: [[2026, 0], [2027, $(-10_000)], [2028, $(20_000)]],
    note: "Nothing in the first year: the running total is zero, then negative, and pays back in the third.",
  },
  {
    name: "Advance deposit",
    rate: 700,
    flows: [[2026, $(10_000)], [2027, $(-50_000)], [2028, $(60_000)]],
    note: "A deposit first: the running total starts positive, goes negative, and pays back in the third year.",
  },
  {
    name: "Break-even refit",
    rate: 1000,
    flows: [[2026, $(-10_000)], [2027, $(22_000)], [2028, $(-12_100)]],
    note: "NPV touches zero at 10% without changing sign (a repeated root), so 10% is the one IRR.",
  },
];

const abs = (n: bigint) => (n < 0n ? -n : n);
const sign = (n: bigint) => (n < 0n ? -1 : n > 0n ? 1 : 0);

/** Rounds num/den (den > 0) to a whole number, half away from zero. */
function roundHalf(num: bigint, den: bigint): bigint {
  const q = (2n * abs(num) + den) / (2n * den);
  return num < 0n ? -q : q;
}

/** num/den to a fixed number of places, rounded half away from zero. */
function decimal(num: bigint, den: bigint, places: number): string {
  const scaled = roundHalf(num * 10n ** BigInt(places), den);
  const digits = abs(scaled).toString().padStart(places + 1, "0");
  const text = places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
  return (scaled < 0n ? "-" : "") + text;
}

/** Cents as dollars with thousands separators: "-48,000.00". */
function dollars(cents: bigint): string {
  const s = cents < 0n ? "-" : "";
  const a = abs(cents);
  const whole = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${s}${whole}.${(a % 100n).toString().padStart(2, "0")}`;
}

/** Times from the first year, with missing years as zero. */
function series(p: ProjectSpec): bigint[] {
  const first = p.flows[0]![0];
  const last = p.flows[p.flows.length - 1]![0];
  const out: bigint[] = Array.from({ length: last - first + 1 }, () => 0n);
  for (const [year, cents] of p.flows) out[year - first] = BigInt(cents);
  return out;
}

/**
 * NPV at a rate written as 1 + r = up / down, as one fraction: every term
 * CF_t * down^t / up^t over the common denominator up^T.
 */
function npvFraction(cf: bigint[], up: bigint, down: bigint): [bigint, bigint] {
  const T = cf.length - 1;
  let num = 0n;
  cf.forEach((c, t) => (num += c * down ** BigInt(t) * up ** BigInt(T - t)));
  return [num, up ** BigInt(T)];
}

/** Sign of NPV at a rate in half basis points (h / 20000). */
const signAtHalves = (cf: bigint[], h: number) => sign(npvFraction(cf, BigInt(20_000 + h), 20_000n)[0]);

/**
 * Every IRR in basis points from -99.99% to 1,000%, ascending, by the
 * exact sign of NPV at every whole basis point.
 */
function irrsOf(cf: bigint[]): number[] {
  if (cf.every((c) => c === 0n)) return [];
  const out: number[] = [];
  let previous = signAtHalves(cf, -19_998);
  if (previous === 0) out.push(-9_999);
  for (let k = -9_998; k <= 100_000; k++) {
    const now = signAtHalves(cf, 2 * k);
    if (now === 0) out.push(k);
    else if (previous !== 0 && now !== previous) {
      // A zero between k - 1 and k: the sign at k - 0.5 says which is nearer, and a zero exactly there rounds away from zero.
      const half = signAtHalves(cf, 2 * k - 1);
      if (half === 0) out.push(k - 1 >= 0 ? k : k - 1);
      else out.push(half === previous ? k : k - 1);
    }
    previous = now;
  }
  return [...new Set(out)];
}

/**
 * Payback as an exact fraction [num, den], or null. Walking
 * back from the end, the last year whose running total is negative is j;
 * payback falls in year j + 1: j + (-total at j) / (flow at j + 1). It is
 * null when the total ends negative and 0 when it is never negative.
 */
function paybackOf(values: [bigint, bigint][]): [bigint, bigint] | null {
  const totals: [bigint, bigint][] = [];
  let cn = 0n;
  let cd = 1n;
  for (const [vn, vd] of values) {
    [cn, cd] = [cn * vd + vn * cd, cd * vd];
    totals.push([cn, cd]);
  }
  let j = totals.length - 1;
  while (j >= 0 && sign(totals[j]![0]) >= 0) j--;
  if (j === totals.length - 1) return null;
  if (j < 0) return [0n, 1n];
  const [tn, td] = totals[j]!;
  const [fn, fd] = values[j + 1]!;
  // j + (-tn/td) / (fn/fd) = j + (-tn * fd) / (td * fn)
  const num = -tn * fd;
  let den = td * fn;
  let n = BigInt(j) * den + num;
  if (den < 0n) [n, den] = [-n, -den];
  return [n, den];
}

/**
 * Present values in cents that add up to NPV rounded once: each rounded half
 * away from zero, then the difference spread a cent at a time over those
 * whose rounding went furthest the other way; ties go to the larger value,
 * then the earlier year.
 */
function footed(values: [bigint, bigint][], total: bigint): bigint[] {
  const rounded = values.map(([n, d]) => roundHalf(n, d));
  let diff = total - rounded.reduce((a, b) => a + b, 0n);
  if (diff === 0n) return rounded;
  const step = diff > 0n ? 1n : -1n;
  // What rounding took away, as a fraction over each value's own denominator.
  const lost = values.map(([n, d], i) => [n - rounded[i]! * d, d] as const);
  const cmp = (a: readonly [bigint, bigint], b: readonly [bigint, bigint]) => sign(a[0] * b[1] - b[0] * a[1]);
  const order = values
    .map((_, i) => i)
    .sort((i, k) => {
      const byLoss = cmp(lost[k]!, lost[i]!) * Number(step);
      if (byLoss) return byLoss;
      const [ni, di] = values[i]!;
      const [nk, dk] = values[k]!;
      return sign(abs(nk) * di - abs(ni) * dk) || i - k;
    });
  for (let k = 0; diff !== 0n; k = (k + 1) % order.length) {
    rounded[order[k]!]! += step;
    diff -= step;
  }
  return rounded;
}

const signChanges = (cf: bigint[]) => {
  let n = 0;
  let last = 0;
  for (const c of cf) {
    const s = sign(c);
    if (s && last && s !== last) n++;
    if (s) last = s;
  }
  return n;
};

export interface ExpectedProject {
  name: string;
  rate: string;
  npv: string;
  /** Every IRR, ascending, to two places, e.g. "17.23%"; empty when there is none. */
  irrs: string[];
  /** Years to one place, as shown by default; null when never reached. */
  payback: string | null;
  discountedPayback: string | null;
  /** Years to four places, to check the setting. */
  paybackFine: string | null;
  discountedPaybackFine: string | null;
  /** Each listed year's present value, footed to NPV, in time order. */
  presentValues: string[];
  signChanges: number;
  excel: { cashFlows: string; npv: string; irr: string };
  note: string;
}

/** A project's figures, worked out here; exported so a test can check a project after a change. */
export function expectedFor(p: ProjectSpec): ExpectedProject {
  const cf = series(p);
  const up = BigInt(10_000 + p.rate);
  const down = 10_000n;
  const [nn, nd] = npvFraction(cf, up, down);
  const npv = roundHalf(nn, nd);
  const pay = paybackOf(cf.map((c) => [c, 1n]));
  const discounted = paybackOf(cf.map((c, t) => [c * down ** BigInt(t), up ** BigInt(t)]));
  const first = p.flows[0]![0];
  const listed = p.flows.map(([year, cents]) => {
    const t = BigInt(year - first);
    return [BigInt(cents) * down ** t, up ** t] as [bigint, bigint];
  });
  const n = cf.length;
  const rate = `${(p.rate / 100).toString()}%`;
  return {
    name: p.name,
    rate,
    npv: dollars(npv),
    irrs: irrsOf(cf).map((bp) => `${decimal(BigInt(bp), 100n, 2)}%`),
    payback: pay && decimal(pay[0], pay[1], 1),
    discountedPayback: discounted && decimal(discounted[0], discounted[1], 1),
    paybackFine: pay && decimal(pay[0], pay[1], 4),
    discountedPaybackFine: discounted && decimal(discounted[0], discounted[1], 4),
    presentValues: footed(listed, npv).map(dollars),
    signChanges: signChanges(cf),
    excel: {
      cashFlows: `A1:A${n} = ${cf.map((c) => Number(c) / 100).join(", ")}; B1 = ${rate}`,
      npv: `=ROUND(A1 + NPV(B1, A2:A${n}), 2)`,
      irr: `=ROUND(IRR(A1:A${n}, guess), 4)`,
    },
    note: p.note,
  };
}

/** The shorthand: every project, each followed by `show npv`. */
export function projectShorthand(): string {
  const parts = PROJECTS.map((p) => {
    const amounts = p.flows.map(([, c]) => {
      const a = Math.abs(c);
      const whole = Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return (c < 0 ? "-" : "") + whole + (a % 100 ? `.${String(a % 100).padStart(2, "0")}` : "");
    });
    const width = Math.max(...amounts.map((a) => a.length));
    const lines = p.flows.map(([year], i) => `  ${year}  ${amounts[i]!.padStart(width)}`);
    return [`# ${p.note}`, `project "${p.name}" rate ${p.rate / 100}%`, ...lines, "show npv"].join("\n");
  });
  return `# Single projects for the finance pack: NPV, IRR, payback and discounted payback.\n\n${parts.join("\n\n")}\n`;
}

export interface ProjectSample {
  slug: string;
  text: string;
  expected: { projects: ExpectedProject[] };
}

/** The projects with their expected figures. Slow (a few seconds): the IRR scan checks every basis point. */
export function projectSamples(): ProjectSample[] {
  return [{ slug: "projects", text: projectShorthand(), expected: { projects: PROJECTS.map(expectedFor) } }];
}
