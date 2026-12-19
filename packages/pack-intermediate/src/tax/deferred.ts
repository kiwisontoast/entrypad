/**
 * What a `deferred-tax` block works out, year by year: taxable income and
 * current tax, each difference's deferred tax from its reversal schedule at the rates
 * enacted for the reversal years, the gross and net balances, and
 * deferred tax expense with the effect of a rate change shown apart.
 *
 * A year with negative taxable income has no current tax: its loss is a
 * net operating loss, carried forward (IRC section 172(b)(1)(A)) and used
 * against later years' taxable income, oldest first (172(b)(2)). Before
 * 2021 a loss offsets all of a year's income (172(a)(1)). From 2021, losses
 * arising before 2018 still do (172(a)(2)(A)), and later ones offset at
 * most `deferredTax.lossLimit` of the income those leave (172(a)(2)(B)).
 * What is left at a year end is a deferred tax asset,
 * measured at the rates for the years it is expected to be used in, which
 * are those the block's later taxable income uses it in, and the year after
 * the block for the rest.
 *
 * Every figure is integer cents. Each difference's deferred tax is one
 * exact fraction rounded once, half up; the gross balances
 * are sums of those, and deferred tax expense is the change in them, so
 * the tables foot to the balance sheet with no footing step.
 */
import { defaultSettings, incomeStatement } from "@entrypad/core";
import type { Book, EntrypadSettings, Model, Show } from "@entrypad/core";
import { withinMaxCents } from "@entrypad/core/exact";
import { applyRate, bpRate, div, formatDecimal, fraction, mul, roundHalfUp, sum } from "../rates.js";
import type { Fraction } from "../rates.js";
import { balanceAt, differenceTracks, reversalSchedule } from "./differences.js";
import { taxSettings } from "./settings.js";
import type { DifferenceTrack } from "./differences.js";
import type { DeferredTaxInputs, TaxRate } from "./read.js";

/**
 * The rate for year `k` as enacted by the end of year `t`:
 * among the rate lines known by then (enacted in or before t, or with no
 * `enacted`) whose `from` is at or before k (or that have none), the one
 * with the latest `from`; ties go to the later `enacted`, then to the later
 * line. Basis points.
 */
export function rateAt(rates: readonly TaxRate[], k: number, t: number): number {
  let best: { rate: TaxRate; index: number } | undefined;
  const from = (r: TaxRate) => r.from ?? -Infinity;
  const enacted = (r: TaxRate) => r.enacted ?? -Infinity;
  rates.forEach((rate, index) => {
    if (enacted(rate) > t || from(rate) > k) return;
    if (!best || from(rate) > from(best.rate) || (from(rate) === from(best.rate) && enacted(rate) >= enacted(best.rate))) best = { rate, index };
  });
  // The reader requires a rate with neither `from` nor `enacted`, so one always applies.
  return best?.rate.bp ?? 0;
}

/** Part of a difference's balance reversing in a later year, and the rate that measures it. */
export interface MeasuredReversal {
  year: number;
  /** Integer cents, never negative. */
  amount: number;
  /** Basis points: the rate for `year` as known at the year end being measured. */
  rate: number;
}

/** One temporary difference at one year end. */
export interface DifferenceYear {
  /** The balance at the year end: positive taxable, negative deductible. */
  balance: number;
  /** The balance less the one a year before: what the year originated (or, negative, reversed). */
  change: number;
  /** How the balance reverses, each part at the rate enacted for its year. */
  reversals: MeasuredReversal[];
  /** Its deferred tax, rounded once: positive a liability, negative an asset. */
  deferred: number;
}

/** A year end's balances. */
export interface DeferredBalances {
  /** Each difference's deferred tax, in block order. */
  differences: { balance: number; deferred: number }[];
  /** The gross deferred tax liability: the positive deferred taxes added up. */
  liability: number;
  /** The gross deferred tax asset: the negative deferred taxes added up, as a positive figure. */
  asset: number;
  allowance: number;
  /** Liability less asset plus allowance: positive is a net liability. */
  net: number;
  /** The deferred tax asset on the loss carryforward, part of `asset`. */
  lossAsset: number;
}

export interface DeferredTaxYear extends DeferredBalances {
  year: number;
  /** Pretax financial income. */
  pretax: number;
  /** True when the year's pretax income is the book's. */
  fromBook: boolean;
  /** Permanent differences: nondeductible items, then tax-exempt ones. */
  nondeductible: number;
  taxExempt: number;
  /** The change in the temporary differences, added up (taken off taxable income). */
  temporary: number;
  /** Taxable income before any loss carryforward is used; negative is a net operating loss. */
  taxableIncome: number;
  /** The loss carryforward used against this year's taxable income. */
  lossUsed: number;
  /** The loss carried forward at the year end. */
  lossCarryforward: number;
  /** The year's rate as enacted at its end, in basis points. */
  rate: number;
  /** Taxable income less the loss used, times the rate, rounded once; nothing in a loss year. */
  current: number;
  differenceYears: DifferenceYear[];
  /** Deferred tax expense: the change in the liability, less the change in the asset, plus the change in the allowance. */
  deferred: number;
  /** The part of `deferred` that remeasures the opening balances at rates enacted in the year. */
  rateChange: number;
  /** The part of `deferred` that is the change in the valuation allowance. */
  allowanceChange: number;
  /** The rest of `deferred`: origination and reversal of temporary differences. */
  originationReversal: number;
  /** Current plus deferred. */
  total: number;
}

export interface DeferredTaxResult {
  inputs: DeferredTaxInputs;
  tracks: DifferenceTrack[];
  /** The balances before the first year, measured at the rates known then. */
  opening: DeferredBalances;
  years: DeferredTaxYear[];
}

/** Income before income taxes from the book, for a `book` pretax amount. */
export function bookPretaxIncome(book: Book): number {
  return incomeStatement(book).incomeBeforeTaxes;
}

/** A difference's deferred tax at the end of `t` with each reversal measured at the rate for its year as known at `known`. */
function measure(track: DifferenceTrack, rates: readonly TaxRate[], t: number, known: number): { reversals: MeasuredReversal[]; deferred: number } {
  const s = Math.sign(balanceAt(track, t));
  const reversals = reversalSchedule(track, t).map((r) => ({ ...r, rate: rateAt(rates, r.year, known) }));
  const exact = sum(reversals.map((r) => applyRate(r.amount * s, bpRate(r.rate))));
  return { reversals, deferred: roundHalfUp(exact) };
}

function balancesOf(deferred: number[], balances: number[], allowance: number, lossAsset = 0): DeferredBalances {
  const liability = deferred.reduce((s, d) => (d > 0 ? s + d : s), 0);
  const asset = deferred.reduce((s, d) => (d < 0 ? s - d : s), 0) + lossAsset;
  return {
    differences: deferred.map((d, i) => ({ balance: balances[i]!, deferred: d })),
    liability,
    asset,
    allowance,
    net: liability - asset + allowance,
    lossAsset,
  };
}

/** A loss carryforward in integer cents: the part arising in tax years before 2018, and the rest. */
interface Carried {
  before2018: number;
  after2017: number;
}

/** The first tax year in which a loss carryforward can offset only part of a year's income (IRC section 172(a)(2)). */
const LIMIT_FROM = 2021;
/** The first tax year whose losses that limit applies to: losses arising before it are used in full (172(a)(2)(A)). */
const LIMITED_LOSSES_FROM = 2018;

/**
 * How much of a carryforward a year's taxable income uses, oldest first. A
 * loss arising before 2018 offsets income in full in any year. A later one
 * offsets all of it before 2021, and from 2021 at most `limit` of what the
 * older losses leave, to the cent below: 80% of taxable income in excess of
 * the pre-2018 losses carried to the year, under 172(a)(2)(B).
 */
function useLosses(income: number, year: number, carried: Carried, limit: number): Carried {
  if (income <= 0) return { before2018: 0, after2017: 0 };
  const before2018 = Math.min(carried.before2018, income);
  const rest = income - before2018;
  const room = year >= LIMIT_FROM ? Number((BigInt(rest) * BigInt(limit)) / 10_000n) : rest;
  return { before2018, after2017: Math.min(carried.after2017, room) };
}

/** Each year's loss carryforward use and what is left, from taxable income before any loss (`taxable[i]` for year `first + i`). */
function carryLosses(taxable: readonly number[], first: number, limit: number): { used: number[]; left: Carried[] } {
  const used: number[] = [];
  const left: Carried[] = [];
  let carried: Carried = { before2018: 0, after2017: 0 };
  taxable.forEach((income, i) => {
    const year = first + i;
    const use = useLosses(income, year, carried, limit);
    const loss = income < 0 ? -income : 0;
    carried = {
      before2018: carried.before2018 - use.before2018 + (year < LIMITED_LOSSES_FROM ? loss : 0),
      after2017: carried.after2017 - use.after2017 + (year < LIMITED_LOSSES_FROM ? 0 : loss),
    };
    used.push(use.before2018 + use.after2017);
    left.push(carried);
  });
  return { used, left };
}

/**
 * The deferred tax asset on `loss`, the carryforward left at the end of
 * `t`: the later years' taxable income uses it first, since it is older
 * than any loss they make (and when any of those arose before 2018, all of
 * this did too), each part at its year's rate as known at `known`, and the
 * rest the year after the block. Rounded once.
 */
function lossAssetAt(loss: Carried, t: number, taxable: readonly number[], first: number, limit: number, rates: readonly TaxRate[], known: number): number {
  const parts: Fraction[] = [];
  let rest = loss;
  for (let k = t + 1; k < first + taxable.length && rest.before2018 + rest.after2017 > 0; k++) {
    const use = useLosses(taxable[k - first]!, k, rest, limit);
    const total = use.before2018 + use.after2017;
    if (total) parts.push(applyRate(total, bpRate(rateAt(rates, k, known))));
    rest = { before2018: rest.before2018 - use.before2018, after2017: rest.after2017 - use.after2017 };
  }
  const left = rest.before2018 + rest.after2017;
  if (left > 0) parts.push(applyRate(left, bpRate(rateAt(rates, Math.max(t, first + taxable.length - 1) + 1, known))));
  return roundHalfUp(sum(parts));
}

/**
 * Works out every year of a block. `book` is the book in the same file,
 * for `book` pretax income and linked assets; `settings` for the book's
 * depreciation schedules (`schedules.firstMonth`).
 */
/**
 * As `deferredTax`, or undefined when a figure would be more than
 * `MAX_CENTS` either way, too large to show exactly: `deferred-tax-too-large`
 * flags the block, and the visual says so instead of drawing it.
 */
export function deferredTaxIfSafe(inputs: DeferredTaxInputs, book?: Book, settings: EntrypadSettings = defaultSettings()): DeferredTaxResult | undefined {
  try {
    const result = deferredTax(inputs, book, settings);
    return withinMaxCents(result) ? result : undefined;
  } catch (e) {
    if (e instanceof RangeError) return undefined;
    throw e;
  }
}

export function deferredTax(inputs: DeferredTaxInputs, book?: Book, settings: EntrypadSettings = defaultSettings()): DeferredTaxResult {
  const tracks = differenceTracks(inputs, book, settings);
  const { rates } = inputs;
  const first = inputs.firstYear;
  const allowanceAt = (i: number) => (i < 0 ? (inputs.allowance?.opening ?? 0) : (inputs.allowance?.amounts.values[i] ?? 0));
  const yearly = (kind: "nondeductible" | "tax-exempt", i: number) =>
    inputs.permanent.filter((p) => p.kind === kind).reduce((s, p) => s + p.amounts.values[i]!, 0);

  const openingMeasured = tracks.map((track) => measure(track, rates, first - 1, first - 1));
  const opening = balancesOf(
    openingMeasured.map((m) => m.deferred),
    tracks.map((track) => balanceAt(track, first - 1)),
    allowanceAt(-1),
  );

  const count = inputs.lastYear - first + 1;
  const pretaxOf = (i: number) => {
    const written = inputs.pretax.values[i]!;
    return written === "book" ? (book ? bookPretaxIncome(book) : 0) : written;
  };
  const changesOf = (t: number) => tracks.map((track) => balanceAt(track, t) - balanceAt(track, t - 1));
  // Taxable income before any loss carryforward, every year: later years' income measures the loss left at a year end.
  const taxable = Array.from({ length: count }, (_, i) => pretaxOf(i) + yearly("nondeductible", i) - yearly("tax-exempt", i) - changesOf(first + i).reduce((a, b) => a + b, 0));
  const { lossLimit } = taxSettings(settings);
  const losses = carryLosses(taxable, first, lossLimit);
  const lossAsset = (t: number, known: number) => (t < first ? 0 : lossAssetAt(losses.left[t - first]!, t, taxable, first, lossLimit, rates, known));

  const years: DeferredTaxYear[] = [];
  let before = opening;
  for (let i = 0; i < count; i++) {
    const t = first + i;
    const written = inputs.pretax.values[i]!;
    const pretax = pretaxOf(i);
    const nondeductible = yearly("nondeductible", i);
    const taxExempt = yearly("tax-exempt", i);
    const changes = changesOf(t);
    const temporary = changes.reduce((a, b) => a + b, 0);
    const taxableIncome = taxable[i]!;
    const lossUsed = losses.used[i]!;
    const rate = rateAt(rates, t, t);
    const current = taxableIncome > 0 ? roundHalfUp(applyRate(taxableIncome - lossUsed, bpRate(rate))) : 0;

    const measured = tracks.map((track) => measure(track, rates, t, t));
    const differenceYears = tracks.map((track, d) => ({ balance: balanceAt(track, t), change: changes[d]!, ...measured[d]! }));
    const balances = balancesOf(
      measured.map((m) => m.deferred),
      differenceYears.map((d) => d.balance),
      allowanceAt(i),
      lossAsset(t, t),
    );
    const deferred = balances.liability - before.liability - (balances.asset - before.asset) + (balances.allowance - before.allowance);
    // A rate change: the balances at the end of the year before, remeasured at the rates known at the end of this one.
    const rateChange =
      tracks.reduce((s, track, d) => s + measure(track, rates, t - 1, t).deferred - before.differences[d]!.deferred, 0) - (lossAsset(t - 1, t) - before.lossAsset);
    const allowanceChange = balances.allowance - before.allowance;
    years.push({
      year: t,
      pretax,
      fromBook: written === "book",
      nondeductible,
      taxExempt,
      temporary,
      taxableIncome,
      lossUsed,
      lossCarryforward: losses.left[i]!.before2018 + losses.left[i]!.after2017,
      rate,
      current,
      differenceYears,
      ...balances,
      deferred,
      rateChange,
      allowanceChange,
      originationReversal: deferred - rateChange - allowanceChange,
      total: current + deferred,
    });
    before = balances;
  }
  return { inputs, tracks, opening, years };
}

/** Total tax expense over pretax income, exactly; undefined when pretax income is zero. */
export function effectiveRate(year: Pick<DeferredTaxYear, "total" | "pretax">): Fraction | undefined {
  return year.pretax === 0 ? undefined : div(fraction(year.total), fraction(year.pretax));
}

/** A fraction of one as a percentage to two places, rounded half up: "22.20%"; "n/a" for none. */
export function formatRatio(value: Fraction | undefined): string {
  return value === undefined ? "n/a" : `${formatDecimal(mul(value, fraction(100)), 2)}%`;
}

const isDeferredTax = (m: Model): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax";

/**
 * The block a `show deferred-tax` line draws: the one its option names
 * (`show deferred-tax: Press brake`, matched without regard to case), or
 * else the nearest block above the line. Undefined when there is none.
 */
export function deferredTaxForShow(models: readonly Model[], show: Show): Model<DeferredTaxInputs> | undefined {
  const blocks = models.filter(isDeferredTax);
  const named = show.options[0]?.trim().toLowerCase();
  if (named) return blocks.find((b) => b.name?.toLowerCase() === named);
  return blocks.filter((b) => b.source.to <= show.source.from).pop();
}

/** The deferred-tax blocks among a file's models, in file order. */
export function deferredTaxModels(models: readonly Model[]): Model<DeferredTaxInputs>[] {
  return models.filter(isDeferredTax);
}
