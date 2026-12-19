import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, waitForSettled } from "./helpers.js";
import { fakeKeyboard, touchViewports } from "./keyboard.js";

/**
 * Cases from the independent review of touch editing (8 December 2026):
 * what the form, the key bar, the action bar and the touch areas must do.
 */

const phone = { viewport: touchViewports.phone, hasTouch: true, isMobile: true };
const tablet = { viewport: touchViewports.tablet, hasTouch: true, isMobile: true };

async function openEditor(page: Page, settings?: object): Promise<void> {
  if (settings) await page.addInitScript((s) => localStorage.setItem("entrypad.editor.settings", JSON.stringify(s)), settings);
  await page.goto("/editor/");
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}
const text = (page: Page) => page.evaluate(() => window.__editor.text());
const setText = (page: Page, t: string) => page.evaluate((v) => window.__editor.setText(v), t);

const COMMENTED = `book "Shop" period 2026-01-01..2026-01-31

Jan 2  Rent
  dr Rent Expense  $1.8k
  # paid by cheque 1041
  cr Cash

Jan 9  Sales
  Cash  900
      Service Revenue  900
`;

test.describe("touch editing review, phone", () => {
  test.use(phone);

  test("Save on an entry left unchanged leaves its text exactly as written", async ({ page }) => {
    await openEditor(page);
    await setText(page, COMMENTED);
    await page.locator('.entry-row[data-entry="e1"]').tap();
    await expect(page.locator("#entry-form-title")).toHaveText("Edit entry");
    await page.locator("#entry-save").tap();
    await expect(page.locator(".entry-form")).toHaveCount(0);
    expect(await text(page)).toBe(COMMENTED);
    await expect(page.locator(".toast")).toContainText("No changes");
  });

  test("an opening balance left blank is written as the amount the form showed", async ({ page }) => {
    await openEditor(page);
    await setText(page, `open Cash 5,000\nopen Equipment 3,000\nopen Common Stock 8,000\n\nJan 2 Rent\n  Rent Expense 100\n      Cash 100\n`);
    await page.locator(`.entry-row[data-entry="opening"]`).tap();
    await expect(page.locator("#entry-form-title")).toHaveText("Opening balances");
    await page.locator('[data-line="0"] .line-amount').fill("");
    await expect(page.locator('[data-line="0"] .line-amount')).toHaveAttribute("placeholder", "5,000");
    await expect(page.locator("#total-debits")).toHaveText("Debits 8,000");
    await page.locator("#entry-save").tap();
    expect(await text(page)).toContain("open Cash 5,000");
  });

  test("a negative amount typed in the form is kept, so the text flags it as it would if typed there", async ({ page }) => {
    await openEditor(page);
    await setText(page, `book "Shop" period 2026-01-01..2026-01-31\n\nJan 2 Rent\n  Rent Expense 100\n      Cash 100\n`);
    await page.locator("#new-entry").tap();
    await page.locator("#entry-memo").fill("Refund");
    await page.locator('[data-line="0"] .line-amount').fill("-500");
    await page.locator('[data-line="1"] .line-amount').focus();
    // The text would read -500 as 500 on the debit side and flag it (parsing.negativeAmounts: same-side).
    await expect(page.locator('[data-line="0"] .line-amount')).toHaveValue("-500");
  });

  test("an amount's problem and the decimal comma hint are tied to the field for screen readers", async ({ page }) => {
    await openEditor(page);
    await page.locator("#new-entry").tap();
    await page.locator('[data-line="0"] .line-amount').fill("12,5");
    await page.locator("#entry-save").tap();
    const amount = page.locator('[data-line="0"] .line-amount');
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator('[data-line="0"] .line-problem')).toContainText("Did you mean 12.5");
    await expect(amount).toHaveAccessibleDescription(/12\.5/);
  });

  test("the form and the account picker pass the accessibility checker, with every control at least 44 by 44", async ({ page }) => {
    await openEditor(page);
    await page.locator("#new-entry").tap();
    await expect(page.locator(".entry-form")).toBeVisible();
    const small = async (scope: string) =>
      page.locator(`${scope} button, ${scope} input, ${scope} select`).evaluateAll((els) =>
        els
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .map((el) => ({ el: `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${el.className} ${el.textContent?.trim().slice(0, 20) ?? ""}`, ...el.getBoundingClientRect().toJSON() }))
          .filter((b) => b.width < 44 - 0.5 || b.height < 44 - 0.5)
          .map((b) => `${b.el} ${Math.round(b.width)}x${Math.round(b.height)}`),
      );
    const axeForm = await new AxeBuilder({ page }).include(".entry-form").analyze();
    const formSmall = await small(".entry-form");
    await page.locator(".line-account").nth(0).tap();
    await expect(page.locator(".account-picker")).toBeVisible();
    const axePicker = await new AxeBuilder({ page }).include(".account-picker").analyze();
    const pickerSmall = await small(".account-picker");
    // The question asked before a new account is added.
    await page.locator("#picker-search").fill("Delivery Van");
    await page.locator("#picker-add").tap();
    await page.locator('.picker-types [data-type="asset"]').tap();
    await expect(page.locator(".picker-confirm")).toBeVisible();
    const axeConfirm = await new AxeBuilder({ page }).include(".account-picker").analyze();
    const confirmSmall = await small(".picker-confirm");
    expect({ form: axeForm.violations.map((v) => v.id), picker: axePicker.violations.map((v) => v.id), confirm: axeConfirm.violations.map((v) => v.id) }).toEqual({ form: [], picker: [], confirm: [] });
    expect({ formSmall, pickerSmall, confirmSmall }).toEqual({ formSmall: [], pickerSmall: [], confirmSmall: [] });
  });

  test("rotating mid-edit keeps the open form's typing, the text's history and the CodeMirror view", async ({ page }) => {
    await openEditor(page);
    const editorNode = await page.locator(".cm-editor").elementHandle();
    await page.locator("#new-entry").tap();
    await page.locator("#entry-memo").fill("Half typed");
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.locator(".app")).toHaveAttribute("data-layout", "landscape");
    await expect(page.locator("#entry-memo")).toHaveValue("Half typed");
    expect(await editorNode!.evaluate((n) => n.isConnected)).toBe(true);
    await page.setViewportSize(touchViewports.phone);
    await expect(page.locator("#entry-memo")).toHaveValue("Half typed");
  });

  test("with a keyboard up, the sheet ends at the keyboard and Enter on the last amount reaches Save", async ({ page }) => {
    await openEditor(page);
    await page.locator("#new-entry").tap();
    await page.locator('[data-line="1"] .line-amount').focus();
    await fakeKeyboard(page, 330);
    await page.waitForTimeout(400);
    const limit = touchViewports.phone.height - 330;
    const sheet = await page.locator(".entry-form").boundingBox();
    expect(sheet!.y + sheet!.height).toBeLessThanOrEqual(limit + 1);
    await page.keyboard.press("Enter");
    const save = await page.locator("#entry-save").boundingBox();
    expect(save!.y + save!.height).toBeLessThanOrEqual(limit + 1);
  });

  test("the key bar's New entry inside a project block does not split the block", async ({ page }) => {
    await openEditor(page);
    const book = `book "Shop" period 2026-01-01..2026-12-31

project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000

Jan 2 Rent
  Rent Expense 100
      Cash 100
`;
    await setText(page, book);
    const before = await page.evaluate(() => window.__editor.analysis().findings.length);
    await page.locator("#tab-text").tap();
    await page.locator(".cm-line", { hasText: 'project "Second oven"' }).tap();
    await expect(page.locator(".key-bar")).toBeVisible();
    await page.locator("#key-new-entry").tap();
    const after = await text(page);
    // The block's lines still follow its first line.
    expect(after).toContain('project "Second oven" rate 9%\n  2026  -48,000');
    expect(await page.evaluate(() => window.__editor.analysis().findings.length)).toBeLessThanOrEqual(before + 1);
  });
});

test.describe("touch editing review, handle sizes on a phone", () => {
  test.use(phone);
  for (const size of [32, 44]) {
    test(`touch.handleSize ${size} gives T-account postings and card lines a ${size}px tall touch area`, async ({ page }) => {
      await openEditor(page, { touch: { handleSize: size } });
      await page.locator("#tab-visuals").tap();
      for (const id of ["#p-e4-0", "#cl-e4-0"]) {
        const box = await page.locator(id).boundingBox();
        expect(box!.height, id).toBeGreaterThanOrEqual(size - 0.5);
      }
    });
  }
});

test.describe("touch editing review, tablet", () => {
  test.use(tablet);

  test("the toast's Undo goes once a later edit changes the text, so it can't undo that edit by mistake", async ({ page }) => {
    await openEditor(page);
    const start = await text(page);
    await page.locator("#new-entry").tap();
    await page.locator("#entry-memo").fill("Toast check");
    await page.locator("#entry-save").tap();
    await expect(page.locator("#toast-undo")).toBeVisible();
    const saved = await text(page);
    expect(saved).toContain("Toast check");
    // Within the toast's six seconds, flip a card line with a tap (the tablet shows the visuals beside the list).
    // The save redraws the cards, so wait for the line to be drawn, then scroll to it until it stays on screen.
    const line = page.locator("#cl-e3-1");
    await expect(line).toBeVisible();
    await expect
      .poll(async () => {
        await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await waitForSettled(line);
        const box = await line.boundingBox();
        return box !== null && box.y >= 0 && box.y + box.height <= page.viewportSize()!.height;
      })
      .toBe(true);
    const finger = await Finger.on(page);
    await finger.down(await center(line));
    await finger.up();
    await page.locator("#action-flip").tap();
    await expect.poll(() => text(page)).not.toBe(saved);
    // The note's Undo is for the save it reports; once something else has changed the text it goes,
    // so it can never undo the later edit by mistake. The flip leaves a note of its own, whose Undo
    // undoes the flip, the latest change, as the bar's Undo does.
    await expect(page.locator(".toast-body")).not.toContainText("Entry added");
    await expect(page.locator(".toast-body")).toContainText("Changed to a");
    await page.locator("#toast-undo").tap();
    await expect.poll(() => text(page)).toBe(saved);
    expect(start).not.toContain("Toast check");
  });

  test("the toast's Undo undoes the form save it reports while that save is the latest change", async ({ page }) => {
    await openEditor(page);
    const start = await text(page);
    await page.locator("#new-entry").tap();
    await page.locator("#entry-memo").fill("Toast check");
    await page.locator("#entry-save").tap();
    await page.locator("#toast-undo").tap();
    await expect.poll(() => text(page)).toBe(start);
  });
});

test.describe("touch editing review, tablet, actions", () => {
  test.use(tablet);

  test("Flip side isn't offered on an opening balance posting, whose side its account sets, and is on an entry's", async ({ page }) => {
    await openEditor(page);
    const t = `open Cash 5,000
open Common Stock 5,000

Jan 2 Rent
  Rent Expense 100
      Cash 100

show t-accounts: Cash, Common Stock, Rent Expense
`;
    await setText(page, t);
    const posting = page.locator('#t-accounts [data-entrypad-entry="opening"][data-entrypad-posting]').first();
    await expect(posting).toBeAttached();
    await posting.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await waitForSettled(posting);
    const finger = await Finger.on(page);
    await finger.down(await center(posting));
    await finger.up();
    // The opening balance: moving it or changing its amount, but no flipping, since its account's normal side sets it.
    await expect(page.locator(".action-bar")).toBeVisible();
    await expect(page.locator("#action-move")).toBeVisible();
    await expect(page.locator("#action-flip")).toHaveCount(0);
    await page.locator("#action-close").tap();
    await expect(page.locator(".action-bar")).toHaveCount(0);

    // A posting of the rent entry can be flipped, and is.
    const rent = await page.evaluate(() => window.__editor.book().entries.find((e) => e.memo === "Rent")!.id);
    const sides = () => page.evaluate((id) => window.__editor.book().entries.find((e) => e.id === id)!.lines.map((l) => l.side).join(" "), rent);
    expect(await sides()).toBe("dr cr");
    const line = page.locator(`#t-accounts [data-entrypad-entry="${rent}"][data-entrypad-line="1"][data-entrypad-posting]`);
    await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await waitForSettled(line);
    await finger.down(await center(line));
    await finger.up();
    await page.locator("#action-flip").tap();
    await expect.poll(sides).toBe("dr dr");
  });

  test("Enter in the account search prefers a whole-word match over a partial one", async ({ page }) => {
    await openEditor(page);
    await page.locator("#new-entry").tap();
    await page.locator(".line-account").nth(0).tap();
    await page.locator("#picker-search").fill("Rent");
    await page.locator("#picker-search").press("Enter");
    // "Rent" names no account exactly; a whole-word match (Rent Expense) beats a partial one (Prepaid Rent).
    await expect(page.locator(".line-account").nth(0)).not.toHaveText("Prepaid Rent");
  });

  test("applying a fix in the Problems sheet keeps focus in the sheet", async ({ page }) => {
    await openEditor(page);
    await page.locator("#status").tap();
    await page.locator(".problem-fix").first().tap();
    expect(await page.evaluate(() => document.activeElement?.closest(".problems") !== null)).toBe(true);
  });
});

test.describe("touch editing review, desktop", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test("Option+E, the acute accent dead key on a Mac, types in the text rather than opening the form", async ({ page }) => {
    await openEditor(page);
    await page.locator(".cm-line", { hasText: "Flour, sugar and boxes" }).click();
    // What a Mac sends for Option+E: a dead key on KeyE with altKey set.
    await page.locator(".cm-content").evaluate((el) =>
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Dead", code: "KeyE", altKey: true, bubbles: true, cancelable: true })),
    );
    await expect(page.locator(".entry-form")).toHaveCount(0);
  });
});
