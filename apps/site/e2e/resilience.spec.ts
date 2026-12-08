import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { encodeBook } from "../src/share.js";

// A line `# fault: <part>` makes that part of the page fail on purpose, in the test build only (src/faults.ts).

const bakery = readFileSync(new URL("../../../examples/sunrise-bakery.entrypad", import.meta.url), "utf8").replace(/\r\n?/g, "\n");

async function openEditor(page: Page, url = "/editor/"): Promise<void> {
  await page.goto(url);
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());
const setText = (page: Page, t: string) => page.evaluate((t) => window.__editor.setText(t), t);

/** Errors the page didn't catch, and errors it logged to the console. */
function watch(page: Page) {
  const uncaught: string[] = [];
  const logged: string[] = [];
  page.on("pageerror", (e) => uncaught.push(e.message));
  page.on("console", (m) => m.type() === "error" && logged.push(m.text()));
  return { uncaught, logged };
}

test.describe("a failure in Entrypad", () => {
  test.skip(!!process.env.ENTRYPAD_E2E_URL, "Only the test build can make a part of the page fail on purpose");

  test("while checking the book keeps the editor, the text and the visuals", async ({ page }) => {
    const errors = watch(page);
    await openEditor(page);
    const failing = `${bakery}\n# fault: checking\n`;
    await setText(page, failing);
    await expect(page.locator("#failure-note")).toContainText("while checking this book");
    await expect(page.locator("#failure-note")).toContainText("Your text is safe");
    expect(await text(page)).toBe(failing);
    await expect(page.locator("#t-cash")).toBeVisible();
    expect(errors.logged.some((e) => e.includes("checking"))).toBe(true);
    // The editor still takes typing, and the note goes once the book reads again.
    await setText(page, bakery);
    await expect(page.locator("#failure-note")).toHaveCount(0);
    expect(errors.uncaught).toEqual([]);
  });

  test("while reading the book keeps the editor and the text", async ({ page }) => {
    const errors = watch(page);
    await openEditor(page);
    const failing = `${bakery}\n# fault: reading\n`;
    await setText(page, failing);
    await expect(page.locator("#failure-note")).toContainText("while reading this book, so the visuals are empty");
    expect(await text(page)).toBe(failing);
    await expect(page.locator("#t-cash")).toHaveCount(0);
    await setText(page, bakery);
    await expect(page.locator("#t-cash")).toBeVisible();
    expect(errors.uncaught).toEqual([]);
  });

  test("in one visual shows a note in its place, and the rest of the page works", async ({ page }) => {
    const errors = watch(page);
    await openEditor(page);
    await setText(page, `${bakery}\n# fault: t-accounts\n`);
    await expect(page.locator("#t-accounts .visual-failed")).toContainText("This visual couldn't be drawn");
    await expect(page.locator("#t-cash")).toHaveCount(0);
    await expect(page.locator("#equation")).toContainText("Assets");
    await expect(page.locator("#trial-balance svg")).toBeVisible();
    // The settings still work.
    await page.locator("#settings summary").click();
    const footing = page.locator('#settings [data-setting="display.footColumns"] input');
    await footing.uncheck();
    await page.getByRole("button", { name: "Reset to defaults" }).click();
    await expect(footing).toBeChecked();
    // Fixing the text draws it again.
    await setText(page, bakery);
    await expect(page.locator("#t-cash")).toBeVisible();
    await expect(page.locator(".visual-failed")).toHaveCount(0);
    expect(errors.uncaught).toEqual([]);
  });

  test("in the page itself shows the text to copy, and keeps it across a reload", async ({ page }) => {
    await openEditor(page);
    const failing = `${bakery}\n# fault: page\n`;
    await setText(page, failing);
    await expect(page.locator(".crashed h1")).toHaveText("The editor stopped because of a bug in Entrypad");
    await expect(page.locator(".crashed textarea")).toHaveValue(failing);
    await page.getByRole("button", { name: "Reload the editor" }).click();
    // The kept text comes back after the reload; it still fails, so the copy is offered again.
    await expect(page.locator(".crashed textarea")).toHaveValue(failing);
  });

  test("in the page itself offers to clear the saved settings", async ({ page }) => {
    await openEditor(page);
    await page.evaluate(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ display: { footColumns: false } })));
    await setText(page, `${bakery}\n# fault: page\n`);
    await page.getByRole("button", { name: "Reset settings and reload" }).click();
    await expect(page.locator(".crashed textarea")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("entrypad.editor.settings"))).toBeNull();
  });

  test("in an embed's visual shows a note instead of a blank frame", async ({ page }) => {
    const errors = watch(page);
    await page.goto(`/embed/?visual=t-accounts#${encodeBook(`${bakery}\n# fault: embed\n`)}`);
    await expect(page.locator(".visual .empty")).toContainText("This visual couldn't be drawn");
    await expect(page.locator("#position")).toHaveText("All 20 entries");
    expect(errors.uncaught).toEqual([]);
  });

  test("while an embed reads the book explains itself", async ({ page }) => {
    const errors = watch(page);
    await page.goto(`/embed/?visual=t-accounts#${encodeBook(`${bakery}\n# fault: reading\n`)}`);
    await expect(page.locator("h1")).toHaveText("This book couldn't be shown");
    expect(errors.uncaught).toEqual([]);
  });
});

test("a changed setting is saved once the page has drawn with it", async ({ page }) => {
  await openEditor(page);
  await page.locator("#settings summary").click();
  await page.locator('#settings [data-setting="display.footColumns"] input').uncheck();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("entrypad.editor.settings"))).toContain('"footColumns":false');
  await page.evaluate(() => localStorage.clear());
});

test.describe("the text kept in the tab", () => {
  test("comes back after a reload", async ({ page }) => {
    await openEditor(page);
    const edited = `${bakery}\nJan 31 Owner draws cash\n  Dividends   500\n      Cash        500\n`;
    await setText(page, edited);
    await page.reload();
    await page.locator(".cm-content").waitFor();
    await expect.poll(() => text(page)).toBe(edited);
  });

  test("isn't kept when the setting is off", async ({ page }) => {
    await openEditor(page);
    await page.evaluate(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ editor: { keepTextInTab: false } })));
    await openEditor(page);
    await setText(page, `${bakery}\n# an edit\n`);
    await page.reload();
    await page.locator(".cm-content").waitFor();
    await expect.poll(() => text(page)).toBe(bakery);
    expect(await page.evaluate(() => sessionStorage.getItem("entrypad.editor.text"))).toBeNull();
    await page.evaluate(() => localStorage.clear());
  });

  test("doesn't stand in for the book in a different share link", async ({ page }) => {
    await openEditor(page);
    await setText(page, `${bakery}\n# an edit\n`);
    const other = 'book "Other" period 2026-01-01..2026-01-31\n';
    // Leave first: going to the same page with only another hash doesn't load it again.
    await page.goto("about:blank");
    await openEditor(page, `/editor/#${encodeBook(other)}`);
    await expect.poll(() => text(page)).toBe(other);
  });
});

test("a DCF model with growth of -100% leaves the editor and its text in place", async ({ page }) => {
  // On 7 December 2026 this made the finance checks throw, which blanked the whole editor.
  const errors = watch(page);
  await openEditor(page);
  const model = [
    'model "Sunrise Bakery DCF" years 2027..2031',
    "revenue 1,200,000 growth -100%",
    "operating-margin 15%",
    "tax 25%",
    "d&a 4% of revenue",
    "capex 5% of revenue",
    "working-capital 10% of revenue",
    "wacc 9%",
    "terminal growth 2.5%",
    "net-debt 300,000",
    "shares 100,000",
    "",
  ].join("\n");
  const book = `${bakery}\n${model}`;
  await setText(page, book);
  await expect(page.locator("#t-cash")).toBeVisible();
  expect(await text(page)).toBe(book);
  expect(errors.uncaught).toEqual([]);
});
