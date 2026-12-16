import { applyChanges, balances, defaultSettings, diagnose, diagnoseModels, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { fraction } from "../exact.js";
import { managerialPack } from "../index.js";
import { standardCostChanges } from "./edit.js";
import { standardCostEntries, standardCostShorthand } from "./entries.js";
import type { StandardCostInputs } from "./read.js";
import { standardCostForShow } from "./show.js";
import { varianceSettings } from "./settings.js";
import type { VarianceSettings } from "./settings.js";
import { exceedsShare, formatVariance, variances, wholeDollars } from "./variances.js";

// Registered before the tests are collected, since some blocks are read while collecting.
registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

const lines = (...l: string[]) => l.join("\n");
const read = (text: string, set: Record<string, string> = {}) => {
  const r = parse(text);
  expect(r.diagnostics).toEqual([]);
  const model = r.models.find((m): m is Model<StandardCostInputs> => m.kind === "standard-cost")!;
  const settings = resolveSettings(r.resolved, set).settings;
  return { r, model, settings, figures: variances(model.data, varianceSettings(settings)) };
};

describe("variances", () => {
  it("have no efficiency variance for overhead charged per unit, so the two flexible budgets are the same", () => {
    const { figures } = read(
      lines(
        'standard-cost "Labels" output 1,000',
        '  materials "Card" 1 sheet at 0.10',
        "  variable-overhead 0.05 per unit",
        "  fixed-overhead 2,000 over 800 units",
        '  actual materials "Card" bought 1,000 at 0.10 used 1,000',
        "  actual variable-overhead 56",
        "  actual fixed-overhead 2,000",
      ),
    );
    const o = figures.overhead!;
    expect(o.variable!.efficiency).toBeUndefined();
    expect(o.shown.map((v) => [v.kind, v.cents])).toEqual([
      ["variable-overhead-spending", 600],
      ["fixed-overhead-budget", 0],
      // 2,000 budgeted less 1,000 units at 2.50 applied.
      ["fixed-overhead-volume", -50_000],
    ]);
    expect(o.columns.flexibleActual).toBe(o.columns.flexibleAllowed);
    expect(figures.card.lines.map((l) => l.cents)).toEqual([10, 5, 250]);
  });

  it("show no price variance at purchase when nothing was bought in the period, but one at use", () => {
    const text = lines('standard-cost "Mugs" output 100', '  materials "Glaze" 0.1 lb at 6', '  actual materials "Glaze" used 9.5 at 6.10');
    const atPurchase = read(text).figures.materials[0]!;
    expect(atPurchase.price).toBeUndefined();
    expect(atPurchase.columns.purchase).toBeUndefined();
    // 9.5 lb used against 10 allowed, at 6.00.
    expect(atPurchase.quantity.cents).toBe(-300);
    const atUse = read(text, { "variance.materialsPrice": "use" }).figures.materials[0]!;
    // 9.5 lb at 0.10 over standard.
    expect(atUse.price?.cents).toBe(95);
    expect(atUse.total?.cents).toBe(-205);
    expect(standardCostEntries(read(text).figures).map((e) => e.memo)).toEqual(["Issue Glaze to production"]);
  });

  it("price what was used at the price given for it, at use, even when the purchase was at another price", () => {
    const text = lines('standard-cost "Boxes" output 100', '  materials "Box" 1 each at 0.30', '  actual materials "Box" bought 100 for 31 used 100 at 0.29');
    expect(read(text).figures.materials[0]!.price?.cents).toBe(100);
    expect(read(text, { "variance.materialsPrice": "use" }).figures.materials[0]!.price?.cents).toBe(-100);
  });

  it("take labor paid at a rate as well as for a total", () => {
    const { figures } = read(lines('standard-cost "Packs" output 100', '  labor "Sewing" 1 hour at 20', '  actual labor "Sewing" 110 hours at 19.50'));
    const l = figures.labor[0]!;
    expect([l.rate.cents, l.efficiency.cents, l.total.cents]).toEqual([-5_500, 20_000, 14_500]);
    expect(l.columns).toEqual({ actual: 214_500, actualHours: 220_000, allowed: 200_000 });
  });

  it("round each variance once, foot an element's two parts to its total, and give no letter to a variance that rounds to zero", () => {
    const { figures } = read(
      lines(
        'standard-cost "Rivets" output 3',
        '  materials "Rivet" 1 each at 0.3333',
        '  labor "Press" 0.001 hours at 10',
        '  actual materials "Rivet" bought 3 at 0.3334 used 3',
        '  actual labor "Press" 0.0031 hours at 10',
      ),
    );
    const m = figures.materials[0]!;
    // 3 x 0.0001 = 0.0003 dollars: a variance of 0.03 cents, shown as zero with no letter.
    expect(m.price).toMatchObject({ cents: 0, letter: "" });
    expect(formatVariance(m.price!, "letters", 2)).toBe("0.00");
    expect(formatVariance(m.price!, "signed", 2)).toBe("0.00");
    const l = figures.labor[0]!;
    // Efficiency (0.0031 - 0.003) x 10 = 0.001 dollars, rate 0: the total 0.1 cent rounds to 0.
    expect([l.rate.cents, l.efficiency.cents, l.total.cents, l.efficiency.letter]).toEqual([0, 0, 0, ""]);
  });

  it("foot the card's lines to its total, rounded once", () => {
    const { figures } = read(
      lines('standard-cost "Trio"', '  materials "A" 1 each at 0.335', '  materials "B" 1 each at 0.335', '  materials "C" 1 each at 0.335'),
    );
    // 1.005 rounds to 1.01; the lines round to 0.34 each (1.02), so one gives a cent back: on a tie, the earliest.
    expect(figures.card.cents).toBe(101);
    expect(figures.card.lines.map((l) => l.cents)).toEqual([33, 34, 34]);
    expect(figures.standardCostOfOutput).toBeUndefined();
  });

  it("list the standard lines with no actual line, and leave out overhead it can't analyse", () => {
    const { figures } = read(
      lines(
        'standard-cost "Mugs" output 10',
        '  materials "Clay" 1 lb at 1',
        '  labor "Throwing" 1 hour at 10',
        "  machine 1 hours",
        "  variable-overhead 2 per machine-hour",
        "  fixed-overhead 100 over 10 units",
        '  actual labor "Throwing" 10 hours at 10',
        "  actual variable-overhead 20",
        "  actual fixed-overhead 100",
      ),
    );
    expect(figures.missing.map((m) => [m.line, m.name])).toEqual([
      ["materials", "Clay"],
      ["machine", undefined],
    ]);
    expect(figures.overhead).toBeUndefined();
    expect(figures.labor).toHaveLength(1);
  });

  it("post overhead applied once and share it between variable and fixed overhead by largest remainder", () => {
    const { figures } = read(
      lines(
        'standard-cost "Washers" output 1',
        '  materials "Steel" 1 each at 0.10',
        "  variable-overhead 0.005 per unit",
        "  fixed-overhead 0.01 over 2 units",
        '  actual materials "Steel" used 1 at 0.10',
        "  actual variable-overhead 0.01",
        "  actual fixed-overhead 0.01",
      ),
    );
    const o = figures.overhead!;
    // Half a cent each: one cent applied, and on the tie the earlier share, variable overhead's, gives the cent back.
    expect([o.columns.applied, o.variable!.posted, o.fixed!.posted]).toEqual([1, 0, 1]);
    expect([o.variable!.total.cents, o.fixed!.total.cents, o.total.cents]).toEqual([1, 0, 1]);
    expect(o.shown.reduce((t, v) => t + v.cents, 0)).toBe(o.total.cents);
  });

  it("show money in whole dollars only when every figure is whole dollars", () => {
    const summit = read(lines('standard-cost "A" output 10', '  labor "L" 1 hour at 20', '  actual labor "L" 11 hours for 230'));
    expect(wholeDollars(summit.figures)).toBe(true);
    const cents = read(lines('standard-cost "A" output 10', '  labor "L" 1 hour at 20', '  actual labor "L" 11 hours for 230.50'));
    expect(wholeDollars(cents.figures)).toBe(false);
  });

  it("format a variance with a letter, or signed by its effect on income", () => {
    expect(formatVariance({ cents: 125_000, letter: "U" }, "letters", 0)).toBe("1,250 U");
    expect(formatVariance({ cents: -125_000, letter: "F" }, "letters", 2)).toBe("1,250.00 F");
    expect(formatVariance({ cents: 125_000, letter: "U" }, "signed", 0)).toBe("(1,250)");
    expect(formatVariance({ cents: -125_000, letter: "F" }, "signed", 0)).toBe("1,250");
  });

  it("flag a variance only when it is more than the share, not equal to it", () => {
    expect(exceedsShare(1_000, 1_000, fraction(10_000))).toBe(false);
    expect(exceedsShare(1_001, 1_000, fraction(10_000))).toBe(true);
    expect(exceedsShare(-1_001, 1_000, fraction(10_000))).toBe(true);
    expect(exceedsShare(1, 1_000, fraction(0))).toBe(false);
  });

  it("read the settings, with their defaults", () => {
    const s: VarianceSettings = varianceSettings(defaultSettings());
    expect(s).toEqual({ materialsPrice: "purchase", style: "letters", overheadAnalysis: "four", flagShare: 1_000, priceStep: fraction(1), quantityStep: fraction(10) });
    const set = varianceSettings(resolveSettings({ "variance.priceStep": "0.25", "variance.quantityStep": "1,000", "variance.flagShare": "2%" }).settings);
    expect([set.priceStep, set.quantityStep, set.flagShare]).toEqual([fraction(25), fraction(1_000), 200]);
  });
});

const SUMMIT = lines(
  'book "Summit Trail Packs" period 2027-05-01..2027-05-31',
  "",
  'standard-cost "Summit Trail Packs, May 2027" output 9,500',
  '  materials "Nylon" 2.5 yards at 6.40',
  '  labor "Sewing" 1.2 hours at 22',
  "  variable-overhead 5 per labor-hour",
  "  fixed-overhead 60,000 over 12,000 labor-hours",
  '  actual materials "Nylon" bought 25,000 for 158,750 used 24,100',
  '  actual labor "Sewing" 11,600 hours for $257,520',
  "  actual variable-overhead 59,740",
  "  actual fixed-overhead 61,200",
  "show variances",
);

describe("the variance checks", () => {
  it("find nothing in a block whose variances are all within the share", () => {
    const { r } = read(SUMMIT);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
  });

  it("flag a variance larger than the share of its element's standard cost, on its actual line", () => {
    const { r } = read(SUMMIT, { "variance.flagShare": "2%" });
    const findings = diagnoseModels(r.models, r.book, resolveSettings(r.resolved, { "variance.flagShare": "2%" }).settings);
    // In text order: the volume variance sits on the fixed-overhead line, the others on their actual lines. The budget
    // variance, 1,200 of a 60,000 budget, is exactly 2%, so it isn't flagged.
    expect(findings.map((d) => [d.code, d.severity, d.message, SUMMIT.slice(d.target.source!.from, d.target.source!.to).split(" ").slice(0, 3).join(" ")])).toEqual([
      ["variance-large", "hint", "The fixed overhead volume variance, 3,000 U, is 5.26% of the standard cost allowed (57,000), more than 2%", "fixed-overhead 60,000 over"],
      ["variance-large", "hint", "The variable overhead spending variance, 1,740 U, is 3.05% of the standard cost allowed (57,000), more than 2%", "actual variable-overhead 59,740"],
    ]);
  });

  it("measure the fixed overhead budget variance against the budget, not overhead applied", () => {
    const text = SUMMIT.replace("actual fixed-overhead 61,200", "actual fixed-overhead 61,300");
    const set = { "variance.flagShare": "2%" };
    const { r } = read(text, set);
    const findings = diagnoseModels(r.models, r.book, resolveSettings(r.resolved, set).settings);
    expect(findings.map((d) => d.message)).toContain("The fixed overhead budget variance, 1,300 U, is 2.17% of the budgeted fixed overhead (60,000), more than 2%");
  });

  it("measure a three-way variance against all of overhead", () => {
    const set = { "variance.flagShare": "2%", "variance.overheadAnalysis": "three" };
    const { r } = read(SUMMIT, set);
    const findings = diagnoseModels(r.models, r.book, resolveSettings(r.resolved, set).settings);
    expect(findings.map((d) => d.message)).toEqual([
      "The overhead volume variance, 3,000 U, is 2.63% of the standard cost allowed (114,000), more than 2%",
      "The overhead spending variance, 2,940 U, is 2.58% of the standard cost allowed (114,000), more than 2%",
    ]);
  });

  it("flag each standard line with no actual line, on that line", () => {
    const text = lines(
      'standard-cost "Packs" output 100',
      '  materials "Nylon" 2 yards at 6',
      '  labor "Sewing" 1 hour at 20',
      "  variable-overhead 5 per labor-hour",
      "  fixed-overhead 600 over 120 labor-hours",
    );
    const { r } = read(text);
    expect(diagnoseModels(r.models, r.book, r.resolved).map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to).split(" ")[0]])).toEqual([
      ["variance-missing-actual", '"Nylon" has no actual line, so its variances aren\'t shown. Add one, e.g. actual materials "Nylon" bought 1,000 for 6,400 used 950', "materials"],
      [
        "variance-missing-actual",
        '"Sewing" has no actual line, so its variances and the overhead variances aren\'t shown. Add one, e.g. actual labor "Sewing" 1,000 hours for 22,000',
        "labor",
      ],
      ["variance-missing-actual", "There is no actual variable overhead, so the overhead variances aren't shown. Add it, e.g. actual variable-overhead 59,740", "variable-overhead"],
      ["variance-missing-actual", "There is no actual fixed overhead, so the overhead variances aren't shown. Add it, e.g. actual fixed-overhead 61,200", "fixed-overhead"],
    ]);
  });

  it("expect no actual lines from a card with no output", () => {
    const { r } = read(lines('standard-cost "Card"', '  materials "Nylon" 2 yards at 6'));
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
  });
});

describe("the standard cost entries", () => {
  it("post overhead applied rounded once, so Work in Process is charged the standard cost of the output (the auditor's case)", () => {
    const { figures } = read(
      lines(
        'standard-cost "Lakeview Pottery, mugs" output 5,830',
        '  materials "Clay" 1.75 lb at 0.84',
        '  labor "Throwing" 0.4 hours at 18.50',
        "  machine 0.25 hours",
        "  variable-overhead 3.25 per machine-hour",
        "  fixed-overhead 18,000 over 1,500 machine-hours",
        '  actual materials "Clay" bought 11,000 for 8,800 used 10,350',
        '  actual labor "Throwing" 2,390 hours for 43,515',
        "  actual machine 1,470 hours",
        "  actual variable-overhead 4,869.30",
        "  actual fixed-overhead 17,640",
      ),
    );
    // 1,457.5 standard machine hours at 15.25 is 22,226.875, posted once as 22,226.88.
    expect(figures.overhead!.columns.applied).toBe(2_222_688);
    const wip = standardCostEntries(figures)
      .flatMap((e) => e.lines)
      .filter((l) => l.account === "work-in-process" && l.side === "dr")
      .reduce((t, l) => t + l.amount, 0);
    expect(figures.standardCostOfOutput).toBe(7_393_898);
    expect(wip).toBe(figures.standardCostOfOutput);
  });

  it("post into a book that balances, with Manufacturing Overhead cleared once actual overhead is in, and no findings", () => {
    const { r, figures, settings } = read(SUMMIT);
    const entries = standardCostShorthand(standardCostEntries(figures), settings);
    const actualOverhead = lines("May 31  Actual overhead", "  Manufacturing Overhead  120,940", "      Accounts Payable  120,940");
    const book = parse(`${lines('book "Summit Trail Packs" period 2027-05-01..2027-05-31', "")}\n${actualOverhead}\n\n${entries}\n`).book;
    expect(book.entries).toHaveLength(6);
    expect(diagnose(book)).toEqual([]);
    const balance = (id: string) => balances(book).get(id)?.balance ?? 0;
    expect(balance("manufacturing-overhead")).toBe(0);
    expect(balance("raw-materials")).toBe(16_000_000 - 15_424_000);
    // Work in Process holds the standard cost of the output: 9,500 at 54.40.
    expect(balance("work-in-process")).toBe(51_680_000);
    void r;
  });

  it("write each entry as shorthand, dated with a dash", () => {
    const { figures, settings } = read(SUMMIT);
    expect(standardCostShorthand(standardCostEntries(figures).slice(0, 1), settings)).toBe(
      lines("-      Buy Nylon at standard price", "  Raw Materials                 160,000", "      Materials Price Variance             1,250", "      Accounts Payable                   158,750"),
    );
  });
});

describe("standardCostChanges", () => {
  const { model } = read(SUMMIT);
  const data = model.data;

  it("rewrite only the values that changed, in the form each was written", () => {
    const next: StandardCostInputs = {
      ...data,
      actual: {
        ...data.actual,
        materials: [{ ...data.actual.materials[0]!, used: fraction(24_110), bought: { quantity: fraction(25_000), amount: 15_900_000 } }],
        labor: [{ ...data.actual.labor[0]!, hours: fraction(116_005, 10), amount: 25_753_011 }],
      },
    };
    const text = applyChanges(SUMMIT, standardCostChanges(SUMMIT, model, next));
    expect(text).toBe(
      SUMMIT.replace("used 24,100", "used 24,110").replace("for 158,750", "for 159,000").replace("11,600 hours for $257,520", "11,600.5 hours for $257,530.11"),
    );
  });

  it("write prices to at least two places and up to four, keeping a dollar sign", () => {
    const text = lines('standard-cost "Mugs" output 100', '  materials "Clay" 2 lb at 0.84', '  actual materials "Clay" bought 250 at $0.80 used 210');
    const { model: m } = read(text);
    const next: StandardCostInputs = {
      ...m.data,
      actual: { ...m.data.actual, materials: [{ ...m.data.actual.materials[0]!, bought: { quantity: fraction(250), price: fraction(8_125, 100) } }] },
    };
    expect(applyChanges(text, standardCostChanges(text, m, next))).toBe(text.replace("at $0.80", "at $0.8125"));
    const whole: StandardCostInputs = {
      ...m.data,
      actual: { ...m.data.actual, materials: [{ ...m.data.actual.materials[0]!, bought: { quantity: fraction(250), price: fraction(100) } }] },
    };
    expect(applyChanges(text, standardCostChanges(text, m, whole))).toBe(text.replace("at $0.80", "at $1.00"));
  });

  it("leave the text alone when nothing changed", () => {
    expect(standardCostChanges(SUMMIT, model, data)).toEqual([]);
  });
});

describe("show variances", () => {
  it("draw the block above the line, or the one its option names", () => {
    const text = lines(
      'standard-cost "Summit Trail Packs, May 2027"',
      '  labor "Sewing" 1 hour at 20',
      "",
      'standard-cost "Lakeview Pottery"',
      '  labor "Throwing" 1 hour at 20',
      "",
      "show variances",
      "show variances: Summit Trail Packs, May 2027",
      "show variances: Nowhere",
    );
    const r = parse(text);
    expect(r.shows.map((s) => standardCostForShow(r.models, s)?.name)).toEqual(["Lakeview Pottery", "Summit Trail Packs, May 2027", undefined]);
  });
});
