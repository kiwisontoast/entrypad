import { parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { fraction } from "../exact.js";
import { managerialPack } from "../index.js";
import { appliedOn, controlTotals, disposeOf, jobAt, jobCosts, jobSheet } from "./costs.js";
import { disposalEntry, jobEntries, jobList } from "./entries.js";
import { formatHourlyRate, formatRate, rateValueText } from "./rate.js";
import type { OverheadRateInputs } from "./rate.js";
import type { JobInputs } from "./read.js";
import { jobSettings } from "./settings.js";
import { isComplete, jobSetOf } from "./show.js";

registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

const BOOK = 'book "Test Shop" period 2027-03-01..2027-03-31';
const read = (...lines: string[]) => parse([BOOK, "", ...lines].join("\n"));
const rateOf = (r: ParseResult) => r.models.find((m) => m.kind === "overhead-rate") as Model<OverheadRateInputs> | undefined;
const jobsOf = (r: ParseResult) => r.models.filter((m): m is Model<JobInputs> => m.kind === "job");
const codes = (r: ParseResult) => r.diagnostics.map((d) => d.code);
const messages = (r: ParseResult) => r.diagnostics.map((d) => d.message);
/** The text a finding underlines. */
const under = (r: ParseResult, text: string, i = 0) => {
  const s = r.diagnostics[i]!.target.source!;
  return text.slice(s.from, s.to);
};

describe("the overhead-rate block", () => {
  it("reads a rate per labor hour or machine hour, exactly, with or without a dollar sign", () => {
    const a = rateOf(read('overhead-rate "Plant" 30 per labor-hour'))!;
    expect(a.name).toBe("Plant");
    expect(a.data).toMatchObject({ base: "labor-hours", rate: fraction(3000), written: { form: "per-hour" }, complete: true });
    const b = rateOf(read('overhead-rate "Shop" $33.3333 per machine-hour'))!;
    expect(b.data).toMatchObject({ base: "machine-hours", rate: fraction(333_333, 100) });
    expect(formatRate(b.data)).toBe("$33.33 per machine hour");
  });

  it("reads a share of labor cost", () => {
    const r = read('overhead-rate "Signs" 150% of labor-cost');
    expect(r.diagnostics).toEqual([]);
    expect(rateOf(r)!.data).toMatchObject({ base: "labor-cost", rate: fraction(3, 2), written: { form: "percent", bp: 15_000 } });
    expect(formatRate(rateOf(r)!.data)).toBe("150% of labor cost");
  });

  it("reads estimated overhead over estimated hours or labor cost, keeping the exact fraction", () => {
    const r = read('overhead-rate "Plant, 2027" estimated 250,000 over 7,500 machine-hours');
    expect(r.diagnostics).toEqual([]);
    expect(rateOf(r)!.data).toMatchObject({ base: "machine-hours", rate: fraction(10_000, 3), written: { form: "estimated", overhead: 25_000_000, base: fraction(7_500) } });
    const l = rateOf(read('overhead-rate "Signs" estimated 270,000 over 180,000 labor-cost'))!;
    expect(l.data).toMatchObject({ base: "labor-cost", rate: fraction(3, 2) });
    const h = rateOf(read('overhead-rate "Half hours" estimated 1,000 over 862.5 labor-hours'))!;
    expect(h.data.rate).toEqual(fraction(100_000 * 10, 8_625));
  });

  it("finds the value a change of rate rewrites, and writes it back in the same form", () => {
    const text = [BOOK, "", 'overhead-rate "Plant" estimated 480,000 over 16,000 labor-hours'].join("\n");
    const rate = rateOf(parse(text))!.data;
    expect(text.slice(rate.sources.value!.from, rate.sources.value!.to)).toBe("480,000");
    expect(rateValueText(rate)).toBe("480,000");
    expect(rateValueText({ ...rate, written: { form: "percent", bp: 15_500 } })).toBe("155%");
    expect(rateValueText({ ...rate, written: { form: "per-hour" }, rate: fraction(3025) })).toBe("30.25");
    expect(formatHourlyRate(fraction(333_333, 100))).toBe("33.3333");
    expect(formatHourlyRate(fraction(33_355, 10))).toBe("33.355");
  });

  it("names other accounts for the job entries, quoted or not, and flags a name the chart lacks", () => {
    const r = read('overhead-rate "Plant" 30 per labor-hour', '  overhead "Factory Overhead"', "  wages Salaries Payable", '  sales "Contract Revenue"');
    expect(codes(r)).toEqual(["unknown-account"]);
    expect(rateOf(r)!.data.accounts).toMatchObject({ overhead: "manufacturing-overhead", wages: "wages-payable", sales: "Contract Revenue", "raw-materials": "raw-materials" });
    expect(rateOf(r)!.data.complete).toBe(true);
  });

  it("flags a header it can't read with how to write it, and marks the block incomplete", () => {
    for (const header of [
      'overhead-rate "Plant" 30 per hour',
      'overhead-rate "Plant" 30 labor-hours',
      'overhead-rate "Plant" estimated 480,000 labor-hours',
      'overhead-rate "Plant" 150% of labor',
    ]) {
      const r = read(header);
      expect(codes(r), header).toEqual(["unreadable-line"]);
      expect(messages(r)[0]).toContain('Write it as: overhead-rate "Plant" 30 per labor-hour');
      expect(rateOf(r)!.data.complete).toBe(false);
    }
  });

  it("flags amounts it can't use with invalid-amount, on the amount itself", () => {
    const cases: [string, string, string][] = [
      ['overhead-rate "Plant" 30.12345 per labor-hour', "30.12345", "more than 4 decimal places"],
      ['overhead-rate "Plant" 150 of labor-cost', "150", "needs a % sign"],
      ['overhead-rate "Plant" -5% of labor-cost', "-5%", "can't be negative"],
      ['overhead-rate "Plant" estimated 480,000 over 0 labor-hours', "0", "are zero"],
      ['overhead-rate "Plant" estimated -480,000 over 16,000 labor-hours', "-480,000", "can't be negative"],
      ['overhead-rate "Plant" estimated 270,000 over 0 labor-cost', "0", "is zero"],
    ];
    for (const [header, token, problem] of cases) {
      const text = [BOOK, "", header].join("\n");
      const r = parse(text);
      expect(codes(r), header).toEqual(["invalid-amount"]);
      expect(under(r, text)).toBe(token);
      expect(messages(r)[0]).toContain(problem);
    }
  });

  it("flags an account line it doesn't know, or one given twice", () => {
    const r = read('overhead-rate "Plant" 30 per labor-hour', '  overhead "Factory Overhead"', '  overhead "Factory Overhead"', '  supplies "Supplies"');
    expect(codes(r)).toEqual(["unreadable-line", "unreadable-line"]);
    expect(messages(r)[0]).toContain("names the overhead account more than once");
    expect(messages(r)[1]).toContain("The lines are raw-materials, work-in-process, finished-goods, overhead, cost-of-goods-sold, wages, receivables, sales");
  });

  it("starts only before a quoted name, so a first-column posting stays a posting", () => {
    const r = read("Mar 3  Adjust overhead", "Overhead-Rate Adjustment 50", "    Cash 50");
    expect(rateOf(r)).toBeUndefined();
    expect(r.book.entries[0]!.lines.map((l) => l.account)).toEqual(["Overhead-Rate Adjustment", "cash"]);
  });

  it("is still read, and flagged, when the quotes are left out but one of its words follows", () => {
    const r = read("overhead-rate Plant estimated 480,000 over 16,000 labor-hours");
    expect(codes(r)).toEqual(["unreadable-line"]);
    expect(messages(r)[0]).toContain("Write it as");
  });
});

describe("the job block", () => {
  it("reads every kind of line, with dates in any of the entry date shapes", () => {
    const r = read(
      'overhead-rate "Plant" 30 per labor-hour',
      "",
      'job "J-1" "Kitchen"',
      "  Mar 1   opening materials 1,500 labor 1,000 overhead 1,500",
      "  3/2     materials 8,000",
      "  2027-03-03  labor 6,000.50 hours 240.25",
      "  Mar 4, 2027  machine-hours 12.5",
      "  Mar 20  finished",
      "  Mar 25  sold for 40,000",
    );
    expect(r.diagnostics).toEqual([]);
    const [job] = jobsOf(r);
    expect(job!.name).toBe("J-1");
    expect(job!.data).toMatchObject({ number: "J-1", description: "Kitchen", complete: true });
    expect(job!.data.lines.map((l) => [l.kind, l.date, l.amount, l.hours])).toEqual([
      ["opening", "2027-03-01", undefined, undefined],
      ["materials", "2027-03-02", 800_000, undefined],
      ["labor", "2027-03-03", 600_050, fraction(96_100, 400)],
      ["machine-hours", "2027-03-04", undefined, fraction(25, 2)],
      ["finished", "2027-03-20", undefined, undefined],
      ["sold", "2027-03-25", 4_000_000, undefined],
    ]);
    expect(job!.data.lines[0]!.opening).toEqual({ materials: 150_000, labor: 100_000, overhead: 150_000 });
  });

  it("reads a date day first when the file says so", () => {
    const r = parse([BOOK, "set parsing.dateOrder day-first", "", 'job "J-1"', "  2/3  materials 100"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    expect(jobsOf(r)[0]!.data.lines[0]!.date).toBe("2027-03-02");
  });

  it("takes the year from the line above when the book has no period", () => {
    const r = parse(['book "No period"', "", 'job "J-1"', "  2026-12-29  materials 100", "  Dec 30  labor 200", "  Dec 31  finished"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    expect(jobsOf(r)[0]!.data.lines.map((l) => l.date)).toEqual(["2026-12-29", "2026-12-30", "2026-12-31"]);
  });

  it("rolls a date without a year into the next year below a line late in the year, as an entry's date does", () => {
    const r = parse(['book "No period"', "", 'job "J-1"', "  2026-12-29  materials 100", "  Jan 3  labor 200", "  1/5/27  finished"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    expect(jobsOf(r)[0]!.data.lines.map((l) => l.date)).toEqual(["2026-12-29", "2027-01-03", "2027-01-05"]);
  });

  it("flags lines out of order, costs after finished, a sale before it is finished, and repeats", () => {
    const cases: [string[], string][] = [
      [["  Mar 5  materials 100", "  Mar 4  materials 100"], "List a job's lines in date order"],
      [["  Mar 5  materials 100", "  Mar 6  finished", "  Mar 7  labor 100"], "already finished, so no cost can be added"],
      [["  Mar 5  materials 100", "  Mar 7  sold"], "A job is sold once it is finished"],
      [["  Mar 5  materials 100", "  Mar 6  finished", "  Mar 7  finished"], "This job is already finished"],
      [["  Mar 5  materials 100", "  Mar 6  finished", "  Mar 7  sold", "  Mar 8  sold"], "This job is already sold"],
      [["  Mar 5  materials 100", "  Mar 6  opening materials 100"], "An opening line can only be a job's first line"],
      [["  Mar 2  opening materials 100"], "dated at or before the book's start, March 1, 2027"],
      [["  Feb 27, 2027  materials 100"], "before the book's period, which starts March 1, 2027"],
      [["  Apr 2, 2027  materials 100"], "after the book's period, which ends March 31, 2027"],
      [["  Feb 27, 2027  finished"], "A job finished before the period, which starts March 1, 2027, brings its cost forward on an opening line above"],
      [["  Feb 20, 2027  opening materials 100", "  Feb 27, 2027  finished", "  Feb 28, 2027  sold"], "before the book's period, which starts March 1, 2027"],
    ];
    for (const [lines, problem] of cases) {
      const r = read('job "J-1"', ...lines);
      expect(codes(r), problem).toEqual(["unreadable-line"]);
      expect(messages(r)[0]).toContain(problem);
      expect(jobsOf(r)[0]!.data.complete).toBe(false);
    }
  });

  it("reads a job finished in an earlier period: an opening line, then finished before the period starts", () => {
    const r = read('job "J-1"', "  Feb 28, 2027  opening materials 1,500 labor 1,000 overhead 1,500", "  Feb 28, 2027  finished", "  Mar 10  sold for 9,000");
    expect(r.diagnostics).toEqual([]);
    expect(jobsOf(r)[0]!.data.lines.map((l) => [l.kind, l.date])).toEqual([
      ["opening", "2027-02-28"],
      ["finished", "2027-02-28"],
      ["sold", "2027-03-10"],
    ]);
  });

  it("flags a line it can't read with the shapes a line can take", () => {
    for (const line of ["  materials 100", "  Mar 5  material 100", "  Mar 5  labor 100 hrs 4", "  Mar 5  sold to Acme", "  Mar 5  finished today", "  Mar 5  opening materials 1 materials 2"]) {
      const r = read('job "J-1"', line);
      expect(codes(r), line).toEqual(["unreadable-line"]);
      expect(messages(r)[0]).toContain("Start each line of a job with its date");
    }
  });

  it("flags an amount or hours it can't use on the figure itself", () => {
    const cases: [string, string, string, string][] = [
      ["  Mar 5  materials 0", "0", "invalid-amount", "is zero"],
      ["  Mar 5  materials -100", "-100", "invalid-amount", "can't be negative"],
      ["  Mar 5  labor 100 hours 0", "0", "invalid-amount", "are zero"],
      ["  Mar 5  labor 100 hours 1.23456", "1.23456", "invalid-amount", "more than 4 decimal places"],
      ["  Mar 5  machine-hours 1k", "1k", "invalid-amount", "can't use k"],
      ["  Feb 30  materials 100", "Feb 30", "invalid-date", "isn't a real date"],
    ];
    for (const [line, token, code, problem] of cases) {
      const text = [BOOK, "", 'job "J-1"', line].join("\n");
      const r = parse(text);
      expect(codes(r), line).toEqual([code]);
      expect(under(r, text)).toBe(token);
      expect(messages(r)[0]).toContain(problem);
    }
  });

  it("flags a header with something other than a quoted description after the number", () => {
    const r = read('job "J-1" Kitchen', "  Mar 5  materials 100");
    expect(codes(r)).toEqual(["unreadable-line"]);
    expect(messages(r)[0]).toContain('Write the job line as: job "J-301"');
  });

  it("starts only before a quoted number, so a first-column posting such as Job Supplies 400 stays a posting", () => {
    const r = read("Mar 3  Buy supplies for the shop", "Job Supplies 400", "    Cash 400");
    expect(jobsOf(r)).toEqual([]);
    expect(r.book.entries[0]!.lines.map((l) => l.account)).toEqual(["Job Supplies", "cash"]);
  });
});

describe("job cost arithmetic", () => {
  const rate = (r: string) => rateOf(read(r))!.data;
  const line = (kind: "labor" | "machine-hours", amount: number | undefined, hours?: [number, number]) =>
    ({ kind, date: "2027-03-05", ...(amount !== undefined && { amount }), ...(hours && { hours: fraction(hours[0], hours[1]) }), sources: { line: { from: 0, to: 0 }, date: { from: 0, to: 0 } } }) as const;

  it("applies overhead on each line carrying the base, rounded half up to the cent there", () => {
    const perHour = rate('overhead-rate "P" estimated 250,000 over 7,500 labor-hours');
    // 47 hours at 33.333... is 1,566.666..., which rounds up; 28 hours is 933.333..., which rounds down.
    expect(appliedOn(line("labor", 100, [47, 1]), perHour)).toBe(156_667);
    expect(appliedOn(line("labor", 100, [28, 1]), perHour)).toBe(93_333);
    // Exactly half a cent rounds up: 0.15 hours at 33.333... is 5.0000, 0.015 at 30.00 is 0.45, 0.0005 at 10 is 0.005.
    expect(appliedOn(line("labor", 100, [5, 10_000]), rate('overhead-rate "P" 10 per labor-hour'))).toBe(1);
    // No hours on a labor line: nothing is applied there.
    expect(appliedOn(line("labor", 100), perHour)).toBeUndefined();
    expect(appliedOn(line("machine-hours", undefined, [3, 1]), perHour)).toBeUndefined();
    const machine = rate('overhead-rate "P" 12.5 per machine-hour');
    expect(appliedOn(line("machine-hours", undefined, [3, 1]), machine)).toBe(3_750);
    expect(appliedOn(line("labor", 100, [3, 1]), machine)).toBeUndefined();
    const labor = rate('overhead-rate "P" 133.33% of labor-cost');
    // 1,000.01 of labor at 133.33% is 1,333.313333, which rounds to 1,333.31.
    expect(appliedOn(line("labor", 100_001), labor)).toBe(133_331);
  });

  const shop = read(
    'overhead-rate "Plant" 30 per labor-hour',
    "",
    'job "A"',
    "  Mar 2  materials 1,000",
    "  Mar 4  labor 500 hours 20",
    "  Mar 6  finished",
    "  Mar 9  sold for 3,000",
    "",
    'job "B"',
    "  Mar 5  materials 700",
    "  Mar 8  labor 300 hours 10",
    "  Mar 10  finished",
    "",
    'job "C"',
    "  Mar 8  materials 200",
  );
  const set = jobSetOf(shop.models);

  it("knows each job's cost and status on any date, and the control totals", () => {
    expect(isComplete(set)).toBe(true);
    const sheets = set.jobs.map((j) => jobSheet(j.data, set.rate!.data));
    expect(jobAt(sheets[0]!, "2027-03-05")).toEqual({ status: "in-process", materials: 100_000, labor: 50_000, overhead: 60_000, cost: 210_000, applied: 60_000 });
    expect(jobAt(sheets[0]!, "2027-03-06").status).toBe("finished");
    expect(jobAt(sheets[0]!, "2027-03-09").status).toBe("sold");
    expect(controlTotals(sheets, "2027-03-01")).toMatchObject({ workInProcess: 0, finishedGoods: 0, costOfGoodsSold: 0, inProcess: [] });
    expect(controlTotals(sheets, "2027-03-08")).toMatchObject({
      workInProcess: 70_000 + 30_000 + 30_000 + 20_000,
      finishedGoods: 210_000,
      costOfGoodsSold: 0,
      applied: 90_000,
      materials: 190_000,
      inProcess: ["B", "C"],
      finished: ["A"],
    });
    expect(controlTotals(sheets, "2027-03-31")).toMatchObject({ workInProcess: 20_000, finishedGoods: 130_000, costOfGoodsSold: 210_000, sold: ["A"] });
  });

  it("checks the book on each date with a job line and on its last day", () => {
    const c = jobCosts(
      set.jobs.map((j) => j.data),
      set.rate!.data,
      shop.book,
    );
    expect(c.dates).toEqual(["2027-03-02", "2027-03-04", "2027-03-05", "2027-03-06", "2027-03-08", "2027-03-09", "2027-03-10", "2027-03-31"]);
    expect(c.end).toBe("2027-03-31");
    // The book has no entries, so no actual overhead: everything applied is overapplied.
    expect(c.actual).toBe(0);
    expect(c.underapplied).toBe(-90_000);
  });

  it("disposes of overhead to cost of goods sold, or prorates it, footed to the amount", () => {
    const sheets = set.jobs.map((j) => jobSheet(j.data, set.rate!.data));
    expect(disposeOf(1_000, sheets, "2027-03-31", "cogs", "applied-overhead").shares).toEqual({ workInProcess: 0, finishedGoods: 0, costOfGoodsSold: 1_000 });
    // Applied: C none, B 300, A 600 of 900.
    const applied = disposeOf(1_000, sheets, "2027-03-31", "prorate", "applied-overhead");
    expect(applied.weights).toEqual({ workInProcess: 0, finishedGoods: 30_000, costOfGoodsSold: 60_000 });
    expect(applied.shares).toEqual({ workInProcess: 0, finishedGoods: 333, costOfGoodsSold: 667 });
    // Overapplied, the shares are credits.
    expect(disposeOf(-1_000, sheets, "2027-03-31", "prorate", "applied-overhead").shares).toEqual({ workInProcess: 0, finishedGoods: -333, costOfGoodsSold: -667 });
    const balances = disposeOf(1, sheets, "2027-03-31", "prorate", "ending-balances");
    expect(balances.weights).toEqual({ workInProcess: 20_000, finishedGoods: 130_000, costOfGoodsSold: 210_000 });
    expect(balances.shares.workInProcess + balances.shares.finishedGoods + balances.shares.costOfGoodsSold).toBe(1);
    // Nothing applied yet: all of it to cost of goods sold.
    expect(disposeOf(500, sheets, "2027-03-03", "prorate", "applied-overhead").shares).toEqual({ workInProcess: 0, finishedGoods: 0, costOfGoodsSold: 500 });
  });

  it("writes summary entries per date and kind, and the disposal with debits first", () => {
    const c = jobCosts(
      set.jobs.map((j) => j.data),
      set.rate!.data,
      shop.book,
      resolveSettings({ "job.disposal": "prorate" }).settings,
    );
    const entries = jobEntries(c);
    expect(entries.map((e) => `${e.date.slice(8)} ${e.kind} ${e.jobs.join("+")} ${e.entry.lines[0]!.amount}`)).toEqual([
      "02 materials A 100000",
      "04 labor A 50000",
      "04 overhead A 60000",
      "05 materials B 70000",
      "06 finished A 210000",
      "08 materials C 20000",
      "08 labor B 30000",
      "08 overhead B 30000",
      "09 sold A 210000",
      "09 sale A 300000",
      "10 finished B 130000",
      "31 disposal  90000",
    ]);
    expect(entries.find((e) => e.kind === "overhead")!.entry.memo).toBe("Overhead applied to A at $30.00 per labor hour");
    const disposal = entries[entries.length - 1]!.entry;
    expect(disposal).toMatchObject({ id: "job-2027-03-31-disposal", date: "2027-03-31", memo: "Overapplied overhead prorated", tags: ["adjusting"] });
    expect(disposal.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["manufacturing-overhead", "dr", 90_000],
      ["finished-goods", "cr", 30_000],
      ["cost-of-goods-sold", "cr", 60_000],
    ]);
    expect(disposalEntry(c, 0)).toBeUndefined();
    expect(disposalEntry(c, 900)!.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["finished-goods", "dr", 300],
      ["cost-of-goods-sold", "dr", 600],
      ["manufacturing-overhead", "cr", 900],
    ]);
  });

  it("lists jobs in a sentence", () => {
    expect([jobList([]), jobList(["A"]), jobList(["A", "B"]), jobList(["A", "B", "C"])]).toEqual(["", "A", "A and B", "A, B and C"]);
  });
});

describe("job costing settings", () => {
  it("reads the steps and the share into whole cents and basis points", () => {
    expect(jobSettings(resolveSettings().settings)).toEqual({ disposal: "cogs", prorateBasis: "applied-overhead", materialShare: 500, rateStep: 25, percentStep: 500 });
    expect(jobSettings(resolveSettings({ "job.rateStep": "1.00", "job.percentStep": "10%", "job.materialShare": "1%", "job.prorateBasis": "ending-balances" }).settings)).toEqual({
      disposal: "cogs",
      prorateBasis: "ending-balances",
      materialShare: 100,
      rateStep: 100,
      percentStep: 1_000,
    });
  });
});
