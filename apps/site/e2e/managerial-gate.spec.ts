import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { budgetShorthand, flexibleShorthand, hilltopCases, workBudget, workFlexible } from "../../../examples/budgets.ts";
import type { BudgetCase, ExpectedBudget, ExpectedFlexible, FlexibleSpec } from "../../../examples/budgets.ts";
import { cvpCase, cvpShorthand, expectedFor as cvpFigures } from "../../../examples/cvp.ts";
import type { CvpCase, ExpectedCvp } from "../../../examples/cvp.ts";
import { jobCase, jobSamples, workJobs } from "../../../examples/jobs.ts";
import type { Case as JobCase, ExpectedJobCase } from "../../../examples/jobs.ts";
import { expectedFor as varianceFigures, varianceCase, varianceShorthand } from "../../../examples/variances.ts";
import type { CaseSpec as VarianceCase, ExpectedCase as ExpectedVariances } from "../../../examples/variances.ts";
import { encodeBook } from "../src/share.js";
import { Finger } from "./finger.js";
import type { Point } from "./helpers.js";
import { center, dragInSteps, waitForSettled } from "./helpers.js";

/**
 * A managerial accounting demo, from end to end. Ridgeline Snowshoes opens
 * from the editor's example list; Hilltop Trainers' master and flexible
 * budgets, Cedar & Pine Cabinetry's month of job costs and Summit Trail
 * Packs' standard costs open from share links, as the generators write
 * them. Every figure the five visuals show is checked against the
 * generators' goldens, which are worked out without Entrypad's code, with
 * the status reading "No problems". Then one handle in each is dragged (the
 * price, a quarter's sales, the actual activity, a job card and the nylon
 * corner), and the figures are checked again against the generators run on
 * the values the drag wrote. On a phone, the same with a finger.
 */

const RIDGELINE = cvpCase("Ridgeline Snowshoes");
const { budget: HILLTOP, flexible: ASSEMBLY } = hilltopCases();
const CEDAR = jobCase("cedar-and-pine-cabinetry");
const SUMMIT = varianceCase("Summit Trail Packs, May 2027");

/** A block from a generator's file: from its keyword line to its show line. */
const block = (text: string, start: string, show: string) => {
  const at = text.indexOf(start);
  return text.slice(at, text.indexOf(show, at) + show.length);
};

const HILLTOP_TEXT = `book "Hilltop Trainers"\n\n${budgetShorthand(HILLTOP.spec)}\n\n${flexibleShorthand(ASSEMBLY)}\n`;
const CEDAR_TEXT = jobSamples().files.find((f) => f.slug === CEDAR.slug)!.text;
const SUMMIT_TEXT = `book "Summit Trail Packs"\n\n${block(varianceShorthand(SUMMIT.file), `standard-cost "${SUMMIT.name}"`, "show variances")}\n`;

const section = (page: Page, name: string) => page.locator(`section#${name}`);
const text = (page: Page) => page.evaluate(() => window.__editor.text());
const line = (page: Page, start: string) => text(page).then((t) => t.split("\n").find((l) => l.startsWith(start)) ?? "");
const findings = (page: Page) => page.evaluate(() => window.__editor.analysis().findings.map((f) => `${f.severity} ${f.code}`));

/** The text drawn in an element: its own if it is a `<text>`, otherwise each `<text>` whose nearest element with an id is this one, blanks left out. */
const texts = (page: Page, id: string) =>
  page.evaluate((id) => {
    const el = document.getElementById(id);
    if (!el) return [`no #${id}`];
    if (el.tagName === "text") return [(el.textContent ?? "").trim()];
    return [...el.querySelectorAll("text")].filter((t) => t.closest("[id]") === el).map((t) => (t.textContent ?? "").trim()).filter(Boolean);
  }, id);
const title = (page: Page, id: string) => page.locator(`#${id} > title`);

/** A golden amount as the visuals show it: in whole dollars when `whole`, and negatives in parentheses. */
const shown = (golden: string, whole = false) => {
  const t = whole ? golden.replace(/\.00(?=( [FU])?$)/, "") : golden;
  return t.startsWith("-") ? `(${t.slice(1)})` : t;
};
/** A visual drops the cents from a group of figures when every one of them is whole. */
const allWhole = (amounts: string[]) => amounts.every((a) => /\.00( [FU])?$/.test(a));
/** Written dollars ("78", "120.05") as a price to the cent. */
const price = (written: string) => Number(written.replace(/,/g, "")).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "6,400.00" or "-6,400.00" to cents. */
const cents = (golden: string) => Math.round(Number(golden.replace(/,/g, "")) * 100);
const dollars = (c: number) => `${c < 0 ? "-" : ""}${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const units = (n: number) => n.toLocaleString("en-US");

async function open(page: Page, path: string, names: string[]): Promise<void> {
  await page.goto(path);
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
  // A phone shows one pane at a time: the visuals have a tab of their own.
  if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").click();
  for (const name of names) await expect(section(page, name).locator("svg").first()).toBeVisible();
}

const shareLink = (book: string) => `/editor/#${encodeBook(book)}`;

/** The status reads "No problems", nothing but hints is found, and the visuals draw no squiggle beyond `squiggles`. */
async function expectQuiet(page: Page, names: string[], squiggles = 0): Promise<void> {
  await expect(page.locator("#status")).toHaveText("No problems");
  expect((await findings(page)).filter((f) => !f.startsWith("hint "))).toEqual([]);
  let drawn = 0;
  for (const name of names) drawn += await section(page, name).locator("[data-entrypad-layer='diagnostics']").count();
  expect(drawn).toBe(squiggles);
}

async function grab(target: Locator): Promise<Point> {
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await waitForSettled(target);
  return center(target);
}

/** The lines of the text that differ, line for line, when the count is the same. */
function changedLines(before: string, after: string): string[] {
  const was = before.split("\n");
  const now = after.split("\n");
  expect(now.length).toBe(was.length);
  return now.filter((l, i) => l !== was[i]);
}

// Cost-volume-profit.

async function expectCvp(page: Page, c: CvpCase, g: ExpectedCvp): Promise<void> {
  await expect(section(page, "cvp")).toContainText(`${c.name}: cost-volume-profit`);
  const level = g.level!;
  const whole = allWhole([level.sales, level.variableCosts, level.margin, level.fixedCosts, level.income]);
  const target = g.target!;
  const safety = g.marginOfSafety!;
  const figures: [string, string][] = [
    ["sales", shown(level.sales, whole)],
    ["variable-costs", shown(level.variableCosts, whole)],
    ["margin", shown(level.margin, whole)],
    ["fixed-costs", shown(level.fixedCosts, whole)],
    ["income", shown(level.income, whole)],
    ["ratio", g.marginRatio],
    ["break-even-units", g.breakEven.units],
    ["break-even-sales", g.breakEven.sales],
    ["target", shown(`${c.target!.split(" ")[0]}.00`, true)],
    ["target-before-tax", shown(target.beforeTax, true)],
    ["target-units", target.units],
    ["target-sales", target.sales],
    ["safety", safety.percent],
    ["safety-units", shown(safety.units)],
    ["safety-dollars", shown(safety.dollars)],
    ["leverage", g.leverage!],
  ];
  for (const [key, want] of figures) await expect(page.locator(`#cvp-value-${key}`), key).toHaveText(want);
  // The statement's per unit column.
  await expect.poll(() => texts(page, "cvp-row-sales")).toEqual(["Sales", price(c.single!.price)]);
  await expect.poll(() => texts(page, "cvp-row-variable-costs")).toEqual(["Variable costs", price(c.single!.variableCost)]);
  await expect.poll(() => texts(page, "cvp-row-margin")).toEqual(["Contribution margin", g.marginPerUnit!]);
  // The chart's markers and what they say.
  await expect.poll(() => texts(page, "cvp-break-even")).toEqual([`Break-even ${g.breakEven.units} units`, `${g.breakEven.sales} of sales`]);
  await expect(title(page, "cvp-break-even")).toHaveText(`Break-even: ${g.breakEven.units} units, sales of ${g.breakEven.sales}`);
  await expect.poll(() => texts(page, "cvp-target")).toEqual([`Target ${target.units}`]);
  await expect(title(page, "cvp-target")).toHaveText(`Target: ${target.units} units, sales of ${target.sales}`);
  await expect.poll(() => texts(page, "cvp-safety")).toEqual([`Margin of safety ${shown(safety.units)}`]);
  await expect(title(page, "cvp-safety")).toHaveText(`Margin of safety: ${shown(safety.units)} units, ${shown(safety.dollars)}, ${safety.percent} of sales`);
  await expect.poll(() => texts(page, "cvp-handle-sales")).toEqual([level.units]);
  await expect(page.locator('#cvp [data-entrypad-handle="price"]')).toHaveAttribute("aria-valuetext", `${price(c.single!.price)} dollars a unit`);
}

const nowCvp = async (page: Page): Promise<CvpCase> => ({ ...RIDGELINE, single: { ...RIDGELINE.single!, price: (await line(page, "  price ")).trim().split(" ")[1]! } });

// Master and flexible budgets.

/** A master budget's figure by the id its text carries: a schedule line and period (`cash.ending@2`, `sales.units@year`) or a statement line (`statement.netIncome`). */
function budgetCell(g: ExpectedBudget, id: string): string | undefined {
  if (id.startsWith("statement.")) return g.statements[id.slice("statement.".length)];
  const [row, at] = id.split("@");
  const values = g.rows[row!];
  return values && (at === "year" ? values[values.length - 1] : values[Number(at)]);
}

/** Every schedule and statement figure the master budget draws, against the golden: the ones that differ. */
async function budgetMismatches(page: Page, g: ExpectedBudget): Promise<string[]> {
  const drawn = await page.locator("#budget text[data-entrypad-cell]").evaluateAll((els) => els.map((el) => [el.getAttribute("data-entrypad-cell")!, (el.textContent ?? "").trim()] as const));
  const wrong = drawn.flatMap(([id, figure]) => {
    const want = budgetCell(g, id);
    return want === figure ? [] : [`${id} shows "${figure}", the golden has "${want}"`];
  });
  return drawn.length < 40 ? [`only ${drawn.length} figures drawn`, ...wrong] : wrong;
}

async function expectBudget(page: Page, g: ExpectedBudget, narrow = false): Promise<void> {
  await expect(section(page, "budget")).toContainText(`${g.name}: master budget`);
  await expect.poll(() => budgetMismatches(page, g)).toEqual([]);
  for (const [key, want] of [
    ["sales", g.statements.sales],
    ["net-income", g.statements.netIncome],
    ["ending-cash", g.statements.cash],
    ["unit-cost", g.unitCost.total],
  ] as const) {
    await expect(page.locator(`#mb-value-${key}`), key).toHaveText(want!);
  }
  const u = g.unitCost;
  const unitCost = ["Unit product cost", `Materials ${u.materials}, labor ${u.labor}, overhead ${u.overhead}, total ${u.total}`];
  await expect.poll(() => texts(page, "mb-unit-cost")).toEqual(narrow ? unitCost : [...unitCost, `Overhead rate ${g.overheadRate} per labor-hour`]);
  // The sales and cash charts: each period's units sold, and its ending cash with what was borrowed or repaid.
  for (const [k, period] of g.periods.entries()) {
    await expect.poll(() => texts(page, `mb-sales-${k}`)).toEqual([g.rows["sales.units"]![k], period]);
    const borrowed = g.rows["cash.borrowing"]![k]!;
    const repaid = g.rows["cash.repayment"]![k]!;
    const moves = [borrowed !== "0" && `; borrowed ${borrowed}`, repaid !== "0" && `; repaid ${repaid}`].filter(Boolean).join("");
    await expect(title(page, `mb-cash-${k}`)).toHaveText(`${period}: ending cash ${g.rows["cash.ending"]![k]}${moves}`);
  }
}

/** Opens every schedule, so each of its lines is drawn. */
async function openSchedules(page: Page): Promise<void> {
  const closed = page.locator('#budget [data-entrypad-toggle][aria-expanded="false"]');
  while ((await closed.count()) > 0) {
    const n = await closed.count();
    await closed.first().click();
    await expect(closed).toHaveCount(n - 1);
  }
}

const nowBudget = async (page: Page): Promise<BudgetCase> => {
  const sales = /^ {2}sales ([\d, ]+?) next /.exec(await line(page, "  sales "))![1]!.split(" ").map((n) => Number(n.replace(/,/g, "")));
  return { ...HILLTOP, spec: { ...HILLTOP.spec, sales } };
};

async function expectFlexible(page: Page, f: FlexibleSpec, g: ExpectedFlexible): Promise<void> {
  const actual = f.actual!.units;
  await expect(section(page, "flexible-budget")).toContainText(`${f.name}: flexible budget`);
  await expect.poll(() => texts(page, "fb-title")).toEqual([`${f.name}: flexible budget`, `Performance report at ${units(actual)} units`]);
  const rowId = (table: string, key: string) => `fb-${table}-${key.replace(/\./g, "-")}`;
  for (const [key, values] of Object.entries(g.levels)) await expect.poll(() => texts(page, rowId("levels", key)).then((t) => t.slice(1)), `${key} by level`).toEqual(values);
  for (const [key, values] of Object.entries(g.report!)) await expect.poll(() => texts(page, rowId("report", key)).then((t) => t.slice(1)), `${key} in the report`).toEqual(values);
  // No row is drawn that the golden doesn't have.
  await expect(page.locator('#flexible-budget g[id^="fb-levels-"]:not([id$="-head"])')).toHaveCount(Object.keys(g.levels).length);
  await expect(page.locator('#flexible-budget g[id^="fb-report-"]:not([id$="-head"])')).toHaveCount(Object.keys(g.report!).length);
  const income = g.levels.operatingIncome!;
  for (const [i, n] of f.levels.entries()) await expect(title(page, `fb-level-${i}`)).toHaveText(`At ${units(n)} units, operating income is ${income[i]}`);
  const report = g.report!.operatingIncome!;
  await expect(title(page, "fb-planned")).toHaveText(`Planned: ${units(f.planned!)} units, operating income ${report[0]}`);
  await expect(title(page, "fb-actual")).toContainText(`Actual activity, ${units(actual)} units: the flexible budget's operating income is ${report[2]}.`);
  await expect.poll(() => texts(page, "fb-actual")).toEqual([`Actual ${units(actual)}`]);
}

const nowFlexible = async (page: Page): Promise<FlexibleSpec> => {
  const units = Number(/^ {2}actual ([\d,]+) revenue /.exec(await line(page, "  actual "))![1]!.replace(/,/g, ""));
  return { ...ASSEMBLY, actual: { ...ASSEMBLY.actual!, units } };
};

// Job costs.

const STAGES = [
  { name: "Work in Process", key: "workInProcess", status: "in process" },
  { name: "Finished Goods", key: "finishedGoods", status: "finished" },
  { name: "Cost of Goods Sold", key: "costOfGoodsSold", status: "sold" },
] as const;

/** The job costs against the golden for the jobs as written, `g`, and the book against the golden it was written from, `book`. */
async function expectJobs(page: Page, k: JobCase, g: ExpectedJobCase, book: ExpectedJobCase): Promise<void> {
  const whole = allWhole([...STAGES.flatMap((s) => [g.atEnd[s.key], book.atEnd[s.key]]), g.actual, g.atEnd.applied, ...g.jobs.map((j) => j.cost)]);
  const money = (golden: string) => shown(golden, whole);
  await expect.poll(() => texts(page, "jc-title")).toEqual([`${g.business}: job costs`, `At ${new Date(g.period.end).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${k.year} · Overhead ${g.rate}`]);
  for (const [i, s] of STAGES.entries()) {
    const jobs = g.atEnd[s.key];
    const inBook = book.atEnd[s.key];
    const difference = cents(inBook) - cents(jobs);
    await expect(title(page, `jc-head-${i}`), s.name).toHaveText(
      `${s.name}: jobs ${money(jobs)}, book ${money(inBook)}${difference === 0 ? ", in agreement" : `, a difference of ${money(dollars(difference))}`}`,
    );
    await expect.poll(() => texts(page, `jc-head-${i}`).then((t) => [t[2], t[4]]), s.name).toEqual([money(jobs), money(inBook)]);
  }
  // Each job's card, and its cost sheet in the tables read out to screen readers.
  for (const job of g.jobs) {
    await expect(page.locator(`#jc-card-${job.number.toLowerCase()} text`)).toContainText(`${job.number} ${money(job.cost)}`);
  }
  const sheets = page.locator("#job-costs table").filter({ has: page.locator("caption", { hasText: "Job cost sheets" }) });
  await expect(sheets.locator("tbody tr")).toHaveText(
    g.jobs.map((j) => {
      const described = k.jobs.find((x) => x.number === j.number)!.description ?? "";
      return [j.number, described, j.materials, j.labor, j.overhead, j.cost, STAGES.find((s) => s.status === j.status)!.name].join("");
    }),
  );
  const issued = g.jobs.reduce((t, j) => t + cents(j.materials), 0);
  await expect(title(page, "jc-raw")).toContainText(`materials issued to jobs ${money(dollars(issued))}`);
  // Manufacturing Overhead: actual against applied, and what is left.
  await expect.poll(() => texts(page, "jc-overhead").then((t) => t.at(-1))).toBe(money(g.actual));
  await expect(page.locator("#jc-applied")).toHaveText(money(g.atEnd.applied));
  const under = cents(g.underapplied);
  await expect.poll(() => texts(page, "jc-result").then((t) => t[0])).toBe(under === 0 ? "Fully applied" : `${under > 0 ? "Underapplied" : "Overapplied"} ${money(dollars(Math.abs(under)))}`);
  await expect(page.locator('#job-costs [data-entrypad-handle="rate"]')).toHaveAttribute("aria-valuetext", g.rate);
}

/** A job moved to Finished Goods on the last day of the month, as a drag writes it. */
const finishedAtMonthEnd = (k: JobCase, number: string): JobCase => ({
  ...k,
  jobs: k.jobs.map((j) => (j.number === number ? { ...j, lines: [...j.lines, { day: 31, kind: "finished" as const }] } : j)),
});

// Standard costs and variances.

async function expectVariances(page: Page, c: VarianceCase, g: ExpectedVariances, narrow = false): Promise<void> {
  const m = g.materials[0]!.atPurchase;
  const l = g.labor[0]!;
  const o = g.overhead;
  const variances = [m.price, m.quantity, l.rate, l.efficiency, l.total, ...Object.values(o.fourWay)].map((v) => v.amount);
  const columns = [...m.columns.purchase, ...m.columns.usage, ...l.columns, ...Object.values(o.columns), g.card.output];
  const whole = allWhole([...variances, ...columns]);
  const money = (golden: string) => shown(golden, whole);
  await expect(section(page, "variances")).toContainText(c.name);
  await expect(page.locator("#var-value-per-unit")).toHaveText(g.card.perUnit);
  await expect(page.locator("#var-value-output")).toHaveText(money(g.card.output));
  await expect(page.locator("#var-value-net")).toHaveText(money(g.net.atPurchase.shown));
  // The standard cost card: each line's cost per unit, the total, and the standard cost of the output.
  await expect.poll(() => texts(page, "var-card").then((t) => t.filter((s) => /^[\d,]+\.?\d*$/.test(s)))).toEqual([...g.card.lines.map((x) => x.perUnit), g.card.perUnit, money(g.card.output)]);

  // Materials, with the price variance at purchase.
  const nylon = c.materials[0]!;
  const sp = price(nylon.price);
  await expect.poll(() => texts(page, "var-materials-0-standard")).toEqual([`Standard ${g.materials[0]!.allowed} at ${sp}`]);
  await expect.poll(() => texts(page, "var-materials-0-gap-price")).toEqual([`Price ${money(m.price.shown)}`]);
  await expect.poll(() => texts(page, "var-materials-0-gap-quantity")).toEqual([`Quantity ${money(m.quantity.shown)}`]);
  await expect.poll(() => texts(page, "var-materials-0-price-label")).toEqual([`Price ${money(m.price.shown)}`]);
  await expect.poll(() => texts(page, "var-materials-0-quantity-label")).toEqual([`Quantity ${money(m.quantity.shown)}`]);
  const bought = nylon.bought!.quantity;
  for (const [id, by, figure] of [
    ["bought-standard", `${bought} × ${sp}`, m.columns.purchase[1]!],
    ["used-standard", `${nylon.used} × ${sp}`, m.columns.usage[0]!],
    ["allowed", `${g.materials[0]!.allowed} × ${sp}`, m.columns.usage[1]!],
  ] as const) {
    await expect.poll(() => texts(page, `var-materials-0-col-${id}`).then((t) => t.slice(1)), id).toEqual([by, money(figure)]);
  }
  await expect.poll(() => texts(page, "var-materials-0-col-bought-actual").then((t) => t[2])).toBe(money(m.columns.purchase[0]!));

  // Labour.
  const sewing = c.labor[0]!;
  const sr = price(sewing.rate);
  await expect.poll(() => texts(page, "var-labor-0-standard")).toEqual([`Standard ${l.allowed} at ${sr}`]);
  for (const [id, words, v] of [
    ["gap-price", "Rate", l.rate],
    ["gap-quantity", "Efficiency", l.efficiency],
    ["gap-total", "Total", l.total],
  ] as const) {
    await expect.poll(() => texts(page, `var-labor-0-${id}`), id).toEqual([`${words} ${money(v.shown)}`]);
  }
  for (const [i, id] of ["actual", "actual-standard", "allowed"].entries()) {
    await expect.poll(() => texts(page, `var-labor-0-col-${id}`).then((t) => t[2]), id).toBe(money(l.columns[i]!));
  }
  await expect.poll(() => texts(page, "var-labor-0-col-allowed").then((t) => t[1])).toBe(`${l.allowed} × ${sr}`);

  // Overhead, four ways.
  for (const [id, figure] of [
    ["actual", o.columns.actual],
    ["flexible-actual", o.columns.flexibleActual],
    ["flexible-allowed", o.columns.flexibleAllowed],
    ["applied", o.columns.applied],
  ] as const) {
    await expect.poll(() => texts(page, `var-overhead-col-${id}`).then((t) => t.at(-1)), id).toBe(money(figure));
  }
  const four = o.fourWay;
  await expect.poll(() => texts(page, "var-overhead-gap-0")).toEqual(["Variable spending", money(four.variableSpending.shown), "Fixed budget", money(four.fixedBudget.shown)]);
  await expect.poll(() => texts(page, "var-overhead-gap-1")).toEqual(["Variable efficiency", money(four.variableEfficiency.shown)]);
  await expect.poll(() => texts(page, "var-overhead-gap-2")).toEqual(["Volume", money(four.fixedVolume.shown)]);
  expect(cents(o.total)).toBeGreaterThan(0);
  await expect(page.locator("#var-overhead-total")).toHaveText(`Underapplied overhead ${money(o.total)} U`);
  if (!narrow) await expect.poll(() => texts(page, "var-overhead").then((t) => t[1])).toBe(`Base allowed ${o.allowedBase.variable}, used ${sewing.actualHours}`);

  // The standard cost entries, listed on request.
  const show = section(page, "variances").getByRole("button", { name: "Show standard cost entries" });
  await show.click();
  const list = page.locator("#variances table").filter({ has: page.locator("caption", { hasText: "Standard cost entries" }) });
  await expect(list.locator("tbody th")).toHaveText(g.entries.map((e) => e.memo));
  await expect(list.locator("tbody tr:not(:first-child)")).toHaveText(g.entries.flatMap((e) => e.lines.map((x) => `${x.account}${x.debit ? money(x.debit) : ""}${x.credit ? money(x.credit) : ""}`)));
  await section(page, "variances").getByRole("button", { name: "Hide standard cost entries" }).click();
}

const nowVariances = async (page: Page): Promise<VarianceCase> => {
  const [, bought, paid, used] = /^ {2}actual materials "Nylon" bought ([\d,]+) for ([\d,.]+) used ([\d,]+)$/.exec(await line(page, '  actual materials "Nylon"'))!;
  const nylon = SUMMIT.materials[0]!;
  return { ...SUMMIT, materials: [{ ...nylon, bought: { ...nylon.bought, quantity: bought!, for: paid! }, used: used! }] };
};

// The tests.

/** The five areas, each opened, checked, dragged once and checked again. */
interface Area {
  name: string;
  open: (page: Page) => Promise<void>;
  sections: string[];
  /** Squiggles drawn while every check is quiet: hints the visuals show. */
  hints: number;
  check: (page: Page, narrow: boolean) => Promise<void>;
  handle: (page: Page) => Locator;
  /** Where the drag ends, from where it starts. */
  to: (page: Page, from: Point) => Promise<Point>;
  /** What the drag wrote, and the figures checked again for it. */
  after: (page: Page, before: string, narrow: boolean) => Promise<void>;
}

const by = (dx: number, dy: number) => async (_page: Page, from: Point) => ({ x: from.x + dx, y: from.y + dy });

const AREAS: Area[] = [
  {
    name: "cost-volume-profit, from the example list",
    open: async (page) => {
      await open(page, "/editor/?example=ridgeline", ["cvp"]);
      await expect(page.locator("#example")).toHaveValue("ridgeline");
      // The example is the generator's block as written.
      expect(await text(page)).toContain(block(cvpShorthand().cvp, `cvp "${RIDGELINE.name}"`, "show cvp"));
    },
    sections: ["cvp"],
    hints: 0,
    check: (page) => expectCvp(page, RIDGELINE, cvpFigures(RIDGELINE)),
    handle: (page) => page.locator('#cvp [data-entrypad-handle="price"]'),
    to: by(0, -40),
    after: async (page, before) => {
      expect(changedLines(before, await text(page))).toEqual([await line(page, "  price ")]);
      const now = await nowCvp(page);
      expect(now.single!.price).not.toBe(RIDGELINE.single!.price);
      await expectCvp(page, now, cvpFigures(now));
    },
  },
  {
    name: "the master budget",
    open: (page) => open(page, shareLink(HILLTOP_TEXT), ["budget", "flexible-budget"]),
    sections: ["budget", "flexible-budget"],
    hints: 0,
    check: async (page, narrow) => {
      await openSchedules(page);
      const g = workBudget(HILLTOP);
      if (!narrow) return expectBudget(page, g);
      // A phone shows one period beside the year: each in turn.
      for (const k of g.periods.keys()) {
        await page.locator(`#mb-period-${k}`).click();
        await expect(page.locator(`#mb-period-${k}`)).toHaveAttribute("aria-pressed", "true");
        await expectBudget(page, g, true);
      }
    },
    handle: (page) => page.locator("#mb-sales-1 rect").nth(1),
    to: by(0, -30),
    after: async (page, before, narrow) => {
      expect(changedLines(before, await text(page))).toEqual([await line(page, "  sales ")]);
      const now = await nowBudget(page);
      expect(now.spec.sales[1]).not.toBe(HILLTOP.spec.sales[1]);
      await expectBudget(page, workBudget(now), narrow);
    },
  },
  {
    name: "the flexible budget",
    open: (page) => open(page, shareLink(HILLTOP_TEXT), ["budget", "flexible-budget"]),
    sections: ["budget", "flexible-budget"],
    hints: 0,
    check: (page) => expectFlexible(page, ASSEMBLY, workFlexible(ASSEMBLY)),
    handle: (page) => page.locator('#flexible-budget [data-entrypad-handle="actual"] rect').nth(1),
    to: by(40, 0),
    after: async (page, before) => {
      expect(changedLines(before, await text(page))).toEqual([await line(page, "  actual ")]);
      const now = await nowFlexible(page);
      expect(now.actual!.units).not.toBe(ASSEMBLY.actual!.units);
      await expectFlexible(page, now, workFlexible(now));
    },
  },
  {
    name: "job costs",
    open: (page) => open(page, shareLink(CEDAR_TEXT), ["job-costs"]),
    sections: ["job-costs"],
    // The hint that underapplied overhead could be prorated.
    hints: 1,
    check: (page) => expectJobs(page, CEDAR, workJobs(CEDAR), workJobs(CEDAR)),
    // J-303, in process, onto Finished Goods.
    handle: (page) => page.locator('#job-costs [data-entrypad-job="2"]'),
    to: async (page, from) => ({ x: (await center(page.locator("#jc-head-1"))).x, y: from.y }),
    after: async (page, before) => {
      expect(await text(page)).toBe(before.replace("  Mar 27  labor 1,500 hours 60\n", "  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n"));
      const now = finishedAtMonthEnd(CEDAR, "J-303");
      await expectJobs(page, now, workJobs(now), workJobs(CEDAR));
      // The book was written for the jobs as they were, so its Work in Process and Finished Goods now differ from the jobs'.
      expect((await findings(page)).filter((f) => !f.startsWith("hint ")).sort()).toEqual(["warning job-finished-goods-mismatch", "warning job-wip-mismatch"]);
    },
  },
  {
    name: "standard cost variances",
    open: (page) => open(page, shareLink(SUMMIT_TEXT), ["variances"]),
    sections: ["variances"],
    hints: 0,
    check: (page, narrow) => expectVariances(page, SUMMIT, varianceFigures(SUMMIT), narrow),
    handle: (page) => page.locator('#variances [data-entrypad-handle="materials-0"]'),
    to: by(40, 0),
    after: async (page, before, narrow) => {
      expect(changedLines(before, await text(page))).toEqual([await line(page, '  actual materials "Nylon"')]);
      const now = await nowVariances(page);
      expect(now.materials[0]!.used).not.toBe(SUMMIT.materials[0]!.used);
      await expectVariances(page, now, varianceFigures(now), narrow);
    },
  },
];

test.describe("managerial accounting in the editor", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  for (const area of AREAS) {
    test(`${area.name} matches the goldens with every check quiet, and again after a drag`, async ({ page }) => {
      test.setTimeout(120_000);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await area.open(page);
      await expectQuiet(page, area.sections, area.hints);
      await area.check(page, false);
      const before = await text(page);
      const from = await grab(area.handle(page));
      await dragInSteps(page, from, await area.to(page, from), 12);
      await expect.poll(() => text(page), area.name).not.toBe(before);
      await area.after(page, before, false);
      expect(errors).toEqual([]);
    });
  }
});

test.describe("managerial accounting in the editor, on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const area of AREAS) {
    test(`${area.name} fits the screen and matches the goldens, and again after a finger drag`, async ({ page }) => {
      test.setTimeout(120_000);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await area.open(page);
      await expectQuiet(page, area.sections, area.hints);
      for (const name of area.sections) {
        const box = (await section(page, name).locator("svg").first().boundingBox())!;
        expect(box.x, name).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, name).toBeLessThanOrEqual(390);
      }
      await area.check(page, true);
      const before = await text(page);
      const finger = await Finger.on(page);
      const from = await grab(area.handle(page));
      await finger.down(from);
      await finger.glide(from, await area.to(page, from));
      await finger.up();
      await expect.poll(() => text(page), area.name).not.toBe(before);
      await area.after(page, before, true);
      expect(errors).toEqual([]);
    });
  }
});
