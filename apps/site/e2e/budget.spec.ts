import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { center, dragInSteps, mouseDrag, waitForSettled } from "./helpers.js";

const expected = JSON.parse(readFileSync(new URL("../../../examples/budgets.expected.json", import.meta.url), "utf8"));
const hilltop = expected.budgets[0];
const assembly = expected.flexible[0];

async function openVisuals(page: Page, query = ""): Promise<void> {
  await page.goto(`/visuals/${query}`);
  await page.locator("#budget svg").waitFor();
  await page.waitForFunction(() => window.__budgets !== undefined);
  await page.locator("#budget").evaluate((el) => el.scrollIntoView());
}

const budgetText = (page: Page) => page.evaluate(() => window.__budgets.text());
/** A figure in a table; the chart's bars carry the same ids on their groups. */
const cell = (page: Page, id: string) => page.locator(`#budget text[data-entrypad-cell="${id}"]`).first();
const handle = (page: Page, name: string) => page.locator(`#budget [data-entrypad-handle="${name}"]`);
const block = (text: string, name: string) => text.slice(text.indexOf(`budget "${name}"`), text.indexOf("show budget", text.indexOf(`budget "${name}"`)));
const salesOf = (text: string) => /sales ([\d, ]+?) next/.exec(block(text, "Hilltop Trainers 2027"))![1]!.split(" ").map((n) => Number(n.replace(/,/g, "")));
const units = (n: number) => n.toLocaleString("en-US");

/**
 * The same drag made in 1, 5, 20 and 60 pointer moves, each from the text as
 * it was, giving what `read` finds in the text after each: where a drag ends
 * should decide what it writes, not how many pointer events it took.
 */
async function sameDragInSteps(page: Page, grab: () => Locator, by: { x: number; y: number }, read: (text: string) => string): Promise<string[]> {
  const before = await budgetText(page);
  const seen: string[] = [];
  for (const steps of [1, 5, 20, 60]) {
    await page.evaluate((t) => window.__budgets.setText(t), before);
    await waitForSettled(grab());
    const from = await center(grab());
    await dragInSteps(page, from, { x: from.x + by.x, y: from.y + by.y }, steps);
    await waitForSettled(grab());
    seen.push(read(await budgetText(page)));
  }
  return seen;
}

test.describe("master budget", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  test("shows Hilltop Trainers' figures as the independent goldens give them", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    await expect(page.locator("#budget")).toContainText("Hilltop Trainers 2027: master budget");
    await expect(page.locator("#mb-value-sales")).toHaveText(hilltop.statements.sales);
    await expect(page.locator("#mb-value-net-income")).toHaveText(hilltop.statements.netIncome);
    await expect(page.locator("#mb-value-ending-cash")).toHaveText(hilltop.statements.cash);
    await expect(page.locator("#mb-value-unit-cost")).toHaveText(hilltop.unitCost.total);
    for (const id of ["cash.ending", "cash.borrowing", "cash.interest", "production.units", "collections.total"]) {
      const row = hilltop.rows[id] as string[];
      for (const [k, v] of row.entries()) await expect(cell(page, `${id}@${k === row.length - 1 ? "year" : k}`)).toHaveText(v);
    }
    await expect(cell(page, "statement.totalAssets")).toHaveText(hilltop.statements.totalAssets);
    await expect(cell(page, "statement.totalLiabilitiesAndEquity")).toHaveText(hilltop.statements.totalAssets);
    expect(errors).toEqual([]);
  });

  test("the arrow keys change a quarter's sales, writing only that figure, and production follows", async ({ page }) => {
    await openVisuals(page);
    const before = await budgetText(page);
    await handle(page, "sales-2").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => budgetText(page)).toBe(before.replace("sales 1,000 1,200 1,800 1,400", "sales 1,000 1,200 1,810 1,400"));
    await expect(handle(page, "sales-2")).toBeFocused();
    // Q2's ending finished goods are 20% of Q3's sales, rounded up: 362, so Q2 makes 1,200 + 362 - 240.
    await expect(cell(page, "production.units@1")).toHaveText(units(1_322));
    await expect(cell(page, "production.units@2")).toHaveText(units(1_810 + 280 - 362));
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(async () => salesOf(await budgetText(page))).toEqual([1_000, 1_200, 1_710, 1_400]);
    await page.keyboard.press("Home");
    await expect.poll(async () => salesOf(await budgetText(page))).toEqual([1_000, 1_200, 0, 1_400]);
  });

  test("dragging a sales bar up raises that quarter's sales in steps of ten units", async ({ page }) => {
    await openVisuals(page);
    const from = await center(page.locator("#mb-sales-1 rect").nth(1));
    await mouseDrag(page, from, { x: from.x, y: from.y - 30 });
    await expect.poll(async () => salesOf(await budgetText(page))[1]).toBeGreaterThan(1_200);
    const sales = salesOf(await budgetText(page));
    expect(sales[1]! % 10).toBe(0);
    expect([sales[0], sales[2], sales[3]]).toEqual([1_000, 1_800, 1_400]);
    await expect(cell(page, "sales.units@1")).toHaveText(units(sales[1]!));
  });

  test("raising the minimum cash balance borrows more in Q2", async ({ page }) => {
    await openVisuals(page);
    await handle(page, "minimum").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => budgetText(page)).toContain("minimum-cash 16,000");
    // 8,180 short: 8,000 leaves 15,940 after 240 of interest, below 16,000, so 9,000 (leaving 16,910).
    await expect(cell(page, "cash.borrowing@1")).toHaveText("9,000");
    await expect(cell(page, "cash.ending@1")).toHaveText("16,910");
    const from = await center(handle(page, "minimum").locator("rect").nth(1));
    await mouseDrag(page, from, { x: from.x, y: from.y + 20 });
    await expect.poll(async () => Number(/minimum-cash ([\d,]+)/.exec(await budgetText(page))![1]!.replace(/,/g, ""))).toBeLessThan(16_000);
  });

  test("a quarter's sales and the minimum cash line end where the drag ends, however many pointer events it takes", async ({ page }) => {
    await openVisuals(page);
    const sales = await sameDragInSteps(page, () => page.locator("#mb-sales-1 rect").nth(1), { x: 0, y: -30 }, (t) => units(salesOf(t)[1]!));
    expect(new Set(sales).size, sales.join(", ")).toBe(1);
    expect(sales[0]).not.toBe("1,200");
    const minimum = await sameDragInSteps(page, () => handle(page, "minimum").locator("rect").nth(1), { x: 0, y: -20 }, (t) => /minimum-cash ([\d,]+)/.exec(t)![1]!);
    expect(new Set(minimum).size, minimum.join(", ")).toBe(1);
    expect(minimum[0]).not.toBe("15,000");
  });

  test("opens a schedule to show every line, and lights up the figures a figure comes from and feeds", async ({ page }) => {
    await openVisuals(page);
    const head = page.locator("#mb-head-production");
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#mb-row-production-ending")).toHaveCount(0);
    await head.click();
    await expect(page.locator("#mb-row-production-ending")).toHaveCount(1);
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await head.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#mb-row-production-ending")).toHaveCount(0);

    await cell(page, "production.units@1").hover();
    await expect(cell(page, "production.units@1")).toHaveAttribute("data-entrypad-lit", "self");
    // The year's production is the sum of the quarters.
    await expect(cell(page, "production.units@year")).toHaveAttribute("data-entrypad-lit", "near");
    await cell(page, "cash.ending@0").hover();
    await expect(cell(page, "cash.opening@1")).toHaveAttribute("data-entrypad-lit", "near");
    await expect(cell(page, "cash.excess@0")).toHaveAttribute("data-entrypad-lit", "near");
  });

  test("on a phone, shows one period beside the year, chosen with the period buttons", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    await expect(page.locator("#mb-period-2")).toBeVisible();
    const box = await page.locator("#budget svg").first().boundingBox();
    expect(box!.width).toBeLessThanOrEqual(390);
    await page.locator("#mb-period-2").click();
    await expect(page.locator("#mb-period-2")).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "cash.ending@2")).toHaveText(hilltop.rows["cash.ending"][2]);
    await expect(page.locator('#budget text[data-entrypad-cell="cash.ending@0"]')).toHaveCount(0);
  });

  test("draws the monthly budget with its collections finding", async ({ page }) => {
    await openVisuals(page, "?budget=Hilltop Trainers 2028");
    const monthly = expected.budgets[4];
    await expect(page.locator("#mb-value-ending-cash")).toHaveText(monthly.statements.cash);
    await expect(cell(page, "cash.borrowing@4")).toHaveText(monthly.rows["cash.borrowing"][4]);
    await expect(page.locator("#dx-budget title")).toContainText("Collections add up to 98%");
  });
});

test.describe("flexible budget", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  const flex = (page: Page, id: string) => page.locator(`#fb-report-${id} text`);

  test("shows the performance report, and moves the actual activity with the arrow keys", async ({ page }) => {
    await openVisuals(page);
    await page.locator("#flexible-budget").evaluate((el) => el.scrollIntoView());
    const row = assembly.report.operatingIncome as string[];
    await expect(flex(page, "operatingIncome").nth(1)).toHaveText(row[0]!);
    await expect(flex(page, "operatingIncome").nth(4)).toHaveText(row[3]!);
    const actual = page.locator('#flexible-budget [data-entrypad-handle="actual"]').first();
    await actual.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => budgetText(page)).toContain("actual 10,410 revenue 724,880");
    // At 10,410 units the flexible budget's operating income is 10,410 x 33 - 100,000 = 243,530; the actual is 238,580.
    await expect(flex(page, "operatingIncome").nth(3)).toHaveText("243,530");
    await expect(flex(page, "operatingIncome").nth(4)).toHaveText("4,950 U");
    const from = await center(actual.locator("rect").nth(1));
    await mouseDrag(page, from, { x: from.x + 40, y: from.y });
    await expect.poll(async () => Number(/actual ([\d,]+) revenue/.exec(await budgetText(page))![1]!.replace(/,/g, ""))).toBeGreaterThan(10_410);
  });

  test("the actual activity ends where the drag ends, however many pointer events it takes", async ({ page }) => {
    await openVisuals(page);
    await page.locator("#flexible-budget").evaluate((el) => el.scrollIntoView());
    const marker = () => page.locator('#flexible-budget [data-entrypad-handle="actual"]').first().locator("rect").nth(1);
    const actual = await sameDragInSteps(page, marker, { x: 40, y: 0 }, (t) => /actual ([\d,]+) revenue/.exec(t)![1]!);
    expect(new Set(actual).size, actual.join(", ")).toBe(1);
    expect(actual[0]).not.toBe("10,400");
  });
});
