/**
 * The `job` block: one job cost sheet, the subsidiary record behind the
 * book's Work in Process and Finished Goods (decision 136).
 *
 *     job "J-301" "Kitchen, Alder Street"
 *       Mar 3   materials 8,000
 *       Mar 13  labor 6,000 hours 240
 *       Mar 20  finished
 *       Mar 25  sold for 40,000
 *
 * Each body line starts with its date, read as entry dates are (date.ts).
 * Lines are in date order. Cost lines (materials, labor, machine-hours) come
 * before `finished`, and `finished` before `sold`. A job is sold only after
 * it is finished (proposed decision 281). With a book period, an `opening`
 * line is dated at or before its start and every other line inside it
 * (proposed decision 282), except that a job finished in an earlier period
 * and not yet sold has an `opening` line and then a `finished` line dated
 * before the period, so it opens in Finished Goods (proposed decision 331):
 *
 *     job "S-10"
 *       Mar 31  opening materials 1,500 labor 1,000 overhead 1,500
 *       Mar 31  finished
 *       Apr 10  sold
 */
import { isRealDate, parseAmount, tokenize } from "@entrypad/core";
import type { BlockReader, PackLine, SourceRange, Token } from "@entrypad/core";
import type { Fraction } from "../exact.js";
import { parseQuantity } from "../quantity.js";
import { isoOf, longDate, readDate, yearFor } from "./date.js";

export type JobLineKind = "opening" | "materials" | "labor" | "machine-hours" | "finished" | "sold";

/** Cost brought forward from an earlier period, in cents. */
export interface OpeningCost {
  materials: number;
  labor: number;
  overhead: number;
}

/** One line of a job cost sheet. Amounts are integer cents; hours are exact. */
export interface JobLine {
  kind: JobLineKind;
  /** ISO date. */
  date: string;
  /** Materials or labor cost; for `sold for`, the sale price. */
  amount?: number;
  /** Labor hours on a labor line, or the hours on a machine-hours line. */
  hours?: Fraction;
  /** On an opening line: the cost brought forward. */
  opening?: OpeningCost;
  sources: {
    /** The line's content, from its date to its end. */
    line: SourceRange;
    date: SourceRange;
  };
}

export interface JobInputs {
  /** The job's number as written, e.g. J-301. */
  number: string;
  description?: string;
  /** The lines that could be read, in order. */
  lines: JobLine[];
  /** False when a line couldn't be read; then nothing is worked out from the job. */
  complete: boolean;
  sources: { header: SourceRange };
}

const HEADER = 'Write the job line as: job "J-301" "Kitchen, Alder Street" (the description is optional)';
const LINE =
  "Start each line of a job with its date, then one of: materials 8,000; labor 6,000 hours 240; machine-hours 47; finished; sold for 40,000; or, on the first line, opening materials 1,500 labor 1,000 overhead 1,500";

const COSTS: readonly JobLineKind[] = ["materials", "labor", "machine-hours"];
const OPENING_PARTS = ["materials", "labor", "overhead"] as const;

/** Reads a `job` block. Always returns a model once the number is read, marked incomplete when a line can't be read. */
export const jobReader: BlockReader = {
  keyword: "job",
  // So that a posting such as `Job Supplies 400` at the first column stays a posting.
  named: true,
  read(block, { book, settings, report }) {
    const header = block.header;
    const lineRange = (line: PackLine, from = line.start): SourceRange => ({ from: line.from + from, to: line.from + line.end });
    const at = (line: PackLine, t: Token): SourceRange => ({ from: line.from + t.span.from, to: line.from + t.span.to });
    let complete = true;
    const fail = (source: SourceRange, message: string, code = "unreadable-line") => {
      complete = false;
      report({ code, message, target: { source } });
    };

    const head = tokenize(header.text, { from: header.start + "job".length, to: header.end }) ?? [];
    const number = head[0]?.quoted ? head[0].text.trim() : "";
    if (!number || head.length > 2 || (head[1] && !head[1].quoted)) fail(lineRange(header), HEADER);
    const description = head[1]?.quoted ? head[1].text.trim() : undefined;

    const period = book.period;
    const lines: JobLine[] = [];
    let previousYear: number | undefined;
    for (const line of block.body) {
      const text = line.text.slice(0, line.end);
      const written = readDate(text.slice(line.start), settings);
      if (!written) {
        fail(lineRange(line), LINE);
        continue;
      }
      const year = written.year ?? yearFor(written.month, written.day, { ...(period && { period }), ...(previousYear !== undefined && { previousYear }) }, settings);
      const dateSpan = { from: line.from + line.start, to: line.from + line.start + written.length };
      const dateText = text.slice(line.start, line.start + written.length);
      if (!isRealDate(year, written.month, written.day)) {
        fail(dateSpan, `"${dateText}" isn't a real date`, "invalid-date");
        continue;
      }
      previousYear = year;
      const date = isoOf(year, written.month, written.day);
      let after = line.start + written.length;
      if (text[after] === ",") after++;
      const tokens = tokenize(text, { from: after, to: line.end });
      const kind = tokens?.[0] && !tokens[0].quoted ? tokens[0].text.toLowerCase() : "";
      const rest = tokens?.slice(1) ?? [];
      const sources = { line: lineRange(line), date: dateSpan };
      const where = lineRange(line, after);

      const amountOf = (t: Token, what: string): number | undefined => {
        const r = parseAmount(t.text, settings);
        if (!r.ok || r.negative || r.cents === 0 || t.quoted) {
          const problem = t.quoted ? "isn't a number" : !r.ok ? r.problem : r.negative ? "can't be negative" : "is zero";
          fail(at(line, t), `The ${what} "${t.text}" ${problem}`, "invalid-amount");
          return undefined;
        }
        return r.cents;
      };
      const hoursOf = (t: Token, what: string): Fraction | undefined => {
        const r = parseQuantity(t.text);
        if (!r.ok || r.value.num === 0n || t.quoted) {
          fail(at(line, t), `The ${what} "${t.text}" ${t.quoted ? "isn't a number" : !r.ok ? r.problem : "are zero"}`, "invalid-amount");
          return undefined;
        }
        return r.value;
      };

      let read: JobLine | undefined;
      switch (kind) {
        case "materials": {
          if (rest.length !== 1) break;
          const amount = amountOf(rest[0]!, "materials cost");
          if (amount === undefined) continue;
          read = { kind, date, amount, sources };
          break;
        }
        case "labor": {
          if (rest.length !== 1 && !(rest.length === 3 && isWord(rest[1]!, "hours"))) break;
          const amount = amountOf(rest[0]!, "labor cost");
          const hours = rest.length === 3 ? hoursOf(rest[2]!, "labor hours") : undefined;
          if (amount === undefined || (rest.length === 3 && hours === undefined)) continue;
          read = { kind, date, amount, ...(hours && { hours }), sources };
          break;
        }
        case "machine-hours": {
          if (rest.length !== 1) break;
          const hours = hoursOf(rest[0]!, "machine hours");
          if (hours === undefined) continue;
          read = { kind, date, hours, sources };
          break;
        }
        case "finished": {
          if (rest.length !== 0) break;
          read = { kind, date, sources };
          break;
        }
        case "sold": {
          if (rest.length !== 0 && !(rest.length === 2 && isWord(rest[0]!, "for"))) break;
          const amount = rest.length === 2 ? amountOf(rest[1]!, "sale price") : undefined;
          if (rest.length === 2 && amount === undefined) continue;
          read = { kind, date, ...(amount !== undefined && { amount }), sources };
          break;
        }
        case "opening": {
          const opening: OpeningCost = { materials: 0, labor: 0, overhead: 0 };
          const seen = new Set<string>();
          let shape = rest.length > 0 && rest.length % 2 === 0;
          let ok = true;
          for (let i = 0; shape && i < rest.length; i += 2) {
            const part = rest[i]!.quoted ? "" : rest[i]!.text.toLowerCase();
            if (!(OPENING_PARTS as readonly string[]).includes(part) || seen.has(part)) {
              shape = false;
              break;
            }
            seen.add(part);
            const amount = amountOf(rest[i + 1]!, `opening ${part}`);
            if (amount === undefined) ok = false;
            else opening[part as (typeof OPENING_PARTS)[number]] = amount;
          }
          if (!shape) break;
          if (!ok) continue;
          read = { kind, date, opening, sources };
          break;
        }
      }
      if (!read) {
        fail(where, LINE);
        continue;
      }

      // Where the line may stand, given the lines above it and the book's period.
      const previous = lines[lines.length - 1];
      const has = (k: JobLineKind) => lines.some((l) => l.kind === k);
      let problem: string | undefined;
      if (read.kind === "opening" && lines.length) problem = "An opening line can only be a job's first line";
      else if (read.kind === "opening" && period && date > period.start) problem = `An opening line brings cost forward, so it is dated at or before the book's start, ${longDate(period.start)}`;
      else if (read.kind === "finished" && period && date < period.start && !(lines.length === 1 && lines[0]!.kind === "opening"))
        problem = `A job finished before the period, which starts ${longDate(period.start)}, brings its cost forward on an opening line above its finished line`;
      else if (read.kind !== "opening" && read.kind !== "finished" && period && date < period.start)
        problem = `This line is dated before the book's period, which starts ${longDate(period.start)}. Bring cost from an earlier period forward on an opening line.`;
      else if (read.kind !== "opening" && period && date > period.end) problem = `This line is dated after the book's period, which ends ${longDate(period.end)}`;
      else if (previous && date < previous.date) problem = "List a job's lines in date order";
      else if (COSTS.includes(read.kind) && has("finished")) problem = "This job is already finished, so no cost can be added after the finished line";
      else if (read.kind === "finished" && has("finished")) problem = "This job is already finished";
      else if (read.kind === "finished" && has("sold")) problem = "This job is already sold";
      else if (read.kind === "sold" && has("sold")) problem = "This job is already sold";
      else if (read.kind === "sold" && !has("finished")) problem = "A job is sold once it is finished. Add a finished line above this one.";
      if (problem) {
        fail(sources.line, problem);
        continue;
      }
      lines.push(read);
    }

    const data: JobInputs = { number, ...(description && { description }), lines, complete, sources: { header: lineRange(header) } };
    return { name: number, data };
  },
};

const isWord = (t: Token, word: string) => !t.quoted && t.text.toLowerCase() === word;

