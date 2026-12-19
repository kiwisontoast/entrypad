/**
 * Edits to a file's job costing, as the `JobCostFlow` visual makes them, and
 * the text changes that write them back (`jobChanges`): a job moved a stage
 * (a `finished` or `sold` line added or removed, or its date changed), and a
 * new overhead rate. Only the changed lines or values are touched, so the
 * rest of the text keeps its wording and layout.
 */
import { formatAmount } from "@entrypad/core";
import type { Book, EntrypadSettings, Model, TextChange } from "@entrypad/core";
import { add, fraction, mul, roundHalfUp, sign } from "../exact.js";
import type { Fraction } from "../exact.js";
import { latestEntryDate } from "./book.js";
import type { JobStatus } from "./costs.js";
import { periodGivesYear } from "./date.js";
import type { OverheadRateInputs } from "./rate.js";
import { rateValueText } from "./rate.js";
import type { JobInputs, JobLine } from "./read.js";
import type { JobSettings } from "./settings.js";
import type { JobSet } from "./show.js";

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NO_SOURCE = { line: { from: 0, to: 0 }, date: { from: 0, to: 0 } };

/**
 * A date as a job line writes it: `Mar 31`, with the year only when the
 * period wouldn't give it whatever line is above (see `periodGivesYear`).
 */
export function writeJobDate(iso: string, period: Book["period"], settings: EntrypadSettings): string {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  const short = `${SHORT[month - 1]} ${day}`;
  return periodGivesYear(year, month, day, period, settings) ? short : `${short}, ${String(year).padStart(4, "0")}`;
}

/**
 * The date a job moved on by the visual takes: the
 * book's latest entry date, or, in a book without entries, its period's
 * last day; never before the job's own last line, so its lines stay in
 * date order, and never outside the period.
 */
export function statusDate(book: Book, job: JobInputs): string | undefined {
  let date = latestEntryDate(book) ?? book.period?.end;
  const last = job.lines[job.lines.length - 1]?.date;
  if (!date || (last && last > date)) date = last;
  if (!date) return undefined;
  if (book.period && date > book.period.end) date = book.period.end;
  if (book.period && date < book.period.start) date = book.period.start;
  return date;
}

/** A job moved to a stage: `finished` and `sold` lines added (dated `date`) or removed as the stage needs. Undefined when it is already there. */
export function moveJob(job: JobInputs, stage: JobStatus, date: string): JobInputs | undefined {
  const has = (kind: "finished" | "sold") => job.lines.some((l) => l.kind === kind);
  const now: JobStatus = has("sold") ? "sold" : has("finished") ? "finished" : "in-process";
  if (now === stage) return undefined;
  const lines = job.lines.filter((l) => (stage === "in-process" ? l.kind !== "finished" && l.kind !== "sold" : stage === "finished" ? l.kind !== "sold" : true));
  if (stage !== "in-process" && !has("finished")) lines.push({ kind: "finished", date, sources: NO_SOURCE });
  if (stage === "sold") lines.push({ kind: "sold", date, sources: NO_SOURCE });
  return { ...job, lines };
}

/**
 * The rate moved by a number of steps (`job.rateStep` cents an hour, or
 * `job.percentStep` of labor cost), never below zero. A rate written as
 * estimated overhead over an estimated base keeps its base: the estimated
 * overhead moves by the step times the base, rounded to the cent.
 * Undefined when the rate can't move that way.
 */
export function nudgeRate(rate: OverheadRateInputs, steps: number, s: Pick<JobSettings, "rateStep" | "percentStep">): OverheadRateInputs | undefined {
  // The step in the rate's own terms: cents per hour, or a share of labor cost.
  const step: Fraction = rate.base === "labor-cost" ? fraction(s.percentStep, 10_000) : fraction(s.rateStep);
  let next = add(rate.rate, mul(step, fraction(steps)));
  if (sign(next) < 0) next = fraction(0);
  const w = rate.written;
  let out: OverheadRateInputs;
  if (w.form === "estimated") {
    const overhead = roundHalfUp(mul(next, w.base));
    if (overhead === w.overhead) return undefined;
    out = { ...rate, rate: fraction(BigInt(overhead) * w.base.den, w.base.num), written: { ...w, overhead } };
  } else if (w.form === "percent") {
    const bp = roundHalfUp(mul(next, fraction(10_000)));
    if (bp === w.bp) return undefined;
    out = { ...rate, rate: fraction(bp, 10_000), written: { form: "percent", bp } };
  } else {
    if (next.num === rate.rate.num && next.den === rate.rate.den) return undefined;
    out = { ...rate, rate: next };
  }
  return out;
}

/** The offset where the line holding `at` starts. */
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
/** The offset just past the end of the line holding `at`, before its line break. */
function lineEnd(text: string, at: number): number {
  const nl = text.indexOf("\n", at);
  if (nl === -1) return text.length;
  return text[nl - 1] === "\r" ? nl - 1 : nl;
}

/** The changes that delete a whole line, with its line break. */
function deleteLine(text: string, line: JobLine): TextChange {
  const from = lineStart(text, line.sources.line.from);
  const nl = text.indexOf("\n", line.sources.line.from);
  if (nl !== -1) return { from, to: nl + 1, insert: "" };
  // The file's last line: take the break before it instead.
  const before = from > 0 && text[from - 2] === "\r" ? from - 2 : Math.max(0, from - 1);
  return { from: before, to: text.length, insert: "" };
}

/** A new line for a job, laid out like its other lines: the same indentation, and the keyword in the same column where it fits. */
function newLine(text: string, model: Model<JobInputs>, line: JobLine, dateText: string): string {
  const what = line.kind === "sold" && line.amount !== undefined ? `sold for ${formatAmount(line.amount)}` : line.kind;
  const sample = model.data.lines[model.data.lines.length - 1];
  if (!sample) return `  ${dateText}  ${what}`;
  const start = lineStart(text, sample.sources.date.from);
  const indent = text.slice(start, sample.sources.date.from);
  let keyword = sample.sources.date.to;
  while (text[keyword] === " " || text[keyword] === "\t" || text[keyword] === ",") keyword++;
  const column = keyword - sample.sources.date.from;
  return `${indent}${dateText.length + 2 <= column ? dateText.padEnd(column) : `${dateText}  `}${what}`;
}

/**
 * The changes that bring the text in line with an edited job set (from
 * `moveJob` and `nudgeRate`), matched to the one it was read as by place:
 * the rate's value is rewritten in the form it was written in, a status
 * line whose date changed gets the new date, a removed one is deleted with
 * its line break, and new ones are added below the job's last line.
 */
export function jobChanges(text: string, was: JobSet, next: JobSet, book: Book, settings: EntrypadSettings): TextChange[] {
  const changes: TextChange[] = [];
  const nl = text.includes("\r\n") ? "\r\n" : "\n";

  const before = was.rate?.data;
  const after = next.rate?.data;
  const value = before?.sources.value;
  if (before && after && value && before !== after && rateValueText(before) !== rateValueText(after)) {
    const dollar = before.written.form === "per-hour" && text[value.from] === "$" ? "$" : "";
    changes.push({ ...value, insert: dollar + rateValueText(after) });
  }

  was.jobs.forEach((model, i) => {
    const job = next.jobs[i]?.data;
    if (!job || job === model.data) return;
    const added: string[] = [];
    for (const kind of ["finished", "sold"] as const) {
      const old = model.data.lines.find((l) => l.kind === kind);
      const now = job.lines.find((l) => l.kind === kind);
      if (old && !now) changes.push(deleteLine(text, old));
      else if (!old && now) added.push(newLine(text, model, now, writeJobDate(now.date, book.period, settings)));
      else if (old && now && old.date !== now.date) changes.push({ ...old.sources.date, insert: writeJobDate(now.date, book.period, settings) });
    }
    if (added.length) {
      // Below the job's last line that stays.
      // The edited set may come from another reading of the text, so lines are matched by kind, not by object.
      const kept = model.data.lines.filter((l) => (l.kind !== "finished" && l.kind !== "sold") || job.lines.some((n) => n.kind === l.kind));
      const anchor = kept[kept.length - 1]?.sources.line.from ?? model.data.sources.header.from;
      const at = lineEnd(text, anchor);
      changes.push({ from: at, to: at, insert: added.map((l) => nl + l).join("") });
    }
  });
  return changes;
}
