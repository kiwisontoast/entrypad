/**
 * The checks that reconcile the book with the job cost sheets (section 7 of
 * the Phase 5 plan, "Reconciliation with the book"), and the checks on the
 * overhead left at the end of the period.
 *
 * They run once per file, on its overhead-rate block, so they see the book
 * and every job. Work in Process, Finished Goods and the overhead applied
 * are reconciled as a subsidiary ledger is, at the period end (proposed
 * decision 330, which supersedes the plan's rule of reporting the first
 * date that differs): a book that posts its job costs in month-end summaries
 * agrees there and draws nothing. When the end differs, the finding sits on
 * the checkpoint (the opening, a date with a job line, or the last day)
 * from which the difference stays what it is at the end, so one missing
 * entry gives one squiggle, on the date it was missed. A fix adds that
 * date's implied entries for the account when the book has none posting to
 * it that day (for applied overhead, none crediting it): proposed decision
 * 287. Nothing is compared while a job or the rate has a line that can't be
 * read, or when the book has no entries (proposed decision 283).
 */
import { formatCents, OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Diagnostic, Entry, EntrypadSettings, Model, ModelSubject, Rule, RuleFinding, SourceRange } from "@entrypad/core";
import { fraction } from "../exact.js";
import { formatPercentOf } from "../quantity.js";
import { balanceAt, bookApplied, controlBalance, postsOn } from "./book.js";
import { controlTotals, jobCosts } from "./costs.js";
import type { JobCosts } from "./costs.js";
import { addDays, longDate } from "./date.js";
import { disposalEntry, jobEntries, jobList } from "./entries.js";
import type { JobEntryKind } from "./entries.js";
import { formatRate } from "./rate.js";
import type { JobAccountKey } from "./rate.js";
import { jobSettings } from "./settings.js";
import { isComplete, isJob, isOverheadRate, jobSetOf } from "./show.js";

/** Cents as users read them in messages: $1,234.50, or -$680.00. */
const usd = (cents: number) => `${cents < 0 ? "-" : ""}$${formatCents(Math.abs(cents), 2)}`;

type Code = "job-wip-mismatch" | "job-finished-goods-mismatch" | "job-applied-mismatch" | "job-overhead-open" | "job-misapplied-share";

/** The implied entries a fix adds for each check: those of its date that post to its control account. */
const KINDS_FOR: Record<"job-wip-mismatch" | "job-finished-goods-mismatch" | "job-applied-mismatch", readonly JobEntryKind[]> = {
  "job-wip-mismatch": ["materials", "labor", "overhead", "finished"],
  "job-finished-goods-mismatch": ["finished", "sold"],
  "job-applied-mismatch": ["overhead"],
};

/** Entries added to a book, each with an id the book doesn't use yet. */
function appended(book: Book, entries: readonly Entry[]): Book {
  const ids = new Set(book.entries.map((e) => e.id));
  const fresh = entries.map((e) => {
    let id = e.id;
    for (let n = 2; ids.has(id); n++) id = `${e.id}-${n}`;
    ids.add(id);
    return { ...e, id };
  });
  return { ...book, entries: [...book.entries, ...fresh] };
}

/** Where a finding on a date points: the job lines of that date, else the book's postings to the account that day, else the rate's line. */
function targetOn(costs: JobCosts, book: Book, date: string, account: string, rateSource: SourceRange): Diagnostic["target"] {
  for (const sheet of costs.sheets) {
    const line = sheet.inputs.lines.find((l) => l.date === date);
    if (line) return { source: line.sources.line };
  }
  for (const entry of book.entries) {
    if (entry.date !== date || entry.id === OPENING_ENTRY_ID) continue;
    const index = entry.lines.findIndex((l) => l.account === account);
    const source = entry.lines[index]?.source?.line;
    if (index >= 0) return { entry: entry.id, line: index, account, ...(source && { source }) };
  }
  return { source: rateSource };
}

/** One checkpoint of a check: the book's figure, the jobs', and the jobs that make up theirs. The opening has no date. */
interface Point {
  date: string | undefined;
  inBook: number;
  jobs: number;
  numbers: readonly string[];
}

/**
 * Where a control account and its jobs part company (proposed decision
 * 330). They are reconciled at the period end: when the book agrees with
 * the jobs there, nothing is reported, however the book spread its entries
 * over the period. When it doesn't, the finding goes on the earliest
 * checkpoint from which the difference is the end's difference at every
 * later checkpoint: where the entry that makes the difference was missed.
 */
function locate(points: readonly Point[]): Point | undefined {
  const end = points[points.length - 1];
  if (!end) return undefined;
  const diff = end.inBook - end.jobs;
  if (diff === 0) return undefined;
  let k = points.length - 1;
  while (k > 0 && points[k - 1]!.inBook - points[k - 1]!.jobs === diff) k--;
  return points[k];
}

const findings = new WeakMap<readonly Model[], WeakMap<Book, WeakMap<EntrypadSettings, Record<Code, RuleFinding[]>>>>();

/** Every reconciliation and overhead finding for a file, worked out once and shared by the rules. */
function reconcile({ model, book, models }: ModelSubject, settings: EntrypadSettings): Record<Code, RuleFinding[]> {
  const none: Record<Code, RuleFinding[]> = {
    "job-wip-mismatch": [],
    "job-finished-goods-mismatch": [],
    "job-applied-mismatch": [],
    "job-overhead-open": [],
    "job-misapplied-share": [],
  };
  // Only on the file's first overhead-rate block: the one the jobs use.
  if (models.find(isOverheadRate) !== model) return none;
  const set = jobSetOf(models);
  if (!isComplete(set) || !set.jobs.length) return none;
  if (!book.entries.some((e) => e.id !== OPENING_ENTRY_ID && e.date !== undefined)) return none;

  let byBook = findings.get(models);
  if (!byBook) findings.set(models, (byBook = new WeakMap()));
  let bySettings = byBook.get(book);
  if (!bySettings) byBook.set(book, (bySettings = new WeakMap()));
  const cached = bySettings.get(settings);
  if (cached) return cached;

  const out = { ...none, "job-wip-mismatch": [] as RuleFinding[], "job-finished-goods-mismatch": [] as RuleFinding[], "job-applied-mismatch": [] as RuleFinding[] };
  const rate = set.rate.data;
  const costs = jobCosts(
    set.jobs.map((j) => j.data),
    rate,
    book,
    settings,
  );
  const accounts = costs.accounts;
  const nameOf = (key: JobAccountKey) => book.chart.find((a) => a.id === accounts[key])?.name ?? accounts[key];
  const header = rate.sources.header;
  const implied = jobEntries(costs);

  const fixFor = (code: keyof typeof KINDS_FOR, date: string, account: string): Diagnostic["fixes"] => {
    // Applied overhead is a credit to the overhead account; a debit that day is actual overhead.
    if (postsOn(book, account, accounts, date, code === "job-applied-mismatch" ? "cr" : undefined)) return undefined;
    const entries = implied.filter((e) => e.date === date && KINDS_FOR[code].includes(e.kind)).map((e) => e.entry);
    if (!entries.length) return undefined;
    return [{ label: `Add the job entries for ${longDate(date)}`, apply: (b: Book) => appended(b, entries) }];
  };

  // Each check's checkpoints: the opening (before the first date), each date with a job line, and the last day.
  const first = costs.start ?? costs.dates[0];
  const points = (opening: Omit<Point, "date"> | undefined, at: (date: string) => Omit<Point, "date">): Point[] => [
    ...(opening ? [{ ...opening, date: undefined }] : []),
    ...costs.dates.map((date) => ({ ...at(date), date })),
  ];
  const opening = (account: string, stage: "workInProcess" | "finishedGoods"): Omit<Point, "date"> | undefined => {
    if (!first) return undefined;
    const totals = controlTotals(costs.sheets, addDays(first, -1));
    const jobs = stage === "workInProcess" ? totals.inProcess : totals.finished;
    return { inBook: controlBalance(book, account, accounts, first, true), jobs: totals[stage], numbers: jobs };
  };
  const openingTarget = (numbers: readonly string[], account: string): Diagnostic["target"] => {
    const sheets = costs.sheets.filter((s) => numbers.includes(s.number));
    const line = (sheets.length ? sheets : costs.sheets).flatMap((s) => s.inputs.lines.filter((l) => l.kind === "opening"))[0];
    return line ? { source: line.sources.line } : targetOn(costs, book, costs.dates[0] ?? "", account, header);
  };

  // Work in Process.
  {
    const account = accounts["work-in-process"];
    const found = locate(
      points(opening(account, "workInProcess"), (date) => {
        const totals = controlTotals(costs.sheets, date);
        return { inBook: controlBalance(book, account, accounts, date), jobs: totals.workInProcess, numbers: totals.inProcess };
      }),
    );
    if (found) {
      const name = nameOf("work-in-process");
      if (found.date === undefined) {
        const jobs = found.numbers.length ? `the jobs brought forward (${jobList(found.numbers)}) come to ${usd(found.jobs)}` : "no job brings any cost forward";
        out["job-wip-mismatch"].push({ message: `${name} in the book opens at ${usd(found.inBook)}, but ${jobs}`, target: openingTarget(found.numbers, account) });
      } else {
        const jobs = found.numbers.length ? `the jobs in process (${jobList(found.numbers)}) come to ${usd(found.jobs)}` : "no job is in process";
        const fixes = fixFor("job-wip-mismatch", found.date, account);
        out["job-wip-mismatch"].push({
          message: `${name} in the book is ${usd(found.inBook)} after ${longDate(found.date)}, but ${jobs}`,
          target: targetOn(costs, book, found.date, account, header),
          ...(fixes && { fixes }),
        });
      }
    }
  }

  // Finished Goods.
  {
    const account = accounts["finished-goods"];
    const found = locate(
      points(opening(account, "finishedGoods"), (date) => {
        const totals = controlTotals(costs.sheets, date);
        return { inBook: controlBalance(book, account, accounts, date), jobs: totals.finishedGoods, numbers: totals.finished };
      }),
    );
    if (found) {
      const name = nameOf("finished-goods");
      if (found.date === undefined) {
        const jobs = found.numbers.length ? `the finished jobs brought forward (${jobList(found.numbers)}) come to ${usd(found.jobs)}` : "no finished job is brought forward";
        out["job-finished-goods-mismatch"].push({ message: `${name} in the book opens at ${usd(found.inBook)}, but ${jobs}`, target: openingTarget(found.numbers, account) });
      } else {
        const jobs = found.numbers.length ? `the finished jobs not yet sold (${jobList(found.numbers)}) come to ${usd(found.jobs)}` : "no finished job is waiting to be sold";
        const fixes = fixFor("job-finished-goods-mismatch", found.date, account);
        out["job-finished-goods-mismatch"].push({
          message: `${name} in the book is ${usd(found.inBook)} after ${longDate(found.date)}, but ${jobs}`,
          target: targetOn(costs, book, found.date, account, header),
          ...(fixes && { fixes }),
        });
      }
    }
  }

  // Applied overhead, which both sides count from the period's start.
  {
    const account = accounts.overhead;
    const found = locate(
      points(undefined, (date) => ({
        inBook: bookApplied(book, accounts, date),
        jobs: controlTotals(costs.sheets, date).applied,
        numbers: costs.sheets.filter((s) => s.applied.some((a) => a.date <= date)).map((s) => s.number),
      })),
    );
    if (found?.date !== undefined) {
      const jobs = found.numbers.length ? `the jobs have applied ${usd(found.jobs)} (${jobList(found.numbers)})` : "the jobs have applied none";
      const fixes = fixFor("job-applied-mismatch", found.date, account);
      out["job-applied-mismatch"].push({
        message: `The book has applied ${usd(found.inBook)} of overhead by ${longDate(found.date)} (credits to ${nameOf("overhead")}), but ${jobs}`,
        target: targetOn(costs, book, found.date, account, header),
        ...(fixes && { fixes }),
      });
    }
  }

  // The overhead left at the end, unless the applied overhead itself doesn't reconcile (proposed decision 286).
  const s = jobSettings(settings);
  const left = balanceAt(book, accounts.overhead, costs.end);
  if (left !== 0 && !out["job-applied-mismatch"].length) {
    const under = left > 0;
    const entry = disposalEntry(costs, left);
    const label =
      s.disposal === "cogs"
        ? `Close ${usd(Math.abs(left))} of ${under ? "underapplied" : "overapplied"} overhead to cost of goods sold`
        : `Prorate ${usd(Math.abs(left))} of ${under ? "underapplied" : "overapplied"} overhead`;
    out["job-overhead-open"].push({
      message: `${nameOf("overhead")} has a ${under ? "debit" : "credit"} balance of ${usd(Math.abs(left))} at ${longDate(costs.end)}: ${under ? "underapplied" : "overapplied"} overhead that hasn't been disposed of`,
      target: { source: header },
      ...(entry && { fixes: [{ label, apply: (b: Book) => appended(b, [entry]) }] }),
    });
  }

  const amount = Math.abs(costs.underapplied);
  if (s.disposal === "cogs" && costs.applied > 0 && amount * 10_000 > s.materialShare * costs.applied) {
    const what = costs.underapplied > 0 ? "underapplied" : "overapplied";
    out["job-misapplied-share"].push({
      message: `Overhead is ${what} by ${usd(amount)}, ${formatPercentOf(fraction(amount, costs.applied))} of the ${usd(costs.applied)} applied. Prorating it among Work in Process, Finished Goods and Cost of Goods Sold may state inventory more fairly: set job.disposal prorate.`,
      target: { source: header },
    });
  }

  bySettings.set(settings, out);
  return out;
}

const rule = (code: Code, severity: Rule<ModelSubject>["severity"]): Rule<ModelSubject> => ({
  code,
  severity,
  check: (subject, { settings }) => reconcile(subject, settings)[code],
});

/** `job-no-rate`: jobs with no overhead-rate block to apply overhead at, or a second overhead-rate block. */
const noRate: Rule<ModelSubject> = {
  code: "job-no-rate",
  severity: "error",
  check({ model, models }) {
    const rates = models.filter(isOverheadRate);
    if (isJob(model) && !rates.length && models.find(isJob) === model) {
      return [
        {
          message: 'These jobs have no overhead rate to apply overhead at. Add an overhead-rate block, e.g. overhead-rate "Plant" 30 per labor-hour',
          target: { source: model.data.sources.header },
        },
      ];
    }
    if (isOverheadRate(model) && rates.length > 1 && rates[0] !== model) {
      return [
        {
          message: "A file has one plant-wide overhead rate, so this second overhead-rate block isn't used. The jobs use the first.",
          target: { source: model.data.sources.header },
        },
      ];
    }
    return [];
  },
};

/**
 * `job-no-hours`: a labor line without hours under a rate per labor hour
 * applies no overhead, as section 7 has it, which is rarely what was meant
 * (proposed decision 333). A hint on the line.
 */
const noHours: Rule<ModelSubject> = {
  code: "job-no-hours",
  severity: "hint",
  check({ model, models }) {
    if (!isJob(model)) return [];
    const rate = models.find(isOverheadRate)?.data;
    if (!rate?.complete || rate.base !== "labor-hours") return [];
    return model.data.lines
      .filter((l) => l.kind === "labor" && l.hours === undefined)
      .map((l) => ({
        message: `This labor line has no hours, so it applies no overhead at ${formatRate(rate)}. Write its hours after the amount, e.g. labor 6,000 hours 240.`,
        target: { source: l.sources.line },
      }));
  },
};

export const jobRules: readonly Rule<ModelSubject>[] = [
  noRate,
  noHours,
  rule("job-wip-mismatch", "warning"),
  rule("job-finished-goods-mismatch", "warning"),
  rule("job-applied-mismatch", "warning"),
  rule("job-overhead-open", "hint"),
  rule("job-misapplied-share", "hint"),
];
