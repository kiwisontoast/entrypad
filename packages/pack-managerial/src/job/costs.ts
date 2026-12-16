/**
 * Job cost sheets worked out from the `job` blocks and the overhead rate:
 * applied overhead on each line, each job's cost and status at any date,
 * the control totals the book's accounts are checked against, under- or
 * overapplied overhead and its disposal (section 7 of the Phase 5 plan).
 *
 * Applied overhead is worked out on each line from the exact rate and
 * rounded once, half up, to the cent there, since each is a posting
 * (decisions 122 and 137); every total is a sum of postings, so it is exact
 * in cents. A prorated disposal is footed to its amount by largest
 * remainder (`footTo`).
 */
import type { Book, EntrypadSettings } from "@entrypad/core";
import { defaultSettings } from "@entrypad/core";
import { fraction, mul, roundHalfUp } from "../exact.js";
import { footTo } from "../footing.js";
import { actualOverhead, bookEnd } from "./book.js";
import type { JobInputs, JobLine, OpeningCost } from "./read.js";
import type { JobAccounts, OverheadRateInputs } from "./rate.js";
import { jobSettings } from "./settings.js";
import type { Disposal as DisposalMethod, ProrateBasis } from "./settings.js";

export type JobStatus = "in-process" | "finished" | "sold";

/** Overhead applied on one line of a job, in cents. */
export interface AppliedLine {
  /** The line's index among the job's lines. */
  line: number;
  date: string;
  amount: number;
}

/** A job's cost sheet: what each line adds, with overhead applied. */
export interface JobSheet {
  number: string;
  description?: string;
  inputs: JobInputs;
  opening: OpeningCost;
  /** Overhead applied on each line that carries the rate's base, in line order. */
  applied: AppliedLine[];
  finished?: string;
  sold?: string;
  /** The sale price, from `sold for`. */
  price?: number;
}

/** A job as it stands at the end of a date. Amounts in cents. */
export interface JobAt {
  status: JobStatus;
  /** Opening materials plus materials requisitioned to date. */
  materials: number;
  labor: number;
  /** Opening overhead plus overhead applied to date. */
  overhead: number;
  cost: number;
  /** Overhead applied in the period to date, opening overhead aside. */
  applied: number;
}

/** The jobs' side of each control account at the end of a date. Amounts in cents. */
export interface ControlTotals {
  date: string;
  workInProcess: number;
  finishedGoods: number;
  /** Cost of the jobs sold to date, before any disposal of overhead. */
  costOfGoodsSold: number;
  /** Overhead applied to date, opening overhead aside. */
  applied: number;
  /** Materials requisitioned to date, opening materials aside. */
  materials: number;
  /** The jobs that make up each total, by number. */
  inProcess: string[];
  finished: string[];
  sold: string[];
}

/** Under- or overapplied overhead and where it goes. Amounts in cents. */
export interface OverheadDisposal {
  method: DisposalMethod;
  /** With `prorate`. */
  basis?: ProrateBasis;
  /** Positive when underapplied (a debit balance), negative when overapplied. */
  amount: number;
  /** Each account's share, signed as the amount: positive is a debit to that account. Add up to the amount. */
  shares: { workInProcess: number; finishedGoods: number; costOfGoodsSold: number };
  /** With `prorate`: what the shares are in proportion to. */
  weights?: { workInProcess: number; finishedGoods: number; costOfGoodsSold: number };
}

export interface JobCosts {
  rate: OverheadRateInputs;
  accounts: JobAccounts;
  sheets: JobSheet[];
  /** The book's period start, when it has one. */
  start?: string;
  /** The last day: the book's period end, or else its latest entry date or the latest job line. */
  end: string;
  /** Each date with a job line from the start on, then the last day, in order. */
  dates: string[];
  atEnd: ControlTotals;
  /** Overhead applied in the period (opening overhead aside). */
  applied: number;
  /** Actual overhead in the book for the period. */
  actual: number;
  /** Actual less applied: positive when underapplied. */
  underapplied: number;
  disposal: OverheadDisposal;
}

/** The overhead a line applies at the rate, rounded to the cent; undefined for a line that doesn't carry the rate's base. */
export function appliedOn(line: JobLine, rate: OverheadRateInputs): number | undefined {
  if (rate.base === "labor-cost") return line.kind === "labor" ? roundHalfUp(mul(fraction(line.amount!), rate.rate)) : undefined;
  const carries = rate.base === "labor-hours" ? line.kind === "labor" && line.hours !== undefined : line.kind === "machine-hours";
  return carries ? roundHalfUp(mul(line.hours!, rate.rate)) : undefined;
}

/** A job's cost sheet at the rate. */
export function jobSheet(inputs: JobInputs, rate: OverheadRateInputs): JobSheet {
  const opening: OpeningCost = { materials: 0, labor: 0, overhead: 0 };
  const applied: AppliedLine[] = [];
  let finished: string | undefined;
  let sold: string | undefined;
  let price: number | undefined;
  inputs.lines.forEach((line, index) => {
    if (line.kind === "opening") Object.assign(opening, line.opening);
    if (line.kind === "finished") finished = line.date;
    if (line.kind === "sold") {
      sold = line.date;
      price = line.amount;
    }
    const amount = appliedOn(line, rate);
    if (amount !== undefined) applied.push({ line: index, date: line.date, amount });
  });
  return {
    number: inputs.number,
    ...(inputs.description !== undefined && { description: inputs.description }),
    inputs,
    opening,
    applied,
    ...(finished && { finished }),
    ...(sold && { sold }),
    ...(price !== undefined && { price }),
  };
}

/** A job at the end of a date: its cost so far and where it stands. */
export function jobAt(sheet: JobSheet, date: string): JobAt {
  const { opening } = sheet;
  let materials = opening.materials;
  let labor = opening.labor;
  for (const line of sheet.inputs.lines) {
    if (line.date > date) continue;
    if (line.kind === "materials") materials += line.amount!;
    if (line.kind === "labor") labor += line.amount!;
  }
  const applied = sheet.applied.filter((a) => a.date <= date).reduce((t, a) => t + a.amount, 0);
  const overhead = opening.overhead + applied;
  const status: JobStatus = sheet.sold && sheet.sold <= date ? "sold" : sheet.finished && sheet.finished <= date ? "finished" : "in-process";
  return { status, materials, labor, overhead, cost: materials + labor + overhead, applied };
}

/** The jobs' control totals at the end of a date. */
export function controlTotals(sheets: readonly JobSheet[], date: string): ControlTotals {
  const out: ControlTotals = { date, workInProcess: 0, finishedGoods: 0, costOfGoodsSold: 0, applied: 0, materials: 0, inProcess: [], finished: [], sold: [] };
  for (const sheet of sheets) {
    const at = jobAt(sheet, date);
    out.applied += at.applied;
    out.materials += at.materials - sheet.opening.materials;
    // A job with nothing on it yet is in no account.
    if (at.cost === 0 && at.status === "in-process") continue;
    if (at.status === "in-process") {
      out.workInProcess += at.cost;
      out.inProcess.push(sheet.number);
    } else if (at.status === "finished") {
      out.finishedGoods += at.cost;
      out.finished.push(sheet.number);
    } else {
      out.costOfGoodsSold += at.cost;
      out.sold.push(sheet.number);
    }
  }
  return out;
}

/**
 * Where under- or overapplied overhead goes (decision 138): all of it to
 * cost of goods sold, or prorated among the three accounts. On the
 * applied-overhead basis, each job's overhead applied during the period
 * weighs in the account it ends the period in; on the ending-balances
 * basis, the three ending balances weigh. Each share is the amount times
 * its weight over the sum of the weights, footed to the amount by largest
 * remainder. With nothing to weigh, the whole amount goes to cost of goods
 * sold (proposed decision 285).
 */
export function disposeOf(amount: number, sheets: readonly JobSheet[], end: string, method: DisposalMethod, basis: ProrateBasis): OverheadDisposal {
  const none = { workInProcess: 0, finishedGoods: 0, costOfGoodsSold: 0 };
  if (method === "cogs") return { method, amount, shares: { ...none, costOfGoodsSold: amount } };
  const weights = { ...none };
  if (basis === "applied-overhead") {
    for (const sheet of sheets) {
      const at = jobAt(sheet, end);
      const key = at.status === "in-process" ? "workInProcess" : at.status === "finished" ? "finishedGoods" : "costOfGoodsSold";
      weights[key] += at.applied;
    }
  } else {
    const totals = controlTotals(sheets, end);
    weights.workInProcess = totals.workInProcess;
    weights.finishedGoods = totals.finishedGoods;
    weights.costOfGoodsSold = totals.costOfGoodsSold;
  }
  const order = [weights.workInProcess, weights.finishedGoods, weights.costOfGoodsSold];
  const total = order.reduce((a, b) => a + b, 0);
  if (total <= 0 || order.some((w) => w < 0)) return { method, basis, amount, shares: { ...none, costOfGoodsSold: amount }, weights };
  const size = Math.abs(amount);
  const footed = footTo(
    order.map((w) => fraction(BigInt(size) * BigInt(w), BigInt(total))),
    "cent",
    size,
  ).parts.map((p) => (amount < 0 ? -p : p) || 0);
  return { method, basis, amount, shares: { workInProcess: footed[0]!, finishedGoods: footed[1]!, costOfGoodsSold: footed[2]! }, weights };
}

/** The last day the jobs are looked at: the book's period end, its latest entry, or the latest job line. */
function lastDay(book: Book, jobs: readonly JobInputs[]): string {
  const fromBook = bookEnd(book);
  if (book.period) return fromBook!;
  const lines = jobs.flatMap((j) => j.lines.map((l) => l.date)).sort();
  const fromJobs = lines[lines.length - 1];
  if (fromBook && fromJobs) return fromBook > fromJobs ? fromBook : fromJobs;
  return fromBook ?? fromJobs ?? "";
}

/**
 * Everything job costing works out for a file: the cost sheets, control
 * totals at the last day, the dates the book is checked on, applied and
 * actual overhead, and the disposal the settings ask for.
 */
export function jobCosts(jobs: readonly JobInputs[], rate: OverheadRateInputs, book: Book, settings: EntrypadSettings = defaultSettings()): JobCosts {
  const s = jobSettings(settings);
  const sheets = jobs.map((j) => jobSheet(j, rate));
  const end = lastDay(book, jobs);
  const start = book.period?.start;
  const dates = [...new Set(jobs.flatMap((j) => j.lines.map((l) => l.date)))].filter((d) => (!start || d >= start) && d <= end);
  if (end && !dates.includes(end)) dates.push(end);
  dates.sort();
  const atEnd = controlTotals(sheets, end);
  const actual = actualOverhead(book, rate.accounts);
  const underapplied = actual - atEnd.applied;
  return {
    rate,
    accounts: rate.accounts,
    sheets,
    ...(start && { start }),
    end,
    dates,
    atEnd,
    applied: atEnd.applied,
    actual,
    underapplied,
    disposal: disposeOf(underapplied, sheets, end, s.disposal, s.prorateBasis),
  };
}
