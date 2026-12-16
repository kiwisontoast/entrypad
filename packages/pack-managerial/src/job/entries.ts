/**
 * The journal entries the job cost sheets imply (section 7, "Implied
 * entries"): for each date, one summary entry per kind, as companies post
 * them, then the disposal of under- or overapplied overhead on the last
 * day. Several jobs with the same kind on one date share one entry whose
 * amount is their sum.
 *
 * A view: these are what the book should record. The reconciliation's fixes
 * add the ones a date is missing.
 */
import type { Entry, Line } from "@entrypad/core";
import { disposeOf } from "./costs.js";
import type { JobCosts } from "./costs.js";
import { formatRate } from "./rate.js";
import type { JobAccountKey } from "./rate.js";

/** The kinds of implied entry, in the order they are listed on a date. */
export const jobEntryKinds = ["materials", "labor", "overhead", "finished", "sold", "sale", "disposal"] as const;
export type JobEntryKind = (typeof jobEntryKinds)[number];

/** One implied entry, with the jobs it covers. */
export interface JobEntry {
  kind: JobEntryKind;
  date: string;
  jobs: string[];
  entry: Entry;
}

/** Job numbers as a list a sentence can hold: "J-301", "J-301 and J-302", "J-301, J-302 and J-303". */
export function jobList(numbers: readonly string[]): string {
  if (numbers.length <= 1) return numbers[0] ?? "";
  return `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
}

/**
 * Every implied entry, in date order. Entry ids are `job-<date>-<kind>`; an
 * entry added to a book takes a fresh id if the book already uses that one.
 */
export function jobEntries(costs: JobCosts): JobEntry[] {
  const { accounts, sheets } = costs;
  const out: JobEntry[] = [];
  const pair = (debit: JobAccountKey, credit: JobAccountKey, amount: number): Line[] => [
    { account: accounts[debit], side: "dr", amount },
    { account: accounts[credit], side: "cr", amount },
  ];
  const add = (kind: JobEntryKind, date: string, jobs: string[], memo: string, lines: Line[], tags?: Entry["tags"]) => {
    out.push({ kind, date, jobs, entry: { id: `job-${date}-${kind}`, date, memo, lines, ...(tags && { tags }) } });
  };

  for (const date of costs.dates) {
    const sums: Record<"materials" | "labor" | "overhead" | "finished" | "sold" | "sale", { amount: number; jobs: string[] }> = {
      materials: { amount: 0, jobs: [] },
      labor: { amount: 0, jobs: [] },
      overhead: { amount: 0, jobs: [] },
      finished: { amount: 0, jobs: [] },
      sold: { amount: 0, jobs: [] },
      sale: { amount: 0, jobs: [] },
    };
    const note = (kind: keyof typeof sums, job: string, amount: number) => {
      if (!amount) return;
      sums[kind].amount += amount;
      if (!sums[kind].jobs.includes(job)) sums[kind].jobs.push(job);
    };
    for (const sheet of sheets) {
      sheet.inputs.lines.forEach((line, index) => {
        if (line.date !== date) return;
        if (line.kind === "materials") note("materials", sheet.number, line.amount!);
        if (line.kind === "labor") note("labor", sheet.number, line.amount!);
        const applied = sheet.applied.find((a) => a.line === index);
        if (applied) note("overhead", sheet.number, applied.amount);
      });
      if (sheet.finished === date || sheet.sold === date) {
        // The job's whole cost moves on: everything on its sheet up to that date.
        const cost =
          sheet.opening.materials +
          sheet.opening.labor +
          sheet.opening.overhead +
          sheet.inputs.lines.filter((l) => l.date <= date && (l.kind === "materials" || l.kind === "labor")).reduce((t, l) => t + l.amount!, 0) +
          sheet.applied.filter((a) => a.date <= date).reduce((t, a) => t + a.amount, 0);
        if (sheet.finished === date) note("finished", sheet.number, cost);
        if (sheet.sold === date) {
          note("sold", sheet.number, cost);
          if (sheet.price) note("sale", sheet.number, sheet.price);
        }
      }
    }
    const { materials, labor, overhead, finished, sold, sale } = sums;
    if (materials.amount) add("materials", date, materials.jobs, `Materials requisitioned for ${jobList(materials.jobs)}`, pair("work-in-process", "raw-materials", materials.amount));
    if (labor.amount) add("labor", date, labor.jobs, `Direct labor on ${jobList(labor.jobs)}`, pair("work-in-process", "wages", labor.amount));
    if (overhead.amount) {
      add("overhead", date, overhead.jobs, `Overhead applied to ${jobList(overhead.jobs)} at ${formatRate(costs.rate)}`, pair("work-in-process", "overhead", overhead.amount));
    }
    if (finished.amount) add("finished", date, finished.jobs, `${jobList(finished.jobs)} finished`, pair("finished-goods", "work-in-process", finished.amount));
    if (sold.amount) add("sold", date, sold.jobs, `Cost of ${jobList(sold.jobs)} sold`, pair("cost-of-goods-sold", "finished-goods", sold.amount));
    if (sale.amount) add("sale", date, sale.jobs, `${jobList(sale.jobs)} sold on account`, pair("receivables", "sales", sale.amount));
  }

  const entry = disposalEntry(costs, costs.disposal.amount);
  if (entry) out.push({ kind: "disposal", date: costs.end, jobs: [], entry });
  return out;
}

/**
 * The entry that disposes of an amount left in the overhead account
 * (positive for a debit balance, which is underapplied overhead), dated the
 * last day and tagged `[adjusting]`, per `job.disposal`: one line to cost of
 * goods sold, or up to three when prorated. Undefined for nothing to dispose of.
 */
export function disposalEntry(costs: JobCosts, amount: number): Entry | undefined {
  if (!amount) return undefined;
  const { accounts } = costs;
  const d = amount === costs.disposal.amount ? costs.disposal : { ...costs.disposal, ...reshare(costs, amount) };
  const under = amount > 0;
  const shares: [JobAccountKey, number][] = [
    ["work-in-process", d.shares.workInProcess],
    ["finished-goods", d.shares.finishedGoods],
    ["cost-of-goods-sold", d.shares.costOfGoodsSold],
  ];
  const lines: Line[] = shares.filter(([, cents]) => cents !== 0).map(([key, cents]) => ({ account: accounts[key], side: cents > 0 ? "dr" : "cr", amount: Math.abs(cents) }));
  lines.push({ account: accounts.overhead, side: under ? "cr" : "dr", amount: Math.abs(amount) });
  // Debits first, as entries are written.
  lines.sort((a, b) => (a.side === b.side ? 0 : a.side === "dr" ? -1 : 1));
  const what = under ? "Underapplied" : "Overapplied";
  const memo = d.method === "cogs" ? `${what} overhead closed to cost of goods sold` : `${what} overhead prorated`;
  return { id: `job-${costs.end}-disposal`, date: costs.end, memo, lines, tags: ["adjusting"] };
}


/** The disposal of a different amount, with the same method and basis. */
function reshare(costs: JobCosts, amount: number) {
  const d = disposeOf(amount, costs.sheets, costs.end, costs.disposal.method, costs.disposal.basis ?? "applied-overhead");
  return { amount, shares: d.shares };
}
