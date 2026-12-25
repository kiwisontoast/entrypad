import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { touchViewports } from "./keyboard.js";

/**
 * The entry form on a phone, a tablet and the
 * desktop. Every save goes through core, so each test checks the text.
 */

async function openEditor(page: Page, query = "", settings?: object): Promise<void> {
  if (settings) await page.addInitScript((s) => localStorage.setItem("entrypad.editor.settings", JSON.stringify(s)), settings);
  await page.goto(`/editor/${query}`);
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());
const entries = (page: Page) => page.evaluate(() => window.__editor.book().entries.map((e) => ({ id: e.id, date: e.date, memo: e.memo, lines: e.lines.map((l) => `${l.account} ${l.side} ${l.amount}${l.inferred ? " inferred" : ""}`) })));

/** A tap on a touch screen, a click elsewhere. */
async function press(locator: Locator, touch: boolean): Promise<void> {
  if (touch) await locator.tap();
  else await locator.click();
}

/** Chooses an account for a line through the picker. */
async function chooseAccount(page: Page, line: number, search: string, id: string, touch: boolean): Promise<void> {
  await press(page.locator(".line-account").nth(line), touch);
  await page.locator("#picker-search").fill(search);
  await press(page.locator(`.picker-list [data-account="${id}"]`), touch);
  await expect(page.locator(".account-picker")).toHaveCount(0);
}

/** "Jan 6  Buy flour" and its two lines, as core's formatter writes them. */
const FLOUR = "Jan 6  Buy flour\n  Supplies  250\n      Cash       250";

for (const [name, use, touch] of [
  ["phone", { viewport: touchViewports.phone, hasTouch: true, isMobile: true }, true],
  ["tablet", { viewport: touchViewports.tablet, hasTouch: true, isMobile: true }, true],
  ["desktop", { viewport: { width: 1440, height: 1100 } }, false],
] as const) {
  test.describe(`entry form, ${name}`, () => {
    test.use(use);

    test("adds an entry by taps and typing, in date order, changing nothing else", async ({ page }) => {
      await openEditor(page);
      const before = await text(page);
      await press(page.locator("#new-entry"), touch);
      await expect(page.locator(".entry-form")).toBeVisible();
      await page.locator("#entry-date").fill("2026-01-06");
      await page.locator("#entry-memo").fill("Buy flour");
      await chooseAccount(page, 0, "suppl", "supplies", touch);
      await page.locator(".line-amount").nth(0).fill("250");
      await chooseAccount(page, 1, "cash", "cash", touch);
      await page.locator(".line-amount").nth(1).fill("250");
      await press(page.locator("#entry-save"), touch);
      await expect(page.locator(".entry-form")).toHaveCount(0);
      expect(await text(page)).toBe(before.replace("\n\nJan 7  Counter sales", `\n\n${FLOUR}\n\nJan 7  Counter sales`));
      await expect(page.locator("#toast-undo")).toBeVisible();
      // One save is one step of history.
      await press(page.locator("#toast-undo"), touch);
      await expect.poll(() => text(page)).toBe(before);
    });

    test("changes an amount and an account, and only that entry", async ({ page }) => {
      await openEditor(page);
      const before = await text(page);
      if (touch) await page.locator('.entry-row[data-entry="e4"]').tap();
      else {
        await page.locator(".cm-line", { hasText: "Flour, sugar and boxes" }).click();
        await page.keyboard.press("Alt+E");
      }
      await expect(page.locator("#entry-form-title")).toHaveText("Edit entry");
      await expect(page.locator(".line-amount").nth(0)).toHaveValue("2,350");
      await chooseAccount(page, 0, "supplies exp", "supplies-expense", touch);
      await page.locator(".line-amount").nth(0).fill("2400");
      await page.locator(".line-amount").nth(1).fill("2,400");
      await press(page.locator("#entry-save"), touch);
      await expect.poll(() => text(page)).not.toBe(before);
      const after = await text(page);
      const e4 = /Jan 4 {2}Flour, sugar and boxes on account\n(?:[ \t]+[^\n]*\n)*/;
      expect(after.replace(e4, "")).toBe(before.replace(e4, ""));
      // The header is kept exactly as written.
      // Only what changed is rewritten: the credit keeps its alias, A/P, and its column.
      expect(after).toMatch(/Jan 4 {2}Flour, sugar and boxes on account\n {2}Supplies Expense +2,400\n {6}A\/P +2,400\n/);
      expect((await entries(page)).find((e) => e.id === "e4")!.lines).toEqual(["supplies-expense dr 240000", "accounts-payable cr 240000"]);
    });

    test("deletes an entry, and Undo brings it back", async ({ page }) => {
      await openEditor(page);
      const before = await text(page);
      if (touch) await page.locator('.entry-row[data-entry="e2"]').tap();
      else {
        await page.locator(".cm-line", { hasText: "Pay January rent" }).click();
        await page.keyboard.press("Alt+E");
      }
      await press(page.locator("#entry-delete"), touch);
      await expect.poll(() => text(page)).not.toContain("Pay January rent");
      await expect(page.locator(".toast")).toContainText("Entry deleted");
      await press(page.locator("#toast-undo"), touch);
      await expect.poll(() => text(page)).toBe(before);
    });
  });
}

test.describe("entry form on a phone", () => {
  test.use({ viewport: touchViewports.phone, hasTouch: true, isMobile: true });

  test("shows the amount core fills in for a blank, and writes the line blank", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.locator("#new-entry").tap();
    await page.locator("#entry-memo").fill("Counter sales");
    await chooseAccount(page, 0, "cash", "cash", true);
    await page.locator(".line-amount").nth(0).fill("1,250.50");
    await chooseAccount(page, 1, "sales", "sales-revenue", true);
    await expect(page.locator(".line-amount").nth(1)).toHaveAttribute("placeholder", "1,250.50");
    await expect(page.locator("#total-credits")).toHaveText("Credits 1,250.50");
    await page.locator("#entry-save").tap();
    await expect.poll(() => text(page)).toMatch(/Jan 1 {2}Counter sales\n {2}Cash +1,250\.50\n {6}Sales Revenue\n/);
    expect((await entries(page))[0]!.lines).toEqual(["cash dr 125050", "sales-revenue cr 125050 inferred"]);
  });

  test("saves an unbalanced entry, which the text then flags", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.locator("#new-entry").tap();
    await chooseAccount(page, 0, "cash", "cash", true);
    await page.locator(".line-amount").nth(0).fill("100");
    await chooseAccount(page, 1, "sales", "sales-revenue", true);
    await page.locator(".line-amount").nth(1).fill("90");
    await expect(page.locator(".form-findings [data-code=unbalanced-entry]")).toBeVisible();
    await expect(page.locator("#total-difference")).toHaveText("Difference 10");
    // Save is never disabled: flag, never block.
    await expect(page.locator("#entry-save")).toBeEnabled();
    await page.locator("#entry-save").tap();
    await expect(page.locator(".entry-form")).toHaveCount(0);
    await expect(page.locator("#status")).toHaveText("1 error, 0 warnings");
    expect(await page.evaluate(() => window.__editor.analysis().findings.map((f) => f.code))).toContain("unbalanced-entry");
  });

  test("Balance puts the difference on the line last touched", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.locator("#new-entry").tap();
    await chooseAccount(page, 0, "cash", "cash", true);
    await page.locator(".line-amount").nth(0).fill("100");
    await chooseAccount(page, 1, "sales", "sales-revenue", true);
    await page.locator(".line-amount").nth(1).fill("90");
    await page.locator(".line-amount").nth(1).focus();
    await page.locator("#balance").tap();
    await expect(page.locator(".line-amount").nth(1)).toHaveValue("100");
    await expect(page.locator("#total-difference")).toHaveCount(0);
  });

  test("adds a new account through the picker, written as an account line", async ({ page }) => {
    await openEditor(page);
    await page.locator("#new-entry").tap();
    await page.locator("#entry-memo").fill("Buy a delivery van");
    await page.locator(".line-account").nth(0).tap();
    await page.locator("#picker-search").fill("Delivery Van");
    await expect(page.locator(".picker-list button")).toHaveCount(0);
    await page.locator("#picker-add").tap();
    await page.locator('.picker-types [data-type="asset"]').tap();
    // It asks first, naming the line it will write, so the chart never changes unseen.
    await expect(page.locator(".picker-confirm")).toContainText('account "Delivery Van" asset');
    await page.locator("#picker-confirm-add").tap();
    await page.locator(".line-amount").nth(0).fill("30k");
    await chooseAccount(page, 1, "notes", "notes-payable", true);
    await page.locator("#entry-save").tap();
    await expect.poll(() => text(page)).toContain('book "Sunrise Bakery" period 2026-01-01..2026-01-31\naccount "Delivery Van" asset\n');
    expect(await text(page)).toMatch(/Jan 31 Buy a delivery van\n {2}Delivery Van +30,000\n {6}Notes Payable\n\nshow t-accounts/);
    const findings = await page.evaluate(() => window.__editor.analysis().findings.map((f) => f.code));
    expect(findings).not.toContain("unknown-account");
  });

  test("cancelling a new account adds nothing, and leaves the search as typed", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    const before = await text(page);
    await page.locator("#new-entry").tap();
    await page.locator(".line-account").nth(0).tap();
    await page.locator("#picker-search").fill("Delivery Van");
    await page.locator("#picker-add").tap();
    await page.locator('.picker-types [data-type="asset"]').tap();
    await expect(page.locator(".picker-confirm")).toContainText('account "Delivery Van" asset');
    // Focus moves to the question, as the type buttons go away.
    await expect(page.locator("#picker-confirm-add")).toBeFocused();
    await page.locator("#picker-confirm-cancel").tap();
    await expect(page.locator(".picker-confirm")).toHaveCount(0);
    await expect(page.locator(".account-picker")).toBeVisible();
    await expect(page.locator("#picker-search")).toHaveValue("Delivery Van");
    await page.locator(".account-picker .picker-close").tap();
    await expect(page.locator(".line-account").nth(0)).toContainText("Choose account");
    await page.locator("#entry-cancel").tap();
    expect(await text(page)).toBe(before);
  });

  test("uses a name as written, which the text then squiggles", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.locator("#new-entry").tap();
    await page.locator(".line-account").nth(0).tap();
    await page.locator("#picker-search").fill("Tip Jar");
    await page.locator("#picker-as-written").tap();
    await page.locator(".line-amount").nth(0).fill("50");
    await chooseAccount(page, 1, "cash", "cash", true);
    await expect(page.locator(".form-findings [data-code=unknown-account]")).toBeVisible();
    await page.locator("#entry-save").tap();
    await expect.poll(() => page.evaluate(() => window.__editor.analysis().findings.map((f) => f.code))).toContain("unknown-account");
  });

  test("reads 10k and $1,200 as the text does, and writes them as the shorthand does", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.locator("#new-entry").tap();
    await page.locator(".line-amount").nth(0).fill("10k");
    await page.locator(".line-amount").nth(1).focus();
    await expect(page.locator(".line-amount").nth(0)).toHaveValue("10,000");
    await page.locator(".line-amount").nth(1).fill("$1,200");
    await page.locator("#entry-memo").focus();
    await expect(page.locator(".line-amount").nth(1)).toHaveValue("1,200");
    // A comma used as a decimal point is pointed out, never changed.
    await page.locator(".line-amount").nth(1).fill("1,5");
    await expect(page.locator(".line-problem")).toContainText("Did you mean 1.5?");
    await expect(page.locator(".line-amount").nth(1)).toHaveValue("1,5");
  });

  test("asks for an account and a readable amount before writing a line", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    const before = await text(page);
    await page.locator("#new-entry").tap();
    await page.locator(".line-amount").nth(0).fill("12..5");
    await page.locator("#entry-save").tap();
    await expect(page.locator(".entry-form")).toBeVisible();
    await expect(page.locator(".line-problem").first()).toContainText("Choose an account");
    expect(await text(page)).toBe(before);
  });

  test("keeps the form open for the next entry in batch mode", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026", { entryForm: { afterSave: "new-entry" } });
    await page.locator("#new-entry").tap();
    await page.locator("#entry-date").fill("2026-01-03");
    await page.locator("#entry-memo").fill("Receipt one");
    await chooseAccount(page, 0, "suppl", "supplies", true);
    await page.locator(".line-amount").nth(0).fill("20");
    await chooseAccount(page, 1, "cash", "cash", true);
    await page.locator("#entry-save").tap();
    await expect(page.locator("#entry-memo")).toHaveValue("");
    await expect(page.locator("#entry-date")).toHaveValue("2026-01-03");
    await page.locator("#entry-memo").fill("Receipt two");
    await chooseAccount(page, 0, "suppl", "supplies", true);
    await page.locator(".line-amount").nth(0).fill("35");
    await chooseAccount(page, 1, "cash", "cash", true);
    await page.locator("#entry-save").tap();
    await page.locator("#entry-cancel").tap();
    expect((await entries(page)).map((e) => `${e.date} ${e.memo}`)).toEqual(["2026-01-03 Receipt one", "2026-01-03 Receipt two"]);
  });

  test("reads a typed date month first when the date field is text", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026", { entryForm: { datePicker: "text" } });
    await page.locator("#new-entry").tap();
    await expect(page.locator("#entry-date")).toHaveAttribute("type", "text");
    await page.locator("#entry-date").fill("1/6");
    await page.locator("#entry-memo").fill("Typed date");
    await chooseAccount(page, 0, "cash", "cash", true);
    await page.locator(".line-amount").nth(0).fill("5");
    await chooseAccount(page, 1, "sales", "sales-revenue", true);
    await page.locator("#entry-save").tap();
    await expect.poll(() => entries(page).then((e) => e[0]?.date)).toBe("2026-01-06");
  });

  test("the native date field is limited to the book's period", async ({ page }) => {
    await openEditor(page);
    await page.locator("#new-entry").tap();
    await expect(page.locator("#entry-date")).toHaveAttribute("type", "date");
    await expect(page.locator("#entry-date")).toHaveAttribute("min", "2026-01-01");
    await expect(page.locator("#entry-date")).toHaveAttribute("max", "2026-01-31");
    // A new entry starts on the last entry's date.
    await expect(page.locator("#entry-date")).toHaveValue("2026-01-31");
  });

  test("a finding's fix changes the draft, not the text, until Save", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    const before = await text(page);
    await page.locator("#new-entry").tap();
    await page.locator(".line-account").nth(0).tap();
    await page.locator("#picker-search").fill("Cahs");
    await page.locator("#picker-as-written").tap();
    await page.locator(".line-amount").nth(0).fill("5");
    await chooseAccount(page, 1, "sales", "sales-revenue", true);
    await page.locator(".finding-fix", { hasText: "Change to Cash" }).tap();
    await expect(page.locator(".line-account").nth(0)).toContainText("Cash");
    expect(await text(page)).toBe(before);
  });

  test("asks before deleting when confirmDelete is on", async ({ page }) => {
    await openEditor(page, "", { entryForm: { confirmDelete: true } });
    await page.locator('.entry-row[data-entry="e2"]').tap();
    await page.locator("#entry-delete").tap();
    await expect(page.locator("#entry-delete-confirm")).toBeVisible();
    expect(await text(page)).toContain("Pay January rent");
    await page.locator("#entry-delete-confirm").tap();
    await expect.poll(() => text(page)).not.toContain("Pay January rent");
  });
});

test.describe("entry form with a keyboard", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("Alt+N opens it, Escape cancels and Ctrl+Enter saves", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    const before = await text(page);
    await page.locator("h1").click();
    await page.keyboard.press("Alt+N");
    await expect(page.locator(".entry-form")).toBeVisible();
    await expect(page.locator("#entry-memo")).toBeFocused();
    await page.keyboard.type("Owner invests");
    await page.keyboard.press("Escape");
    await expect(page.locator(".entry-form")).toHaveCount(0);
    expect(await text(page)).toBe(before);

    await page.keyboard.press("Alt+N");
    await page.keyboard.type("Owner invests");
    // Enter moves on to the next field: the line's account, where Enter opens the picker, then its amount.
    await page.keyboard.press("Enter");
    await expect(page.locator(".line-account").nth(0)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#picker-search")).toBeFocused();
    await page.keyboard.type("cash");
    await page.keyboard.press("Enter");
    await expect(page.locator(".line-amount").nth(0)).toBeFocused();
    await page.keyboard.type("10,000");
    await page.keyboard.press("Enter");
    await expect(page.locator(".line-account").nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.type("common stock");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+Enter");
    await expect(page.locator(".entry-form")).toHaveCount(0);
    expect(await text(page)).toMatch(/Owner invests\n {2}Cash +10,000\n {6}Common Stock\n/);
  });
});
