import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { center, mouseDrag, waitForSettled } from "./helpers.js";
import { Finger } from "./finger.js";

/**
 * Entry cards one month at a time (`display.cardsByMonth`), on the
 * full-year bakery book: the picker, its keys, the editor's cursor, and
 * dragging and flipping card lines, which must work as before.
 */

async function openEditor(page: Page, query = "?example=bakery-2026", settings?: object): Promise<void> {
  if (settings) {
    await page.goto("/");
    await page.evaluate((s) => localStorage.setItem("entrypad.editor.settings", JSON.stringify(s)), settings);
  }
  await page.goto(`/editor/${query}`);
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
  // A phone shows one pane at a time: the visuals have a tab of their own.
  if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").click();
  await page.locator("#cards svg").waitFor();
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());
const cards = (page: Page) => page.locator('#cards svg [id^="card-e"]');
const monthSelect = (page: Page) => page.locator("#cards select[aria-label='Month to show']");

/** The ids of the book's entries dated in a month (`YYYY-MM`). */
const idsIn = (page: Page, month: string) =>
  page.evaluate((m) => window.__editor.book().entries.filter((e) => e.date?.startsWith(m)).map((e) => e.id), month);

/** The text with one entry cut out, to check that a change touched nothing else. */
const withoutEntry = (page: Page, id: string) =>
  page.evaluate((i) => {
    const t = window.__editor.text();
    const src = window.__editor.book().entries.find((e) => e.id === i)!.source!;
    return t.slice(0, src.from) + t.slice(src.to);
  }, id);

test.describe("entry cards by month", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("the year book opens on January, with only January's cards", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openEditor(page);
    await expect(monthSelect(page)).toHaveValue("2026-01");
    const january = await idsIn(page, "2026-01");
    await expect(cards(page)).toHaveCount(january.length);
    await expect(page.locator("#cards [data-entrypad-months] [role='status']")).toHaveText(`${january.length} entries`);
    await expect(page.locator(`#frame-${january[0]}`)).toBeVisible();
    // The other visuals still cover the whole year: twelve months of rent went through Cash.
    expect(await page.evaluate(() => window.__editor.book().entries.length)).toBeGreaterThan(200);
    await expect(page.locator("#cards [role='group'][aria-label='Journal entries, January 2026']")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test("the buttons and the list change the month", async ({ page }) => {
    await openEditor(page);
    const previous = page.locator("[data-entrypad-month-step='previous']");
    const next = page.locator("[data-entrypad-month-step='next']");
    await expect(previous).toHaveAttribute("aria-disabled", "true");
    await next.click();
    await expect(monthSelect(page)).toHaveValue("2026-02");
    await expect(cards(page)).toHaveCount((await idsIn(page, "2026-02")).length);
    await expect(previous).not.toHaveAttribute("aria-disabled", "true");
    await monthSelect(page).selectOption("2026-12");
    await expect(cards(page)).toHaveCount((await idsIn(page, "2026-12")).length);
    await expect(next).toHaveAttribute("aria-disabled", "true");
    // At the last month, next stays focusable but does nothing.
    await next.click({ force: true });
    await expect(monthSelect(page)).toHaveValue("2026-12");
  });

  test("arrow keys and Page Up and Page Down change the month while a card has focus", async ({ page }) => {
    await openEditor(page);
    const january = await idsIn(page, "2026-01");
    const february = await idsIn(page, "2026-02");
    await page.locator(`#cl-${january[0]}-0`).focus();
    await page.keyboard.press("ArrowRight");
    await expect(monthSelect(page)).toHaveValue("2026-02");
    // Focus moves to the first line of the new month, so the keys keep working.
    await expect(page.locator(`#cl-${february[0]}-0`)).toBeFocused();
    await page.keyboard.press("PageDown");
    await expect(monthSelect(page)).toHaveValue("2026-03");
    await page.keyboard.press("PageUp");
    await page.keyboard.press("ArrowLeft");
    await expect(monthSelect(page)).toHaveValue("2026-01");
    // Before the first month the key does nothing, and the page doesn't scroll.
    const scrolled = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("ArrowLeft");
    await expect(monthSelect(page)).toHaveValue("2026-01");
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    // The step-through buttons in the header don't move.
    await expect(page.locator("#position")).toHaveText(/^All \d+ entries$/);
  });

  test("Enter still flips a card line in a later month", async ({ page }) => {
    await openEditor(page);
    await monthSelect(page).selectOption("2026-03");
    const march = await idsIn(page, "2026-03");
    const before = await text(page);
    await page.locator(`#cl-${march[0]}-0`).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => text(page)).not.toBe(before);
    expect(await page.evaluate((id) => window.__editor.book().entries.find((e) => e.id === id)!.lines[0]!.side, march[0])).toBe("cr");
    // The cards stay on March.
    await expect(monthSelect(page)).toHaveValue("2026-03");
  });

  test("dragging a card line in a later month rewrites only that entry", async ({ page }) => {
    await openEditor(page);
    await monthSelect(page).selectOption("2026-02");
    const february = await idsIn(page, "2026-02");
    const id = february[0]!;
    const sides = () => page.evaluate((i) => window.__editor.book().entries.find((e) => e.id === i)!.lines.map((l) => l.side), id);
    const start = await sides();
    const credit = start.indexOf("cr");
    const line = page.locator(`#cl-${id}-${credit}`);
    await line.scrollIntoViewIfNeeded();
    await waitForSettled(line);
    const at = await center(line);
    const before = await withoutEntry(page, id);
    await mouseDrag(page, { x: at.x + 100, y: at.y }, { x: at.x - 60, y: at.y });
    await expect.poll(async () => (await sides())[credit]).toBe("dr");
    expect(await withoutEntry(page, id)).toBe(before);
    await expect(monthSelect(page)).toHaveValue("2026-02");
  });

  test("moving the cursor into another month's entry brings its cards", async ({ page }) => {
    await openEditor(page);
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    // The cursor is in, or just after, the last entry: December.
    await page.keyboard.press("ArrowUp");
    await expect(monthSelect(page)).toHaveValue("2026-12");
    await page.keyboard.press("Control+Home");
    // Down past the book's header lines to the first posting of its first entry, in January.
    const first = (await text(page)).split("\n").findIndex((l) => l.startsWith("Jan 1 "));
    for (let i = 0; i <= first; i++) await page.keyboard.press("ArrowDown");
    await expect(monthSelect(page)).toHaveValue("2026-01");
  });

  test("stepping through the entries follows the month of the latest one", async ({ page }) => {
    await openEditor(page);
    await monthSelect(page).selectOption("2026-06");
    await page.locator("#prev").click();
    // One step back from the whole year is the last entry, in December.
    await expect(monthSelect(page)).toHaveValue("2026-12");
  });

  test("a book within one month has no picker", async ({ page }) => {
    await openEditor(page, "?example=bakery");
    await expect(page.locator("#cards [data-entrypad-months]")).toHaveCount(0);
    await expect(cards(page)).toHaveCount(20);
  });

  test("with the setting off, every card is drawn and there is no picker", async ({ page }) => {
    await openEditor(page, "?example=bakery-2026", { display: { cardsByMonth: false } });
    await expect(page.locator("#cards [data-entrypad-months]")).toHaveCount(0);
    await expect(cards(page)).toHaveCount(await page.evaluate(() => window.__editor.book().entries.length));
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

    test("the picker and the cards fit the screen's width", async ({ page }) => {
      await openEditor(page);
      for (const sel of ["#cards [data-entrypad-months]", "#cards svg"]) {
        const box = (await page.locator(sel).first().boundingBox())!;
        expect(box.x, sel).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, sel).toBeLessThanOrEqual(391);
      }
    });

    test("the cards open on the latest month, as the entries list does; tapping previous changes the month, and a finger still flips a card line", async ({ page }) => {
      await openEditor(page);
      await expect(monthSelect(page)).toHaveValue("2026-12");
      await page.locator("[data-entrypad-month-step='previous']").tap();
      await expect(monthSelect(page)).toHaveValue("2026-11");
      const id = (await idsIn(page, "2026-11"))[0]!;
      const credit = (await page.evaluate((i) => window.__editor.book().entries.find((e) => e.id === i)!.lines.map((l) => l.side), id)).indexOf("cr");
      const line = page.locator(`#cl-${id}-${credit}`);
      await line.scrollIntoViewIfNeeded();
      await waitForSettled(line);
      const c = await center(line);
      const finger = await Finger.on(page);
      const from = { x: Math.min(c.x + 100, 380), y: c.y };
      await finger.down(from);
      await finger.glide(from, { x: Math.max(c.x - 60, 10), y: c.y });
      await finger.up();
      await expect
        .poll(() => page.evaluate(([i, n]) => window.__editor.book().entries.find((e) => e.id === i)!.lines[n as number]!.side, [id, credit] as const))
        .toBe("dr");
    });
  });
});
