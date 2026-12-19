import { readFileSync } from "node:fs";
import { applyChanges, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { ParseResult } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { fraction } from "../exact.js";
import { managerialPack } from "../index.js";
import { jobChanges, moveJob, nudgeRate, statusDate, writeJobDate } from "./edit.js";
import type { JobInputs } from "./read.js";
import { jobSettings } from "./settings.js";
import { jobSetOf } from "./show.js";
import type { JobSet } from "./show.js";

registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

const cedar = readFileSync(new URL("../../../../examples/cedar-and-pine-cabinetry.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const steps = jobSettings(resolveSettings().settings);

/** The text after a job set is edited and written back, from a second reading of the text as an editor would. */
function edited(text: string, edit: (set: JobSet, r: ParseResult) => JobSet): string {
  const r = parse(text);
  const next = edit(jobSetOf(r.models), r);
  const again = parse(text);
  return applyChanges(text, jobChanges(text, jobSetOf(again.models), next, again.book, again.resolved));
}
const withJob = (set: JobSet, index: number, data: JobInputs): JobSet => ({ ...set, jobs: set.jobs.map((j, i) => (i === index ? { ...j, data } : j)) });

describe("moving a job a stage", () => {
  it("adds a finished line below the job's last line, dated the book's latest entry, laid out like the others", () => {
    const text = edited(cedar, (set, r) => withJob(set, 2, moveJob(set.jobs[2]!.data, "finished", statusDate(r.book, set.jobs[2]!.data)!)!));
    expect(text).toBe(cedar.replace("  Mar 27  labor 1,500 hours 60\n", "  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n"));
    expect(parse(text).diagnostics).toEqual([]);
  });

  it("adds a sold line below the finished one, and moving back removes the line and its break", () => {
    const sold = edited(cedar, (set, r) => withJob(set, 1, moveJob(set.jobs[1]!.data, "sold", statusDate(r.book, set.jobs[1]!.data)!)!));
    expect(sold).toBe(cedar.replace("  Mar 28  finished\n", "  Mar 28  finished\n  Mar 31  sold\n"));
    const back = edited(sold, (set) => withJob(set, 1, moveJob(set.jobs[1]!.data, "finished", "2027-03-31")!));
    expect(back).toBe(cedar);
    const start = edited(cedar, (set) => withJob(set, 0, moveJob(set.jobs[0]!.data, "in-process", "2027-03-31")!));
    expect(start).toBe(cedar.replace("  Mar 20  finished\n  Mar 25  sold for 40,000\n", ""));
  });

  it("adds both lines when a job in process is moved straight to sold", () => {
    const text = edited(cedar, (set) => withJob(set, 2, moveJob(set.jobs[2]!.data, "sold", "2027-03-31")!));
    expect(text).toBe(cedar.replace("  Mar 27  labor 1,500 hours 60\n", "  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n  Mar 31  sold\n"));
  });

  it("keeps the file's line breaks, and adds a line to the file's last line", () => {
    const crlf = cedar.replace(/\n/g, "\r\n");
    const text = edited(crlf, (set) => withJob(set, 2, moveJob(set.jobs[2]!.data, "finished", "2027-03-31")!));
    expect(text).toBe(crlf.replace("  Mar 27  labor 1,500 hours 60\r\n", "  Mar 27  labor 1,500 hours 60\r\n  Mar 31  finished\r\n"));
    const short = 'book "Shop" period 2027-03-01..2027-03-31\n\noverhead-rate "P" 30 per labor-hour\n\njob "A"\n  Mar 2  materials 100\n  Mar 3  finished';
    const removed = edited(short, (set) => withJob(set, 0, moveJob(set.jobs[0]!.data, "in-process", "2027-03-31")!));
    expect(removed).toBe(short.replace("\n  Mar 3  finished", ""));
  });

  it("changes a status line's date in place", () => {
    const text = edited(cedar, (set) => {
      const job = set.jobs[1]!.data;
      return withJob(set, 1, { ...job, lines: job.lines.map((l) => (l.kind === "finished" ? { ...l, date: "2027-03-30" } : l)) });
    });
    expect(text).toBe(cedar.replace("  Mar 28  finished", "  Mar 30  finished"));
  });

  it("does nothing for a job already at the stage", () => {
    expect(moveJob(parse(cedar).models.length ? jobSetOf(parse(cedar).models).jobs[0]!.data : ({} as JobInputs), "sold", "2027-03-31")).toBeUndefined();
  });
});

describe("the date a moved job takes", () => {
  const book = parse(cedar).book;
  const job = (last: string): JobInputs => ({ number: "A", lines: [{ kind: "materials", date: last, amount: 100, sources: { line: { from: 0, to: 0 }, date: { from: 0, to: 0 } } }], complete: true, sources: { header: { from: 0, to: 0 } } });

  it("is the book's latest entry date, never before the job's own last line", () => {
    expect(statusDate(book, job("2027-03-05"))).toBe("2027-03-31");
    const early = parse(cedar.slice(0, cedar.indexOf("Mar 13 Direct labor")) + cedar.slice(cedar.indexOf("overhead-rate"))).book;
    expect(statusDate(early, job("2027-03-05"))).toBe("2027-03-10");
    expect(statusDate(early, job("2027-03-20"))).toBe("2027-03-20");
  });

  it("is the period's last day in a book with no entries", () => {
    expect(statusDate(parse('book "Shop" period 2027-03-01..2027-03-31').book, job("2027-03-05"))).toBe("2027-03-31");
  });

  it("is written without its year when the period gives it", () => {
    const settings = resolveSettings().settings;
    expect(writeJobDate("2027-03-31", book.period, settings)).toBe("Mar 31");
    expect(writeJobDate("2027-03-31", undefined, settings)).toBe("Mar 31, 2027");
    // Over two years, March 31 is in the period twice, so the line above would decide: the year is written.
    expect(writeJobDate("2027-03-31", { start: "2026-01-01", end: "2027-12-31" }, settings)).toBe("Mar 31, 2027");
    expect(writeJobDate("2027-03-31", { start: "2026-07-01", end: "2027-06-30" }, settings)).toBe("Mar 31");
  });
});

describe("changing the rate", () => {
  const rateOf = (header: string) => jobSetOf(parse(`book "Shop" period 2027-03-01..2027-03-31\n\n${header}`).models).rate!.data;

  it("moves a rate per hour by the rate step, and never below zero", () => {
    const rate = rateOf('overhead-rate "P" 30 per labor-hour');
    expect(nudgeRate(rate, 1, steps)!.rate).toEqual(fraction(3025));
    expect(nudgeRate(rate, -10, steps)!.rate).toEqual(fraction(2750));
    expect(nudgeRate(rate, -1_000, steps)!.rate).toEqual(fraction(0));
    expect(nudgeRate({ ...rate, rate: fraction(0) }, -1, steps)).toBeUndefined();
  });

  it("moves a share of labor cost by the percent step", () => {
    const next = nudgeRate(rateOf('overhead-rate "S" 150% of labor-cost'), 1, steps)!;
    expect(next.written).toEqual({ form: "percent", bp: 15_500 });
    expect(next.rate).toEqual(fraction(31, 20));
  });

  it("moves estimated overhead by the step times the estimated base, keeping the base", () => {
    const next = nudgeRate(rateOf('overhead-rate "P" estimated 480,000 over 16,000 labor-hours'), 1, steps)!;
    expect(next.written).toEqual({ form: "estimated", overhead: 48_400_000, base: fraction(16_000) });
    expect(next.rate).toEqual(fraction(3025));
    // A repeating rate keeps repeating: 250,000 over 7,500 hours plus 7,500 quarters.
    const machine = nudgeRate(rateOf('overhead-rate "M" estimated 250,000 over 7,500 machine-hours'), 1, steps)!;
    expect(machine.written).toMatchObject({ overhead: 25_187_500 });
    expect(machine.rate).toEqual(fraction(25_187_500, 7_500));
  });

  it("writes only the rate's value back, in the form it was written", () => {
    const text = edited(cedar, (set) => ({ ...set, rate: { ...set.rate!, data: nudgeRate(set.rate!.data, 2, steps)! } }));
    expect(text).toBe(cedar.replace("estimated 480,000 over", "estimated 488,000 over"));
    const dollar = 'book "Shop" period 2027-03-01..2027-03-31\n\noverhead-rate "P" $33.3333 per machine-hour\n';
    expect(edited(dollar, (set) => ({ ...set, rate: { ...set.rate!, data: nudgeRate(set.rate!.data, 1, steps)! } }))).toBe(dollar.replace("$33.3333", "$33.5833"));
    const percent = 'book "Shop" period 2027-03-01..2027-03-31\n\noverhead-rate "S" 150% of labor-cost\n';
    expect(edited(percent, (set) => ({ ...set, rate: { ...set.rate!, data: nudgeRate(set.rate!.data, -3, steps)! } }))).toBe(percent.replace("150%", "135%"));
  });
});
