import { diagnose, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fraction } from "../exact.js";
import { managerialPack } from "../index.js";
import type { StandardCostInputs } from "./read.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const block = (...lines: string[]) => lines.join("\n");
const SUMMIT = block(
  'standard-cost "Summit Trail Packs, May 2027" output 9,500',
  '  materials "Nylon" 2.5 yards at 6.40',
  '  labor "Sewing" 1.2 hours at 22',
  "  variable-overhead 5 per labor-hour",
  "  fixed-overhead 60,000 over 12,000 labor-hours",
  '  actual materials "Nylon" bought 25,000 for 158,750 used 24,100',
  '  actual labor "Sewing" 11,600 hours for 257,520',
  "  actual variable-overhead 59,740",
  "  actual fixed-overhead 61,200",
);

const models = (r: ParseResult) => r.models.filter((m): m is Model<StandardCostInputs> => m.kind === "standard-cost");
const only = (text: string) => {
  const r = parse(text);
  return { r, model: models(r)[0], problems: r.diagnostics.map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)]) };
};

describe("standard-cost blocks", () => {
  it("read every line of a full block exactly", () => {
    const { r, model } = only(SUMMIT);
    expect(r.diagnostics).toEqual([]);
    expect(model!.name).toBe("Summit Trail Packs, May 2027");
    const d = model!.data;
    expect(d.output).toEqual(fraction(9_500));
    expect(d.materials).toMatchObject([{ name: "Nylon", quantity: fraction(5, 2), unit: "yards", price: fraction(640), text: { quantity: "2.5", price: "6.40" } }]);
    expect(d.labor).toMatchObject([{ name: "Sewing", hours: fraction(6, 5), rate: fraction(2_200) }]);
    expect(d.variableOverhead).toMatchObject({ rate: fraction(500), base: "labor-hours" });
    expect(d.fixedOverhead).toMatchObject({ budget: 6_000_000, denominator: fraction(12_000), base: "labor-hours" });
    expect(d.actual.materials).toMatchObject([{ name: "Nylon", bought: { quantity: fraction(25_000), amount: 15_875_000 }, used: fraction(24_100) }]);
    expect(d.actual.labor).toMatchObject([{ name: "Sewing", hours: fraction(11_600), amount: 25_752_000 }]);
    expect(d.actual.variableOverhead?.value).toBe(5_974_000);
    expect(d.actual.fixedOverhead?.value).toBe(6_120_000);
  });

  it("record where each value is written, for squiggles and write-back", () => {
    const { model } = only(SUMMIT);
    const d = model!.data;
    const at = (s: { from: number; to: number } | undefined) => (s ? SUMMIT.slice(s.from, s.to) : undefined);
    expect(at(d.sources.output)).toBe("9,500");
    expect(at(d.materials[0]!.sources.price)).toBe("6.40");
    expect(at(d.actual.materials[0]!.sources.used)).toBe("24,100");
    expect(at(d.actual.materials[0]!.sources.bought)).toBe("25,000");
    expect(at(d.actual.materials[0]!.sources.boughtAmount)).toBe("158,750");
    expect(at(d.actual.labor[0]!.sources.amount)).toBe("257,520");
    expect(at(d.actual.labor[0]!.sources.hours)).toBe("11,600");
    expect(at(d.fixedOverhead!.sources.denominator)).toBe("12,000");
  });

  it("take prices with up to four places and a dollar sign, quantities to four places, and every overhead base", () => {
    const { r, model } = only(
      block(
        'standard-cost "Kettles"',
        '  materials "Copper sheet" 0.8425 lb at $0.8425',
        '  labor "Spinning" 0.25 hour at 21.75',
        "  machine 0.1 hours",
        "  variable-overhead 1.20 per machine-hour",
        "  fixed-overhead 12.5k over 4,000 units",
      ),
    );
    expect(r.diagnostics).toEqual([]);
    const d = model!.data;
    expect(d.output).toBeUndefined();
    expect(d.materials[0]).toMatchObject({ quantity: fraction(8_425, 10_000), price: fraction(8_425, 100) });
    expect(d.machine?.hours).toEqual(fraction(1, 10));
    expect(d.variableOverhead).toMatchObject({ base: "machine-hours" });
    expect(d.fixedOverhead).toMatchObject({ budget: 1_250_000, base: "units" });
  });

  it("read actual materials bought at a price, or used at a price when nothing was bought, in either order", () => {
    const text = block(
      'standard-cost "Mugs" output 100',
      '  materials "Clay" 2 lb at 0.84',
      '  materials "Glaze" 0.1 lb at 6',
      '  materials "Box" 1 each at 0.30',
      '  actual materials "Clay" used 210 bought 250 at 0.80',
      '  actual materials "Glaze" used 9.5 at 6.10',
      '  actual materials "Box" bought 100 for 31 used 100 at 0.29',
    );
    const { r, model } = only(text);
    expect(r.diagnostics).toEqual([]);
    expect(model!.data.actual.materials).toMatchObject([
      { name: "Clay", bought: { quantity: fraction(250), price: fraction(80) }, used: fraction(210) },
      { name: "Glaze", used: fraction(19, 2), usedPrice: fraction(610) },
      { name: "Box", bought: { quantity: fraction(100), amount: 3_100 }, used: fraction(100), usedPrice: fraction(29) },
    ]);
    expect(model!.data.actual.materials[1]!.bought).toBeUndefined();
  });

  it("match actual lines to their standards without regard to case or spacing", () => {
    const { r } = only(block('standard-cost "Packs" output 10', '  labor "Cutting  room" 1 hour at 20', '  actual labor "cutting room" 11 hours at 20'));
    expect(r.diagnostics).toEqual([]);
  });

  it("stay postings at the first column when the keyword has no quoted name after it", () => {
    const text = block(
      'book "Packs" period 2027-05-01..2027-05-31',
      "",
      "May 31  Adjust standard costs",
      "Standard-Cost Adjustment 50",
      "  Cash  50",
      "standard-cost output 9,500",
    );
    const r = parse(text);
    expect(models(r)).toEqual([]);
    expect(r.book.entries[0]!.lines.map((l) => l.account)).toEqual(["Standard-Cost Adjustment", "cash", "standard-cost output"]);
    expect(diagnose(r.book).map((d) => d.code)).toContain("unknown-account");
  });

  it("flag a header that leaves out the quotes but has the output word, saying how to write it", () => {
    const { model, problems } = only(block("standard-cost Summit output", '  labor "Sewing" 1 hour at 20'));
    expect(model).toBeUndefined();
    expect(problems).toEqual([["unreadable-line", 'Write the standard-cost line as: standard-cost "Name" output 9,500 (output is optional)', "standard-cost Summit output"]]);
  });
});

describe("standard-cost lines that can't be read", () => {
  const problemsOf = (...body: string[]) => only(block('standard-cost "Packs" output 100', ...body)).problems;

  it.each([
    ['  materials "Nylon" 2.5 at 6.40', 'Write it as: materials "Nylon" 2.5 yards at 6.40'],
    ["  materials Nylon 2.5 yards at 6.40", 'Write it as: materials "Nylon" 2.5 yards at 6.40'],
    ['  labor "Sewing" 1.2 at 22', 'Write it as: labor "Sewing" 1.2 hours at 22'],
    ['  labor "Sewing" 1.2 hours', 'Write it as: labor "Sewing" 1.2 hours at 22'],
    ["  machine 0.25", "Write it as: machine 0.25 hours"],
    ["  variable-overhead 5 per labor", "Write it as: variable-overhead 5 per labor-hour (or per machine-hour, or per unit)"],
    ["  fixed-overhead 60,000 over 12,000", "Write it as: fixed-overhead 60,000 over 12,000 labor-hours (or machine-hours, or units)"],
    ["  overhead 5", "This line isn't part of a standard-cost block. The lines are materials, labor, machine, variable-overhead, fixed-overhead and actual."],
    ["  actual overhead 5", "Write an actual line as one of: actual materials, actual labor, actual machine, actual variable-overhead, actual fixed-overhead, followed by its figures"],
  ])("%s", (line, message) => {
    expect(problemsOf('  labor "Base" 1 hour at 10', line).map((p) => p[1])).toContain(message);
  });

  it("flag a value that isn't a number where it is, with core's codes", () => {
    expect(problemsOf('  materials "Nylon" 2.5 yards at six')).toEqual([["invalid-amount", '"six" isn\'t a number', "six"]]);
    expect(problemsOf('  materials "Nylon" 2.55555 yards at 6')).toEqual([["invalid-amount", '"2.55555" has more than 4 decimal places', "2.55555"]]);
    expect(problemsOf('  materials "Nylon" $2.5 yards at 6')).toEqual([["invalid-amount", '"$2.5" is a quantity, so it can\'t have a dollar sign', "$2.5"]]);
    expect(problemsOf('  labor "Sewing" 0 hours at 22')).toEqual([["invalid-amount", "Standard hours must be more than 0", "0"]]);
    expect(problemsOf("  fixed-overhead 60,000 over 0 units", '  labor "Sewing" 1 hour at 2')).toEqual([["invalid-amount", "The denominator activity must be more than 0", "0"]]);
    expect(problemsOf('  labor "Sewing" 1 hour at 2', "  actual fixed-overhead -5")).toEqual([["invalid-amount", '"-5" can\'t be negative here', "-5"]]);
  });

  it("flag lines written twice", () => {
    expect(problemsOf('  labor "Sewing" 1 hour at 2', '  labor "sewing" 2 hours at 3').map((p) => p[1])).toEqual(['The block already has a labor line for "sewing" above']);
    expect(problemsOf('  labor "Sewing" 1 hour at 2', "  actual fixed-overhead 5", "  actual fixed-overhead 6").map((p) => p[1])).toEqual([
      "The block already has an actual fixed-overhead line above",
    ]);
  });

  it("flag an actual line with no standard, and a base no line gives", () => {
    expect(problemsOf('  labor "Sewing" 1 hour at 2', '  actual labor "Cutting" 10 hours at 2')).toEqual([
      ["unreadable-line", 'There is no labor line for "Cutting". Check the name, or add its standard, e.g. labor "Cutting" 1.5 hours at 20', '"Cutting"'],
    ]);
    expect(problemsOf('  materials "Nylon" 1 yard at 2', "  variable-overhead 5 per labor-hour").map((p) => p[1])).toEqual([
      "Overhead on labor hours needs at least one labor line with the standard hours per unit",
    ]);
    expect(problemsOf('  labor "Sewing" 1 hour at 2', "  fixed-overhead 500 over 10 machine-hours").map((p) => p[1])).toEqual([
      "Overhead on machine hours needs a machine line with the standard machine hours per unit, e.g. machine 0.25 hours",
    ]);
    expect(problemsOf('  labor "Sewing" 1 hour at 2', "  actual machine 10 hours").map((p) => p[1])).toEqual([
      "There is no machine line with the standard machine hours per unit, e.g. machine 0.25 hours",
    ]);
  });

  it("need a price for actual materials, and something used", () => {
    expect(problemsOf('  materials "Nylon" 1 yard at 2', '  actual materials "Nylon" used 90').map((p) => p[1])).toEqual([
      "Nothing was bought, so give the price of what was used, e.g. used 90 at 6.35",
    ]);
    expect(problemsOf('  materials "Nylon" 1 yard at 2', '  actual materials "Nylon" bought 100 used 90').map((p) => p[1])).toEqual([
      "Give the price of what was bought, e.g. bought 100 at 6.35, or what it cost, e.g. bought 100 for 158,750",
    ]);
    expect(problemsOf('  materials "Nylon" 1 yard at 2', '  actual materials "Nylon" bought 100 for 200').map((p) => p[1])).toEqual([
      'Write it as: actual materials "Nylon" bought 25,000 for 158,750 used 24,100 (or bought 25,000 at 6.35; or used 24,100 at 6.35 when nothing was bought)',
    ]);
    expect(problemsOf('  materials "Nylon" 1 yard at 2', '  actual materials "Nylon" bought 0 for 200 used 0').map((p) => p[1])).toEqual([
      "The quantity bought must be more than 0",
    ]);
  });

  it("need hours worked to work out a rate from total pay", () => {
    expect(problemsOf('  labor "Sewing" 1 hour at 2', '  actual labor "Sewing" 0 hours for 500').map((p) => p[1])).toEqual(["Actual hours must be more than 0"]);
    expect(problemsOf('  labor "Sewing" 1 hour at 2', '  actual labor "Sewing" 0 hours at 20')).toEqual([]);
  });

  it("need a materials or labor line, and an output when there are actual lines", () => {
    expect(only(block('standard-cost "Empty"', "  variable-overhead 5 per unit")).problems.map((p) => p[1])).toEqual([
      "A standard-cost block needs at least one materials or labor line below it",
    ]);
    expect(only(block('standard-cost "Packs"', '  labor "Sewing" 1 hour at 2', '  actual labor "Sewing" 10 hours at 2')).problems.map((p) => p[1])).toEqual([
      'The block has actual lines, so give the period\'s actual output on this line, e.g. standard-cost "Name" output 9,500',
    ]);
  });
});
