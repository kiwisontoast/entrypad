import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import lz from "lz-string";

/**
 * The size limit, `sharing.sizeLimit` (2 MB by default), on what the editor
 * and the embed read: a share link's book, an opened or dropped file and a
 * paste. lz-string makes a link of a few kilobytes out of megabytes of
 * repetitive text, which the page would otherwise read on every keystroke.
 */

/** A book of at least `size` characters, nearly all of it a long note, so that one under the limit opens quickly. */
function bookOf(size: number): string {
  const head = 'book "Big" period 2026-01-01..2026-12-31\n\nJan 3  Buy ovens\n  Equipment 12,000\n      Cash 12,000\n\n';
  const note = "# A long note kept with the book.\n";
  return head + note.repeat(Math.ceil((size - head.length) / note.length));
}
const hash = (text: string) => `#v1:${lz.compressToEncodedURIComponent(text)}`;

async function openEditor(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());
const status = (page: Page) => page.locator("#share-status");

test.describe("size limit", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => localStorage.clear()).catch(() => {});
  });

  test("the editor refuses a share link whose book is over the limit, says why, and opens it once the limit allows", async ({ page }) => {
    const big = bookOf(2_100_000);
    const url = `/editor/${hash(big)}`;
    // The link is small; the book in it isn't.
    expect(url.length).toBeLessThan(40_000);
    await openEditor(page, url);
    await expect(status(page)).toHaveText(
      `The book in this link is ${(big.length / 1e6).toFixed(1)} MB, more than the 2 MB Entrypad opens. To open it anyway, raise the limit in Settings and open the link again.`,
    );
    await expect(page.locator("#example")).toHaveValue("bakery");
    expect(await text(page)).not.toContain('book "Big"');

    await page.evaluate(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ sharing: { sizeLimit: 3 } })));
    await page.reload();
    await page.waitForFunction(() => window.__editor !== undefined);
    await expect(page.locator("#example")).toHaveValue("shared");
    expect((await text(page)).length).toBe(big.length);
  });

  test("a second link over the limit in the same tab leaves the book open, and a reload keeps it", async ({ page }) => {
    await openEditor(page, "/editor/?example=blank&year=2026");
    await page.evaluate(() => window.__editor.setText(`${window.__editor.text()}Jan 3 Typed here: Cash 5 / Common Stock 5\n`));
    const before = await text(page);
    const big = bookOf(2_100_000);
    await page.evaluate((h) => (location.hash = h), hash(big));
    await expect(status(page)).toContainText("The book in this link is");
    expect(await text(page)).toBe(before);

    await page.reload();
    await page.waitForFunction(() => window.__editor !== undefined);
    expect(await text(page)).toBe(before);
  });

  test("the editor opens a share link just under the limit", async ({ page }) => {
    const book = bookOf(1_900_000);
    await openEditor(page, `/editor/${hash(book)}`);
    await expect(page.locator("#example")).toHaveValue("shared");
    await expect(status(page)).toHaveText("");
  });

  test("the embed says a book is too large to show", async ({ page }) => {
    const big = bookOf(2_100_000);
    await page.goto(`/embed/${hash(big)}`);
    await expect(page.locator("h1")).toHaveText("This book is too large to show");
    await expect(page.locator(".empty p")).toHaveText(`The book in this link is ${(big.length / 1e6).toFixed(1)} MB, more than the 2 MB an embed shows.`);
  });

  test("the editor refuses an opened file over the limit, and a paste over it", async ({ page }) => {
    await openEditor(page, "/editor/?example=blank&year=2026");
    const before = await text(page);
    const rows = `Date,Account,Debit,Credit\n${"1/3,Cash,10,\n1/3,Sales Revenue,,10\n".repeat(70_000)}`;
    expect(rows.length).toBeGreaterThan(2_000_000);

    await page.locator('input[type="file"]').setInputFiles({ name: "ledger.csv", mimeType: "text/csv", buffer: Buffer.from(rows) });
    await expect(status(page)).toHaveText(
      `ledger.csv is ${(rows.length / 1e6).toFixed(1)} MB, more than the 2 MB Entrypad opens. Split it into smaller files, or raise the limit in Settings.`,
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.locator(".cm-content").click();
    await page.locator(".cm-content").evaluate((el, t) => {
      const data = new DataTransfer();
      data.setData("text/plain", t);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, rows.replace(/,/g, "\t"));
    await expect(status(page)).toHaveText(
      `The pasted text is ${(rows.length / 1e6).toFixed(1)} MB, more than the 2 MB Entrypad takes at once. Paste less at a time, or raise the limit in Settings.`,
    );
    expect(await text(page)).toBe(before);
  });
});
