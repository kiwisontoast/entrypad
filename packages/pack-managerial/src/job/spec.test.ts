import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { ParseResult } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { managerialPack } from "../index.js";
import { controlTotals, disposeOf, jobAt, jobCosts } from "./costs.js";
import { jobEntries } from "./entries.js";
import { formatRate } from "./rate.js";
import { isComplete, jobSetOf } from "./show.js";

const doc = readFileSync(new URL("../../../../docs/managerial.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = doc.indexOf("## Job costing");
const section = doc.slice(start, doc.indexOf("\n## ", start + 3));
const blocks = [...section.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);
const example = (name: string) => readFileSync(new URL(`../../../../examples/${name}.entrypad`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

/** Cents as the docs write them: 24,420.00. */
const dollars = (cents: number) => `${Math.floor(Math.abs(cents) / 100).toLocaleString("en-US")}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

function costsOf(r: ParseResult, settings = r.resolved) {
  const set = jobSetOf(r.models);
  if (!isComplete(set)) throw new Error("The jobs didn't read in full");
  return jobCosts(
    set.jobs.map((j) => j.data),
    set.rate.data,
    r.book,
    settings,
  );
}

/** Every example in the Job costing section of docs/managerial.md, checked against what the pack makes of it. */
describe("docs/managerial.md: job costing", () => {
  it("has the examples these tests expect", () => {
    expect(blocks).toHaveLength(5);
  });

  it("works out the first example's jobs and control totals as the table gives them", () => {
    const r = parse(blocks[0]!);
    expect(r.diagnostics).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    expect(r.shows.map((s) => s.visual)).toEqual(["job-costs"]);
    const c = costsOf(r);
    expect(formatRate(c.rate)).toBe("$30.00 per labor hour");
    for (const sheet of c.sheets) {
      const at = jobAt(sheet, "2027-03-31");
      const status = { "in-process": "In process", finished: "Finished", sold: "Sold" }[at.status];
      expect(section).toContain(`| ${sheet.number} | ${dollars(at.materials)} | ${dollars(at.labor)} | ${dollars(at.overhead)} | ${dollars(at.cost)} | ${status} |`);
    }
    expect(c.atEnd).toMatchObject({ workInProcess: 640_000, finishedGoods: 1_488_000, costOfGoodsSold: 2_370_000, applied: 1_428_000 });
    expect(section).toContain("Work in Process is $6,400.00 (J-303), Finished Goods $14,880.00 (J-302) and the cost of jobs sold $23,700.00 (J-301), and $14,280.00 of overhead");
  });

  it("names other accounts in the second", () => {
    const r = parse(blocks[1]!);
    expect(r.diagnostics).toEqual([]);
    const rate = jobSetOf(r.models).rate!.data;
    expect(rate.accounts).toMatchObject({ overhead: "manufacturing-overhead", "raw-materials": "raw-materials", wages: "wages-payable" });
    expect(formatRate(rate)).toBe("150% of labor cost");
  });

  it("brings S-11 forward in the third, applying only April's overhead", () => {
    const r = parse(blocks[2]!);
    expect(r.diagnostics).toEqual([]);
    const c = costsOf(r);
    const at = jobAt(c.sheets[0]!, "2027-04-30");
    expect(at).toMatchObject({ status: "sold", cost: 960_000, applied: 300_000, overhead: 450_000 });
    expect(section).toContain("so it is sold at a cost of $9,600.00. Only the $3,000.00 was applied in April.");
  });

  it("opens S-10 in Finished Goods in the fourth, agreeing with the book", () => {
    const r = parse(blocks[3]!);
    expect(r.diagnostics).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    const c = costsOf(r);
    expect(controlTotals(c.sheets, "2027-03-31")).toMatchObject({ workInProcess: 0, finishedGoods: 400_000, finished: ["S-10"] });
    expect(jobAt(c.sheets[0]!, "2027-04-30")).toMatchObject({ status: "sold", cost: 400_000, applied: 0 });
    expect(section).toContain("S-10 opens the month in Finished Goods at $4,000.00");
  });

  it("rounds each line of the fifth on its own", () => {
    const r = parse(blocks[4]!);
    expect(r.diagnostics).toEqual([]);
    const c = costsOf(r);
    expect(c.sheets.map((s) => s.applied.map((a) => a.amount))).toEqual([[156_667], [93_333], [63_333]]);
    expect(c.applied).toBe(313_333);
    expect(section).toContain("M-1's 47 hours apply $1,566.67 (1,566.666... rounded up), M-2's 28 hours $933.33 and M-3's 19 hours $633.33: $3,133.33 in all");
  });

  it("gives the disposals the full books work out", () => {
    const cedar = parse(example("cedar-and-pine-cabinetry"));
    const c = costsOf(cedar);
    expect([c.actual, c.applied, c.underapplied]).toEqual([1_500_000, 1_428_000, 72_000]);
    expect(section).toContain(`$${dollars(c.actual)} against $${dollars(c.applied)} applied, so $${dollars(c.underapplied)} is underapplied and cost of goods sold becomes $${dollars(c.atEnd.costOfGoodsSold + c.underapplied)}`);
    const applied = disposeOf(c.underapplied, c.sheets, c.end, "prorate", "applied-overhead").shares;
    expect(section).toContain(`$${dollars(applied.workInProcess)}, $${dollars(applied.finishedGoods)} and $${dollars(applied.costOfGoodsSold)}.`);
    const balances = disposeOf(c.underapplied, c.sheets, c.end, "prorate", "ending-balances").shares;
    expect(section).toContain(`$${dollars(balances.workInProcess)}, $${dollars(balances.finishedGoods)} and $${dollars(balances.costOfGoodsSold)}.`);

    const mill = costsOf(parse(example("millrace-machine-works")));
    expect(mill.disposal).toMatchObject({ method: "prorate", basis: "applied-overhead", amount: -3_333 });
    const s = mill.disposal.shares;
    expect(section).toContain(
      `$${dollars(mill.applied)} against actual overhead of $${dollars(mill.actual)}, so $${dollars(-mill.underapplied)} is overapplied; prorated on applied overhead, the credits are $${dollars(s.workInProcess)} to Work in Process, $${dollars(s.finishedGoods)} to Finished Goods and $${dollars(s.costOfGoodsSold)} to Cost of Goods Sold.`,
    );
  });

  it("quotes the findings the book draws without its overhead entry of 27 March", () => {
    const text = example("cedar-and-pine-cabinetry");
    const at = text.indexOf("\nMar 27 Apply overhead to J-302, J-303");
    const r = parse(text.slice(0, at) + text.slice(text.indexOf("\n\n", at + 1)));
    const found = diagnoseModels(r.models, r.book, r.resolved);
    const mismatches = found.filter((d) => d.code === "job-wip-mismatch" || d.code === "job-applied-mismatch");
    expect(mismatches).toHaveLength(2);
    for (const d of mismatches) expect(section).toContain(`> ${d.message}\n`);
    expect(mismatches.flatMap((d) => d.fixes ?? []).map((f) => f.label)).toEqual(["Add the job entries for March 27, 2027"]);
    expect(section).toContain('the fix "Add the job entries for March 27, 2027" adds');
    const share = diagnoseModels(parse(text).models, parse(text).book).find((d) => d.code === "job-misapplied-share")!;
    expect(share.message).toContain("$720.00, 5.04% of the $14,280.00 applied");
    expect(section).toContain("Cedar & Pine's $720.00 is 5.04% of $14,280.00.");
  });

  it("names a month-end book that agrees at the end, and so draws no mismatch", () => {
    expect(section).toContain("as `examples/cedar-and-pine-month-end.entrypad` does: when the end of the period agrees, nothing is reported");
    const r = parse(example("cedar-and-pine-month-end"));
    expect(diagnoseModels(r.models, r.book, r.resolved).map((d) => d.code)).toEqual(["job-misapplied-share"]);
  });

  it("sums a date's jobs into one entry per kind, as the text says", () => {
    const c = costsOf(parse(example("cedar-and-pine-cabinetry")), resolveSettings().settings);
    const on27 = jobEntries(c).filter((e) => e.date === "2027-03-27");
    expect(on27.map((e) => [e.kind, e.jobs, e.entry.lines[0]!.amount])).toEqual([
      ["labor", ["J-302", "J-303"], 590_000],
      ["overhead", ["J-302", "J-303"], 708_000],
    ]);
  });
});
