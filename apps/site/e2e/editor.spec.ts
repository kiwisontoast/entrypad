import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { center, mouseDrag } from "./helpers.js";

async function openEditor(page: Page, query = ""): Promise<void> {
  await page.goto(`/editor/${query}`);
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());

/** Puts the cursor at the end of the text and inserts more. */
async function append(page: Page, more: string): Promise<void> {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(more);
}

test.describe("editor", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("a file with no entries or opening balances shows its pack visuals first, and the book's come back with an entry", async ({ page }) => {
    await openEditor(page, "?example=second-oven");
    const sections = () => page.locator(".visuals > section").evaluateAll((els) => els.map((el) => el.id));
    await expect.poll(sections).toEqual(["npv"]);
    // Gone, not just out of sight: no export menu, nothing to tab to or read out.
    await expect(page.locator("#t-accounts, #equation, #cards, #trial-balance, #statement-flow, #cash-flow, #schedule")).toHaveCount(0);
    await expect(page.locator(".visuals .export")).toHaveCount(1);
    await append(page, "\nJan 2 Owner invests\n  Cash 10,000\n      Common Stock\n");
    await expect.poll(sections).toEqual(["equation", "t-accounts", "cards", "trial-balance", "statement-flow", "cash-flow", "npv"]);
    // An opening balance alone brings them back too.
    await page.evaluate(() => window.__editor.setText('book "Second oven"\nopen Cash 5,000\nopen Common Stock 5,000\n\nproject "Second oven" rate 9%\n  2026  -48,000\n  2027   14,000\nshow npv\n'));
    await expect.poll(sections).toContain("t-accounts");
    // A blank book, with no pack visuals either, keeps the book's.
    await page.evaluate(() => window.__editor.setText(""));
    await expect.poll(sections).toContain("t-accounts");
  });

  test("opens the bakery sample with its visuals and no problems", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openEditor(page);
    await expect(page.locator("h1")).toHaveText("Sunrise Bakery");
    await expect(page.locator("#status")).toHaveText("No problems");
    await expect(page.locator("#t-cash")).toBeVisible();
    // Only hints: the catering bill's blank amount, and the cash entries
    // without a cash flow tag, whose section is inferred. Each is underlined.
    const hints = await page.evaluate(() => window.__editor.analysis().findings.map((f) => `${f.severity} ${f.code}`));
    expect(hints.filter((h) => h === "hint inferred-amount")).toHaveLength(1);
    expect(hints.every((h) => h === "hint inferred-amount" || h === "hint inferred-cash-section")).toBe(true);
    await expect(page.locator(".cm-lintRange-hint")).toHaveCount(hints.length);
    expect(errors).toEqual([]);
  });

  test("opens the full-year bakery, loan line and all, with no problems and its loan payments matching the schedule", async ({ page }) => {
    await openEditor(page, "?example=bakery-2026");
    await expect(page.locator("h1")).toHaveText("Sunrise Bakery");
    expect(await text(page)).toContain('\nloan "Bank loan" account Notes Payable principal 6,000');
    await expect(page.locator("#status")).toHaveText("No problems");
    const findings = await page.evaluate(() => window.__editor.analysis().findings.map((f) => `${f.severity} ${f.code}`));
    expect(findings.filter((f) => !f.startsWith("hint "))).toEqual([]);
    expect(findings).not.toContain("hint loan-mismatch");
    expect(findings).not.toContain("error unreadable-line");
  });

  test("a blank book covers this calendar year, or the four-digit year in the address", async ({ page }) => {
    // The page and the test read the same machine's clock, so they agree on the year.
    const year = new Date().getFullYear();
    await openEditor(page, "?example=blank");
    expect(await text(page)).toBe(`book "My company" period ${year}-01-01..${year}-12-31\n\n`);
    await openEditor(page, "?example=blank&year=31");
    expect(await text(page)).toBe(`book "My company" period ${year}-01-01..${year}-12-31\n\n`);
    await openEditor(page, "?example=blank&year=2031");
    expect(await text(page)).toBe('book "My company" period 2031-01-01..2031-12-31\n\n');
    // So a new entry can take any date in that year, and starts on its first day.
    await page.locator("#new-entry").click();
    await expect(page.locator("#entry-date")).toHaveAttribute("min", "2031-01-01");
    await expect(page.locator("#entry-date")).toHaveAttribute("max", "2031-12-31");
    await expect(page.locator("#entry-date")).toHaveValue("2031-01-01");
  });

  test("typing an entry updates the visuals", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await append(page, "Jan 1 Owner invests\n  Cash 10,000\n      Common Stock 10,000\n");
    await expect(page.locator("#t-cash")).toContainText("10,000");
    await expect(page.locator("#card-e1")).toHaveCount(1);
    await expect(page.locator("#equation")).toContainText("10,000");
  });

  test("Enter indents the way the shorthand expects", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Jan 1 Owner invests");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Cash 100");
    await page.keyboard.press("Enter");
    expect(await text(page)).toContain("Jan 1 Owner invests\n  Cash 100\n  ");
  });

  test("squiggles a mistake and fixes it from the tooltip", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await append(page, "Jan 1 Owner invests\n  Cash 10,000\n      Comon Stock 10,000\n");
    const squiggle = page.locator(".cm-lintRange-error");
    await expect(squiggle).toHaveCount(1);
    await expect(page.locator("#status")).toHaveText("1 error, 0 warnings");
    await squiggle.hover();
    await page.locator(".cm-diagnosticAction", { hasText: "Change to Common Stock" }).click();
    await expect.poll(() => text(page)).toContain("Common Stock");
    await expect(page.locator(".cm-lintRange-error")).toHaveCount(0);
    await expect(page.locator("#status")).toHaveText("No problems");
  });

  // Visuals out of sight catch up in the background rather than on each
  // keystroke; they must still end up showing the text as it now stands.
  test("visuals out of sight catch up after typing, and come into view up to date", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openEditor(page);
    const row = page.locator("#tb-row-supplies");
    const before = (await row.textContent())!;
    const balance = Number(before.match(/[\d,]+$/)![0].replace(/,/g, ""));
    await expect(row).not.toBeInViewport();
    await page.evaluate(() => {
      const t = window.__editor.text();
      window.__editor.select(t.indexOf("2,350", t.indexOf("Jan 4  Flour")));
    });
    await page.keyboard.type("1");
    // Supplies 2,350 is now 12,350: the balance rises by 10,000.
    const after = (balance + 10_000).toLocaleString("en-US");
    await expect(row).toContainText(after);
    await expect(row).not.toBeInViewport();
    await row.scrollIntoViewIfNeeded();
    await expect(row).toContainText(after);
    await page.keyboard.press("Backspace");
    await expect(row).toHaveText(before);
    expect(errors).toEqual([]);
  });

  test("a drag rewrites only the entry it changed", async ({ page }) => {
    await openEditor(page);
    const before = await text(page);
    // The book's show line draws Cash, Supplies, Equipment, Accounts Payable and
    // Sales Revenue. Move the Jan 4 supplies purchase from Supplies to Equipment.
    await mouseDrag(page, await center(page.locator("#p-e4-0")), await center(page.locator("#t-equipment")));
    await expect.poll(() => text(page)).not.toBe(before);
    const after = await text(page);
    // The header is kept exactly as written; only the postings are rewritten.
    expect(after).toContain("Jan 4  Flour, sugar and boxes on account\n  Equipment ");
    const entry = /Jan 4 {2}Flour[^\n]*\n(?:[ \t]+[^\n]*\n)*/;
    expect(after.replace(entry, "")).toBe(before.replace(entry, ""));
  });

  test("flipping a card line rewrites the text", async ({ page }) => {
    await openEditor(page);
    await page.locator("#cl-e1-0").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => text(page)).toContain("Jan 1  Owner invests cash   [financing]\n  cr Cash");
  });

  test("loads another example", async ({ page }) => {
    await openEditor(page);
    await page.locator("#example").selectOption("bikes");
    await expect(page.locator("h1")).toHaveText("Spoke & Chain Bikes");
    await expect(page.locator("#t-inventory")).toBeVisible();
  });

  test.describe("switching examples after an edit", () => {
    const edit = (page: Page) => append(page, "\nJan 31 My own work\n  Cash 5\n      Sales Revenue 5\n");

    test("an arrow key on the example list doesn't replace the book", async ({ page }) => {
      await openEditor(page);
      await edit(page);
      await page.locator("#example").focus();
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(400);
      expect(await text(page)).toContain("My own work");
      await expect(page.locator("#example-confirm")).toContainText("Replace your edited book with Sunrise Bakery (2026)?");
    });

    test("replaces the book once confirmed, and keeps the focus on the list", async ({ page }) => {
      await openEditor(page);
      await edit(page);
      await page.locator("#example").selectOption("bikes");
      await expect(page.locator("#example-confirm")).toContainText("Spoke & Chain Bikes (March)");
      expect(await text(page)).toContain("My own work");
      await page.locator("#replace-book").focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("h1")).toHaveText("Spoke & Chain Bikes");
      await expect(page.locator("#example-confirm")).toHaveText("");
      await expect(page.locator("#example")).toBeFocused();
      // The new example is unedited, so the next switch needs no confirming.
      await page.locator("#example").selectOption("advisory");
      await expect(page.locator("h1")).toHaveText("Northfield Advisory");
    });

    test("keeping the book puts the list back", async ({ page }) => {
      await openEditor(page);
      await edit(page);
      await page.locator("#example").selectOption("bikes");
      await page.locator("#keep-book").click();
      await expect(page.locator("#example")).toHaveValue("bakery");
      await expect(page.locator("#example-confirm")).toHaveText("");
      expect(await text(page)).toContain("My own work");
    });

    test("typing on instead of answering keeps the book", async ({ page }) => {
      await openEditor(page);
      await edit(page);
      await page.locator("#example").selectOption("bikes");
      await expect(page.locator("#replace-book")).toBeVisible();
      await append(page, "\n");
      await expect(page.locator("#replace-book")).toHaveCount(0);
      await expect(page.locator("#example")).toHaveValue("bakery");
      expect(await text(page)).toContain("My own work");
    });
  });

  test("switching examples quickly logs no errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openEditor(page);
    for (const key of ["bikes", "advisory", "bakery", "bikes", "advisory", "bakery", "bikes", "advisory"]) {
      await page.locator("#example").selectOption(key);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(800);
    expect(errors).toEqual([]);
  });

  test("show lines pick the T-accounts", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await append(page, "Jan 1 x: Cash 100 / Common Stock 100\n\nshow t-accounts: Common Stock\n");
    await expect(page.locator("#t-common-stock")).toBeVisible();
    await expect(page.locator("#t-cash")).toHaveCount(0);
  });

  test("steps through the entries", async ({ page }) => {
    await openEditor(page);
    for (let i = 0; i < 19; i++) await page.locator("#prev").click();
    await expect(page.locator("#position")).toHaveText("After 1 of 20");
    await expect(page.locator('[id^="card-e"]')).toHaveCount(1);
  });
});
