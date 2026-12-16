import { readFileSync } from "node:fs";
import { diagnose, diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Book, Diagnostic, ParseResult } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { managerialPack } from "../index.js";

registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

const example = (name: string) => readFileSync(new URL(`../../../../examples/${name}.entrypad`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cedar = example("cedar-and-pine-cabinetry");
const brightwater = example("brightwater-signs");
const millrace = example("millrace-machine-works");

const JOB_CODES = ["job-wip-mismatch", "job-finished-goods-mismatch", "job-applied-mismatch", "job-overhead-open", "job-misapplied-share", "job-no-rate", "job-no-hours"];
/** The job costing findings for a file. */
const found = (r: ParseResult): Diagnostic[] => diagnoseModels(r.models, r.book, r.resolved).filter((d) => JOB_CODES.includes(d.code));
const codesOf = (text: string) => found(parse(text)).map((d) => d.code);
/** The one finding with a code. */
const of = (ds: readonly Diagnostic[], code: string): Diagnostic => {
  const matching = ds.filter((d) => d.code === code);
  if (matching.length !== 1) throw new Error(`${matching.length} findings are ${code}`);
  return matching[0]!;
};
const under = (text: string, d: Diagnostic) => text.slice(d.target.source!.from, d.target.source!.to);

/** The text without the entry whose header line starts with `header`, up to the blank line after it. */
function dropEntry(text: string, header: string): string {
  const at = text.indexOf(`\n${header}`);
  if (at < 0) throw new Error(`No entry starts with ${header}`);
  const end = text.indexOf("\n\n", at + 1);
  return text.slice(0, at) + text.slice(end);
}

/** The text with one string replaced, which must be there. */
function swap(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`Not in the text: ${from}`);
  return text.replace(from, to);
}

/** The findings after applying a finding's first fix, read back from the book. */
function afterFix(r: ParseResult, d: Diagnostic): Diagnostic[] {
  const book: Book = d.fixes![0]!.apply(r.book);
  return diagnoseModels(r.models, book, r.resolved).filter((f) => JOB_CODES.includes(f.code));
}

describe("the job shop samples, which follow their job cost sheets", () => {
  it("draw only the hint to prorate, where it applies", () => {
    expect(codesOf(cedar)).toEqual(["job-misapplied-share"]);
    expect(codesOf(brightwater)).toEqual(["job-misapplied-share"]);
    expect(codesOf(millrace)).toEqual([]);
  });

  it("say how far the amount is from the share, on the overhead-rate line", () => {
    const [d] = found(parse(cedar));
    expect(d!.severity).toBe("hint");
    expect(d!.message).toBe(
      "Overhead is underapplied by $720.00, 5.04% of the $14,280.00 applied. Prorating it among Work in Process, Finished Goods and Cost of Goods Sold may state inventory more fairly: set job.disposal prorate.",
    );
    expect(under(cedar, d!)).toBe('overhead-rate "Plant, 2027" estimated 480,000 over 16,000 labor-hours');
    expect(found(parse(brightwater))[0]!.message).toContain("Overhead is overapplied by $550.00, 5.39% of the $10,200.00 applied.");
  });

  it("drop the hint when overhead is prorated or the share is set higher", () => {
    expect(codesOf(swap(cedar, "period 2027-03-01..2027-03-31\n", "period 2027-03-01..2027-03-31\nset job.materialShare 10%\n"))).toEqual([]);
    // Prorated in the settings, the book's disposal to cost of goods sold still empties the account.
    expect(codesOf(swap(cedar, "period 2027-03-01..2027-03-31\n", "period 2027-03-01..2027-03-31\nset job.disposal prorate\n"))).toEqual([]);
  });
});

describe("no false alarms on a book that follows its jobs", () => {
  it("when the book posts the month's job costs in summary entries on its last day", () => {
    const monthEnd = example("cedar-and-pine-month-end");
    expect(diagnose(parse(monthEnd).book)).toEqual([]);
    expect(codesOf(monthEnd)).toEqual(["job-misapplied-share"]);
  });

  it("when the book posts some days' costs as they happen and catches up on the rest at the month end", () => {
    // The 27 March labor and overhead are posted with the month-end entries instead.
    let text = swap(cedar, "Mar 27 Direct labor on J-302, J-303", "Mar 31 Direct labor on J-302, J-303");
    text = swap(text, "Mar 27 Apply overhead to J-302, J-303", "Mar 31 Apply overhead to J-302, J-303");
    expect(codesOf(text)).toEqual(["job-misapplied-share"]);
  });

  it("whatever order the day's entries come in", () => {
    const moved = swap(
      cedar,
      "Mar 27 Direct labor on J-302, J-303\n  Work in Process         5,900\n      Wages Payable                     5,900\n\nMar 27 Apply overhead to J-302, J-303\n  Work in Process                7,080\n      Manufacturing Overhead                   7,080\n",
      "Mar 27 Apply overhead to J-302, J-303\n  Work in Process                7,080\n      Manufacturing Overhead                   7,080\n\nMar 27 Direct labor on J-302, J-303\n  Work in Process         5,900\n      Wages Payable                     5,900\n",
    );
    expect(codesOf(moved)).toEqual(["job-misapplied-share"]);
    // An entry's place in the file doesn't matter either: the book is read by date.
    const late = dropEntry(cedar, "Mar 3  Requisition materials for J-301") + "\nMar 3  Requisition materials for J-301\n  Work in Process  8,000\n      Raw Materials  8,000\n";
    expect(codesOf(late)).toEqual(["job-misapplied-share"]);
  });

  it("when the book records each job's costs in entries of its own, or a day's costs in one entry", () => {
    let text = dropEntry(cedar, "Mar 10 Requisition materials for J-301, J-302");
    text = dropEntry(text, "Mar 27 Direct labor on J-302, J-303");
    text = dropEntry(text, "Mar 27 Apply overhead to J-302, J-303");
    text +=
      "\nMar 10 Materials for J-301\n  WIP  2,500\n      Raw Materials Inventory  2,500\n" +
      "\nMar 10 Materials for J-302\n  WIP  5,200\n      Raw Materials Inventory  5,200\n" +
      "\nMar 27 Labor and overhead on J-302 and J-303\n  Work in Process  12,980\n      Wages Payable  5,900\n      Factory Overhead  7,080\n";
    expect(diagnose(parse(text).book)).toEqual([]);
    expect(codesOf(text)).toEqual(["job-misapplied-share"]);
  });

  it("when the book has other entries, closing entries and an opening balance in Work in Process", () => {
    const text =
      brightwater +
      "\nApr 30 Close revenue and expenses   [closing]\n  Sales Revenue  18,000\n      Cost of Goods Sold  9,050\n      Retained Earnings  8,950\n" +
      "\nApr 30 Office supplies   [operating]\n  Supplies  300\n      Cash  300\n";
    expect(codesOf(text)).toEqual(["job-misapplied-share"]);
  });

  it("when the book prorates the disposal on ending balances", () => {
    const text = swap(
      swap(cedar, "period 2027-03-01..2027-03-31\n", "period 2027-03-01..2027-03-31\nset job.disposal prorate\nset job.prorateBasis ending-balances\n"),
      "Mar 31 Underapplied overhead closed to cost of goods sold   [adjusting]\n  Cost of Goods Sold               720\n      Manufacturing Overhead                     720\n",
      "Mar 31 Underapplied overhead prorated   [adjusting]\n  Work in Process  102.44\n  Finished Goods  238.19\n  Cost of Goods Sold  379.37\n      Manufacturing Overhead  720\n",
    );
    expect(codesOf(text)).toEqual([]);
  });

  it("when the disposal entry isn't tagged [adjusting]", () => {
    const text = swap(cedar, "Mar 31 Underapplied overhead closed to cost of goods sold   [adjusting]", "Mar 31 Underapplied overhead closed to cost of goods sold");
    expect(codesOf(text)).toEqual(["job-misapplied-share"]);
  });

  it("when the overhead a day applies is posted in an entry tagged [adjusting]", () => {
    const text = swap(cedar, "Mar 27 Apply overhead to J-302, J-303", "Mar 27 Apply overhead to J-302, J-303   [adjusting]");
    expect(codesOf(text)).toEqual(["job-misapplied-share"]);
  });

  it("when an untagged disposal on the last day prorates everything to Work in Process", () => {
    const shop = (disposalTag: string) =>
      [
        'book "Shop" period 2027-03-01..2027-03-31',
        "set job.disposal prorate",
        "",
        "open Cash 10,000",
        "open Common Stock 10,000",
        "",
        "Mar 1  Materials on account: Raw Materials 1,000 / Accounts Payable 1,000",
        "Mar 2  Requisition materials for A: Work in Process 1,000 / Raw Materials 1,000",
        "Mar 3  Direct labor on A: Work in Process 500 / Wages Payable 500",
        "Mar 3  Apply overhead to A: Work in Process 600 / Manufacturing Overhead 600",
        "Mar 31 Factory rent: Manufacturing Overhead 700 / Accounts Payable 700",
        `Mar 31 Underapplied overhead prorated${disposalTag}: Work in Process 100 / Manufacturing Overhead 100`,
        "",
        'overhead-rate "Plant" 30 per labor-hour',
        "",
        'job "A"',
        "  Mar 2  materials 1,000",
        "  Mar 3  labor 500 hours 20",
      ].join("\n");
    for (const tag of ["", " [adjusting]"]) {
      const r = parse(shop(tag));
      expect(r.diagnostics, tag).toEqual([]);
      expect(found(r), tag).toEqual([]);
    }
  });

  it("when a book without a period ends on its latest entry", () => {
    const text = swap(cedar, 'book "Cedar & Pine Cabinetry" period 2027-03-01..2027-03-31', 'book "Cedar & Pine Cabinetry"');
    expect(codesOf(text)).toEqual(["job-misapplied-share"]);
  });

  it("when nothing is compared: a book with no entries, or a job with a line that can't be read", () => {
    expect(codesOf(cedar.slice(0, cedar.indexOf("open Cash")) + cedar.slice(cedar.indexOf("overhead-rate")))).toEqual([]);
    const broken = parse(swap(cedar, "  Mar 24  materials 3,100", "  Mar 24  materials three"));
    expect(broken.diagnostics.map((d) => d.code)).toEqual(["invalid-amount"]);
    expect(found(broken)).toEqual([]);
  });
});

describe("a book that doesn't follow its jobs", () => {
  it("is flagged on the date the difference begins, with both figures and the jobs, and a fix for the entry that is missing", () => {
    const text = dropEntry(cedar, "Mar 27 Apply overhead to J-302, J-303");
    const r = parse(text);
    const ds = found(r);
    expect(ds.map((d) => d.code).sort()).toEqual(["job-applied-mismatch", "job-misapplied-share", "job-wip-mismatch"]);
    const wip = of(ds, "job-wip-mismatch");
    const applied = of(ds, "job-applied-mismatch");
    expect(wip!.severity).toBe("warning");
    expect(wip!.message).toBe("Work in Process in the book is $14,200.00 after March 27, 2027, but the jobs in process (J-302 and J-303) come to $21,280.00");
    expect(applied!.message).toBe(
      "The book has applied $7,200.00 of overhead by March 27, 2027 (credits to Manufacturing Overhead), but the jobs have applied $14,280.00 (J-301, J-302 and J-303)",
    );
    // The squiggle sits on that date's job lines.
    expect(under(text, wip!)).toBe("Mar 27  labor 4,400 hours 176");
    // The book has the day's labor entry in Work in Process, so only the overhead check offers the fix.
    expect(wip!.fixes).toBeUndefined();
    expect(applied!.fixes!.map((f) => f.label)).toEqual(["Add the job entries for March 27, 2027"]);
    const fixed = applied!.fixes![0]!.apply(r.book);
    const added = fixed.entries[fixed.entries.length - 1]!;
    expect(added).toMatchObject({ date: "2027-03-27", memo: "Overhead applied to J-302 and J-303 at $30.00 per labor hour" });
    expect(added.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["work-in-process", "dr", 708_000],
      ["manufacturing-overhead", "cr", 708_000],
    ]);
    expect(afterFix(r, applied!).map((d) => d.code)).toEqual(["job-misapplied-share"]);
    // While the applied overhead doesn't reconcile, the balance it leaves isn't flagged as well.
    expect(ds.some((d) => d.code === "job-overhead-open")).toBe(false);
  });

  it("is traced back from the period end through a book that posts at the month end, to where the difference stops changing", () => {
    const text = dropEntry(example("cedar-and-pine-month-end"), "Mar 31 Overhead applied in March");
    const ds = found(parse(text));
    expect(ds.map((d) => d.code).sort()).toEqual(["job-applied-mismatch", "job-misapplied-share", "job-wip-mismatch"]);
    // The jobs have applied all of their overhead by 27 March, and the book none of it, all month.
    expect(of(ds, "job-applied-mismatch").message).toBe(
      "The book has applied $0.00 of overhead by March 27, 2027 (credits to Manufacturing Overhead), but the jobs have applied $14,280.00 (J-301, J-302 and J-303)",
    );
    // Work in Process differs by the missing $14,280.00 only from the last day, when the month's other summaries are in.
    expect(of(ds, "job-wip-mismatch").message).toBe("Work in Process in the book is -$7,880.00 after March 31, 2027, but the jobs in process (J-303) come to $6,400.00");
  });

  it("offers each control account's entries when a day's entries are all missing", () => {
    const text = dropEntry(cedar, "Mar 20 J-301 finished");
    const r = parse(text);
    const ds = found(r);
    expect(ds.map((d) => d.code).sort()).toEqual(["job-finished-goods-mismatch", "job-misapplied-share", "job-wip-mismatch"]);
    expect(of(ds, "job-finished-goods-mismatch").message).toBe("Finished Goods in the book is $0.00 after March 20, 2027, but the finished jobs not yet sold (J-301) come to $23,700.00");
    expect(under(text, of(ds, "job-wip-mismatch"))).toBe("Mar 20  finished");
    for (const d of [of(ds, "job-wip-mismatch"), of(ds, "job-finished-goods-mismatch")]) {
      expect(d.fixes!.map((f) => f.label)).toEqual(["Add the job entries for March 20, 2027"]);
      expect(afterFix(r, d).map((f) => f.code)).toEqual(["job-misapplied-share"]);
    }
  });

  it("follows a job moved on in its cost sheet but not in the book", () => {
    const text = swap(cedar, "  Mar 27  labor 1,500 hours 60\n", "  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n");
    const r = parse(text);
    const ds = found(r);
    expect(ds.map((d) => d.code).sort()).toEqual(["job-finished-goods-mismatch", "job-misapplied-share", "job-wip-mismatch"]);
    expect(of(ds, "job-wip-mismatch").message).toBe("Work in Process in the book is $6,400.00 after March 31, 2027, but no job is in process");
    expect(of(ds, "job-finished-goods-mismatch").message).toContain("the finished jobs not yet sold (J-302 and J-303) come to $21,280.00");
    const fixed = afterFix(r, of(ds, "job-wip-mismatch"));
    expect(fixed.map((d) => d.code)).toEqual(["job-misapplied-share"]);
  });

  it("flags opening Work in Process that differs from the cost the jobs bring forward", () => {
    const text = swap(swap(brightwater, "open Work in Process 4,000", "open Work in Process 4,500"), "open Common Stock 124,000", "open Common Stock 124,500");
    const ds = found(parse(text));
    expect(ds.map((d) => d.code).sort()).toEqual(["job-misapplied-share", "job-wip-mismatch"]);
    const wip = of(ds, "job-wip-mismatch");
    expect(wip.message).toBe("Work in Process in the book opens at $4,500.00, but the jobs brought forward (S-11) come to $4,000.00");
    expect(under(text, wip)).toBe("Apr 1   opening materials 1,500 labor 1,000 overhead 1,500");
    expect(wip.fixes).toBeUndefined();
  });

  it("flags overhead left at the end of the period, with a fix that disposes of it as the settings say", () => {
    const text = dropEntry(cedar, "Mar 31 Underapplied overhead closed to cost of goods sold");
    const r = parse(text);
    const ds = found(r);
    expect(ds.map((d) => d.code)).toEqual(["job-overhead-open", "job-misapplied-share"]);
    expect(ds[0]!.message).toBe("Manufacturing Overhead has a debit balance of $720.00 at March 31, 2027: underapplied overhead that hasn't been disposed of");
    expect(ds[0]!.fixes!.map((f) => f.label)).toEqual(["Close $720.00 of underapplied overhead to cost of goods sold"]);
    const book = ds[0]!.fixes![0]!.apply(r.book);
    expect(book.entries[book.entries.length - 1]).toMatchObject({ date: "2027-03-31", tags: ["adjusting"], memo: "Underapplied overhead closed to cost of goods sold" });
    expect(afterFix(r, ds[0]!).map((d) => d.code)).toEqual(["job-misapplied-share"]);

    const prorated = parse(swap(text, "period 2027-03-01..2027-03-31\n", "period 2027-03-01..2027-03-31\nset job.disposal prorate\n"));
    const [open] = found(prorated);
    expect(open!.fixes!.map((f) => f.label)).toEqual(["Prorate $720.00 of underapplied overhead"]);
    const entry = open!.fixes![0]!.apply(prorated.book).entries.at(-1)!;
    expect(entry.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["work-in-process", "dr", 9_076],
      ["finished-goods", "dr", 26_622],
      ["cost-of-goods-sold", "dr", 36_302],
      ["manufacturing-overhead", "cr", 72_000],
    ]);
    expect(afterFix(prorated, open!)).toEqual([]);
  });

  it("follows the settings for each check's severity", () => {
    const text = dropEntry(cedar, "Mar 27 Apply overhead to J-302, J-303").replace("period 2027-03-01..2027-03-31\n", "period 2027-03-01..2027-03-31\nset diagnostics.job-wip-mismatch off\nset diagnostics.job-applied-mismatch error\n");
    const ds = found(parse(text));
    expect(ds.map((d) => [d.code, d.severity]).sort()).toEqual([
      ["job-applied-mismatch", "error"],
      ["job-misapplied-share", "hint"],
    ]);
  });
});

describe("a job finished in an earlier period and sold in this one", () => {
  const sold = (openFinishedGoods: string) =>
    [
      'book "Brightwater Signs" period 2027-04-01..2027-04-30',
      "",
      "open Cash 30,000",
      `open Finished Goods ${openFinishedGoods}`,
      `open Common Stock ${openFinishedGoods === "4,000" ? "34,000" : "33,500"}`,
      "",
      "Apr 10 Cost of S-10: Cost of Goods Sold 4,000 / Finished Goods 4,000",
      "",
      'overhead-rate "Plant" 150% of labor-cost',
      "",
      'job "S-10"',
      "  Mar 31  opening materials 1,500 labor 1,000 overhead 1,500",
      "  Mar 31  finished",
      "  Apr 10  sold",
    ].join("\n");

  it("opens in Finished Goods, and the book that carries it there agrees", () => {
    const r = parse(sold("4,000"));
    expect(r.diagnostics).toEqual([]);
    expect(diagnose(r.book)).toEqual([]);
    expect(found(r)).toEqual([]);
  });

  it("is flagged at the opening when the book opens Finished Goods at another figure", () => {
    const text = sold("3,500");
    const ds = found(parse(text));
    expect(ds.map((d) => d.code)).toEqual(["job-finished-goods-mismatch"]);
    expect(ds[0]!.message).toBe("Finished Goods in the book opens at $3,500.00, but the finished jobs brought forward (S-10) come to $4,000.00");
    expect(under(text, ds[0]!)).toBe("Mar 31  opening materials 1,500 labor 1,000 overhead 1,500");
  });
});

describe("job-no-hours", () => {
  const shop = (rate: string, labor: string) => ['book "Shop" period 2027-03-01..2027-03-31', "", rate, "", 'job "A"', "  Mar 2  materials 1,000", `  Mar 3  ${labor}`].join("\n");

  it("hints that a labor line without hours applies no overhead at a rate per labor hour", () => {
    const text = shop('overhead-rate "Plant" 30 per labor-hour', "labor 500");
    const ds = found(parse(text));
    expect(ds.map((d) => [d.code, d.severity])).toEqual([["job-no-hours", "hint"]]);
    expect(ds[0]!.message).toBe("This labor line has no hours, so it applies no overhead at $30.00 per labor hour. Write its hours after the amount, e.g. labor 6,000 hours 240.");
    expect(under(text, ds[0]!)).toBe("Mar 3  labor 500");
  });

  it("is quiet when the line has its hours, or the rate isn't per labor hour, or can't be read", () => {
    expect(found(parse(shop('overhead-rate "Plant" 30 per labor-hour', "labor 500 hours 20")))).toEqual([]);
    expect(found(parse(shop('overhead-rate "Plant" 150% of labor-cost', "labor 500")))).toEqual([]);
    expect(found(parse(shop('overhead-rate "Plant" 30 per machine-hour', "labor 500")))).toEqual([]);
    expect(found(parse(shop('overhead-rate "Plant" 30 per hour', "labor 500")))).toEqual([]);
  });
});

describe("job-no-rate", () => {
  it("flags jobs with no overhead rate, once, on the first job", () => {
    const text = ['book "Shop" period 2027-03-01..2027-03-31', "", 'job "A"', "  Mar 2  materials 100", "", 'job "B"', "  Mar 3  materials 100"].join("\n");
    const ds = found(parse(text));
    expect(ds.map((d) => [d.code, d.severity])).toEqual([["job-no-rate", "error"]]);
    expect(under(text, ds[0]!)).toBe('job "A"');
  });

  it("flags a second overhead-rate block, which the jobs don't use", () => {
    const text = ['book "Shop" period 2027-03-01..2027-03-31', "", 'overhead-rate "A" 30 per labor-hour', "", 'overhead-rate "B" 40 per labor-hour'].join("\n");
    const ds = found(parse(text));
    expect(ds.map((d) => d.code)).toEqual(["job-no-rate"]);
    expect(under(text, ds[0]!)).toBe('overhead-rate "B" 40 per labor-hour');
  });

  it("counts a rate block with a line it can't read as a rate block", () => {
    const r = parse(['book "Shop"', "", 'overhead-rate "A" 30 per hour', "", 'job "A"', "  Mar 2  materials 100"].join("\n"));
    expect(r.diagnostics.map((d) => d.code)).toEqual(["unreadable-line"]);
    expect(found(r)).toEqual([]);
  });
});
