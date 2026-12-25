import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// Rows and journals from the "Spreadsheet paste" and "hledger and ledger"
// sections of docs/shorthand.md, pasted or dropped into the blank book.

const BLANK = 'book "My company" period 2026-01-01..2026-12-31\n\n';

const PLAN_TSV = [
  "Date\tRef\tAccount\tDescription\tDebit\tCredit",
  "1/1\t1\tCash\tOwner invests\t10,000\t",
  "1/1\t1\tCommon Stock\t\t\t10,000",
  "1/3\t2\tEquipment\tBuy oven\t8,000\t",
  "1/3\t2\tCash\t\t\t4,000",
  "1/3\t2\tNotes Payable\t\t\t4,000",
].join("\n");

const PLAN_SHORTHAND = [
  "Jan 1  Owner invests",
  "  Cash              10,000",
  "      Common Stock          10,000",
  "",
  "Jan 3  Buy oven",
  "  Equipment          8,000",
  "      Cash                  4,000",
  "      Notes Payable         4,000",
  "",
].join("\n");

const RENT_CSV = [
  "Date,Account,Memo,Amount",
  '1/9,Rent Expense,Pay January rent,"$1,200"',
  '1/9,Cash,,"(1,200)"',
  "1/15,Accounts Receivable,Bill a catering client,3000.00",
  "1/15,Service Revenue,,-3000",
].join("\n");

const RENT_SHORTHAND = [
  "Jan 9  Pay January rent",
  "  Rent Expense  1,200",
  "      Cash             1,200",
  "",
  "Jan 15 Bill a catering client",
  "  Accounts Receivable  3,000",
  "      Service Revenue         3,000",
  "",
].join("\n");

/** A header with a column Entrypad doesn't know, so the columns are shown first. */
const UNCLEAR_TSV = ["Date\tAccount\tParticulars\tDebit\tCredit", "1/9\tRent Expense\tPay January rent\t1,200\t", "1/9\tCash\t\t\t1,200"].join("\n");

const JOURNAL = [
  "; Sunrise Bakery",
  "2026-01-03 Buy oven",
  "    assets:equipment     $8,000",
  "    assets:cash         $-4,000",
  "    liabilities:notes   $-4,000",
  "",
].join("\n");

async function openBlank(page: Page): Promise<void> {
  await page.goto("/editor/?example=blank&year=2026");
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());

/** Puts the cursor at the end of the text and pastes, as Ctrl+V does with what a spreadsheet copied. */
async function paste(page: Page, clip: string): Promise<void> {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.locator(".cm-content").evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, clip);
}

/** Drops a file below the last line of the text. */
async function drop(page: Page, name: string, contents: string): Promise<void> {
  const box = (await page.locator(".cm-content").boundingBox())!;
  const dataTransfer = await page.evaluateHandle(
    ({ name, contents }) => {
      const data = new DataTransfer();
      data.items.add(new File([contents], name, { type: "text/plain" }));
      return data;
    },
    { name, contents },
  );
  await page.locator(".cm-content").dispatchEvent("drop", { dataTransfer, clientX: box.x + 40, clientY: box.y + box.height - 8 });
}

const dialog = (page: Page) => page.getByRole("dialog");

test.describe("importing into the editor", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("pasting clear spreadsheet rows inserts their shorthand at the cursor", async ({ page }) => {
    await openBlank(page);
    await paste(page, PLAN_TSV);
    await expect.poll(() => text(page)).toBe(BLANK + PLAN_SHORTHAND);
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator("#share-status")).toHaveText("Converted 5 rows into 2 entries. Press Ctrl+Z to undo.");
    await expect(page.locator("#status")).toHaveText("No problems");
    await expect(page.locator("#t-equipment")).toContainText("8,000");
  });

  test("Ctrl+Z takes a pasted import out in one step", async ({ page }) => {
    await openBlank(page);
    await paste(page, PLAN_TSV);
    await expect.poll(() => text(page)).toBe(BLANK + PLAN_SHORTHAND);
    await page.keyboard.press("Control+Z");
    await expect.poll(() => text(page)).toBe(BLANK);
  });

  test("an unclear header opens the column dialog, and the chosen columns go in", async ({ page }) => {
    await openBlank(page);
    await paste(page, UNCLEAR_TSV);
    const d = dialog(page);
    await expect(d).toBeVisible();
    await expect(d.getByRole("heading", { name: "Import pasted rows" })).toBeVisible();
    await expect(d).toContainText(`The "Particulars" column isn't a column Entrypad knows, so it was left out.`);
    // The first column's select has focus, and the text is untouched so far.
    await expect(page.locator("#import-column-0")).toBeFocused();
    expect(await text(page)).toBe(BLANK);
    const preview = page.locator("#import-shorthand");
    await expect(preview).toContainText("Rent Expense");
    await expect(preview).not.toContainText("Pay January rent");

    await page.getByLabel("Column 3, Particulars, read as").selectOption("memo");
    await expect(preview).toContainText("Jan 9  Pay January rent");
    await expect(d).not.toContainText("Check how the columns were read");

    await page.locator("#import-insert").click();
    await expect(d).toHaveCount(0);
    await expect.poll(() => text(page)).toBe(BLANK + "Jan 9  Pay January rent\n  Rent Expense  1,200\n      Cash             1,200\n");
    await expect(page.locator("#share-status")).toContainText("Converted 2 rows into 1 entry.");
    await page.keyboard.press("Control+Z");
    await expect.poll(() => text(page)).toBe(BLANK);
  });

  test("Cancel and Escape leave the text alone", async ({ page }) => {
    await openBlank(page);
    await paste(page, UNCLEAR_TSV);
    await expect(dialog(page)).toBeVisible();
    await page.locator("#import-cancel").click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await text(page)).toBe(BLANK);
    await expect(page.locator(".cm-content")).toBeFocused();

    await paste(page, UNCLEAR_TSV);
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    expect(await text(page)).toBe(BLANK);
  });

  test("keeps keyboard focus inside the dialog", async ({ page }) => {
    await openBlank(page);
    await paste(page, UNCLEAR_TSV);
    await expect(page.locator("#import-column-0")).toBeFocused();
    // The Header row checkbox comes first, then the selects; Insert is last.
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#import-header")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#import-insert")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("#import-header")).toBeFocused();
  });

  test("ordinary pastes of shorthand are left as they are", async ({ page }) => {
    await openBlank(page);
    const shorthand = "Jan 31 Owner draws cash\n  Dividends   500\n      Cash        500\n";
    await paste(page, shorthand);
    await expect.poll(() => text(page)).toBe(BLANK + shorthand);
    // Tab-separated shorthand, without a header row, is still shorthand.
    const tabbed = "Jan 31 Pay wages\n\tWages Expense\t900\n\t\tCash\t900\n";
    await paste(page, tabbed);
    await expect.poll(() => text(page)).toBe(BLANK + shorthand + tabbed);
    await expect(dialog(page)).toHaveCount(0);
  });

  test("pasted rows go in as text when the setting is off", async ({ page }) => {
    await openBlank(page);
    await page.evaluate(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ spreadsheet: { pasteRows: "off" } })));
    await openBlank(page);
    await paste(page, PLAN_TSV);
    await expect.poll(() => text(page)).toBe(BLANK + PLAN_TSV);
    await page.evaluate(() => localStorage.clear());
  });

  test("underlines the import's findings on the lines they concern", async ({ page }) => {
    await openBlank(page);
    await paste(page, "Date\tAccount\tDebit\tCredit\n1/5\tCash\t-100\t\n1/5\tService Revenue\t\t100");
    await expect.poll(() => text(page)).toMatch(/Jan 5\n {2}Cash +100\n/);
    await expect(page.locator("#share-status")).toContainText("with 1 note to check");
    const squiggle = page.locator(".cm-lintRange-warning");
    await expect(squiggle).toHaveCount(1);
    await expect(squiggle).toHaveText(/^Cash +100$/);
    await squiggle.hover();
    await expect(page.locator(".cm-tooltip-lint")).toContainText(`Row 2: "-100" is negative, so it was read as 100 on the debit side`);
  });

  test("a dropped CSV file is previewed, then inserted", async ({ page }) => {
    await openBlank(page);
    await drop(page, "january.csv", RENT_CSV);
    const d = dialog(page);
    await expect(d.getByRole("heading", { name: "Import rows from a file" })).toBeVisible();
    await expect(d).toContainText("january.csv");
    await expect(d).toContainText("4 rows into 2 entries.");
    await expect(page.locator("#import-shorthand")).toHaveText(RENT_SHORTHAND);
    await expect(page.locator("#import-insert")).toBeFocused();
    expect(await text(page)).toBe(BLANK);
    await page.locator("#import-insert").click();
    await expect.poll(() => text(page)).toBe(BLANK + RENT_SHORTHAND);
    await expect(page.locator("#share-status")).toHaveText("Converted 4 rows from january.csv into 2 entries. Press Ctrl+Z to undo.");
  });

  test("a TSV file can be opened with the Open file button", async ({ page }) => {
    await openBlank(page);
    await page.locator('input[type="file"]').setInputFiles({ name: "plan.tsv", mimeType: "text/tab-separated-values", buffer: Buffer.from(PLAN_TSV) });
    await expect(dialog(page)).toBeVisible();
    await page.locator("#import-insert").click();
    await expect.poll(() => text(page)).toBe(BLANK + PLAN_SHORTHAND);
  });

  test("a dropped hledger journal is previewed with its findings, then inserted", async ({ page }) => {
    await openBlank(page);
    await drop(page, "bakery.journal", JOURNAL + "\n2026-01-04 Buy flour\n    expenses:supplies   10 EUR\n    assets:cash\n");
    const d = dialog(page);
    await expect(d.getByRole("heading", { name: "Import an hledger journal" })).toBeVisible();
    await expect(d).toContainText("2 entries from bakery.journal.");
    const preview = page.locator("#import-shorthand");
    await expect(preview).toContainText("Buy oven");
    await expect(preview).toContainText("Notes Payable");
    await expect(d.locator(".import-notes")).toContainText(`"10 EUR" isn't an amount in dollars`);
    await page.locator("#import-insert").click();
    await expect.poll(() => text(page)).toContain("# Sunrise Bakery\nJan 3  Buy oven\n  Equipment");
    const entries = await page.evaluate(() => window.__editor.book().entries.map((e) => e.lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`)));
    expect(entries[0]).toEqual(["dr equipment 8000", "cr cash 4000", "cr notes-payable 4000"]);
    await expect(page.locator(".cm-lintRange-error")).not.toHaveCount(0);
    await page.keyboard.press("Control+Z");
    await expect.poll(() => text(page)).toBe(BLANK);
  });

  test("a dropped .entrypad file opens as the book", async ({ page }) => {
    await openBlank(page);
    const book = 'book "Dropped" period 2026-02-01..2026-02-28\n\nFeb 1 Owner invests\n  Cash 500\n      Common Stock 500\n';
    await drop(page, "dropped.entrypad", book);
    await expect.poll(() => text(page)).toBe(book);
    await expect(page.locator("h1")).toHaveText("Dropped");
    await expect(page.locator("#share-status")).toHaveText("Opened dropped.entrypad.");
  });

  test("explains that a workbook needs saving as CSV first", async ({ page }) => {
    await openBlank(page);
    await drop(page, "january.xlsx", "PK");
    await expect(page.locator("#share-status")).toContainText("Save the sheet as a CSV file");
    expect(await text(page)).toBe(BLANK);
  });
});

test.describe("importing on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test("the column dialog fits the screen", async ({ page }) => {
    await openBlank(page);
    await page.locator("#tab-text").click();
    await paste(page, UNCLEAR_TSV);
    const box = (await dialog(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await expect(page.locator("#import-insert")).toBeInViewport();
  });
});
