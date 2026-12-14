/**
 * What a `deferred-tax` block works out, year by year (the plan's
 * arithmetic, steps 1 to 8): taxable income and current tax, each
 * difference's deferred tax from its reversal schedule at the rates
 * enacted for the reversal years, the gross and net balances, and
 * deferred tax expense with the effect of a rate change shown apart.
 *
 * Every figure is integer cents. Each difference's deferred tax is one
 * exact fraction rounded once, half up (decision 55); the gross balances
 * are sums of those, and deferred tax expense is the change in them, so
 * the tables foot to the balance sheet with no footing step.
 */
import { defaultSettings, incomeStatement } from "@entrypad/core";
import type { Book, EntrypadSettings, Model, Show } from "@entrypad/core";
import { applyRate, div, formatDecimal, fraction, mul, roundHalfUp, sum } from "../rates.js";
import type { Fraction } from "../rates.js";
import { balanceAt, differenceTracks, reversalSchedule } from "./differences.js";
import type { DifferenceTrack } from "./differences.js";
import type { DeferredTaxInputs, TaxRate } from "./read.js";

/**
 * The rate for year `k` as enacted by the end of year `t` (decision 53):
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
  /** Liability less asset plus allowance: positive is a net liability (decision 58). */
  net: number;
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
  taxableIncome: number;
  /** The year's rate as enacted at its end, in basis points. */
  rate: number;
  /** Taxable income times the rate, rounded once; negative is a refund (decision 57). */
  current: number;
  differenceYears: DifferenceYear[];
  /** Deferred tax expense: the change in the liability, less the change in the asset, plus the change in the allowance. */
  deferred: number;
  /** The part of `deferred` that remeasures the opening balances at rates enacted in the year (step 7). */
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

/** A difference's deferred tax at the end of `t` with each reversal measured at the rate for its year as known at `known` (step 4). */
function measure(track: DifferenceTrack, rates: readonly TaxRate[], t: number, known: number): { reversals: MeasuredReversal[]; deferred: number } {
  const s = Math.sign(balanceAt(track, t));
  const reversals = reversalSchedule(track, t).map((r) => ({ ...r, rate: rateAt(rates, r.year, known) }));
  const exact = sum(reversals.map((r) => applyRate(r.amount * s, r.rate)));
  return { reversals, deferred: roundHalfUp(exact) };
}

function balancesOf(deferred: number[], balances: number[], allowance: number): DeferredBalances {
  const liability = deferred.reduce((s, d) => (d > 0 ? s + d : s), 0);
  const asset = deferred.reduce((s, d) => (d < 0 ? s - d : s), 0);
  return {
    differences: deferred.map((d, i) => ({ balance: balances[i]!, deferred: d })),
    liability,
    asset,
    allowance,
    net: liability - asset + allowance,
  };
}

/**
 * Works out every year of a block. `book` is the book in the same file,
 * for `book` pretax income and linked assets; `settings` for the book's
 * depreciation schedules (`schedules.firstMonth`).
 */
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

  const years: DeferredTaxYear[] = [];
  let before = opening;
  for (let i = 0; i <= inputs.lastYear - first; i++) {
    const t = first + i;
    const written = inputs.pretax.values[i]!;
    const pretax = written === "book" ? (book ? bookPretaxIncome(book) : 0) : written;
    const nondeductible = yearly("nondeductible", i);
    const taxExempt = yearly("tax-exempt", i);
    const changes = tracks.map((track) => balanceAt(track, t) - balanceAt(track, t - 1));
    const temporary = changes.reduce((a, b) => a + b, 0);
    const taxableIncome = pretax + nondeductible - taxExempt - temporary;
    const rate = rateAt(rates, t, t);
    const current = roundHalfUp(applyRate(taxableIncome, rate));

    const measured = tracks.map((track) => measure(track, rates, t, t));
    const differenceYears = tracks.map((track, d) => ({ balance: balanceAt(track, t), change: changes[d]!, ...measured[d]! }));
    const balances = balancesOf(
      measured.map((m) => m.deferred),
      differenceYears.map((d) => d.balance),
      allowanceAt(i),
    );
    const deferred = balances.liability - before.liability - (balances.asset - before.asset) + (balances.allowance - before.allowance);
    // Step 7: the balances at the end of the year before, remeasured at the rates known at the end of this one.
    const rateChange = tracks.reduce((s, track, d) => s + measure(track, rates, t - 1, t).deferred - before.differences[d]!.deferred, 0);
    const allowanceChange = balances.allowance - before.allowance;
    years.push({
      year: t,
      pretax,
      fromBook: written === "book",
      nondeductible,
      taxExempt,
      temporary,
      taxableIncome,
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
