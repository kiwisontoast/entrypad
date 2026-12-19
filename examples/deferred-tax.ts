/**
 * Writes `deferred-tax.entrypad`, the intermediate pack's deferred tax
 * goldens, and `deferred-tax.expected.json`,
 * their figures worked out here. Run it with `node examples/deferred-tax.ts`
 * from the repo root.
 *
 * Nothing in this file uses Entrypad's code, and the route differs from the
 * pack's, which measures the balance sheet at each year end and takes
 * deferred tax expense as the change. Here it is the income statement
 * approach: each year's deferred tax expense is built from the remeasurement
 * of the opening balances, worked out only in a year a rate is enacted in,
 * plus the year's originations and reversals at the rates that measure them,
 * plus the change in the valuation allowance; the balances are then carried
 * forward from those movements, and the generator stops if they ever differ
 * from the balances measured directly. Reversals are scheduled first in,
 * first out by keeping each difference's layers in a queue from its opening
 * balance on, each year's increase a new layer at the back and each fall
 * taken from the front, and reading off what the layers made by a year end
 * lose in each later year. The rate for a year is found by sorting the rate
 * lines, and a linked asset's book depreciation is shared out by year
 * here, not taken from core.
 *
 * A year with negative taxable income makes a net operating loss, carried
 * forward and used against later years' taxable income, oldest loss first:
 * a loss arising before 2018 against all of it, and from 2021 a later one
 * against at most 80% of what the older losses leave (IRC section 172(a)
 * and (b)). Here every year's use is found by running the losses forward once
 * from the first year, keeping each loss as a layer with its year; the
 * deferred tax asset at a year end is then what the layers made by that
 * year lose in each later year, at the rate for that year as known at the
 * year end, with anything left after the last year used in the year after.
 *
 * To cross-check a year in Excel or Google Sheets: with the year's taxable
 * income in B1 and its rate in B2, current tax is `=ROUND(B1*B2, 2)`; with
 * one difference's reversals in C1:Cn and the rate for each reversal year
 * (as enacted at the year end) in D1:Dn, its deferred tax is
 * `=ROUND(SUMPRODUCT(C1:Cn, D1:Dn), 2)`; the effective rate is
 * `=ROUND(total / pretax, 4)`. MACRS amounts are `=ROUND(cost * pct, 2)`,
 * the last year taking the rest.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface RateSpec {
  /** Basis points. */
  bp: number;
  from?: number;
  enacted?: number;
}

export interface ListedSpec {
  kind: "listed";
  name: string;
  /** Integer cents at each year end, positive taxable. */
  balances: number[];
  opening?: number;
}

export interface LinkedSpec {
  kind: "linked";
  name: string;
  /** The asset line, as the shorthand writes it. */
  assetLine: string;
  /** Integer cents. */
  cost: number;
  /** Book life in months, straight-line from the first of the in-service month. */
  lifeMonths: number;
  /** In-service year and month (1 to 12). */
  inService: [number, number];
  /** Tax method as the block writes it, and its percentages by tax year in basis points. */
  method: string;
  percentages: number[];
}

export interface Permanent {
  name: string;
  amounts: number[];
}

export interface CaseSpec {
  id: string;
  name: string;
  note: string;
  first: number;
  last: number;
  /** Integer cents. */
  pretax: number[];
  rates: RateSpec[];
  differences: (ListedSpec | LinkedSpec)[];
  nondeductible: Permanent[];
  taxExempt: Permanent[];
  allowance?: number[];
  /** The share of a year's taxable income a loss carryforward can offset from 2021 on, in basis points; 80% unless given. */
  lossLimit?: number;
}

const $ = (dollars: number) => Math.round(dollars * 100);

/** MACRS percentages for 5-year property, half-year convention, in basis points. */
const MACRS_5 = [2000, 3200, 1920, 1152, 1152, 576];

const CASES: CaseSpec[] = [
  {
    id: "D1",
    name: "Copperline Fabrication",
    note: "One taxable difference and a future rate, enacted in the first year before any balance existed, so no remeasurement.",
    first: 2026,
    last: 2029,
    pretax: [$(200_000), $(200_000), $(200_000), $(200_000)],
    rates: [{ bp: 2100 }, { bp: 2500, from: 2028, enacted: 2026 }],
    differences: [{ kind: "listed", name: "Depreciation", balances: [$(90_000), $(60_000), $(30_000), 0] }],
    nondeductible: [],
    taxExempt: [],
  },
  {
    id: "D2",
    name: "Warranty and depreciation",
    note: "A rate change enacted for its own year, a deductible and a taxable difference, permanent differences, and an allowance.",
    first: 2026,
    last: 2028,
    pretax: [$(100_000), $(120_000), $(90_000)],
    rates: [{ bp: 2100 }, { bp: 2500, from: 2027, enacted: 2027 }],
    differences: [
      { kind: "listed", name: "Warranty reserve", balances: [$(-10_000), $(-14_000), $(-6_000)] },
      { kind: "listed", name: "Depreciation", balances: [$(20_000), $(30_000), $(25_000)] },
    ],
    nondeductible: [{ name: "Fines", amounts: [$(2_000), 0, 0] }],
    taxExempt: [{ name: "Municipal bond interest", amounts: [$(1_000), $(1_000), $(1_000)] }],
    allowance: [0, $(1_000), 0],
  },
  {
    id: "D3",
    name: "Press brake, listed balances",
    note: "MACRS 5-year against straight-line book depreciation of 10,000 a year, written as the balances it leaves; the difference turns deductible in 2030.",
    first: 2026,
    last: 2031,
    pretax: [$(80_000), $(85_000), $(90_000), $(95_000), $(100_000), $(105_000)],
    rates: [{ bp: 2100 }],
    differences: [{ kind: "listed", name: "Press brake", balances: [0, $(6_000), $(5_600), $(1_360), $(-2_880), 0] }],
    nondeductible: [],
    taxExempt: [],
  },
  {
    id: "D4",
    name: "Fixtures and tooling",
    note: "A taxable difference that rises and then falls, with a higher rate for 2029 enacted in 2026. First in, first out, the fall in 2028 comes off the 2026 balance, so 3,000 of it reverses at 21% and 7,000 in 2029 at 30%.",
    first: 2026,
    last: 2029,
    pretax: [$(100_000), $(100_000), $(100_000), $(100_000)],
    rates: [{ bp: 2100 }, { bp: 3000, from: 2029, enacted: 2026 }],
    differences: [{ kind: "listed", name: "Depreciation", balances: [$(10_000), $(15_000), $(12_000), 0] }],
    nondeductible: [],
    taxExempt: [],
  },
  {
    id: "D3 linked",
    name: "Press brake",
    note:
      "The same press brake linked to its asset line, so book depreciation is the asset's straight-line schedule: each year takes 10,000, as 833.33 a month with 833.37 in December. The balances and figures are D3's exactly.",
    first: 2026,
    last: 2031,
    pretax: [$(80_000), $(85_000), $(90_000), $(95_000), $(100_000), $(105_000)],
    rates: [{ bp: 2100 }],
    differences: [
      {
        kind: "linked",
        name: "Press brake",
        assetLine: 'asset "Press brake" account Equipment cost 50,000 life 5 years from 2026-01-01',
        cost: $(50_000),
        lifeMonths: 60,
        inService: [2026, 1],
        method: "macrs 5-year",
        percentages: MACRS_5,
      },
    ],
    nondeductible: [],
    taxExempt: [],
  },
  {
    id: "D5",
    name: "Startup loss",
    note: "A loss in the first year, carried forward and used against later years' taxable income up to 80% of each, measured at the rate for the year it is used in: 21% in 2027, then the 25% enacted in 2026.",
    first: 2026,
    last: 2029,
    pretax: [$(-100_000), $(50_000), $(60_000), $(90_000)],
    rates: [{ bp: 2100 }, { bp: 2500, from: 2028, enacted: 2026 }],
    differences: [],
    nondeductible: [],
    taxExempt: [],
  },
];

// Integer helpers.
const abs = (n: bigint) => (n < 0n ? -n : n);
/** n / d rounded half away from zero, for a positive d. */
function roundHalf(n: bigint, d: bigint): bigint {
  const q = (2n * abs(n) + d) / (2n * d);
  return n < 0n ? -q : q;
}
const group = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const dollars = (cents: number | bigint) => {
  const c = BigInt(cents);
  const a = abs(c);
  return `${c < 0n ? "-" : ""}${group(a / 100n)}.${(a % 100n).toString().padStart(2, "0")}`;
};
const percent = (bp: number) => `${bp / 100}%`;

/** The rate for year k as enacted by the end of year t: sort the lines known by then and take the first. */
function knownRate(rates: RateSpec[], k: number, t: number): number {
  const NONE = -1_000_000;
  const candidates = rates
    .map((r, i) => ({ ...r, i }))
    .filter((r) => (r.enacted ?? NONE) <= t && (r.from ?? NONE) <= k)
    .sort((a, b) => (b.from ?? NONE) - (a.from ?? NONE) || (b.enacted ?? NONE) - (a.enacted ?? NONE) || b.i - a.i);
  if (!candidates.length) throw new Error(`No rate for ${k} known at ${t}`);
  return candidates[0]!.bp;
}

interface Track {
  /** Balance at the end of a year; the last known one after `lastKnown`. */
  at: (year: number) => number;
  /** The year of the opening balance, the oldest layer. */
  start: number;
  lastKnown: number;
  depreciation?: { year: number; book: number; tax: number }[];
}

/**
 * A linked asset: book straight-line by fiscal year, tax by the percentages.
 * The fiscal year is the calendar year: these books have no period, and
 * Copperline's is the calendar year 2027. The in-service month counts in full; each year takes the cost times its months
 * over the life, rounded to the cent, and the last year takes what is left.
 * (Within a year each month takes the year's amount over its months rounded
 * down, with the cents in the year's last month, so the months add up to it.)
 */
function linkedTrack(spec: LinkedSpec, first: number, last: number): Track {
  const months = new Map<number, number>();
  for (let m = 0; m < spec.lifeMonths; m++) {
    const year = spec.inService[0] + Math.floor((spec.inService[1] - 1 + m) / 12);
    months.set(year, (months.get(year) ?? 0) + 1);
  }
  const book = new Map<number, number>();
  let shared = 0;
  [...months].forEach(([year, count], i, all) => {
    const amount = i === all.length - 1 ? spec.cost - shared : Math.round((spec.cost * count) / spec.lifeMonths);
    book.set(year, amount);
    shared += amount;
  });
  const tax = new Map<number, number>();
  let taken = 0;
  spec.percentages.forEach((bp, i) => {
    const amount = i === spec.percentages.length - 1 ? spec.cost - taken : Number(roundHalf(BigInt(spec.cost) * BigInt(bp), 10_000n));
    tax.set(spec.inService[0] + i, amount);
    taken += amount;
  });
  const years = [...new Set([...book.keys(), ...tax.keys()])].sort((a, b) => a - b);
  const lastKnown = Math.max(last, ...years);
  const cumulative = (map: Map<number, number>, year: number) => [...map].filter(([y]) => y <= year).reduce((s, [, a]) => s + a, 0);
  const at = (year: number) => cumulative(tax, Math.min(year, lastKnown)) - cumulative(book, Math.min(year, lastKnown));
  return { at, start: first - 1, lastKnown, depreciation: years.map((year) => ({ year, book: book.get(year) ?? 0, tax: tax.get(year) ?? 0 })) };
}

function listedTrack(spec: ListedSpec, first: number, last: number): Track {
  const values = [spec.opening ?? 0, ...spec.balances];
  return { at: (year) => values[Math.max(0, Math.min(values.length - 1, year - (first - 1)))]!, start: first - 1, lastKnown: last };
}

/** A layer of a temporary difference: the year it originated in and what is left of it. */
interface Layer {
  vintage: number;
  amount: number;
}

/**
 * The reversal schedule of the balance at the end of t, first in, first out:
 * the difference's layers kept in a queue from the opening balance on, all
 * on one side of zero. A year whose balance moves further from zero adds a
 * layer at the back; one whose balance moves back takes the movement from
 * the front, oldest first, and a movement past zero empties the queue and
 * starts a layer on the other side. The schedule is what the layers made in
 * or before t lose in each later year, and whatever they still hold after
 * the last known year reverses in the year after it.
 */
function scheduleOf(track: Track, t: number): { sign: number; parts: { year: number; amount: number }[] } {
  let side = Math.sign(track.at(track.start));
  const queue: Layer[] = side ? [{ vintage: track.start, amount: Math.abs(track.at(track.start)) }] : [];
  const lost = new Map<number, number>();
  for (let k = track.start + 1; k <= track.lastKnown; k++) {
    const move = track.at(k) - track.at(k - 1);
    if (!move) continue;
    if (!side || Math.sign(move) === side) {
      side ||= Math.sign(move);
      queue.push({ vintage: k, amount: Math.abs(move) });
      continue;
    }
    let take = Math.abs(move);
    while (take && queue.length) {
      const oldest = queue[0]!;
      const x = Math.min(take, oldest.amount);
      if (oldest.vintage <= t && k > t) lost.set(k, (lost.get(k) ?? 0) + x);
      oldest.amount -= x;
      take -= x;
      if (!oldest.amount) queue.shift();
    }
    if (take) {
      side = -side;
      queue.push({ vintage: k, amount: take });
    } else if (!queue.length) side = 0;
  }
  const parts = [...lost].sort(([a], [b]) => a - b).map(([year, amount]) => ({ year, amount }));
  const left = queue.filter((l) => l.vintage <= t).reduce((sum, l) => sum + l.amount, 0);
  if (left) parts.push({ year: Math.max(t, track.lastKnown) + 1, amount: left });
  return { sign: Math.sign(track.at(t)), parts };
}

/** A schedule's deferred tax with each part at the rate for its year as known at `known`, rounded once. */
function taxOf(schedule: ReturnType<typeof scheduleOf>, rates: RateSpec[], known: number): bigint {
  const num = schedule.parts.reduce((s, p) => s + BigInt(schedule.sign * p.amount) * BigInt(knownRate(rates, p.year, known)), 0n);
  return roundHalf(num, 10_000n);
}

export interface ExpectedTaxYear {
  year: number;
  pretax: string;
  nondeductible: string;
  taxExempt: string;
  temporary: string;
  /** Taxable income before any loss carryforward is used; negative is a loss. */
  taxableIncome: string;
  /** The loss carryforward used this year, and what is left of it at the year end. */
  lossUsed: string;
  lossCarryforward: string;
  /** The deferred tax asset on what is left, part of `asset`. */
  lossAsset: string;
  rate: string;
  currentTax: string;
  /** Each difference's balance at the year end. */
  balances: string[];
  /** Each difference's deferred tax: positive a liability, negative an asset. */
  differenceTax: string[];
  /** Each difference's reversal grid row: the later year, the amount reversing in it, and the rate for it as known at the year end. */
  reversals: { year: number; amount: string; rate: string }[][];
  liability: string;
  asset: string;
  allowance: string;
  net: string;
  deferredExpense: string;
  rateChange: string;
  allowanceChange: string;
  originationReversal: string;
  total: string;
  effectiveRate: string;
}

export interface ExpectedTaxCase {
  id: string;
  name: string;
  note: string;
  differences: string[];
  years: ExpectedTaxYear[];
  depreciation?: { year: number; book: string; tax: string }[];
}

export function expectedFor(c: CaseSpec): ExpectedTaxCase {
  const tracks = c.differences.map((d) => (d.kind === "listed" ? listedTrack(d, c.first, c.last) : linkedTrack(d, c.first, c.last)));
  const allowance = (t: number) => (t < c.first ? 0 : (c.allowance?.[t - c.first] ?? 0));
  // Each difference's deferred tax carried forward from the movements, starting from the opening balances at the rates known before the first year.
  const carried = tracks.map((track) => taxOf(scheduleOf(track, c.first - 1), c.rates, c.first - 1));
  const enactedIn = new Set(c.rates.map((r) => r.enacted).filter((y): y is number => y !== undefined));
  const years: ExpectedTaxYear[] = [];
  // Taxable income before any loss is used, each year; then the losses run forward once.
  const before = (t: number) => {
    const i = t - c.first;
    const permanent = c.nondeductible.reduce((s, p) => s + p.amounts[i]!, 0) - c.taxExempt.reduce((s, p) => s + p.amounts[i]!, 0);
    return c.pretax[i]! + permanent - tracks.reduce((s, track) => s + track.at(t) - track.at(t - 1), 0);
  };
  const limit = c.lossLimit ?? 8000;
  const layers: { vintage: number; amount: number }[] = [];
  /** Per year: the loss used, and how much of it came from each earlier loss year. */
  const used = new Map<number, Map<number, number>>();
  const left = new Map<number, number>();
  for (let t = c.first; t <= c.last; t++) {
    const b = before(t);
    const fromVintage = new Map<number, number>();
    if (b < 0) layers.push({ vintage: t, amount: -b });
    else {
      // The losses arising in the years `which` picks, oldest first, up to `room`; what they take comes off the income left.
      let rest = b;
      const take = (room: number, which: (vintage: number) => boolean) => {
        for (const layer of layers) {
          if (!room) break;
          if (layer.vintage >= t || !which(layer.vintage) || !layer.amount) continue;
          const x = Math.min(room, layer.amount);
          fromVintage.set(layer.vintage, (fromVintage.get(layer.vintage) ?? 0) + x);
          layer.amount -= x;
          room -= x;
          rest -= x;
        }
      };
      take(b, (vintage) => vintage < 2018);
      take(t >= 2021 ? Number((BigInt(rest) * BigInt(limit)) / 10_000n) : rest, (vintage) => vintage >= 2018);
      for (let i = layers.length - 1; i >= 0; i--) if (!layers[i]!.amount) layers.splice(i, 1);
    }
    used.set(t, fromVintage);
    left.set(t, layers.reduce((s, l) => s + l.amount, 0));
  }
  /** The loss left at the end of `t`, as the years it is used in: the layers made by then, as the run forward uses them. */
  const lossParts = (t: number) => {
    const parts: { year: number; amount: number }[] = [];
    let unused = left.get(t) ?? 0;
    for (let k = t + 1; k <= c.last; k++) {
      const x = [...used.get(k)!].filter(([v]) => v <= t).reduce((s, [, a]) => s + a, 0);
      if (x) parts.push({ year: k, amount: x });
      unused -= x;
    }
    if (unused) parts.push({ year: Math.max(t, c.last) + 1, amount: unused });
    return parts;
  };
  /** The deferred tax asset on the loss left at the end of `t`, each part at its year's rate as known at `known`, rounded once (negative, an asset). */
  const lossTax = (t: number, known: number) => -roundHalf(lossParts(t).reduce((s, p) => s + BigInt(p.amount) * BigInt(knownRate(c.rates, p.year, known)), 0n), 10_000n);
  let carriedLoss = 0n;
  let netBefore = carried.reduce((s, x) => s + x, 0n) + BigInt(allowance(c.first - 1));

  for (let t = c.first; t <= c.last; t++) {
    const i = t - c.first;
    const pretax = c.pretax[i]!;
    const nondeductible = c.nondeductible.reduce((s, p) => s + p.amounts[i]!, 0);
    const taxExempt = c.taxExempt.reduce((s, p) => s + p.amounts[i]!, 0);
    const temporary = tracks.reduce((s, track) => s + track.at(t) - track.at(t - 1), 0);
    const taxable = pretax + nondeductible - taxExempt - temporary;
    if (taxable !== before(t)) throw new Error(`${c.id} ${t}: taxable income disagrees with the run forward`);
    const rate = knownRate(c.rates, t, t);
    const lossUsed = [...used.get(t)!.values()].reduce((s, a) => s + a, 0);
    // No refund: a loss year has no current tax, and the loss is carried forward.
    const current = taxable > 0 ? roundHalf(BigInt(taxable - lossUsed) * BigInt(rate), 10_000n) : 0n;

    let rateChange = 0n;
    let originationReversal = 0n;
    tracks.forEach((track, d) => {
      const opening = carried[d]!;
      // A remeasurement only when a rate is enacted this year; otherwise the rates known are the same as a year ago, which is checked.
      const remeasured = enactedIn.has(t) ? taxOf(scheduleOf(track, t - 1), c.rates, t) : opening;
      if (!enactedIn.has(t) && taxOf(scheduleOf(track, t - 1), c.rates, t) !== opening) throw new Error(`${c.id} ${t}: the rates moved with nothing enacted`);
      const closing = taxOf(scheduleOf(track, t), c.rates, t);
      rateChange += remeasured - opening;
      originationReversal += closing - remeasured;
      carried[d] = opening + (remeasured - opening) + (closing - remeasured);
    });
    // The loss carryforward moves like a deductible difference: remeasured in a year a rate is enacted in, then its own change.
    const lossRemeasured = enactedIn.has(t) ? (t - 1 < c.first ? 0n : lossTax(t - 1, t)) : carriedLoss;
    if (!enactedIn.has(t) && t - 1 >= c.first && lossTax(t - 1, t) !== carriedLoss) throw new Error(`${c.id} ${t}: the loss's rates moved with nothing enacted`);
    const lossClosing = lossTax(t, t);
    rateChange += lossRemeasured - carriedLoss;
    originationReversal += lossClosing - lossRemeasured;
    carriedLoss = lossClosing;
    const allowanceChange = BigInt(allowance(t) - allowance(t - 1));
    const deferred = rateChange + originationReversal + allowanceChange;

    // The balance sheet, from the carried figures, which must have moved by exactly the year's deferred tax expense.
    const liability = carried.filter((x) => x > 0n).reduce((s, x) => s + x, 0n);
    const asset = -carried.filter((x) => x < 0n).reduce((s, x) => s + x, 0n) - carriedLoss;
    if (liability - asset + BigInt(allowance(t)) - (netBefore + deferred) !== 0n) throw new Error(`${c.id} ${t}: the balances don't move by the deferred tax expense`);
    netBefore = liability - asset + BigInt(allowance(t));
    const total = current + deferred;
    years.push({
      year: t,
      pretax: dollars(pretax),
      nondeductible: dollars(nondeductible),
      taxExempt: dollars(taxExempt),
      temporary: dollars(temporary),
      taxableIncome: dollars(taxable),
      lossUsed: dollars(lossUsed),
      lossCarryforward: dollars(left.get(t)!),
      lossAsset: dollars(-carriedLoss),
      rate: percent(rate),
      currentTax: dollars(current),
      balances: tracks.map((track) => dollars(track.at(t))),
      differenceTax: carried.map((x) => dollars(x)),
      reversals: tracks.map((track) => scheduleOf(track, t).parts.map((p) => ({ year: p.year, amount: dollars(p.amount), rate: percent(knownRate(c.rates, p.year, t)) }))),
      liability: dollars(liability),
      asset: dollars(asset),
      allowance: dollars(allowance(t)),
      net: dollars(liability - asset + BigInt(allowance(t))),
      deferredExpense: dollars(deferred),
      rateChange: dollars(rateChange),
      allowanceChange: dollars(allowanceChange),
      originationReversal: dollars(originationReversal),
      total: dollars(total),
      effectiveRate: pretax === 0 ? "n/a" : `${decimalOf(total * 10_000n, BigInt(pretax))}%`,
    });
  }
  const linked = tracks.find((t) => t.depreciation);
  return {
    id: c.id,
    name: c.name,
    note: c.note,
    differences: c.differences.map((d) => d.name),
    years,
    ...(linked && { depreciation: linked.depreciation!.map((r) => ({ year: r.year, book: dollars(r.book), tax: dollars(r.tax) })) }),
  };
}

/** n / d as a percentage of hundredths (n already times 10,000), to two places, half up: 2220 hundredths of a percent is "22.20". */
function decimalOf(n: bigint, d: bigint): string {
  const sign = (n < 0n) !== (d < 0n) ? -1n : 1n;
  const q = roundHalf(abs(n), abs(d));
  const text = `${q / 100n}.${(q % 100n).toString().padStart(2, "0")}`;
  return sign < 0n && q !== 0n ? `-${text}` : text;
}

/** Amounts as the shorthand writes them: 200,000 or -2,880 or 1,234.50. */
function amount(cents: number): string {
  const a = Math.abs(cents);
  const whole = group(BigInt(Math.floor(a / 100)));
  return `${cents < 0 ? "-" : ""}${whole}${a % 100 ? `.${String(a % 100).padStart(2, "0")}` : ""}`;
}

/** The shorthand: every case, each followed by `show deferred-tax`. */
export function deferredTaxShorthand(): string {
  const parts = CASES.map((c) => {
    const lines: string[] = [`# ${c.id}: ${c.note}`];
    for (const d of c.differences) if (d.kind === "linked") lines.push(d.assetLine, "");
    lines.push(`deferred-tax "${c.name}" years ${c.first}..${c.last}`);
    lines.push(`pretax-income ${c.pretax.map(amount).join(" ")}`);
    for (const r of c.rates) lines.push(`rate ${percent(r.bp)}${r.from !== undefined ? ` from ${r.from}` : ""}${r.enacted !== undefined ? ` enacted ${r.enacted}` : ""}`);
    for (const d of c.differences) {
      if (d.kind === "listed") lines.push(`difference "${d.name}" ${d.balances.map(amount).join(" ")}${d.opening ? ` opening ${amount(d.opening)}` : ""}`);
      else lines.push(`depreciation "${d.name}" tax ${d.method}`);
    }
    for (const p of c.nondeductible) lines.push(`nondeductible "${p.name}" ${p.amounts.map(amount).join(" ")}`);
    for (const p of c.taxExempt) lines.push(`tax-exempt "${p.name}" ${p.amounts.map(amount).join(" ")}`);
    if (c.allowance) lines.push(`valuation-allowance ${c.allowance.map(amount).join(" ")}`);
    lines.push("show deferred-tax");
    return lines.join("\n");
  });
  return `# Deferred tax blocks for the intermediate pack: taxable income, current tax, deferred balances and expense.\n\n${parts.join("\n\n")}\n`;
}

export interface DeferredTaxSample {
  slug: string;
  text: string;
  expected: { cases: ExpectedTaxCase[] };
}

export function deferredTaxSamples(): DeferredTaxSample[] {
  return [{ slug: "deferred-tax", text: deferredTaxShorthand(), expected: { cases: CASES.map(expectedFor) } }];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = new URL(".", import.meta.url);
  for (const s of deferredTaxSamples()) {
    writeFileSync(new URL(`${s.slug}.entrypad`, dir), s.text);
    writeFileSync(new URL(`${s.slug}.expected.json`, dir), JSON.stringify(s.expected, null, 2) + "\n");
    console.log(`Wrote ${s.slug}: ${s.expected.cases.length} cases`);
  }
}
