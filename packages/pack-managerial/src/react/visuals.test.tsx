import { applyChanges, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { shownPackVisuals } from "@entrypad/react";
import type { PackFile, PackVisual } from "@entrypad/react";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withActualUnits, withPeriodSales } from "../budget/edit.js";
import type { FlexibleInputs } from "../budget/flexible-read.js";
import type { BudgetInputs } from "../budget/read.js";
import type { CvpInputs } from "../cvp/read.js";
import { fraction } from "../exact.js";
import { moveJob, nudgeRate, statusDate } from "../job/edit.js";
import type { JobInputs } from "../job/read.js";
import { jobSettings } from "../job/settings.js";
import { jobSetOf } from "../job/show.js";
import type { JobSet } from "../job/show.js";
import { managerialPack } from "../index.js";
import type { StandardCostInputs } from "../variance/read.js";
import { CvpChart } from "./CvpChart.js";
import { FlexibleBudget } from "./FlexibleBudget.js";
import { JobCostFlow } from "./JobCostFlow.js";
import { MasterBudget } from "./MasterBudget.js";
import { VarianceAnalysis } from "./VarianceAnalysis.js";
import { managerialVisuals } from "./visuals.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const examples = new URL("../../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, examples), "utf8").replace(/\r\n/g, "\n");

const fileOf = (text: string): PackFile => {
  const p = parse(text);
  return { book: p.book, models: p.models, settings: p.resolved };
};
const visuals: Record<string, PackVisual> = managerialVisuals;
const EMPTY = 'book "Empty"\n';

// A standard-cost block between the two cvp blocks, so a block's key (its place among all the file's models) isn't its place among its kind.
const MIXED = `cvp "Ridgeline Snowshoes"
  price 120
  variable-cost 78
  fixed-costs 210,000
  sales 7,000 units
show cvp

standard-cost "Lakeview Pottery, mugs" output 5,830
  materials "Clay" 1.75 lb at 0.84
  labor "Throwing" 0.4 hours at 18.50
  variable-overhead 3.25 per labor-hour
  fixed-overhead 18,000 over 2,400 labor-hours
show variances

cvp "Pop-up stall"
  price 10
  variable-cost 4
  fixed-costs 600
show cvp
`;

describe("managerialVisuals, the managerial pack's show names", () => {
  it("names each visual a show line can ask for, and every one is a visual the pack registers", () => {
    expect(Object.keys(managerialVisuals)).toEqual(["cvp", "budget", "flexible-budget", "job-costs", "variances"]);
    expect(Object.keys(managerialVisuals)).toEqual(managerialPack.visuals);
    // Each has its own label, so the editor's regions and Export menus have their own names.
    const labels = Object.values(visuals).map((v) => v.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("lists a file's blocks of each kind in text order, keyed by their place among all its models", () => {
    const file = fileOf(MIXED);
    expect(file.models.map((m) => m.kind)).toEqual(["cvp", "standard-cost", "cvp"]);
    expect(managerialVisuals.cvp.subjects(file)).toEqual([
      { key: "0", label: "Ridgeline Snowshoes" },
      { key: "2", label: "Pop-up stall" },
    ]);
    expect(managerialVisuals.variances.subjects(file)).toEqual([{ key: "1", label: "Lakeview Pottery, mugs" }]);
    for (const v of Object.values(visuals)) expect(v.subjects(fileOf(EMPTY))).toEqual([]);
  });

  it("picks the block a show line names, else the nearest above it, else the first", () => {
    const parsed = parse(`${MIXED}show cvp: ridgeline SNOWSHOES\nshow variances: Lakeview Pottery, mugs\n`);
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const [first, , second, named, variance] = parsed.shows;
    expect(managerialVisuals.cvp.pick(file, first)).toBe("0");
    expect(managerialVisuals.cvp.pick(file, second)).toBe("2");
    expect(managerialVisuals.cvp.pick(file, named)).toBe("0");
    expect(managerialVisuals.cvp.pick(file)).toBe("0");
    // A name with a comma in it, which the show line splits into two options.
    expect(managerialVisuals.variances.pick(file, variance)).toBe("1");
    // A name that matches nothing falls back to the first.
    expect(managerialVisuals.cvp.pick(file, { ...named!, options: ["Nothing like it"] })).toBe("0");
    for (const v of Object.values(visuals)) expect(v.pick(fileOf(EMPTY))).toBeUndefined();
  });

  it("finds the managerial visuals a file's show lines name, once each, in the order first named", () => {
    expect(shownPackVisuals(parse(`${MIXED}show t-accounts\nshow cvp: Pop-up stall\n`).shows, visuals)).toEqual(["cvp", "variances"]);
    expect(shownPackVisuals(parse("show t-accounts\n").shows, visuals)).toEqual([]);
  });

  it("draws nothing when the file has nothing for a visual", () => {
    for (const v of Object.values(visuals)) expect(renderToStaticMarkup(v.render({ file: fileOf(EMPTY), staticRender: true }))).toBe("");
  });
});

describe("each visual drawn by its show name", () => {
  it("cvp draws the picked block as CvpChart does", () => {
    const parsed = parse(read("cvp.entrypad"));
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    for (const subject of managerialVisuals.cvp.subjects(file)) {
      const model = parsed.models[Number(subject.key)] as Model<CvpInputs>;
      const drawn = renderToStaticMarkup(managerialVisuals.cvp.render({ file, subject: subject.key, staticRender: true, maxWidth: 720 }));
      expect(drawn).toBe(renderToStaticMarkup(<CvpChart model={model} settings={parsed.resolved} staticRender maxWidth={720} />));
      expect(drawn).toContain(`aria-label="Cost-volume-profit, ${subject.label}"`);
      expect(drawn).not.toMatch(/data-entrypad-handle/);
    }
  });

  it("budget and flexible-budget draw the picked blocks as MasterBudget and FlexibleBudget do", () => {
    const parsed = parse(read("budgets.entrypad"));
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    expect(managerialVisuals.budget.subjects(file).map((s) => s.label)).toEqual(["Hilltop Trainers 2027", "Hilltop Trainers 2028"]);
    expect(managerialVisuals["flexible-budget"].subjects(file).map((s) => s.label)).toEqual(["Hilltop assembly, March 2027", "Hilltop packing line, June 2027"]);
    const master = parsed.models[Number(managerialVisuals.budget.pick(file))] as Model<BudgetInputs>;
    expect(renderToStaticMarkup(managerialVisuals.budget.render({ file, staticRender: true, maxWidth: 720 }))).toBe(
      renderToStaticMarkup(<MasterBudget model={master} settings={parsed.resolved} staticRender maxWidth={720} />),
    );
    const key = managerialVisuals["flexible-budget"].subjects(file)[1]!.key;
    const flexible = parsed.models[Number(key)] as Model<FlexibleInputs>;
    expect(renderToStaticMarkup(managerialVisuals["flexible-budget"].render({ file, subject: key, staticRender: true, maxWidth: 720 }))).toBe(
      renderToStaticMarkup(<FlexibleBudget model={flexible} settings={parsed.resolved} staticRender maxWidth={720} />),
    );
  });

  it("job-costs draws the file's rate and every job, as JobCostFlow does, as its one subject", () => {
    const parsed = parse(read("cedar-and-pine-cabinetry.entrypad"));
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const jobs = managerialVisuals["job-costs"];
    expect(jobs.picksItself).toBe(true);
    expect(jobs.subjects(file)).toEqual([{ key: "jobs", label: "Cedar & Pine Cabinetry" }]);
    expect(jobs.pick(file, parsed.shows.find((s) => s.visual === "job-costs"))).toBe("jobs");
    expect(renderToStaticMarkup(jobs.render({ file, staticRender: true, maxWidth: 720 }))).toBe(
      renderToStaticMarkup(<JobCostFlow book={parsed.book} models={parsed.models} settings={parsed.resolved} staticRender maxWidth={720} />),
    );
    // A rate with no jobs yet is still something to draw: the visual says what to add.
    expect(jobs.subjects(fileOf('overhead-rate "Plant" 30 per labor-hour\n'))).toHaveLength(1);
  });

  it("variances draws the picked block as VarianceAnalysis does, and passes on controls", () => {
    const parsed = parse(read("variances.entrypad"));
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const key = managerialVisuals.variances.subjects(file)[1]!.key;
    const model = parsed.models[Number(key)] as Model<StandardCostInputs>;
    expect(renderToStaticMarkup(managerialVisuals.variances.render({ file, subject: key, staticRender: true, controls: false, maxWidth: 720 }))).toBe(
      renderToStaticMarkup(<VarianceAnalysis model={model} settings={parsed.resolved} staticRender controls={false} maxWidth={720} />),
    );
  });
});

describe("writing a visual's change back into the text", () => {
  it("cvp, budget, flexible-budget and variances rewrite only the values that changed", () => {
    const cvpText = read("cvp.entrypad");
    const ridgeline = parse(cvpText).models[0] as Model<CvpInputs>;
    const cheaper: CvpInputs = { ...ridgeline.data, products: ridgeline.data.products.map((p) => ({ ...p, price: fraction(12_005) })) };
    expect(applyChanges(cvpText, managerialVisuals.cvp.modelChanges!(cvpText, ridgeline, cheaper))).toBe(cvpText.replace("  price 120\n", "  price 120.05\n"));

    const budgetText = read("budgets.entrypad");
    const models = parse(budgetText).models;
    const hilltop = models[0] as Model<BudgetInputs>;
    expect(applyChanges(budgetText, managerialVisuals.budget.modelChanges!(budgetText, hilltop, withPeriodSales(hilltop.data, 2, 1_810)))).toBe(
      budgetText.replace("sales 1,000 1,200 1,800 1,400", "sales 1,000 1,200 1,810 1,400"),
    );
    const assembly = models.find((m) => m.kind === "flexible-budget") as Model<FlexibleInputs>;
    const after = applyChanges(budgetText, managerialVisuals["flexible-budget"].modelChanges!(budgetText, assembly, withActualUnits(assembly.data, 10_410)));
    expect(after.split("\n").filter((l, i) => l !== budgetText.split("\n")[i])).toEqual(["  actual 10,410 revenue 724,880"]);

    const varianceText = read("variances.entrypad");
    const summit = parse(varianceText).models[0] as Model<StandardCostInputs>;
    const nylon = summit.data.actual.materials.map((a, i) => (i === 0 ? { ...a, used: fraction(24_110) } : a));
    const used: StandardCostInputs = { ...summit.data, actual: { ...summit.data.actual, materials: nylon } };
    expect(applyChanges(varianceText, managerialVisuals.variances.modelChanges!(varianceText, summit, used))).toBe(varianceText.replace("used 24,100", "used 24,110"));
  });

  it("job-costs writes a job moved to Finished Goods as a finished line dated the book's last entry, and a new rate in its own form", () => {
    const text = read("cedar-and-pine-cabinetry.entrypad");
    const parsed = parse(text);
    const set = jobSetOf(parsed.models);
    const j303 = set.jobs[2]!;
    const moved = moveJob(j303.data, "finished", statusDate(parsed.book, j303.data)!)!;
    const jobs = managerialVisuals["job-costs"];
    expect(applyChanges(text, jobs.modelChanges!(text, j303, moved))).toBe(text.replace("  Mar 27  labor 1,500 hours 60\n", "  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n"));

    const rate = set.rate!;
    const higher = nudgeRate(rate.data, 1, jobSettings(parsed.resolved))!;
    expect(applyChanges(text, jobs.modelChanges!(text, rate, higher))).toBe(text.replace("estimated 480,000 over 16,000", "estimated 484,000 over 16,000"));
    // Any other block is left alone.
    expect(jobs.modelChanges!(text, { ...rate, kind: "cvp" }, higher)).toEqual([]);
  });

  it("job-costs hands back only the block a move changed, with its new inputs", () => {
    const parsed = parse(read("cedar-and-pine-cabinetry.entrypad"));
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const changed: [Model, unknown][] = [];
    const drawn = managerialVisuals["job-costs"].render({ file, onModelChange: (model, next) => changed.push([model, next]) }) as ReactElement<{ onChange: (next: JobSet) => void }>;
    const set = jobSetOf(parsed.models);
    const moved = moveJob(set.jobs[1]!.data, "sold", "2027-03-31")!;
    drawn.props.onChange({ ...set, jobs: set.jobs.map((j, i) => (i === 1 ? { ...j, data: moved } : j)) });
    expect(changed).toEqual([[set.jobs[1], moved]]);
    expect((changed[0]![1] as JobInputs).lines.map((l) => l.kind).slice(-2)).toEqual(["finished", "sold"]);
  });
});

describe("one page of managerial visuals", () => {
  it("never gives two elements the same id, nor one a show name, so the editor can draw them all together", () => {
    const text = [read("cedar-and-pine-cabinetry.entrypad"), read("cvp.entrypad"), read("budgets.entrypad"), read("variances.entrypad")].join("\n");
    const file = fileOf(text);
    const page = Object.values(visuals).map((v) => v.render({ file, staticRender: true, maxWidth: 720 }));
    for (const [name, v] of Object.entries(visuals)) expect(v.subjects(file).length, name).toBeGreaterThan(0);
    const ids = page.flatMap((el) => [...renderToStaticMarkup(el).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
    const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(ids.length).toBeGreaterThan(50);
    expect([...new Set(twice)]).toEqual([]);
    // The editor gives each visual's section its show name as an id.
    expect(ids.filter((id) => Object.hasOwn(visuals, id))).toEqual([]);
  });
});
