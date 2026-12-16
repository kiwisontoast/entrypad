import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { PNG } from "pngjs";
import { allowClipboard, center, copiedText, grabPoint, mouseDrag } from "./helpers.js";

/**
 * The public pages' launch checks: what a visitor does on the public pages, at desktop and
 * phone sizes, plus an accessibility scan of each page.
 */

const LANDING = "/";
const PUBLIC_PAGES = [LANDING, "/editor/", "/docs/", "/docs/components/", "/docs/finance/", "/docs/intermediate/", "/docs/managerial/"];

async function openEditor(page: Page): Promise<void> {
  await page.goto("/editor/");
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}

/** Serious and critical accessibility problems on the page, by rule. */
async function axeProblems(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // CodeMirror's scroller holds the editable text, which takes keyboard focus and scrolls with the caret.
    .exclude(".cm-scroller")
    .analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.length} (${v.nodes[0]?.target.join(" ")})`);
}

for (const size of [
  { name: "desktop", viewport: { width: 1280, height: 1000 }, isMobile: false, hasTouch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
]) {
  test.describe(`launch, ${size.name}`, () => {
    test.use({ viewport: size.viewport, isMobile: size.isMobile, hasTouch: size.hasTouch });

    test("every public page loads cleanly and fits the screen", async ({ page }) => {
      for (const path of PUBLIC_PAGES) {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(`${path}: ${e.message}`));
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        expect(errors).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(size.viewport.width);
      }
    });

    test("the landing page's demo posts a card", async ({ page }) => {
      await page.goto(LANDING);
      const hero = page.locator("#hero-demo");
      await hero.locator("svg").waitFor();
      const card = hero.locator("#hero-card-rent");
      const target = hero.locator("#hero-t-rent-expense");
      // The whole board fits on a phone screen once it is scrolled to the top.
      const board = (await hero.locator("svg").boundingBox())!;
      // At once: the landing page scrolls smoothly, and WebKit would still be scrolling when the drag starts.
      await page.evaluate((y) => window.scrollBy({ top: y, behavior: "instant" }), board.y);
      await mouseDrag(page, await grabPoint(card), await center(target));
      await expect(target).toContainText("1,200");
    });

    test("an embed link plays in an iframe", async ({ page, context }) => {
      await allowClipboard(context);
      const editor = await context.newPage();
      await editor.setViewportSize({ width: 1280, height: 1000 });
      await openEditor(editor);
      // On a touch screen the share buttons are in the More menu.
      if (await editor.locator("#more").isVisible()) await editor.locator("#more").click();
      await editor.locator("#copy-embed").click();
      await expect(editor.locator("#share-status")).toContainText("copied");
      const link = await copiedText(editor);
      await page.setContent(`<!doctype html><title>Host</title><iframe src="${link}" style="width:100%;height:520px;border:0"></iframe>`);
      const frame = page.frameLocator("iframe");
      await expect(frame.locator("#t-cash")).toBeVisible();
      await frame.locator("#prev").click();
      await expect(frame.locator("#position")).toHaveText("19 of 20");
    });

    test("public pages have no serious accessibility problems", async ({ page }) => {
      const problems: string[] = [];
      for (const path of PUBLIC_PAGES) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        problems.push(...(await axeProblems(page)).map((p) => `${path} ${p}`));
      }
      expect(problems).toEqual([]);
    });
  });
}

test.describe("launch, the editor round trip", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test("typing, dragging, exporting and sharing all go through the text", async ({ page, context }) => {
    await allowClipboard(context);
    await openEditor(page);
    await page.locator("#example").selectOption("blank");
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText("Jan 1 Owner invests\n  Cash 10,000\n      Common Stock 10,000\n\nJan 2 Pay rent\n  Rent Expense 1,200\n      Cash 1,200\n");
    await expect(page.locator("#t-cash")).toContainText("8,800");

    // A drag in a visual rewrites the entry in the text.
    await mouseDrag(page, await center(page.locator("#p-e2-0")), await center(page.locator("#t-common-stock")));
    await expect.poll(() => page.evaluate(() => window.__editor.text())).toMatch(/Common Stock +1,200/);

    // Export: a PNG of the T-accounts at twice their size.
    await page.locator("#t-accounts .export summary").click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#t-accounts .export-png").click()]);
    const png = PNG.sync.read(readFileSync(await download.path()));
    expect(png.width).toBe(2 * Number(await page.locator("#t-accounts svg").first().getAttribute("width")));

    // Share: the link opens the same text.
    const text = await page.evaluate(() => window.__editor.text());
    await page.locator("#copy-link").click();
    const link = await copiedText(page);
    const other = await context.newPage();
    await other.goto(link);
    await other.waitForFunction(() => window.__editor !== undefined);
    expect(await other.evaluate(() => window.__editor.text())).toBe(text);
  });
});
