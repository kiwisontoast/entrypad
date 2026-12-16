import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, dragInSteps, mouseDrag, waitForSettled } from "./helpers.js";

const expected = JSON.parse(readFileSync(new URL("../../../examples/jobs.expected.json", import.meta.url), "utf8")) as {
  cases: { slug: string; jobs: { number: string; cost: string; status: string }[]; atEnd: Record<string, string>; actual: string }[];
};
const cedar = expected.cases.find((c) => c.slug === "cedar-and-pine-cabinetry")!;

/** "6,400.00" as the visual shows a whole-dollar book: 6,400. */
const whole = (figure: string) => figure.replace(/\.00$/, "");

async function openJobs(page: Page, query = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`/visuals/${query}`);
  await page.locator("#job-costs svg").waitFor();
  await page.waitForFunction(() => window.__jobs !== undefined);
  await page.locator("#job-costs").evaluate((el) => el.scrollIntoView());
  return errors;
}

const text = (page: Page) => page.evaluate(() => window.__jobs.text());
const card = (page: Page, index: number) => page.locator(`#job-costs [data-entrypad-job="${index}"]`);
const head = (page: Page, stage: number) => page.locator(`#jc-head-${stage}`);
const rate = (page: Page) => page.locator('#job-costs [data-entrypad-handle="rate"]');

test.describe("job cost flow", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  test("draws Cedar & Pine's jobs and control accounts as the independent goldens give them", async ({ page }) => {
    const errors = await openJobs(page);
    await expect(page.locator("#job-costs")).toContainText("Cedar & Pine Cabinetry: job costs");
    await expect(head(page, 0)).toContainText(whole(cedar.atEnd.workInProcess!));
    await expect(head(page, 1)).toContainText(whole(cedar.atEnd.finishedGoods!));
    await expect(head(page, 2)).toContainText(whole(cedar.atEnd.costOfGoodsSold!));
    for (const h of [0, 1, 2]) await expect(head(page, h)).toContainText("Agrees with the book");
    for (const [i, job] of cedar.jobs.entries()) await expect(card(page, i)).toContainText(whole(job.cost));
    await expect(page.locator("#job-costs")).toContainText("Underapplied 720");
    // The screen reader's tables carry the same figures.
    await expect(page.locator("#job-costs table").first()).toContainText("Work in Process");
    expect(errors).toEqual([]);
  });

  test("Right and Left move a card a stage, writing a finished line and taking it out again", async ({ page }) => {
    const errors = await openJobs(page);
    const before = await text(page);
    await card(page, 2).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => text(page)).toBe(before.replace("  Mar 27  labor 1,500 hours 60\n", "  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n"));
    await expect(card(page, 2)).toBeFocused();
    await expect(card(page, 2)).toHaveAttribute("aria-label", "J-303 6,400 Library shelving, in Finished Goods");
    // The book still has J-303 in Work in Process, so the column says by how much, with a squiggle.
    await expect(head(page, 0)).toContainText("Differs by 6,400");
    await expect(page.locator('#job-costs [data-code="job-wip-mismatch"]')).toHaveCount(1);
    await expect(page.locator("#job-costs [role=status]")).toHaveText("J-303 moved to Finished Goods");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => text(page)).toBe(before);
    await expect(head(page, 0)).toContainText("Agrees with the book");
    expect(errors).toEqual([]);
  });

  test("has no serious accessibility findings, with a card open and the book out of step", async ({ page }) => {
    await openJobs(page);
    await card(page, 2).focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(card(page, 2)).toHaveAttribute("aria-expanded", "true");
    const results = await new AxeBuilder({ page }).include("#job-costs").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const serious = results.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}`));
    expect(serious).toEqual([]);
  });

  test("Enter shows a card's cost sheet", async ({ page }) => {
    await openJobs(page);
    await card(page, 0).focus();
    await page.keyboard.press("Enter");
    await expect(card(page, 0)).toHaveAttribute("aria-expanded", "true");
    await expect(card(page, 0)).toContainText("Materials");
    await expect(card(page, 0)).toContainText("10,500");
    await expect(card(page, 0)).toContainText("Sold Mar 25");
  });

  test("dragging a card to the next column moves the job there, and back again", async ({ page }) => {
    const errors = await openJobs(page);
    const before = await text(page);
    const from = await center(card(page, 2));
    const to = await center(head(page, 1));
    await mouseDrag(page, from, { x: to.x, y: from.y });
    await expect.poll(() => text(page)).toContain("  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n");
    await page.waitForFunction(() => window.__jobs.status() === "idle");
    const back = await center(card(page, 2));
    const wip = await center(head(page, 0));
    await mouseDrag(page, back, { x: wip.x, y: back.y });
    await expect.poll(() => text(page)).toBe(before);
    expect(errors).toEqual([]);
  });

  test("a card and the rate handle end where the drag ends, however many pointer events it takes", async ({ page }) => {
    const errors = await openJobs(page);
    const before = await text(page);
    const same = async (grab: () => ReturnType<Page["locator"]>, to: (from: { x: number; y: number }) => Promise<{ x: number; y: number }>, read: (t: string) => string) => {
      const seen: string[] = [];
      for (const steps of [1, 5, 20, 60]) {
        await page.evaluate((t) => window.__jobs.setText(t), before);
        await page.waitForFunction(() => window.__jobs.status() === "idle");
        await waitForSettled(grab());
        const from = await center(grab());
        await dragInSteps(page, from, await to(from), steps);
        await page.waitForFunction(() => window.__jobs.status() === "idle");
        await waitForSettled(grab());
        seen.push(read(await text(page)));
      }
      return seen;
    };
    // J-303 from Work in Process to Finished Goods.
    const j303 = await same(
      () => card(page, 2),
      async (from) => ({ x: (await center(head(page, 1))).x, y: from.y }),
      (t) => t.slice(t.indexOf('job "J-303"')).split("\n\n")[0]!,
    );
    expect(new Set(j303).size, j303.join(" / ")).toBe(1);
    expect(j303[0]).toContain("Mar 31  finished");
    const rates = await same(
      () => rate(page),
      async (from) => ({ x: from.x + 40, y: from.y }),
      (t) => /overhead-rate .*/.exec(t)![0],
    );
    expect(new Set(rates).size, rates.join(" / ")).toBe(1);
    expect(rates[0]).not.toBe(/overhead-rate .*/.exec(before)![0]);
    expect(errors).toEqual([]);
  });

  test("the arrow keys on the rate handle move the rate a step and redo the applied overhead", async ({ page }) => {
    await openJobs(page);
    await rate(page).focus();
    await page.keyboard.press("ArrowRight");
    // 480,000 over 16,000 hours plus $0.25 an hour on all 16,000.
    await expect.poll(() => text(page)).toContain('overhead-rate "Plant, 2027" estimated 484,000 over 16,000 labor-hours');
    await expect(rate(page)).toBeFocused();
    await expect(rate(page)).toHaveAttribute("aria-valuetext", "$30.25 per labor hour");
    // 476 hours at $30.25.
    await expect(page.locator("#jc-applied")).toHaveText("14,399");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(() => text(page)).toContain("estimated 444,000 over 16,000 labor-hours");
  });

  test("picks a card up and drops it with few renders among thirty jobs", async ({ page }) => {
    const errors = await openJobs(page, "?jobs=30");
    await expect(page.locator("#job-costs")).toContainText("Thirty Jobs: job costs");
    await page.evaluate(() => (window.__jobs.renders = 0));
    const from = await center(card(page, 0));
    const to = await center(head(page, 1));
    await mouseDrag(page, from, { x: to.x, y: from.y }, 8);
    await expect.poll(() => text(page)).toMatch(/job "J-1"\n {2}Mar 1 {2}materials 1,000\n {2}Mar 27 {2}labor 500 hours 20\n {2}Mar \d+ {2}finished/);
    const renders = await page.evaluate(() => window.__jobs.renders);
    console.log(`[perf] a job card dragged among thirty jobs drew ${renders} states`);
    // Each frame draws once, and a target's preview once when the pointer first reaches it.
    expect(renders).toBeLessThan(40);
    expect(errors).toEqual([]);
  });
});

test.describe("job cost flow on a phone", () => {
  test.use({ viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });

  test("a finger drags a card to the next column", async ({ page }) => {
    const errors = await openJobs(page);
    await card(page, 2).evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    const from = await center(card(page, 2));
    const to = await center(head(page, 1));
    await finger.down(from);
    await finger.glide(from, { x: to.x, y: from.y });
    await finger.up();
    await expect.poll(() => text(page)).toContain("  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n");
    expect(errors).toEqual([]);
  });

  test("fits the screen with short column names, and the keys still move a card", async ({ page }) => {
    const errors = await openJobs(page);
    const svg = page.locator("#job-costs svg").first();
    const box = await svg.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(375);
    await expect(head(page, 0)).toContainText("WIP");
    await expect(head(page, 2)).toContainText("COGS");
    const before = await text(page);
    await card(page, 1).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => text(page)).toBe(before.replace("  Mar 28  finished\n", "  Mar 28  finished\n  Mar 31  sold\n"));
    expect(errors).toEqual([]);
  });
});
