/**
 * Temporary differences as balances by year end (decision 52), and how the
 * balance at one year end reverses in the years after it (decision 54).
 *
 * A listed difference gives its balances outright. A difference linked to a
 * book `asset` (decision 59) is the asset's cumulative tax depreciation less
 * its cumulative book depreciation at each year end: the book's carrying
 * amount less the tax basis, positive while tax depreciation runs ahead.
 * Book depreciation is core's schedule for the asset, month by month,
 * summed by calendar year; tax depreciation runs on calendar years from the
 * year the asset is placed in service.
 */
import { defaultSettings, depreciationSchedule } from "@entrypad/core";
import type { Asset, Book, EntrypadSettings } from "@entrypad/core";
import { fraction, roundHalfUp } from "../rates.js";
import { macrsAmounts } from "./macrs.js";
import type { DeferredTaxInputs, TaxMethod, TemporaryDifference } from "./read.js";

/** One year of a linked asset's depreciation. */
export interface DepreciationYear {
  year: number;
  /** Book depreciation in the year, from core's schedule. */
  book: number;
  /** Tax depreciation in the year. */
  tax: number;
}

/** A temporary difference's balance at each year end it is known for. */
export interface DifferenceTrack {
  name: string;
  kind: TemporaryDifference["kind"];
  /** The year of `balances[0]`: the year before the block's first, whose balance is the opening one. */
  start: number;
  /** Integer cents at the end of each year from `start` to `lastKnown`: positive taxable, negative deductible. */
  balances: number[];
  /** The last year whose balance is known. Whatever is left after it reverses in the year after (decision 54). */
  lastKnown: number;
  /** For a linked asset: book and tax depreciation by calendar year, every year either is above zero. */
  depreciation?: DepreciationYear[];
}

/** The balance at the end of a year: the opening balance before `start`, the last known one after `lastKnown`. */
export function balanceAt(track: DifferenceTrack, year: number): number {
  const i = Math.max(0, Math.min(track.balances.length - 1, year - track.start));
  return track.balances[i]!;
}

/** An amount spread over some years: each takes it rounded down to the cent, and the last takes what is left (as core's straight-line). */
function spread(total: number, years: number): number[] {
  const each = Math.floor(total / years);
  return Array.from({ length: years }, (_, i) => (i === years - 1 ? total - each * (years - 1) : each));
}

/**
 * Tax depreciation by tax year from the year the asset is placed in
 * service (index 0), with no salvage:
 *
 * - MACRS: IRS Publication 946, Table A-1 (see macrs.ts).
 * - Straight-line: the cost over the years, each rounded down to the cent
 *   and the last taking the rest, as core's straight-line does.
 * - Double-declining: each year twice the straight-line rate (2 / years) of
 *   the basis left at its start, rounded half up, and the final year takes
 *   the basis down to zero, as core's double-declining balance does.
 * - Listed: the amounts as written.
 */
export function taxDepreciation(cost: number, method: TaxMethod): number[] {
  switch (method.kind) {
    case "macrs":
      return macrsAmounts(cost, method.recovery);
    case "straight-line":
      return spread(cost, method.years);
    case "double-declining": {
      const out: number[] = [];
      let basis = cost;
      for (let y = 1; y <= method.years; y++) {
        const amount = y === method.years ? basis : Math.min(basis, roundHalfUp(fraction(BigInt(basis) * 2n, BigInt(method.years))));
        out.push(amount);
        basis -= amount;
      }
      return out;
    }
    case "listed":
      return [...method.amounts];
  }
}

/** Book depreciation by calendar year, from core's monthly schedule for the asset. */
export function bookDepreciationByYear(book: Book, asset: Asset, settings: EntrypadSettings): Map<number, number> {
  const out = new Map<number, number>();
  const schedule = depreciationSchedule(book, asset, { grain: "month", settings });
  for (const row of schedule?.rows ?? []) {
    const year = Number(row.start.slice(0, 4));
    out.set(year, (out.get(year) ?? 0) + row.depreciation);
  }
  return out;
}

/** Each temporary difference's balances, from its listed figures or its linked asset. */
export function differenceTracks(inputs: DeferredTaxInputs, book: Book | undefined, settings: EntrypadSettings = defaultSettings()): DifferenceTrack[] {
  const start = inputs.firstYear - 1;
  return inputs.differences.map((d): DifferenceTrack => {
    if (d.kind === "difference") {
      return { name: d.name, kind: d.kind, start, balances: [d.opening, ...d.balances.values], lastKnown: inputs.lastYear };
    }
    const asset = book?.assets?.find((a) => a.id === d.asset);
    if (!asset) {
      return { name: d.name, kind: d.kind, start, balances: Array.from({ length: inputs.lastYear - start + 1 }, () => 0), lastKnown: inputs.lastYear, depreciation: [] };
    }
    const bookByYear = bookDepreciationByYear(book!, asset, settings);
    const inService = Number(asset.from.slice(0, 4));
    const taxByYear = new Map<number, number>();
    taxDepreciation(asset.cost, d.method).forEach((amount, i) => taxByYear.set(inService + i, amount));

    const years = [...bookByYear.keys(), ...taxByYear.keys()];
    const lastKnown = Math.max(inputs.lastYear, ...years);
    const earliest = Math.min(start, ...years);
    const balances: number[] = [];
    let book$ = 0;
    let tax$ = 0;
    for (let y = earliest; y <= lastKnown; y++) {
      book$ += bookByYear.get(y) ?? 0;
      tax$ += taxByYear.get(y) ?? 0;
      if (y >= start) balances.push(tax$ - book$);
    }
    const depreciation = [...new Set(years)]
      .sort((a, b) => a - b)
      .map((year) => ({ year, book: bookByYear.get(year) ?? 0, tax: taxByYear.get(year) ?? 0 }))
      .filter((r) => r.book !== 0 || r.tax !== 0);
    return { name: d.name, kind: d.kind, start, balances, lastKnown, depreciation };
  });
}

/** Part of a balance reversing in a year. */
export interface Reversal {
  year: number;
  /** Integer cents, never negative: how much of the balance reverses in the year. */
  amount: number;
}

/**
 * How the balance at the end of year `t` reverses, first in, first out
 * (decision 54): the balance is the oldest layer, a later increase adds a
 * newer layer on top of it, and every fall in the balance comes off the
 * oldest layers first. So with s its sign and U what is left of it, each
 * later known year k whose balance (on its side of zero, s × B(k), or
 * nothing past zero) falls by F from the year before leaves max(0, U - F)
 * of it, and k reverses the rest. Whatever is left after the last known
 * year reverses in the year after it (or after t, when t is later). Years
 * with nothing reversing are left out.
 */
export function reversalSchedule(track: DifferenceTrack, t: number): Reversal[] {
  const balance = balanceAt(track, t);
  const s = Math.sign(balance);
  let left = Math.abs(balance);
  // The balance on the same side of zero as the one being scheduled, at the end of the year before.
  let before = left;
  const out: Reversal[] = [];
  for (let k = t + 1; k <= track.lastKnown && left > 0; k++) {
    const now = Math.max(0, s * balanceAt(track, k));
    const next = Math.max(0, left - Math.max(0, before - now));
    if (next < left) out.push({ year: k, amount: left - next });
    left = next;
    before = now;
  }
  if (left > 0) out.push({ year: Math.max(t, track.lastKnown) + 1, amount: left });
  return out;
}
