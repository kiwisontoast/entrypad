/**
 * The `overhead-rate` block: the plant-wide predetermined overhead rate
 * (decision 137), written directly or as estimated overhead over an
 * estimated base, with optional lines naming the accounts the implied
 * entries use (decision 139):
 *
 *     overhead-rate "Plant, 2027" estimated 480,000 over 16,000 labor-hours
 *     overhead-rate "Shop" 33.50 per machine-hour
 *     overhead-rate "Signs" 150% of labor-cost
 *       overhead "Factory Overhead"
 *
 * The rate is kept as an exact fraction: cents per hour for an hours base,
 * and overhead per dollar of labor for a labor-cost base (3/2 for 150%).
 * Applied overhead is worked out from it on each job line (costs.ts).
 */
import { formatAmount, matchAccount, parseAmount, tokenize } from "@entrypad/core";
import type { BlockReader, PackLine, SourceRange, Token } from "@entrypad/core";
import { div, fraction, formatPercent, parsePercent, ZERO } from "../exact.js";
import type { Fraction } from "../exact.js";
import { formatPercentOf, formatUnitAmount, parseQuantity, parseUnitAmount } from "../quantity.js";

/** What overhead is applied on: labor hours, machine hours, or direct labor cost. */
export type OverheadBase = "labor-hours" | "machine-hours" | "labor-cost";

/** The body lines that name an account for the implied entries, in the order they are documented. */
export const jobAccountKeys = ["raw-materials", "work-in-process", "finished-goods", "overhead", "cost-of-goods-sold", "wages", "receivables", "sales"] as const;
export type JobAccountKey = (typeof jobAccountKeys)[number];
/** The account each part of the implied entries posts to: its id when it matched the chart, otherwise the name as written. */
export type JobAccounts = Record<JobAccountKey, string>;

/** The accounts used when the block names none: the pack's manufacturing accounts and core's. */
export const defaultJobAccounts: JobAccounts = {
  "raw-materials": "raw-materials",
  "work-in-process": "work-in-process",
  "finished-goods": "finished-goods",
  overhead: "manufacturing-overhead",
  "cost-of-goods-sold": "cost-of-goods-sold",
  wages: "wages-payable",
  receivables: "accounts-receivable",
  sales: "sales-revenue",
};

/** How the rate is written, which is how a change to it is written back. */
export type RateForm =
  /** `30 per labor-hour`: the rate itself, in cents per hour. */
  | { form: "per-hour" }
  /** `150% of labor-cost`: basis points of labor cost. */
  | { form: "percent"; bp: number }
  /** `estimated 480,000 over 16,000 labor-hours`: overhead in cents over hours, or over labor cost in cents. */
  | { form: "estimated"; overhead: number; base: Fraction };

export interface OverheadRateInputs {
  base: OverheadBase;
  /** Cents per hour for an hours base; overhead per dollar of labor cost for `labor-cost`. Exact. */
  rate: Fraction;
  written: RateForm;
  accounts: JobAccounts;
  /** False when a line of the block couldn't be read; then nothing is worked out from it. */
  complete: boolean;
  sources: {
    header: SourceRange;
    /** The value a change of rate rewrites: the rate, the percentage, or the estimated overhead. Absent when the header can't be read. */
    value?: SourceRange;
  };
}

const FORM =
  'Write it as: overhead-rate "Plant" 30 per labor-hour, or overhead-rate "Plant" 150% of labor-cost, or overhead-rate "Plant" estimated 480,000 over 16,000 labor-hours';

/** The unit word after `per` or a quantity: labor-hours or machine-hours, singular or plural. */
function hoursBase(word: string): OverheadBase | undefined {
  const w = word.toLowerCase();
  if (w === "labor-hour" || w === "labor-hours") return "labor-hours";
  if (w === "machine-hour" || w === "machine-hours") return "machine-hours";
  return undefined;
}

const isWord = (t: Token | undefined, word: string) => t !== undefined && !t.quoted && t.text.toLowerCase() === word;

/** Reads an `overhead-rate` block. Always returns a model once the name is read, marked incomplete when a line can't be read. */
export const overheadRateReader: BlockReader = {
  keyword: "overhead-rate",
  // So that a posting such as `Overhead Rate Adjustment 50` at the first column stays a posting.
  named: true,
  words: ["per", "of", "estimated", "over"],
  read(block, { book, settings, report }) {
    const header = block.header;
    const lineRange = (line: PackLine): SourceRange => ({ from: line.from + line.start, to: line.from + line.end });
    const at = (line: PackLine, t: Token): SourceRange => ({ from: line.from + t.span.from, to: line.from + t.span.to });
    let complete = true;
    const fail = (source: SourceRange, message: string, code = "unreadable-line") => {
      complete = false;
      report({ code, message, target: { source } });
    };

    const tokens = tokenize(header.text, { from: header.start + "overhead-rate".length, to: header.end }) ?? [];
    const name = tokens[0]?.quoted ? tokens[0].text.trim() : "";
    const rest = tokens.slice(1);
    let base: OverheadBase = "labor-hours";
    let rate: Fraction = ZERO;
    let written: RateForm = { form: "per-hour" };
    let value: SourceRange | undefined;

    const [a, b, c, d, e] = rest;
    if (!name) {
      fail(lineRange(header), `Put the rate's name in double quotes. ${FORM}`);
    } else if (rest.length === 3 && isWord(b, "per") && hoursBase(c!.text) && !a!.quoted) {
      // 30 per labor-hour
      const r = parseUnitAmount(a!.text);
      if (!r.ok) fail(at(header, a!), `The rate "${a!.text}" ${r.problem}`, "invalid-amount");
      else {
        base = hoursBase(c!.text)!;
        rate = r.value;
        value = at(header, a!);
      }
    } else if (rest.length === 3 && isWord(b, "of") && isWord(c, "labor-cost") && !a!.quoted) {
      // 150% of labor-cost
      const r = parsePercent(a!.text);
      if (!r.ok) fail(at(header, a!), `The rate "${a!.text}" ${r.problem}`, "invalid-amount");
      else if (r.bp < 0) fail(at(header, a!), `The rate "${a!.text}" can't be negative`, "invalid-amount");
      else {
        base = "labor-cost";
        rate = fraction(r.bp, 10_000);
        written = { form: "percent", bp: r.bp };
        value = at(header, a!);
      }
    } else if (rest.length === 5 && isWord(a, "estimated") && isWord(c, "over") && !b!.quoted && !d!.quoted && (hoursBase(e!.text) || isWord(e, "labor-cost"))) {
      // estimated 480,000 over 16,000 labor-hours, or estimated 270,000 over 180,000 labor-cost
      const overhead = parseAmount(b!.text, settings);
      let ok = true;
      if (!overhead.ok || overhead.negative) {
        fail(at(header, b!), `The estimated overhead "${b!.text}" ${overhead.ok ? "can't be negative" : overhead.problem}`, "invalid-amount");
        ok = false;
      }
      let over: Fraction | undefined;
      if (isWord(e, "labor-cost")) {
        const labor = parseAmount(d!.text, settings);
        if (!labor.ok || labor.negative || labor.cents === 0) {
          fail(at(header, d!), `The estimated labor cost "${d!.text}" ${!labor.ok ? labor.problem : labor.negative ? "can't be negative" : "is zero"}`, "invalid-amount");
        } else over = fraction(labor.cents);
      } else {
        const hours = parseQuantity(d!.text);
        if (!hours.ok || hours.value.num === 0n) {
          fail(at(header, d!), `The estimated hours "${d!.text}" ${hours.ok ? "are zero" : hours.problem}`, "invalid-amount");
        } else over = hours.value;
      }
      if (ok && over && overhead.ok) {
        base = hoursBase(e!.text) ?? "labor-cost";
        rate = div(fraction(overhead.cents), over);
        written = { form: "estimated", overhead: overhead.cents, base: over };
        value = at(header, b!);
      }
    } else {
      fail(lineRange(header), FORM);
    }

    const accounts: JobAccounts = { ...defaultJobAccounts };
    const named = new Set<JobAccountKey>();
    for (const line of block.body) {
      const parts = tokenize(line.text, { from: line.start, to: line.end });
      const key = parts?.[0]?.quoted === false ? (parts[0].text.toLowerCase() as JobAccountKey) : undefined;
      if (!parts || !key || !(jobAccountKeys as readonly string[]).includes(key)) {
        fail(lineRange(line), `This line isn't part of an overhead-rate block. Name an account for the job entries, e.g. overhead "Factory Overhead". The lines are ${jobAccountKeys.join(", ")}.`);
        continue;
      }
      if (named.has(key)) {
        fail(lineRange(line), `This overhead-rate block names the ${key} account more than once`);
        continue;
      }
      named.add(key);
      const values = parts.slice(1);
      if (!values.length || (values[0]!.quoted && values.length > 1)) {
        fail(lineRange(line), `Write one account name after ${key}, e.g. ${key} "${nameOfDefault(key)}"`);
        continue;
      }
      const span = { from: values[0]!.span.from, to: values[values.length - 1]!.span.to };
      const accountName = values[0]!.quoted ? values[0]!.text.trim() : line.text.slice(span.from, span.to);
      const matched = matchAccount(accountName, book.chart, settings);
      const source = { from: line.from + span.from, to: line.from + span.to };
      if (!matched) report({ code: "unknown-account", message: `"${accountName}" isn't in the chart`, target: { account: accountName, source } });
      accounts[key] = matched?.id ?? accountName;
    }

    const data: OverheadRateInputs = { base, rate, written, accounts, complete, sources: { header: lineRange(header), ...(value && { value }) } };
    return { name, data };
  },
};

const DEFAULT_NAMES: Record<JobAccountKey, string> = {
  "raw-materials": "Raw Materials",
  "work-in-process": "Work in Process",
  "finished-goods": "Finished Goods",
  overhead: "Manufacturing Overhead",
  "cost-of-goods-sold": "Cost of Goods Sold",
  wages: "Wages Payable",
  receivables: "Accounts Receivable",
  sales: "Sales Revenue",
};
const nameOfDefault = (key: JobAccountKey) => DEFAULT_NAMES[key];

/** The unit a rate is per, as users read it: "labor hour", "machine hour". */
export const baseUnit = (base: OverheadBase) => (base === "labor-hours" ? "labor hour" : base === "machine-hours" ? "machine hour" : "labor cost");

/**
 * The rate as the visual shows it: to the cent per hour ("$30.00 per labor
 * hour"), or to 0.01% of labor cost ("150% of labor cost").
 */
export function formatRate(inputs: Pick<OverheadRateInputs, "base" | "rate">): string {
  if (inputs.base === "labor-cost") return `${formatPercentOf(inputs.rate)} of labor cost`;
  return `$${formatUnitAmount(inputs.rate, 2)} per ${baseUnit(inputs.base)}`;
}

/**
 * An amount per hour as a rate line writes it: dollars to two places, or
 * to three or four when the rate has them (33.3333). The rates the visual
 * writes are steps of a cent from a rate written to four places at most, so
 * four places always hold them exactly.
 */
export function formatHourlyRate(cents: Fraction): string {
  for (const places of [2, 3, 4]) {
    if ((cents.num * 10n ** BigInt(places)) % (cents.den * 100n) === 0n) return formatUnitAmount(cents, places);
  }
  return formatUnitAmount(cents, 4);
}

/** The value written for the rate's token in the text: the rate, the percentage, or the estimated overhead. */
export function rateValueText(inputs: OverheadRateInputs): string {
  const w = inputs.written;
  if (w.form === "percent") return formatPercent(w.bp);
  if (w.form === "estimated") return formatAmount(w.overhead);
  return formatHourlyRate(inputs.rate);
}
