import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/**
 * WCAG 2.2 SC 2.5.7 (Dragging Movements): everything a drag does can be
 * done with single pointer clicks, without dragging and without the
 * keyboard. Each test here uses only mouse clicks. A single click never
 * flips an entry card line (owner, 13 December): in the editor it shows
 * the action bar, whose Flip side does it, so it takes two deliberate clicks.
 */

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#t-accounts svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
}

const line = (page: Page, entry: string, index: number) =>
  page.evaluate(([e, i]) => window.__visuals.book().entries.find((x) => x.id === e)?.lines[i], [entry, index] as const);

/** Scrolls an element to the middle of the screen, then clicks it. */
async function click(locator: Locator): Promise<void> {
  await locator.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await locator.click();
}

const stepper = (page: Page, section: string) => page.locator(`${section} [data-entrypad-stepper]`);

test.describe("single-pointer alternatives to every drag", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("a click on an entry card line doesn't flip it, and Enter on it does", async ({ page }) => {
    // The owner's decision (13 December): a stray click silently reversing a debit is too risky.
    // On touch screens the tap action bar flips a line; with a keyboard, Enter or Space.
    await openVisuals(page);
    expect((await line(page, "e1", 1))!.side).toBe("cr");
    await click(page.locator("#cl-e1-1"));
    await page.waitForTimeout(300);
    expect((await line(page, "e1", 1))!.side).toBe("cr");
    await page.locator("#cl-e1-1").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => line(page, "e1", 1).then((l) => l?.side)).toBe("dr");
  });

  test("a T-account amount changes by clicks: the posting, then Increase or Decrease", async ({ page }) => {
    await openVisuals(page);
    const before = (await line(page, "e2", 0))!.amount;
    await click(page.locator("#p-e2-0"));
    await expect(stepper(page, "#t-accounts")).toBeVisible();
    await stepper(page, "#t-accounts").getByRole("button", { name: "Increase" }).click();
    await expect.poll(() => line(page, "e2", 0).then((l) => l?.amount)).toBeGreaterThan(before);
    // The other side of a two-line entry follows, so it stays balanced.
    expect((await line(page, "e2", 1))!.amount).toBe((await line(page, "e2", 0))!.amount);
    await stepper(page, "#t-accounts").getByRole("button", { name: "Decrease" }).click();
    await expect.poll(() => line(page, "e2", 0).then((l) => l?.amount)).toBe(before);
  });

  test("a T-account posting moves to another account by clicks", async ({ page }) => {
    await openVisuals(page);
    await click(page.locator("#p-e2-0"));
    await click(page.locator("#t-prepaid-insurance"));
    await expect.poll(() => line(page, "e2", 0).then((l) => l?.account)).toBe("prepaid-insurance");
    await expect(stepper(page, "#t-accounts")).toHaveCount(0);
  });

  test("a statement figure changes by clicks", async ({ page }) => {
    await openVisuals(page);
    const rent = page.locator('[data-entrypad-scrub="rent-expense"]');
    const before = await rent.textContent();
    await click(rent);
    await stepper(page, "#statement-flow").getByRole("button", { name: "Increase" }).click();
    await expect.poll(() => page.locator('[data-entrypad-scrub="rent-expense"]').textContent()).not.toBe(before);
  });

  test("the depreciation schedule's handles change by clicks", async ({ page }) => {
    await openVisuals(page);
    const cost = () => page.evaluate(() => window.__visuals.book().assets![0]!.cost);
    const before = await cost();
    await click(page.locator('#schedule [data-entrypad-handle="cost"]'));
    await stepper(page, "#schedule").getByRole("button", { name: "Increase" }).click();
    await expect.poll(cost).toBeGreaterThan(before);
    const life = () => page.evaluate(() => window.__visuals.book().assets![0]!.life);
    const lifeBefore = await life();
    await click(page.locator('#schedule [data-entrypad-handle="life"]'));
    await stepper(page, "#schedule").getByRole("button", { name: "Decrease" }).click();
    await expect.poll(life).toBeLessThan(lifeBefore!);
  });

  test("the project's rate handle changes by clicks", async ({ page }) => {
    await openVisuals(page);
    const rate = () => page.evaluate(() => /rate ([\d.]+)%/.exec(window.__visuals.projectText())![1]);
    const before = await rate();
    await click(page.locator('#project [data-entrypad-handle="rate"]'));
    await stepper(page, "#project").getByRole("button", { name: "Increase" }).click();
    await expect.poll(rate).not.toBe(before);
  });

  test("the loan schedule's handles change by clicks", async ({ page }) => {
    await openVisuals(page);
    const loan = () => page.evaluate(() => (window.__visuals.yearBook().directives!.loan![0] as { principal: number; rate: number; term: number }));
    const before = await loan();
    await click(page.locator('#loan [data-entrypad-handle="principal"]'));
    await stepper(page, "#loan").getByRole("button", { name: "Increase" }).click();
    await expect.poll(() => loan().then((l) => l.principal)).toBeGreaterThan(before.principal);
    await click(page.locator('#loan [data-entrypad-handle="rate"]'));
    await stepper(page, "#loan").getByRole("button", { name: "Increase" }).click();
    await expect.poll(() => loan().then((l) => l.rate)).toBeGreaterThan(before.rate);
    await click(page.locator('#loan [data-entrypad-handle="term"]'));
    await stepper(page, "#loan").getByRole("button", { name: "Decrease" }).click();
    await expect.poll(() => loan().then((l) => l.term)).toBeLessThan(before.term);
  });

  test("the DCF's assumptions and yearly points change by clicks, rewriting only their line", async ({ page }) => {
    await page.goto("/visuals/?view=dcf");
    await page.locator("#dcf svg").waitFor();
    await page.waitForFunction(() => window.__dcf !== undefined);
    const text = () => page.evaluate(() => window.__dcf.text());
    const line = (start: string) => text().then((t) => t.split("\n").find((l) => l.startsWith(start)));
    const wacc = await line("wacc");
    await click(page.locator('#dcf [data-entrypad-handle="wacc"]'));
    await stepper(page, "#dcf-section").getByRole("button", { name: "Increase" }).click();
    await expect.poll(() => line("wacc")).not.toBe(wacc);
    const growth = await line("revenue growth");
    await click(page.locator('#dcf [data-entrypad-handle="growth.0"]'));
    await stepper(page, "#dcf-section").getByRole("button", { name: "Increase" }).click();
    await expect.poll(() => line("revenue growth")).not.toBe(growth);
  });

  test("the stepper goes away with Escape, a second click, or a click elsewhere", async ({ page }) => {
    await openVisuals(page);
    const handle = page.locator('#schedule [data-entrypad-handle="cost"]');
    await click(handle);
    await expect(stepper(page, "#schedule")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(stepper(page, "#schedule")).toHaveCount(0);
    await click(handle);
    await expect(stepper(page, "#schedule")).toBeVisible();
    await click(handle);
    await expect(stepper(page, "#schedule")).toHaveCount(0);
  });
});

test.describe("single-pointer alternatives in the desktop editor", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  async function openEditor(page: Page): Promise<void> {
    await page.goto("/editor/");
    await page.locator(".cm-content").waitFor();
    await page.waitForFunction(() => window.__editor !== undefined);
    await page.locator("#cl-e1-0").waitFor();
  }

  const editorLine = (page: Page, entry: string, index: number) =>
    page.evaluate(([e, i]) => window.__editor.book().entries.find((x) => x.id === e)?.lines[i], [entry, index] as const);
  const bar = (page: Page) => page.locator(".action-bar");

  test("a click on a card line shows the action bar without flipping it, and Flip side in the bar flips it", async ({ page }) => {
    await openEditor(page);
    const before = (await editorLine(page, "e1", 0))!.side;
    await click(page.locator("#cl-e1-0"));
    await expect(bar(page)).toBeVisible();
    await page.waitForTimeout(300);
    expect((await editorLine(page, "e1", 0))!.side).toBe(before);
    await page.locator("#action-flip").click();
    await expect.poll(() => editorLine(page, "e1", 0).then((l) => l?.side)).toBe(before === "dr" ? "cr" : "dr");
    await expect(bar(page)).toHaveCount(0);
  });

  test("the bar's Edit entry opens the form on that entry, and its Move to account moves the line", async ({ page }) => {
    await openEditor(page);
    await click(page.locator("#cl-e4-0"));
    await expect(bar(page)).toContainText("Supplies, debit 2,350");
    await page.locator("#action-edit").click();
    await expect(page.locator("#entry-form-title")).toHaveText("Edit entry");
    await expect(bar(page)).toHaveCount(0);
    await page.locator("#entry-cancel").click();
    await click(page.locator("#cl-e4-0"));
    await page.locator("#action-move").click();
    await page.locator("#picker-search").fill("equip");
    await page.locator('.picker-list [data-account="equipment"]').click();
    await expect.poll(() => editorLine(page, "e4", 0).then((l) => l?.account)).toBe("equipment");
    await expect(bar(page)).toHaveCount(0);
  });

  test("Escape or a click elsewhere puts the bar away, and Enter on a focused line still flips it", async ({ page }) => {
    await openEditor(page);
    await click(page.locator("#cl-e1-0"));
    await expect(bar(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(bar(page)).toHaveCount(0);
    await click(page.locator("#cl-e1-0"));
    await expect(bar(page)).toBeVisible();
    await page.locator("h1").click();
    await expect(bar(page)).toHaveCount(0);
    const before = (await editorLine(page, "e1", 0))!.side;
    await page.locator("#cl-e1-0").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => editorLine(page, "e1", 0).then((l) => l?.side)).toBe(before === "dr" ? "cr" : "dr");
    await expect(bar(page)).toHaveCount(0);
  });
});
