/**
 * Writes `projects.entrypad`, a handful of single projects for the finance
 * pack's `project` block, and `projects.expected.json`, their NPV, IRR,
 * payback and discounted payback worked out here with plain BigInt
 * arithmetic. Nothing in this file uses Entrypad's code: NPV is one integer
 * fraction over a common denominator, IRR is found in floating point and
 * then pinned to the basis point with exact sign checks, and payback walks
 * the cumulative flow with integer fractions.
 *
 * Each project also carries the Excel formulas that cross-check it, for
 * cash flows in A1:An (one cell per year, 0 for a missing year) and the
 * rate in B1.
 */

interface ProjectSpec {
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
    note: "Two sign changes. NPV is zero at about 4.8% and again at about 1,045%, outside the search range, so one IRR is shown.",
  },
  {
    name: "Quarry extension",
    rate: 800,
    flows: [[2026, $(-50_000)], [2027, $(40_000)], [2028, $(40_000)], [2029, $(-20_000)]],
    note: "Two sign changes, with restoration costs at the end. NPV is negative at both -99.99% and 1,000%, so no IRR is shown (decision 11), though NPV is zero at two rates in between; Excel's IRR returns one of them.",
  },
  {
    name: "Recipe license",
    rate: 1200,
    flows: [[2026, $(-1_000)], [2027, $(20_000)]],
    note: "IRR is 1,900%, above the 1,000% the search goes to, so no IRR is shown.",
  },
];

const abs = (n: bigint) => (n < 0n ? -n : n);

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
  const sign = cents < 0n ? "-" : "";
  const a = abs(cents);
  const whole = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${whole}.${(a % 100n).toString().padStart(2, "0")}`;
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

const sign = (n: bigint) => (n < 0n ? -1 : n > 0n ? 1 : 0);
/** Sign of NPV at a rate in half basis points (h / 20000). */
const signAtHalves = (cf: bigint[], h: number) => sign(npvFraction(cf, BigInt(20_000 + h), 20_000n)[0]);

/**
 * IRR in basis points, or null. Decision 11: none unless NPV has opposite
 * signs at -99.99% and 1,000%. Otherwise a floating point bisection finds a
 * zero, and exact checks at the half basis points either side pin it.
 */
function irrOf(cf: bigint[]): number | null {
  const lo = signAtHalves(cf, -19_998);
  const hi = signAtHalves(cf, 200_000);
  if (lo === 0) return -9_999;
  if (hi === 0) return 100_000;
  if (lo === hi) return null;
  const f = (r: number) => cf.reduce((s, c, t) => s + Number(c) / (1 + r) ** t, 0);
  let a = -0.9999;
  let b = 10;
  for (let i = 0; i < 200; i++) {
    const m = (a + b) / 2;
    if (Math.sign(f(m)) === Math.sign(f(a))) a = m;
    else b = m;
  }
  let k = Math.round(((a + b) / 2) * 10_000);
  // The zero lies between k - 0.5 and k + 0.5 basis points; move k until the exact signs agree.
  for (let tries = 0; tries < 50; tries++) {
    const below = signAtHalves(cf, 2 * k - 1);
    const above = signAtHalves(cf, 2 * k + 1);
    if (below !== above && above !== 0) return k;
    // A zero exactly on k + 0.5 rounds away from zero.
    if (above === 0) return k >= 0 ? k + 1 : k;
    k += below === lo ? 1 : -1;
  }
  throw new Error("IRR did not settle");
}

/** Payback as an exact fraction [num, den], from values given as fractions per time, or null. */
function paybackOf(values: [bigint, bigint][]): [bigint, bigint] | null {
  // Cumulative as a fraction cn/cd.
  let cn = 0n;
  let cd = 1n;
  for (let k = 0; k < values.length; k++) {
    const [vn, vd] = values[k]!;
    const nn = cn * vd + vn * cd;
    const nd = cd * vd;
    if (nn >= 0n) {
      if (k === 0) return [0n, 1n];
      // (k - 1) + (-cn/cd) / (vn/vd) = (k - 1) + (-cn * vd) / (cd * vn)
      const fn = -cn * vd;
      const fd = cd * vn;
      return [BigInt(k - 1) * fd + fn, fd];
    }
    cn = nn;
    cd = nd;
  }
  return null;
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
  /** Two places, e.g. "17.23%"; null when there is no IRR. */
  irr: string | null;
  /** Years to one place, as shown by default; null when never reached. */
  payback: string | null;
  discountedPayback: string | null;
  /** Years to four places, to check the setting. */
  paybackFine: string | null;
  discountedPaybackFine: string | null;
  /** Each year's present value, rounded on its own, in time order (missing years left out). */
  presentValues: string[];
  signChanges: number;
  excel: { cashFlows: string; npv: string; irr: string };
  note: string;
}

function expectedFor(p: ProjectSpec): ExpectedProject {
  const cf = series(p);
  const up = BigInt(10_000 + p.rate);
  const down = 10_000n;
  const [nn, nd] = npvFraction(cf, up, down);
  const irr = irrOf(cf);
  const pay = paybackOf(cf.map((c) => [c, 1n]));
  const discounted = paybackOf(cf.map((c, t) => [c * down ** BigInt(t), up ** BigInt(t)]));
  const first = p.flows[0]![0];
  const n = cf.length;
  const rate = `${(p.rate / 100).toString()}%`;
  return {
    name: p.name,
    rate,
    npv: dollars(roundHalf(nn, nd)),
    irr: irr === null ? null : `${decimal(BigInt(irr), 100n, 2)}%`,
    payback: pay && decimal(pay[0], pay[1], 1),
    discountedPayback: discounted && decimal(discounted[0], discounted[1], 1),
    paybackFine: pay && decimal(pay[0], pay[1], 4),
    discountedPaybackFine: discounted && decimal(discounted[0], discounted[1], 4),
    presentValues: p.flows.map(([year, cents]) => {
      const t = BigInt(year - first);
      return dollars(roundHalf(BigInt(cents) * down ** t, up ** t));
    }),
    signChanges: signChanges(cf),
    excel: {
      cashFlows: `A1:A${n} = ${cf.map((c) => Number(c) / 100).join(", ")}; B1 = ${rate}`,
      npv: `=ROUND(A1 + NPV(B1, A2:A${n}), 2)`,
      irr: `=ROUND(IRR(A1:A${n}), 4)`,
    },
    note: p.note,
  };
}

/** The shorthand: every project, each followed by `show npv`. */
function writeShorthand(): string {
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

export function projectSamples(): ProjectSample[] {
  return [{ slug: "projects", text: writeShorthand(), expected: { projects: PROJECTS.map(expectedFor) } }];
}
