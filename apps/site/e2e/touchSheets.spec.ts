import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/**
 * The More sheet, the Problems sheet, the bottom bar and the status notes
 * on phones and tablets (WCAG 2.2 AA): reflow at 320 px and up (1.4.10),
 * the focus kept clear of anything drawn over it (2.4.11) and inside an
 * open sheet (2.4.3), and status messages that are seen and announced on
 * every layout (4.1.3).
 */

/** The widths reflow is checked at: a 320 px phone, three common phones and a small tablet. */
const SCREENS = [
  { width: 320, height: 568 },
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
] as const;

async function openEditor(page: Page, query = ""): Promise<void> {
  await page.goto(`/editor/${query}`);
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}

/** Waits for the More sheet to finish sliding in. */
const settled = (page: Page) => page.locator("#controls").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

/** Pastes text into the shorthand as the browser would, with a clipboard event. */
const paste = (page: Page, text: string) =>
  page.evaluate((t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    document.querySelector(".cm-content")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);

/** Whether the focused element can be seen at its centre, or something is drawn over it there. */
const focusCovered = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return "nothing has the focus";
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return top && (top === el || el.contains(top)) ? "" : `${el.className || el.id} under ${top?.className || top?.tagName}`;
  });

for (const screen of SCREENS) {
  test.describe(`touch sheets at ${screen.width} by ${screen.height}`, () => {
    test.use({ viewport: screen, hasTouch: true, isMobile: true });

    test("the More sheet keeps to one column with the settings open, and nothing in it runs off the side", async ({ page }) => {
      await openEditor(page);
      await page.locator("#more").click();
      await settled(page);
      await page.locator("#settings summary").click();
      const sheet = await page.locator("#controls").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, right: el.getBoundingClientRect().right }));
      expect(sheet.scroll).toBeLessThanOrEqual(sheet.client + 1);
      // Every setting, its description and its control lie within the sheet (the screen reader only labels are 1 px wide).
      const outside = await page.locator("#settings").evaluate((settings, right) =>
        [...settings.querySelectorAll("*")]
          .map((el) => ({ el, box: el.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 1 && box.right > right + 1)
          .map(({ el, box }) => `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 30)}" ends at ${Math.round(box.right)}`)
          .slice(0, 5),
        sheet.right,
      );
      expect(outside).toEqual([]);
      // The settings come after the other controls, not beside them.
      const shareBottom = await page.locator("#controls .share").evaluate((el) => el.getBoundingClientRect().bottom);
      expect(await page.locator("#settings").evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(shareBottom);
    });

    test("every control in the bottom bar and the key bar is on the screen, Redo and Done included", async ({ page }) => {
      await openEditor(page);
      /** A bar's buttons that are off the screen or under 44 by 44, and whether the bar is wider than its box. */
      const check = (selector: string) =>
        page.locator(selector).evaluate((el) => ({
          scroll: el.scrollWidth,
          client: el.clientWidth,
          off: [...el.querySelectorAll("button")]
            .map((b) => ({ id: b.id, box: b.getBoundingClientRect() }))
            .filter(({ box }) => box.left < 0 || box.right > window.innerWidth || box.width < 44 || box.height < 44)
            .map(({ id, box }) => `${id} ${Math.round(box.left)} to ${Math.round(box.right)}`),
        }));
      const bar = await check(".touch-bar");
      expect(bar.off).toEqual([]);
      expect(bar.scroll).toBeLessThanOrEqual(bar.client + 1);
      await expect(page.getByRole("button", { name: "Redo" })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "New entry" })).toBeInViewport({ ratio: 1 });
      // The key bar comes up while the text has the focus.
      await page.locator("#tab-text").click();
      await page.evaluate(() => window.__editor.select(5));
      await page.locator(".key-bar").waitFor();
      const keys = await check(".key-row");
      expect(keys.off).toEqual([]);
      expect(keys.scroll).toBeLessThanOrEqual(keys.client + 1);
      await expect(page.locator("#key-done")).toBeInViewport({ ratio: 1 });
    });
  });
}

for (const [name, viewport] of [["phone", { width: 390, height: 844 }], ["tablet", { width: 820, height: 1180 }]] as const) {
  test.describe(`touch sheets, ${name}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("the open More sheet keeps the focus inside it, and Escape puts the focus back on More", async ({ page, browserName }) => {
      // Playwright's WebKit build stops responding while 60 Tab presses walk a page that is mostly inert; Chromium checks it.
      test.skip(browserName === "webkit", "Tab through an inert page hangs Playwright's WebKit");
      await openEditor(page);
      await page.locator("#more").focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#controls")).toBeVisible();
      await settled(page);
      // Past either end the focus may go to the browser's own controls (the page itself here), as from a native dialog; never to the page under the sheet.
      const inside = () => page.evaluate(() => document.activeElement === document.body || document.getElementById("controls")!.contains(document.activeElement));
      expect(await page.evaluate(() => document.getElementById("controls")!.contains(document.activeElement))).toBe(true);
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let i = 0; i < 30; i++) {
          await page.keyboard.press(key);
          expect(await inside(), `${key} ${i + 1}`).toBe(true);
        }
      }
      // Past the ends the focus can be in the browser's own controls, which keep Escape for themselves; from a button in the sheet, Escape closes it.
      await page.locator("#open-file").focus();
      await page.keyboard.press("Escape");
      await expect(page.locator("#controls")).toBeHidden();
      await expect(page.locator("#more")).toBeFocused();
      await expect(page.locator("#more")).toHaveAttribute("aria-expanded", "false");
    });

    test("a tap outside the More sheet closes it and puts the focus back on More", async ({ page }) => {
      await openEditor(page);
      await page.locator("#more").click();
      await settled(page);
      await page.locator(".more-backdrop").click({ position: { x: 10, y: 10 } });
      await expect(page.locator("#controls")).toBeHidden();
      await expect(page.locator("#more")).toBeFocused();
    });

    test("a refused paste and rows inserted from a paste are shown and announced while the More sheet is closed", async ({ page }) => {
      await openEditor(page, "?example=blank&year=2026");
      await page.locator("#tab-text").click();
      await page.evaluate(() => window.__editor.select(window.__editor.text().length));
      const before = await page.evaluate(() => window.__editor.text());
      await paste(page, "x".repeat(3_000_000));
      const note = page.locator('.toast[role="status"]');
      await expect(note).toContainText("The pasted text is 3 MB");
      await expect(note.locator(".toast-body")).toBeVisible();
      expect(await page.evaluate(() => window.__editor.text())).toBe(before);
      await paste(page, "Date\tAccount\tParticulars\tDebit\tCredit\n1/9\tRent Expense\tPay January rent\t1,200\t\n1/9\tCash\t\t\t1,200");
      await page.locator("dialog.import-dialog").waitFor();
      await page.locator("dialog.import-dialog button", { hasText: "Insert" }).click();
      await expect(note).toContainText("Converted 2 rows into 1 entry");
      await expect(note.locator(".toast-body")).toBeVisible();
      // The More sheet keeps the last note too.
      await page.locator("#more").click();
      await expect(page.locator("#share-status")).toContainText("Converted 2 rows into 1 entry");
    });

    test("the Problems sheet's heading never covers the focused finding, going down the list or back up it", async ({ page }) => {
      await openEditor(page, "?example=blank&year=2026");
      let book = 'book "Test" period 2026-01-01..2026-01-31\n\n';
      for (let i = 1; i <= 12; i++) book += `Jan ${i} Thing ${i}\n  Suppplies ${i}00\n      Cash ${i}0\n\n`;
      await page.evaluate((t) => window.__editor.setText(t), book);
      await page.locator("#status").click();
      await expect(page.locator("dialog.problems")).toBeVisible();
      const covered: string[] = [];
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let i = 0; i < 45; i++) {
          await page.keyboard.press(key);
          const c = await focusCovered(page);
          if (c) covered.push(`${key} ${i + 1}: ${c}`);
        }
      }
      expect(covered).toEqual([]);
    });
  });
}

test.describe("status notes on the desktop", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("a refused paste is said in the header's status, with no extra note", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.evaluate(() => window.__editor.select(window.__editor.text().length));
    await paste(page, "x".repeat(3_000_000));
    await expect(page.locator("#share-status")).toContainText("The pasted text is 3 MB");
    await expect(page.locator("#share-status")).toBeVisible();
    await expect(page.locator(".toast-body")).toHaveCount(0);
  });
});
