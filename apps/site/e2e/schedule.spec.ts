import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import lz from "lz-string";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

const bakery = readFileSync(new URL("../../../examples/sunrise-bakery.entrypad", import.meta.url), "utf8");
const expected = JSON.parse(readFileSync(new URL("../../../examples/sunrise-bakery.expected.json", import.meta.url), "utf8"));
const ovens = expected.schedules[0];

/** An expected figure ("2,400.00") as the bakery shows it, in whole dollars. */
const shown = (figure: string) => Math.round(Number(figure.replace(/,/g, ""))).toLocaleString("en-US");

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#schedule svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  await page.locator("#schedule").evaluate((el) => el.scrollIntoView());
}

const asset = (page: Page) => page.evaluate(() => window.__visuals.book().assets![0]!);
const handle = (page: Page, name: string) => page.locator(`[data-entrypad-handle="${name}"]`);

async function expectRows(page: Page, rows: { opening: string; depreciation: string; accumulated: string; closing: string }[]) {
  for (const [n, row] of rows.entries()) {
    const cells = [row.opening, row.depreciation, row.accumulated, row.closing];
    for (const [i, value] of cells.entries()) await expect(page.locator(`#sch-row-${n + 1}-${i}`)).toHaveText(shown(value));
  }
}

test.describe("depreciation schedule", () => {
  test.use({ viewport: { width: 1280, height: 1300 } });

  test("draws the ovens' schedule by year and by month, matching the expected figures", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    await expect(page.locator("#schedule")).toContainText("Ovens: depreciation schedule");
    await expect(page.locator('[id^="sch-row-"][id$="-0"]')).toHaveCount(ovens.years.length);
    await expectRows(page, ovens.years);
    await expect(page.locator("#sch-total")).toContainText(shown(ovens.depreciable));
    await expect(page.locator("#sch-row-1")).toContainText("2026");

    await page.locator("#schedule [data-entrypad-grain=month]").click();
    await expect(page.locator('[id^="sch-row-"][id$="-0"]')).toHaveCount(60);
    await expectRows(page, ovens.period);
    await expect(page.locator("#sch-row-1")).toContainText("Jan 2026");
    expect(errors).toEqual([]);
  });

  test("the arrow keys move each handle, and the schedule follows", async ({ page }) => {
    await openVisuals(page);
    // Cost 12,000: one step is $100 (the largest power of ten within 1%), ten with Shift.
    await handle(page, "cost").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => asset(page).then((a) => a.cost)).toBe(1_210_000);
    await expect(handle(page, "cost")).toBeFocused();
    await page.keyboard.press("Shift+ArrowUp");
    await expect.poll(() => asset(page).then((a) => a.cost)).toBe(1_310_000);
    await expect(page.locator("#sch-row-1-0")).toHaveText("13,100");
    await expect(page.locator("#sch-row-1-1")).toHaveText("2,620");

    // A life written in years moves a year at a time.
    await handle(page, "life").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => asset(page).then((a) => a.life)).toBe(72);
    await expect(page.locator('[id^="sch-row-"][id$="-0"]')).toHaveCount(6);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => asset(page).then((a) => a.life)).toBe(60);

    await handle(page, "salvage").focus();
    await page.keyboard.press("Shift+ArrowUp");
    await expect.poll(() => asset(page).then((a) => a.salvage)).toBeGreaterThan(0);
    const { cost, salvage } = await asset(page);
    // Depreciable amount over five years, in whole dollars.
    await expect(page.locator("#sch-total")).toContainText(Math.round((cost - salvage) / 100).toLocaleString("en-US"));
  });

  test("dragging the cost handle up raises the cost in whole steps", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "cost"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 40 });
    await expect.poll(() => asset(page).then((a) => a.cost)).toBeGreaterThan(1_200_000);
    const { cost } = await asset(page);
    expect(cost % 10_000).toBe(0);
    await expect(page.locator("#sch-row-1-0")).toHaveText((cost / 100).toLocaleString("en-US"));
  });

  test("dragging the life handle a year to the right adds a year", async ({ page }) => {
    await openVisuals(page);
    const year = (await center(page.locator("#sch-x-1"))).x - (await center(page.locator("#sch-x-0"))).x;
    const from = await center(handle(page, "life"));
    await mouseDrag(page, from, { x: from.x + year, y: from.y });
    await expect.poll(() => asset(page).then((a) => a.life)).toBe(72);
    await expect(page.locator('[id^="sch-row-"][id$="-0"]')).toHaveCount(6);
  });

  test("dragging the salvage handle up sets a salvage value below the cost", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "salvage"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 30 });
    await expect.poll(() => asset(page).then((a) => a.salvage)).toBeGreaterThan(0);
    const { cost, salvage } = await asset(page);
    expect(salvage).toBeLessThan(cost);
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    for (const grain of ["year", "month"]) {
      await page.locator(`#schedule [data-entrypad-grain=${grain}]`).click();
      const box = (await page.locator("#schedule svg").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
  });
});

test.describe("depreciation schedule by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a finger drag on the cost handle changes the cost", async ({ page }) => {
    await openVisuals(page);
    await handle(page, "cost").evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    const from = await center(handle(page, "cost"));
    await finger.down(from);
    await finger.glide(from, { x: from.x, y: from.y - 40 });
    await finger.up();
    await expect.poll(() => asset(page).then((a) => a.cost)).toBeGreaterThan(1_200_000);
  });
});

test.describe("depreciation schedule in the editor and the embed", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  const line = (page: Page) => page.evaluate(() => window.__editor.text().split("\n").find((l) => l.startsWith("asset")));

  test("a handle writes the change into the asset line, and nothing else", async ({ page }) => {
    await page.goto("/editor/");
    await page.locator("#schedule svg").waitFor();
    await page.waitForFunction(() => window.__editor !== undefined);
    const before = await page.evaluate(() => window.__editor.text());
    await handle(page, "cost").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => line(page)).toBe('asset "Ovens" account Equipment cost 12,100 salvage 0 life 5 years method straight-line from 2026-01-03');
    expect(await page.evaluate(() => window.__editor.text())).toBe(before.replace("cost 12,000", "cost 12,100"));

    await handle(page, "life").evaluate((el) => el.scrollIntoView({ block: "center" }));
    const year = (await center(page.locator("#sch-x-1"))).x - (await center(page.locator("#sch-x-0"))).x;
    const from = await center(handle(page, "life"));
    await mouseDrag(page, from, { x: from.x + year, y: from.y });
    await expect.poll(() => line(page)).toContain("life 6 years");
  });

  test("the embed player shows the schedule", async ({ page }) => {
    await page.goto(`/embed/?visual=schedule#v1:${lz.compressToEncodedURIComponent(bakery)}`);
    await page.waitForFunction(() => window.__embed !== undefined);
    await expectRows(page, ovens.years);
  });
});
