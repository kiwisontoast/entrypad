import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// Settings and names that once took the whole editor down.

function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function openEditor(page: Page) {
  await page.goto("/editor/");
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__editor !== undefined);
}

test.describe("the editor stays up", () => {
  test("with Faster dragging turned off, and after a reload", async ({ page }) => {
    const errors = pageErrors(page);
    await openEditor(page);
    await page.evaluate(() => localStorage.clear());
    await openEditor(page);
    await page.locator("#settings summary").click();
    await page.locator('#settings [data-setting="display.staticPartsAsComponents"] input').click();
    await expect(page.locator("#statement-flow svg")).toHaveCount(1);
    await page.reload();
    await expect(page.locator(".cm-content")).toHaveCount(1);
    await expect(page.locator("#statement-flow svg")).toHaveCount(1);
    expect(errors).toEqual([]);
    await page.evaluate(() => localStorage.clear());
  });

  test("with an account named Diagnostics", async ({ page }) => {
    const errors = pageErrors(page);
    await openEditor(page);
    await page.evaluate(() =>
      window.__editor.setText('book "Ids" period 2026-01-01..2026-01-31\naccount "Diagnostics" expense\n\nJan 2  Odd one: Diagnostics 50 / Cash 50\n'),
    );
    await expect(page.locator('#t-accounts [data-entrypad-account="diagnostics"]')).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});
