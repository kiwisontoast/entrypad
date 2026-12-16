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

test.describe("single-pointer alternatives in the intermediate and managerial visuals", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  async function open(page: Page, section: string, hook: string): Promise<void> {
    await page.goto("/visuals/");
    await page.locator(`${section} svg`).first().waitFor();
    await page.waitForFunction((h) => (window as unknown as Record<string, unknown>)[h] !== undefined, hook);
  }

  /** Clicks a handle, then one of the buttons its click shows, and checks that handle's value is what changed. */
  async function stepBy(page: Page, section: string, handle: Locator, button: string): Promise<void> {
    const value = await handle.getAttribute("aria-valuetext");
    if ((await stepper(page, section).count()) === 0) await click(handle);
    await stepper(page, section).getByRole("button", { name: button, exact: true }).click();
    if (value !== null) await expect(handle).not.toHaveAttribute("aria-valuetext", value);
  }

  const leaseText = (page: Page) => page.evaluate(() => window.__visuals.leaseText());
  const bondText = (page: Page) => page.evaluate(() => window.__visuals.bondText());
  const taxText = (page: Page) => page.evaluate(() => window.__visuals.taxText());
  const contractText = (page: Page) => page.evaluate(() => window.__visuals.contractText());

  test("the lease schedule's payment, rate and term change by clicks", async ({ page }) => {
    await open(page, "#lease", "__visuals");
    for (const [name, button] of [["payment", "Increase"], ["rate", "Increase"], ["term", "Decrease"]] as const) {
      const before = await leaseText(page);
      await stepBy(page, "#lease", page.locator(`#lease [data-entrypad-handle="${name}"]`), button);
      await expect.poll(() => leaseText(page)).not.toBe(before);
      await page.keyboard.press("Escape");
    }
  });

  test("the bond schedule's yield changes by clicks, and the open marker adds a retirement the arrows then move", async ({ page }) => {
    await open(page, "#bond", "__visuals");
    let before = await bondText(page);
    await stepBy(page, "#bond", page.locator('#bond [data-entrypad-handle="yield"]'), "Increase");
    await expect.poll(() => bondText(page)).not.toBe(before);
    await page.keyboard.press("Escape");
    const retirements = () => page.locator("#bond [data-entrypad-retire]:not([data-entrypad-retire=new])").count();
    const count = await retirements();
    await click(page.locator('#bond [data-entrypad-retire="new"]'));
    // Only arrows: a retirement moves along the timeline.
    await expect(stepper(page, "#bond").getByRole("button")).toHaveText(["\u2190", "\u2192"]);
    await stepper(page, "#bond").getByRole("button", { name: "A month earlier" }).click();
    await expect.poll(retirements).toBe(count + 1);
    // The buttons go with the focus to the new retirement, so the next click moves it rather than adding another.
    before = await bondText(page);
    await stepper(page, "#bond").getByRole("button", { name: "A month earlier" }).click();
    await expect.poll(() => bondText(page)).not.toBe(before);
    expect(await retirements()).toBe(count + 1);
  });

  test("the deferred tax rate change moves its rate and its first year by clicks", async ({ page }) => {
    await open(page, "#deferred-tax", "__visuals");
    const rate = page.locator('#deferred-tax [data-entrypad-handle="rate-1"]');
    await stepBy(page, "#deferred-tax", rate, "Higher rate");
    await expect.poll(() => taxText(page)).toContain("rate 26% from 2028 enacted 2026");
    await stepBy(page, "#deferred-tax", rate, "A year earlier");
    await expect.poll(() => taxText(page)).toContain("rate 26% from 2027 enacted 2026");
    await page.keyboard.press("Escape");
    const before = await taxText(page);
    await stepBy(page, "#deferred-tax", page.locator('#deferred-tax [data-entrypad-handle="pretax-1"]'), "Increase");
    await expect.poll(() => taxText(page)).not.toBe(before);
  });

  test("the contract's dates, bills and selling prices change by clicks", async ({ page }) => {
    await open(page, "#contract", "__visuals");
    for (const [name, button] of [["at-0", "A day later"], ["bill-0", "A day later"], ["bill-0", "Higher amount"], ["ssp-1", "Increase"]] as const) {
      const before = await contractText(page);
      await stepBy(page, "#contract", page.locator(`#contract [data-entrypad-handle="${name}"]`), button);
      await expect.poll(() => contractText(page)).not.toBe(before);
      if (name !== "bill-0" || button !== "A day later") await page.keyboard.press("Escape");
    }
  });

  test("the CVP chart's price, fixed costs and sales level change by clicks", async ({ page }) => {
    await open(page, "#cvp", "__cvp");
    const text = () => page.evaluate(() => window.__cvp.text("units"));
    for (const [name, button] of [["price", "Increase"], ["fixed", "Decrease"], ["sales", "Increase"]] as const) {
      const before = await text();
      await stepBy(page, "#cvp", page.locator(`#cvp [data-entrypad-handle="${name}"]`).first(), button);
      await expect.poll(text).not.toBe(before);
      await page.keyboard.press("Escape");
    }
  });

  test("the master budget's sales bars, minimum cash and the flexible budget's actual activity change by clicks", async ({ page }) => {
    await open(page, "#budget", "__budgets");
    const text = () => page.evaluate(() => window.__budgets.text());
    for (const [section, name, button] of [["#budget", "sales-0", "Increase"], ["#budget", "minimum", "Decrease"], ["#flexible-budget", "actual", "Increase"]] as const) {
      const before = await text();
      await stepBy(page, section, page.locator(`${section} [data-entrypad-handle="${name}"]`).first(), button);
      await expect.poll(text).not.toBe(before);
      await page.keyboard.press("Escape");
    }
  });

  test("a job card moves a stage by clicks, and the overhead rate changes by clicks", async ({ page }) => {
    await open(page, "#job-costs", "__jobs");
    const text = () => page.evaluate(() => window.__jobs.text());
    const before = await text();
    const card = page.locator('#job-costs [data-entrypad-job="2"]');
    await click(card);
    // A click opens the card's cost sheet and shows arrows that move it.
    await expect(card).toHaveAttribute("aria-expanded", "true");
    await stepper(page, "#job-costs").getByRole("button", { name: "Move on a stage" }).click();
    await expect.poll(text).toBe(before.replace("  Mar 27  labor 1,500 hours 60\n", "  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n"));
    await stepper(page, "#job-costs").getByRole("button", { name: "Move back a stage" }).click();
    await expect.poll(text).toBe(before);
    await page.keyboard.press("Escape");
    await stepBy(page, "#job-costs", page.locator('#job-costs [data-entrypad-handle="rate"]'), "Increase");
    await expect.poll(text).not.toBe(before);
  });

  test("a variance corner moves both ways by clicks", async ({ page }) => {
    await open(page, "#variances", "__variances");
    const text = () => page.evaluate(() => window.__variances.text());
    const corner = page.locator('#variances [data-entrypad-handle="materials-0"]');
    let before = await text();
    await stepBy(page, "#variances", corner, "More quantity used");
    await expect.poll(text).not.toBe(before);
    before = await text();
    await stepBy(page, "#variances", corner, "Higher price");
    await expect.poll(text).not.toBe(before);
  });
});
