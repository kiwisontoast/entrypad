import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fakeKeyboard, touchViewports } from "./keyboard.js";

/**
 * Writing the shorthand on a phone (decisions 101, 103, 104 and 115): the
 * key bar above a stand-in keyboard, the finding under the cursor, and the
 * plain text fallback.
 */

async function openText(page: Page, query = "", settings?: object): Promise<void> {
  if (settings) await page.addInitScript((s) => localStorage.setItem("entrypad.editor.settings", JSON.stringify(s)), settings);
  await page.goto(`/editor/${query}`);
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
  await page.locator("#tab-text").tap();
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());
const bottomOf = (page: Page, selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().bottom);

test.describe("text on a phone", () => {
  test.use({ viewport: touchViewports.phone, hasTouch: true, isMobile: true });

  test("the key bar shows while the text has focus, and sits above the keyboard", async ({ page }) => {
    await openText(page);
    await expect(page.locator(".key-bar")).toHaveCount(0);
    await page.locator(".cm-line", { hasText: "Flour, sugar and boxes" }).click();
    await expect(page.locator(".key-bar")).toBeVisible();
    await fakeKeyboard(page, 300);
    await expect.poll(async () => Math.round(await bottomOf(page, ".key-bar"))).toBe(touchViewports.phone.height - 300);
    // The bottom bar gives way to the key bar while the keyboard is up.
    await expect(page.locator(".touch-bar")).toBeHidden();
    await page.locator("#key-done").tap();
    await expect(page.locator(".key-bar")).toHaveCount(0);
  });

  test("Dr and Cr set a line's side through core, and the visuals follow", async ({ page }) => {
    await openText(page);
    const before = await text(page);
    // Jan 3: the ovens, half cash and half a note. Its Cash credit becomes a debit.
    await page.locator(".cm-line", { hasText: /^\s*Cash\s+6,000/ }).click();
    await page.locator("#key-dr").tap();
    await expect.poll(() => page.evaluate(() => window.__editor.book().entries.find((e) => e.id === "e3")!.lines[1]!.side)).toBe("dr");
    // Only that line's indentation changed; the account and amount are as written.
    const after = await text(page);
    expect(after).toBe(before.replace(/\n {6}Cash( +6,000\n)/, "\n  Cash$1"));
    // The text kept its focus, so the keyboard stays up.
    expect(await page.evaluate(() => document.activeElement?.classList.contains("cm-content"))).toBe(true);
    await page.locator("#key-cr").tap();
    await expect.poll(() => text(page)).toBe(before);
  });

  test("Cr on an entry's first line spells out every side", async ({ page }) => {
    await openText(page);
    await page.locator(".cm-line", { hasText: /^\s*Supplies\s+2,350/ }).click();
    await page.locator("#key-cr").tap();
    await expect.poll(() => page.evaluate(() => window.__editor.book().entries.find((e) => e.id === "e4")!.lines.map((l) => l.side))).toEqual(["cr", "cr"]);
    expect(await text(page)).toMatch(/\n {2}cr Supplies +2,350\n {6}cr A\/P +2,350\n/);
  });

  test("New entry starts a date line after the entry the cursor is in", async ({ page }) => {
    await openText(page, "?example=blank");
    await page.evaluate(() => window.__editor.setText('book "Shop" period 2026-01-01..2026-01-31\n\nJan 5 Rent\n  Rent Expense 1,800\n      Cash 1,800\n\nJan 9 Sale\n  Cash 900\n      Sales Revenue 900\n'));
    await page.locator(".cm-line", { hasText: "Rent Expense" }).click();
    await page.locator("#key-new-entry").tap();
    await page.keyboard.insertText("Supplies");
    // A new entry starts on the last entry's date (entryForm.newEntryDate).
    expect(await text(page)).toContain("      Cash 1,800\n\nJan 9 Supplies\n\nJan 9 Sale");
  });

  test("the finding under the cursor shows its fix, and the fix works", async ({ page }) => {
    await openText(page, "?example=blank");
    await page.evaluate(() => window.__editor.setText(window.__editor.text() + "Jan 1 Owner invests\n  Cash 10,000\n      Comon Stock 10,000\n"));
    await page.locator(".cm-line", { hasText: "Comon Stock" }).click();
    await expect(page.locator(".key-finding")).toContainText("isn't in the chart");
    await page.locator(".key-fix", { hasText: "Change to Common Stock" }).tap();
    await expect.poll(() => text(page)).toContain("Common Stock");
    await expect(page.locator(".key-finding")).toHaveCount(0);
  });

  test("the cursor stays above the keyboard while typing at the end of a long book", async ({ page }) => {
    await openText(page, "?example=bakery-2026");
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await fakeKeyboard(page, 320);
    await page.keyboard.insertText("\nDec 31 Count the till\n  Cash 5\n      Sales Revenue 5\n");
    await page.keyboard.type("x");
    // "5x" isn't an amount, so the key bar grows to show why; the cursor must stay clear of it.
    await expect(page.locator(".key-finding")).toBeVisible();
    const clear = async () => {
      const bar = await page.locator(".key-bar").evaluate((el) => el.getBoundingClientRect().top);
      const cursor = await page.locator(".cm-cursor-primary").evaluate((el) => el.getBoundingClientRect());
      return cursor.top > 0 && cursor.bottom <= bar;
    };
    await expect.poll(clear).toBe(true);
  });

  test("the plain text fallback edits the book and lists its findings", async ({ page }) => {
    await openText(page, "?example=blank", { touch: { textEditor: "plain" } });
    await expect(page.locator("#plain-text")).toBeVisible();
    await expect(page.locator(".cm-content")).toBeHidden();
    await page.locator("#plain-text").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText("Jan 1 Owner invests\n  Cash 10,000\n      Comon Stock 10,000\n");
    await expect.poll(() => text(page)).toContain("Comon Stock 10,000");
    await expect(page.locator(".plain-findings")).toContainText("isn't in the chart");
    await page.locator(".plain-fix", { hasText: "Change to Common Stock" }).tap();
    await expect.poll(() => text(page)).toContain("Common Stock");
    await expect(page.locator("#plain-text")).toHaveValue(await text(page));
    // One history for both: Undo takes the fix back out.
    await page.locator("#undo").tap();
    await expect.poll(() => text(page)).toContain("Comon Stock");
  });
});

test.describe("text on a small phone", () => {
  test.use({ viewport: touchViewports.smallPhone, hasTouch: true, isMobile: true });

  test("the key row fits a 360 pixel screen, every key at least 44 by 44", async ({ page }) => {
    await openText(page);
    await page.locator(".cm-line", { hasText: "Flour, sugar and boxes" }).click();
    const row = page.locator(".key-row");
    await expect(row).toBeVisible();
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const small = await row.locator("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((b) => b.width < 44 || b.height < 44).length);
    expect(small).toBe(0);
  });
});
