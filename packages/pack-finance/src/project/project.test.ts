import { readFileSync } from "node:fs";
import { applyChanges, defaultSettings, diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectSamples } from "../../../../examples/projects.ts";
import type { ProjectSample } from "../../../../examples/projects.ts";
import { financePack } from "../index.js";
import { discountFactor, footCents, fraction, mul, roundHalfUp, sum, toRate } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";
import { projectChanges } from "./edit.js";
import { discountedPayback, formatIrr, formatIrrs, formatYears, irrs, npv, npvExact, npvProfile, payback, paybackOf, projectFigures, signChanges, timedFlows } from "./figures.js";
import type { TimedFlow } from "./figures.js";
import type { ProjectInputs } from "./read.js";
import { projectSettings } from "./settings.js";
import { projectForShow } from "./show.js";

const doc = readFileSync(new URL("../../../../docs/finance.md", import.meta.url), "utf8");
const goldenText = readFileSync(new URL("../../../../examples/projects.entrypad", import.meta.url), "utf8");
const golden = JSON.parse(readFileSync(new URL("../../../../examples/projects.expected.json", import.meta.url), "utf8")) as ProjectSample["expected"];

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

const projects = (r: ParseResult) => r.models.filter((m): m is Model<ProjectInputs> => m.kind === "project");
const flows = (...pairs: [number, number][]): TimedFlow[] => pairs.map(([t, amount]) => ({ t, amount }));
/** Dollars as integer cents. */
const $ = (d: number) => Math.round(d * 100);
/** A rate in basis points, as these tests write rates: bp(900) is 9%. */
const bp = (n: number) => toRate(n * 100);
/** A rate in basis points, to compare with them. */
const inBp = (r: Rate) => r / 100;
const dollars = (cents: number) =>
  `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100).toLocaleString("en-US")}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

describe("docs/finance.md, projects section", () => {
  const start = doc.indexOf("## Projects: NPV and IRR");
  const section = doc.slice(start, doc.indexOf("\n## ", start + 3));
  const blocks = [...section.matchAll(/^```(\w*)\r?\n([\s\S]*?)^```/gm)].map((m) => m[2]!);

  const expectations: ((r: ParseResult) => void)[] = [
    (r) => {
      const [p] = projects(r);
      expect(p).toMatchObject({ name: "Second oven", data: { rate: bp(900) } });
      expect(r.shows.map((s) => s.visual)).toEqual(["npv"]);
      const f = projectFigures(p!.data);
      expect([dollars(f.npv!), formatIrrs(f.irrs), formatYears(f.payback!, 1), formatYears(f.discountedPayback!, 1)]).toEqual([
        "711.32",
        "9.68%",
        "3.0",
        "3.9",
      ]);
      expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    },
    (r) => {
      const [p] = projects(r);
      expect(timedFlows(p!.data).map((f) => [f.t, f.amount])).toEqual([
        [0, -3_000_000],
        [1, 925_075],
        [2, 950_000],
        [4, 1_000_000],
        [5, 800_000],
      ]);
    },
    (r) => {
      const [p] = projects(r);
      expect(formatIrrs(projectFigures(p!.data).irrs)).toBe("-58.32%, 18.98%");
      expect(diagnoseModels(r.models, r.book, r.resolved).map((d) => [d.code, d.severity, d.message])).toEqual([
        [
          "project-multiple-irr",
          "hint",
          "NPV is zero at 2 rates (-58.32%, 18.98%), since the cash flows change sign more than once. Read the IRRs with care, or rely on NPV.",
        ],
      ]);
    },
  ];

  it("has an expectation for every code block", () => expect(blocks).toHaveLength(expectations.length));
  blocks.forEach((text, i) => {
    it(`block ${i + 1}: ${text.split("\n")[0]}`, () => {
      const r = parse(text);
      expect(r.diagnostics).toEqual([]);
      expectations[i]!(r);
    });
  });
});

describe("the project goldens in examples/projects.entrypad", () => {
  // The generator works out the expected figures by scanning every basis point, which takes a second or two.
  it("is what the generator writes, expected figures included", { timeout: 30_000 }, () => {
    const [sample] = projectSamples();
    expect(goldenText.replace(/\r\n/g, "\n")).toBe(sample!.text);
    expect(golden).toEqual(sample!.expected);
  });

  let r: ParseResult;
  beforeAll(() => {
    r = parse(goldenText);
  });

  it("reads every project without a problem", () => {
    expect(r.diagnostics).toEqual([]);
    expect(projects(r).map((p) => p.name)).toEqual(golden.projects.map((p) => p.name));
  });

  for (const [i, want] of golden.projects.entries()) {
    it(`agrees with the independent figures for ${want.name}`, () => {
      const p = projects(r)[i]!;
      const f = projectFigures(p.data);
      const years = (v: ReturnType<typeof payback>, places: number) => (v === undefined ? null : formatYears(v, places));
      expect({
        npv: dollars(f.npv!),
        irrs: f.irrs.map(formatIrr),
        payback: years(f.payback, 1),
        discountedPayback: years(f.discountedPayback, 1),
        paybackFine: years(f.payback, 4),
        discountedPaybackFine: years(f.discountedPayback, 4),
        presentValues: f.presentValues!.map(dollars),
        signChanges: f.signChanges,
      }).toEqual({
        npv: want.npv,
        irrs: want.irrs,
        payback: want.payback,
        discountedPayback: want.discountedPayback,
        paybackFine: want.paybackFine,
        discountedPaybackFine: want.discountedPaybackFine,
        presentValues: want.presentValues,
        signChanges: want.signChanges,
      });
    });
  }

  it("each show npv line draws the project above it", () => {
    expect(r.shows.map((s) => projectForShow(r.models, s)?.name)).toEqual(golden.projects.map((p) => p.name));
  });
});

describe("reading a project block", () => {
  const read = (text: string) => parse(text);
  const at = (text: string, r: ParseResult) => r.diagnostics.map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)]);

  it("reads parentheses, dollar signs and cents, with negative amounts as outflows", () => {
    const r = read('project "Kiosk" rate 7.25%\n  2026 ($12,000.50)\n  2027 $5,000\n  2028 8k\n');
    expect(r.diagnostics).toEqual([]);
    expect(projects(r)[0]!.data.flows.map((f) => f.amount)).toEqual([-1_200_050, 500_000, 800_000]);
    expect(projects(r)[0]!.data.rate).toBe(bp(725));
  });

  it("keeps the exact places of every value, for squiggles and write-back", () => {
    const text = 'project "Oven" rate 9%\n  2026  -48,000\n  2027   14,000\n';
    const p = projects(read(text))[0]!;
    expect(text.slice(p.data.sources.rate.from, p.data.sources.rate.to)).toBe("9%");
    expect(text.slice(p.data.sources.header.from, p.data.sources.header.to)).toBe('project "Oven" rate 9%');
    expect(p.data.flows.map((f) => [text.slice(f.sources.year.from, f.sources.year.to), text.slice(f.sources.amount.from, f.sources.amount.to)])).toEqual([
      ["2026", "-48,000"],
      ["2027", "14,000"],
    ]);
  });

  it("flags a project line it can't read", () => {
    for (const header of ['project "Oven"', "project Oven rate 9%", 'project "Oven" at 9%', 'project "Oven" rate 9% extra']) {
      const text = `${header}\n  2026 -100\n  2027 120\n`;
      const r = read(text);
      expect(at(text, r)).toEqual([["unreadable-line", 'Write the project line as: project "Name" rate 9%', header]]);
      expect(r.models).toEqual([]);
    }
  });

  it("flags a rate it can't read, or one at -100% or below", () => {
    let text = 'project "Oven" rate 9.12555%\n  2026 -100\n  2027 120\n';
    expect(at(text, read(text))).toEqual([
      ["invalid-amount", '"9.12555%" goes beyond a ten-thousandth of a percent; write it to four places at most, e.g. 6.875%', "9.12555%"],
    ]);
    // Four places are fine.
    expect(projects(read('project "Oven" rate 9.1255%\n  2026 -100\n  2027 120\n'))[0]!.data.rate).toBe(91_255);
    text = 'project "Oven" rate -100%\n  2026 -100\n  2027 120\n';
    expect(at(text, read(text))).toEqual([["invalid-amount", "A discount rate must be above -100%", "-100%"]]);
  });

  it("flags cash flow lines it can't read, underlining just the part at fault", () => {
    const text = [
      'project "Oven" rate 9%',
      "  2026 -100",
      "  27 50",
      "  2027 12x",
      "  2028",
      "  2028 10",
      "  2028 10",
      "  2027 5",
      "  2200 5",
    ].join("\n");
    const r = read(text);
    expect(at(text, r)).toEqual([
      ["unreadable-line", '"27" isn\'t a year. Write it in full, e.g. 2027.', "27"],
      ["invalid-amount", '"12x" isn\'t a number', "12x"],
      ["unreadable-line", "Write each year on its own line as: 2027 14,000 (negative for an outflow)", "2028"],
      ["unreadable-line", "2028 is listed more than once", "2028"],
      ["unreadable-line", "2027 is listed after 2028. List the years in order.", "2027"],
      ["unreadable-line", "A project can span at most 100 years from its first year", "2200"],
    ]);
    expect(r.models).toEqual([]);
  });

  it("needs at least two years", () => {
    const text = 'project "Oven" rate 9%\n  2026 -100\n';
    expect(at(text, read(text))).toEqual([
      ["unreadable-line", "A project needs at least two years of cash flows below its project line, the first of them the outlay", 'project "Oven" rate 9%'],
    ]);
  });

  it("ends at a blank line, leaving what follows to the book", () => {
    const r = read('project "Oven" rate 9%\n  2026 -100\n  2027 120\n\n1/2 Sale\n  Cash 50\n    Sales Revenue\n');
    expect(projects(r)).toHaveLength(1);
    expect(r.book.entries).toHaveLength(1);
  });
});

describe("NPV", () => {
  it("discounts each flow by its time from the first year, and rounds once", () => {
    // 100 a year for three years at 10%: 90.909... + 82.644... + 75.131... = 248.685..., rounded once to 248.69.
    expect(npv(flows([0, 0], [1, 10_000], [2, 10_000], [3, 10_000]), bp(1000))).toBe(24_869);
    // Each present value rounded on its own would add up to 248.68, so the
    // one that lost most in rounding (82.6446 to 82.64) takes the cent.
    expect(projectFigures({ rate: bp(1000), flows: [2026, 2027, 2028, 2029].map((year, i) => ({ year, amount: i ? 10_000 : 0, sources: undefined! })), sources: undefined! }).presentValues).toEqual([
      0, 9_091, 8_265, 7_513,
    ]);
  });

  it("comes to exactly the sum of each flow's present value, footed the same way, however long the project", () => {
    let seed = 5;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    for (let i = 0; i < 12; i++) {
      const years = 2 + Math.floor(random() * 99);
      const r = bp(Math.floor(random() * 30_000));
      // Now and then a year is left out.
      let t = -1;
      const f = Array.from({ length: years }, (): TimedFlow => ({ t: (t += t >= 0 && random() < 0.1 ? 2 : 1), amount: Math.round((random() - 0.4) * 1e7) }));
      const each = f.map((x) => mul(fraction(x.amount), discountFactor(r, x.t)));
      expect(npvExact(f, r)).toEqual(sum(each));
      expect(npv(f, r)).toBe(roundHalfUp(sum(each)));
      const inputs = { rate: r, flows: f.map((x) => ({ year: 2026 + x.t, amount: x.amount, sources: undefined! })), sources: undefined! };
      expect(projectFigures(inputs).presentValues).toEqual(footCents(each).parts);
    }
  }, 60_000);

  it("is undefined, not a failure, when too large to show, and runs off the profile on its own side", () => {
    // 30 years of income discounted at -90%: each later year is worth ten times the one before.
    const long = flows([0, -5_000_000], ...Array.from({ length: 29 }, (_, i): [number, number] => [i + 1, 400_000]));
    expect(npv(long, bp(-9_000))).toBeUndefined();
    expect(npv(long, bp(-1_000))).toBe(75_923_370);
    expect(npvProfile(long, [bp(-9_000), bp(-1_000)])).toEqual([
      { rate: bp(-9_000), npv: Infinity },
      { rate: bp(-1_000), npv: 75_923_370 },
    ]);
    expect(npvProfile(flows([0, 5_000_000], ...Array.from({ length: 29 }, (_, i): [number, number] => [i + 1, -400_000])), [bp(-9_000)])[0]!.npv).toBe(-Infinity);
  });

  it("is the plain sum at 0%", () => {
    expect(npv(flows([0, -$(48_000)], [1, $(14_000)], [2, $(16_000)], [3, $(18_000)], [4, $(12_000)]), bp(0))).toBe($(12_000));
  });
});

describe("IRR", () => {
  it("is exact where the zero falls on a whole basis point", () => {
    expect(irrs(flows([0, -10_000], [1, 11_000])).map(inBp)).toEqual([1000]);
    expect(irrs(flows([0, -10_000], [1, 10_050])).map(inBp)).toEqual([50]);
    expect(irrs(flows([0, -10_000], [1, 10_000])).map(inBp)).toEqual([0]);
  });

  it("rounds a zero exactly on the half basis point away from zero, as roundHalfUp does", () => {
    // 20,001 / 20,000 - 1 is 0.005%, half a basis point.
    expect(irrs(flows([0, -20_000], [1, 20_001])).map(inBp)).toEqual([1]);
    expect(irrs(flows([0, -20_000], [1, 19_999])).map(inBp)).toEqual([-1]);
  });

  it("rounds to the nearer basis point either side of the half", () => {
    // 0.0049% and 0.0051%.
    expect(irrs(flows([0, -1_000_000], [1, 1_000_049])).map(inBp)).toEqual([0]);
    expect(irrs(flows([0, -1_000_000], [1, 1_000_051])).map(inBp)).toEqual([1]);
  });

  it("finds the ends of the range, and nothing beyond them", () => {
    expect(irrs(flows([0, -10_000], [1, 1])).map(inBp)).toEqual([-9_999]);
    expect(irrs(flows([0, -10_000], [1, 110_000])).map(inBp)).toEqual([100_000]);
    expect(irrs(flows([0, -10_000], [1, 110_001])).map(inBp)).toEqual([]);
  });

  it("has no answer when the flows never change sign", () => {
    expect(irrs(flows([0, 10_000], [1, 10_000])).map(inBp)).toEqual([]);
    expect(irrs(flows([0, -10_000], [1, 0])).map(inBp)).toEqual([]);
    expect(irrs(flows([0, 0], [1, 0])).map(inBp)).toEqual([]);
  });

  it("finds every root in the range, in order", () => {
    // Quarry extension: -50,000, 40,000, 40,000, -20,000.
    expect(irrs(flows([0, -5_000_000], [1, 4_000_000], [2, 4_000_000], [3, -2_000_000])).map(inBp)).toEqual([-5_832, 1_898]);
    // 10,000 - 50,000x + 60,000x^2 with x = 1 / (1 + r): x is 1/2 or 1/3.
    expect(irrs(flows([0, 1_000_000], [1, -5_000_000], [2, 6_000_000])).map(inBp)).toEqual([10_000, 20_000]);
    // A second root at about 1,045% lies outside the range.
    expect(irrs(flows([0, -200_000], [1, 2_500_000], [2, -2_400_000])).map(inBp)).toEqual([478]);
    // Three roots, at 10%, 20% and 30%: (1.1 - y)(1.2 - y)(1.3 - y) with y = 1 + r, times 1,000.
    expect(irrs(flows([0, -1_000], [1, 3_600], [2, -4_310], [3, 1_716])).map(inBp)).toEqual([1_000, 2_000, 3_000]);
  });

  it("counts a repeated root, where NPV touches zero without changing sign", () => {
    // -(11x - 10)^2: NPV is negative everywhere except exactly 0 at 10%.
    expect(irrs(flows([0, -10_000], [1, 22_000], [2, -12_100])).map(inBp)).toEqual([1_000]);
    // A triple root at 100%: (1 - 2x)^3 = 1 - 6x + 12x^2 - 8x^3.
    expect(irrs(flows([0, 1], [1, -6], [2, 12], [3, -8])).map(inBp)).toEqual([10_000]);
    // A repeated root off the basis point grid still rounds: -(x - 0.9)^2 * 100 has its root at 11.111...%.
    expect(irrs(flows([0, -81], [1, 180], [2, -100])).map(inBp)).toEqual([1_111]);
  });

  it("counts sign changes, skipping zeros", () => {
    expect(signChanges(flows([0, -1], [1, 0], [2, -1], [3, 2], [4, 0], [5, -3]))).toBe(2);
  });
});

describe("payback", () => {
  it("interpolates within the year it is reached", () => {
    // Cumulative -1,000, -600, -100, then 300 in year 3: 2 + 100 / 400 = 2.25.
    const f = flows([0, -1_000], [1, 400], [2, 500], [3, 400]);
    expect(payback(f)).toEqual(fraction(9, 4));
    expect(formatYears(payback(f)!, 1)).toBe("2.3");
    expect(formatYears(payback(f)!, 0)).toBe("2");
  });

  it("counts a missing year as no cash flow", () => {
    // Year 2 is missing: cumulative stays at -200 through it, then 400 arrives in year 3: 2 + 200 / 400.
    expect(payback(flows([0, -1_000], [1, 800], [3, 400]))).toEqual(fraction(5, 2));
  });

  it("is the last time the running total turns non-negative, and none if it ends negative", () => {
    expect(payback(flows([0, -100], [1, 200], [2, -300]))).toBeUndefined();
    // Running total -100, 100, -50, 50: the last crossing is in year 3, 2 + 50 / 100.
    expect(payback(flows([0, -100], [1, 200], [2, -150], [3, 100]))).toEqual(fraction(5, 2));
    // A first year of nothing, or of an inflow, then an outlay.
    expect(payback(flows([0, 0], [1, -100], [2, 200]))).toEqual(fraction(3, 2));
    expect(payback(flows([0, 100], [1, -500], [2, 600]))).toEqual(fraction(5, 3));
  });

  it("is 0 with no outlay, and missing when never reached", () => {
    expect(payback(flows([0, 100], [1, 100]))).toEqual(fraction(0));
    expect(payback(flows([0, -100], [1, 50]))).toBeUndefined();
    expect(paybackOf([])).toBeUndefined();
  });

  it("discounts each flow first for discounted payback", () => {
    // At 100%: -100, then 100/2 = 50, then 200/4 = 50: cumulative reaches 0 at the end of year 2.
    expect(discountedPayback(flows([0, -100], [1, 100], [2, 200]), bp(10_000))).toEqual(fraction(2));
  });
});

describe("settings", () => {
  it("reads the payback places and the rate step from set lines", () => {
    const r = parse('set project.paybackDecimals 3\nset project.rateStep 0.1%\n\nproject "Oven" rate 9%\n  2026 -100\n  2027 120\n');
    expect(r.diagnostics).toEqual([]);
    expect(projectSettings(r.resolved)).toEqual({ paybackDecimals: 3, rateStep: bp(10) });
    expect(projectSettings(defaultSettings())).toEqual({ paybackDecimals: 1, rateStep: bp(25) });
    expect(parse("set project.rateStep 0.3%").diagnostics.map((d) => d.code)).toEqual(["unknown-setting"]);
  });

  it("turns the checks off", () => {
    const r = parse('set diagnostics.project-multiple-irr off\n\nproject "Q" rate 8%\n  2026 -500\n  2027 400\n  2028 400\n  2029 -200\n');
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
  });

  it("flags NPV too large to show as an error on the rate, which a set line can soften", () => {
    const text = `project "Long lease" rate -90%\n${Array.from({ length: 30 }, (_, i) => `  ${2026 + i}  ${i ? "4,000" : "-50,000"}`).join("\n")}\n`;
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    const figures = projectFigures(projects(r)[0]!.data);
    expect([figures.npv, figures.presentValues]).toEqual([undefined, undefined]);
    const found = diagnoseModels(r.models, r.book, r.resolved).filter((d) => d.code === "project-too-large");
    expect(found.map((d) => [d.severity, d.message, text.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
      ["error", "At -90%, NPV comes to more than $90,071,992,547,409.91, the most Entrypad can show", "-90%"],
    ]);
    const softer = parse(`set diagnostics.project-too-large warning\n\n${text}`);
    expect(diagnoseModels(softer.models, softer.book, softer.resolved).find((d) => d.code === "project-too-large")?.severity).toBe("warning");
  });

  it("hints when the IRR lies above 1,000%, and underlines the project line", () => {
    const text = 'project "License" rate 12%\n  2026 -1,000\n  2027 20,000\n';
    const r = parse(text);
    const [d] = diagnoseModels(r.models, r.book, r.resolved);
    expect(d!.code).toBe("project-no-irr");
    expect(text.slice(d!.target.source!.from, d!.target.source!.to)).toBe('project "License" rate 12%');
  });
});

describe("projectChanges", () => {
  const text = '# Oven\nproject "Second oven" rate 9%\n  2026  -48,000\n  2027   14,000\n  2028   16,000\nshow npv\n';
  const model = () => projects(parse(text))[0]!;
  const withData = (change: (d: ProjectInputs) => ProjectInputs) => {
    const m = model();
    return applyChanges(text, projectChanges(text, m, change(m.data)));
  };

  it("rewrites only a changed rate", () => {
    expect(withData((d) => ({ ...d, rate: bp(1075) }))).toBe(text.replace("rate 9%", "rate 10.75%"));
  });

  it("rewrites a changed amount, keeping the column's right edge", () => {
    const next = withData((d) => ({ ...d, flows: d.flows.map((f, i) => (i === 1 ? { ...f, amount: 914_000 } : f)) }));
    expect(next).toBe(text.replace("2027   14,000", "2027    9,140"));
    const longer = withData((d) => ({ ...d, flows: d.flows.map((f, i) => (i === 1 ? { ...f, amount: -12_345_678 } : f)) }));
    expect(longer).toBe(text.replace("2027   14,000", "2027 -123,456.78"));
  });

  it("writes the lines afresh when the years change", () => {
    const next = withData((d) => ({ ...d, flows: [...d.flows, { year: 2030, amount: 500_000, sources: d.flows[0]!.sources }] }));
    expect(next).toBe(text.replace("  2028   16,000\n", "  2028   16,000\n  2030    5,000\n"));
  });

  it("round-trips through the parser", () => {
    const next = withData((d) => ({ ...d, rate: bp(1250), flows: d.flows.map((f) => ({ ...f, amount: f.amount * 2 })) }));
    const again = projects(parse(next))[0]!.data;
    expect([again.rate, again.flows.map((f) => f.amount)]).toEqual([bp(1250), [-9_600_000, 2_800_000, 3_200_000]]);
  });

  it("keeps a right edge and an indentation written with non-breaking spaces", () => {
    const nbsp = text.replace("2027   14,000", "2027   14,000");
    const m = projects(parse(nbsp))[0]!;
    const amount = applyChanges(nbsp, projectChanges(nbsp, m, { ...m.data, flows: m.data.flows.map((f, i) => (i === 1 ? { ...f, amount: 914_000 } : f)) }));
    expect(amount).toBe(text.replace("2027   14,000", "2027    9,140"));
    const indented = text.replace("\n  2026", "\n  2026");
    const first = projects(parse(indented))[0]!;
    const flows = [...first.data.flows, { year: 2030, amount: 500_000, sources: first.data.flows[0]!.sources }];
    expect(applyChanges(indented, projectChanges(indented, first, { ...first.data, flows }))).toContain("16,000\n  2030    5,000\n");
  });

  it("keeps Windows line endings", () => {
    const crlf = text.replace(/\n/g, "\r\n");
    const m = projects(parse(crlf))[0]!;
    const next = applyChanges(crlf, projectChanges(crlf, m, { ...m.data, flows: [...m.data.flows, { year: 2029, amount: 100, sources: m.data.flows[0]!.sources }] }));
    expect(next).toContain("16,000\r\n  2029        1\r\nshow");
  });
});
