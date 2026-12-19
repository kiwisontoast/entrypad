import { formatCents } from "@entrypad/core";
import type { Book, EntrypadSettings, ModelSubject, Rule, RuleFinding } from "@entrypad/core";
import { formatPercent, MAX_CENTS, roundIfSafe } from "@entrypad/core/exact";
import { dcf } from "./dcf.js";
import type { DcfResult } from "./dcf.js";
import type { DcfInputs } from "./read.js";
import { dcfSettings } from "./settings.js";

const inputsOf = (subject: ModelSubject): DcfInputs | undefined => (subject.model.kind === "model" ? (subject.model.data as DcfInputs) : undefined);

/** A linked model with no book to link to has nothing to value. */
const unlinked = (m: DcfInputs, subject: ModelSubject) => m.baseYearBook !== undefined && !subject.book.name;

const valuations = new WeakMap<DcfInputs, { book: Book; settings: EntrypadSettings; result: DcfResult }>();

/** The model's valuation, worked out once for the checks that read it. */
function valued(m: DcfInputs, book: Book, settings: EntrypadSettings): DcfResult {
  const kept = valuations.get(m);
  if (kept && kept.book === book && kept.settings === settings) return kept.result;
  const result = dcf(m, book, settings);
  valuations.set(m, { book, settings, result });
  return result;
}

/** Terminal growth at or above the WACC: the growing perpetuity has no value. */
const growthAtWacc: Rule<ModelSubject> = {
  code: "terminal-growth-at-wacc",
  severity: "error",
  check(subject) {
    const m = inputsOf(subject);
    if (!m || m.terminalGrowth === undefined || m.terminalGrowth < m.wacc) return [];
    return [
      {
        message: `Terminal growth (${formatPercent(m.terminalGrowth)}) must be below the WACC (${formatPercent(m.wacc)}), or the terminal value has no limit`,
        target: { source: m.sources["terminal-growth"]! },
      },
    ];
  },
};

/** Terminal growth above the long-run cap (`dcf.terminalGrowthCap`). */
const growthCap: Rule<ModelSubject> = {
  code: "terminal-growth-cap",
  severity: "warning",
  check(subject, { settings }) {
    const m = inputsOf(subject);
    const cap = dcfSettings(settings).terminalGrowthCap;
    if (!m || m.terminalGrowth === undefined || m.terminalGrowth <= cap || m.terminalGrowth >= m.wacc) return [];
    return [
      {
        message: `Terminal growth of ${formatPercent(m.terminalGrowth)} is above ${formatPercent(cap)}, a rate few businesses can keep up forever`,
        target: { source: m.sources["terminal-growth"]! },
      },
    ];
  },
};

/** The present value of the terminal value is most of enterprise value (`dcf.terminalShareHint`). */
const terminalShare: Rule<ModelSubject> = {
  code: "terminal-value-share",
  severity: "hint",
  check(subject, { settings }) {
    const m = inputsOf(subject);
    if (!m || unlinked(m, subject)) return [];
    const limit = dcfSettings(settings).terminalShareHint;
    const result = valued(m, subject.book, settings);
    if (result.terminalShare === undefined || result.terminalShare <= limit) return [];
    const source = m.sources[result.terminal.method === "perpetuity" ? "terminal-growth" : "multiple"];
    return [
      {
        message: `The terminal value is ${formatPercent(result.terminalShare)} of enterprise value, so the valuation rests mostly on what happens after ${m.lastYear}`,
        target: source ? { source } : { source: subject.model.source },
      },
    ];
  },
};

/** Cents as a sentence writes them: -$1,234.56. */
const dollars = (amount: number) => `${amount < 0 ? "-" : ""}$${formatCents(Math.abs(amount), 2)}`;

/**
 * A negative terminal value: the years after the last are valued as a loss
 * that runs forever, from negative free cash flow in the final year (a
 * perpetuity) or negative EBITDA (an exit multiple).
 */
const negativeTerminal: Rule<ModelSubject> = {
  code: "terminal-value-negative",
  severity: "hint",
  check(subject, { settings }) {
    const m = inputsOf(subject);
    if (!m || unlinked(m, subject)) return [];
    const result = valued(m, subject.book, settings);
    const { terminal } = result;
    const last = result.years[result.years.length - 1];
    if (result.tooLarge || !last || terminal.value === undefined || terminal.value >= 0) return [];
    const perpetuity = terminal.method === "perpetuity";
    const source = m.sources[perpetuity ? "terminal-growth" : "multiple"];
    const message = perpetuity
      ? `Free cash flow in ${last.year} is ${dollars(last.fcf)}, so the terminal value is ${dollars(terminal.value)}: the model has the business losing cash every year after ${last.year}. A business that never turns cash positive is more likely to be sold or closed, so the valuation is doubtful.`
      : `EBITDA in ${last.year} is ${dollars(terminal.ebitda ?? last.ebitda)}, so the exit multiple gives a terminal value of ${dollars(terminal.value)}. A multiple of negative earnings isn't a price a buyer would pay, so the valuation is doubtful.`;
    return [{ message, target: { source: source ?? subject.model.source } }];
  },
};

/**
 * Negative free cash flow in the final year while the terminal value isn't
 * negative: an exit multiple of positive EBITDA values a business that is
 * still using cash.
 */
const negativeFinalYear: Rule<ModelSubject> = {
  code: "final-cash-flow-negative",
  severity: "hint",
  check(subject, { settings }) {
    const m = inputsOf(subject);
    if (!m || unlinked(m, subject)) return [];
    const result = valued(m, subject.book, settings);
    const { terminal } = result;
    const last = result.years[result.years.length - 1];
    // A perpetuity of a negative cash flow is itself negative, which the other hint reports.
    if (result.tooLarge || !last || last.fcf >= 0 || terminal.method !== "multiple" || terminal.value === undefined || terminal.value < 0) return [];
    return [
      {
        message: `Free cash flow in ${last.year} is ${dollars(last.fcf)}, yet the exit multiple values the business at ${dollars(terminal.value)} on its EBITDA. A terminal value assumes the business has settled by its final year, and one still using cash hasn't, so the valuation is doubtful.`,
        target: { source: m.sources.multiple ?? subject.model.source },
      },
    ];
  },
};

/**
 * A loss carried forward still unused after the final year. The perpetuity
 * starts from the year after it, whose tax that loss lowers, and grows that
 * cash flow for ever, so the saving recurs every year although the loss can
 * be used only once: the terminal value is overstated.
 */
const lossIntoTerminal: Rule<ModelSubject> = {
  code: "terminal-value-loss-carryforward",
  severity: "hint",
  check(subject, { settings }) {
    const m = inputsOf(subject);
    if (!m || unlinked(m, subject)) return [];
    const result = valued(m, subject.book, settings);
    const { terminal } = result;
    const last = result.projection.years[result.projection.years.length - 1];
    if (result.tooLarge || !last || terminal.value === undefined || !terminal.lossUsed || terminal.lossUsed <= 0) return [];
    const left = roundIfSafe(last.lossLeft);
    if (left === undefined) return [];
    return [
      {
        message: `A loss carryforward of ${dollars(left)} is left after ${last.year}. The terminal value uses it against ${last.year + 1}'s operating income, and the growing perpetuity then repeats that tax saving in every later year, as if the loss were never used up. That overstates the terminal value. Extend the projection until the loss is used up.`,
        target: { source: m.sources.years ?? subject.model.source },
      },
    ];
  },
};

/** A figure beyond what Entrypad can show exactly (more than `MAX_CENTS`). */
const tooLarge: Rule<ModelSubject> = {
  code: "model-too-large",
  severity: "error",
  check(subject, { settings }) {
    const m = inputsOf(subject);
    if (!m || unlinked(m, subject)) return [];
    const result = valued(m, subject.book, settings);
    const big = result.tooLarge;
    if (!big) return [];
    const figure = big.year === undefined ? `The ${big.figure}` : `The ${big.figure} for ${big.year}`;
    const outcome = big.part === "projection" ? "so none of this model's figures are shown" : "so this model shows no value";
    const source = big.part === "projection" ? (m.sources.revenue ?? m.sources["growth.0"]) : m.sources[result.terminal.method === "perpetuity" ? "terminal-growth" : "multiple"];
    return [
      {
        message: `${figure} comes to more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show, ${outcome}`,
        target: { source: source ?? subject.model.source },
      },
    ];
  },
};

const DAY = 86_400_000;
const time = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/**
 * A linked book shorter than a year. Its figures are used as
 * they are, never annualised, so the hint says so.
 */
const shortBaseYear: Rule<ModelSubject> = {
  code: "short-base-year",
  severity: "hint",
  check(subject) {
    const m = inputsOf(subject);
    if (!m || m.baseYearBook === undefined) return [];
    const source = m.sources["base-year"]!;
    const period = subject.book.period;
    if (!period) {
      return [{ message: "The book has no period, so it isn't clear its figures cover a full year. They are used as they are.", target: { source } }];
    }
    // A full year ends the day before the same date a year later, or later still.
    const start = time(period.start);
    const yearLater = Date.UTC(+period.start.slice(0, 4) + 1, +period.start.slice(5, 7) - 1, +period.start.slice(8, 10)) - DAY;
    if (time(period.end) >= yearLater) return [];
    const days = Math.round((time(period.end) - start) / DAY) + 1;
    return [
      {
        message: `The book covers ${days} day${days === 1 ? "" : "s"}, not a full year. Its figures are the base year as they stand, not scaled up to a year.`,
        target: { source },
      },
    ];
  },
};

/** A model whose first projected year doesn't follow the linked book's year. */
const baseYearGap: Rule<ModelSubject> = {
  code: "base-year-gap",
  severity: "warning",
  check(subject) {
    const m = inputsOf(subject);
    const end = subject.book.period?.end;
    if (!m || m.baseYearBook === undefined || !end) return [];
    const bookYear = +end.slice(0, 4);
    if (m.firstYear === bookYear + 1) return [];
    const finding: RuleFinding = {
      message: `The book's period ends in ${bookYear}, so the projections would normally start in ${bookYear + 1}, not ${m.firstYear}`,
      target: { source: m.sources.years! },
    };
    return [finding];
  },
};

export const dcfRules: readonly Rule<ModelSubject>[] = [growthAtWacc, growthCap, terminalShare, negativeTerminal, negativeFinalYear, lossIntoTerminal, shortBaseYear, baseYearGap, tooLarge];
