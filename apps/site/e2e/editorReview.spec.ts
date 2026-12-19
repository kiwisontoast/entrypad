import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, mouseDrag, waitForSettled } from "./helpers.js";
import { touchViewports } from "./keyboard.js";

/**
 * The editor's last round of fixes before 1.0: undo from anywhere, the note
 * with Undo after every change made outside the text, where the focus goes
 * when a bar, a note or a form closes, what screen readers are told, and the
 * entry form's first moments.
 */

async function openEditor(page: Page, query = "", settings?: object): Promise<void> {
  if (settings) await page.addInitScript((s) => localStorage.setItem("entrypad.editor.settings", JSON.stringify(s)), settings);
  await page.goto(`/editor/${query}`);
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());
/** What has the focus: its tag and id, and the entry and line it draws, if any. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return "body";
    const line = a.getAttribute("data-entrypad-line");
    return `${a.tagName.toLowerCase()}${a.id ? `#${a.id}` : ""}${a.getAttribute("data-entrypad-entry") ? ` ${a.getAttribute("data-entrypad-entry")}` : ""}${line !== null ? `:${line}` : ""}`;
  });
/** Opens the action bar on a card line with a click, as on the desktop. */
async function selectCardLine(page: Page, id: string): Promise<void> {
  const line = page.locator(`#${id}`);
  await line.scrollIntoViewIfNeeded();
  await waitForSettled(line);
  await line.click();
  await expect(page.locator(".action-bar")).toBeVisible();
}

test.describe("undo from anywhere in the editor", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("Ctrl+Z undoes a drag in the T-accounts without a click in the text, and Ctrl+Shift+Z and Ctrl+Y redo it", async ({ page }) => {
    await openEditor(page);
    const before = await text(page);
    const posting = page.locator("#p-e4-0");
    await posting.scrollIntoViewIfNeeded();
    await waitForSettled(posting);
    await mouseDrag(page, await center(posting), await center(page.locator("#t-equipment")));
    await expect.poll(() => text(page)).not.toBe(before);
    const after = await text(page);
    expect(await page.evaluate(() => document.activeElement?.closest(".cm-editor") ?? null)).toBeNull();
    await page.keyboard.press("Control+z");
    await expect.poll(() => text(page)).toBe(before);
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(() => text(page)).toBe(after);
    await page.keyboard.press("Control+z");
    await expect.poll(() => text(page)).toBe(before);
    await page.keyboard.press("Control+y");
    await expect.poll(() => text(page)).toBe(after);
  });

  test("Ctrl+Z on a header button undoes the text, and a field outside the text keeps its own undo", async ({ page }) => {
    await openEditor(page, "?example=blank");
    const before = await text(page);
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("; a note");
    await expect.poll(() => text(page)).toContain("; a note");
    await page.locator("#copy-link").focus();
    await page.keyboard.press("Control+z");
    await expect.poll(() => text(page)).toBe(before);
    await expect(page.locator("#copy-link")).toBeFocused();

    await page.keyboard.press("Control+Shift+z");
    await expect.poll(() => text(page)).toContain("; a note");
    await page.locator("#settings summary").click();
    const search = page.locator("#settings input[type=search]").first();
    await search.fill("squiggles");
    await search.press("Control+z");
    expect(await text(page)).toContain("; a note");
  });
});

test.describe("the action bar on the desktop", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("Flip side leaves a note whose Undo takes it back, and the focus goes back to the line each time", async ({ page }) => {
    await openEditor(page);
    const before = await text(page);
    await selectCardLine(page, "cl-e3-1");
    await page.locator("#action-flip").click();
    await expect(page.locator(".action-bar")).toHaveCount(0);
    await expect(page.locator(".toast-body")).toContainText("Changed to a debit");
    await expect.poll(() => focused(page)).toBe("g#cl-e3-1 e3:1");
    await page.locator("#toast-undo").click();
    await expect.poll(() => text(page)).toBe(before);
    await expect(page.locator(".toast-body")).toHaveCount(0);
    await expect.poll(() => focused(page)).toBe("g#cl-e3-1 e3:1");
  });

  test("Escape and Close put the focus back on the line the bar is for", async ({ page }) => {
    await openEditor(page);
    await selectCardLine(page, "cl-e3-1");
    await page.locator("#action-edit").focus();
    await page.keyboard.press("Escape");
    await expect(page.locator(".action-bar")).toHaveCount(0);
    await expect.poll(() => focused(page)).toBe("g#cl-e3-1 e3:1");
    await selectCardLine(page, "cl-e3-1");
    await page.locator("#action-close").click();
    await expect.poll(() => focused(page)).toBe("g#cl-e3-1 e3:1");
  });

  test("Move to account leaves a note, and the focus goes back to the line", async ({ page }) => {
    await openEditor(page);
    await selectCardLine(page, "cl-e4-0");
    await page.locator("#action-move").click();
    await page.locator("#picker-search").fill("equip");
    await page.locator('.picker-list [data-account="equipment"]').click();
    await expect(page.locator(".toast-body")).toContainText("Moved to Equipment");
    await expect.poll(() => page.evaluate(() => window.__editor.book().entries.find((e) => e.id === "e4")!.lines[0]!.account)).toBe("equipment");
    await expect.poll(() => focused(page)).toBe("g#cl-e4-0 e4:0");
  });

  test("Add as a new account moves the focus to the first type, as its button goes", async ({ page }) => {
    await openEditor(page);
    await selectCardLine(page, "cl-e4-0");
    await page.locator("#action-move").click();
    await page.locator("#picker-search").fill("Baking Equipment");
    await page.locator("#picker-add").click();
    await expect(page.locator('.picker-types [data-type="asset"]')).toBeFocused();
  });

  test("Edit entry then Save leaves the focus on the line it was opened for", async ({ page }) => {
    await openEditor(page);
    await selectCardLine(page, "cl-e3-1");
    await page.locator("#action-edit").click();
    await expect(page.locator(".entry-form")).toBeVisible();
    await page.locator("#entry-memo").fill("Buy ovens, half on a note");
    await page.locator("#entry-save").click();
    await expect(page.locator(".entry-form")).toHaveCount(0);
    await expect.poll(() => focused(page)).toBe("g#cl-e3-1 e3:1");
  });
});

test.describe("the action bar on a phone", () => {
  test.use({ viewport: touchViewports.phone, hasTouch: true, isMobile: true });

  test("Flip side leaves the same note with Undo", async ({ page }) => {
    await openEditor(page);
    await page.locator("#tab-visuals").tap();
    const before = await text(page);
    const line = page.locator("#cl-e3-1");
    await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await waitForSettled(line);
    const finger = await Finger.on(page);
    await finger.down(await center(line));
    await finger.up();
    // Said by a live region that was on the page, empty, before the bar opened.
    await expect(page.locator("#action-status")).toContainText("Jan 3");
    await page.locator("#action-flip").tap();
    await expect(page.locator(".toast-body")).toContainText("Changed to a debit");
    await page.locator("#toast-undo").tap();
    await expect.poll(() => text(page)).toBe(before);
  });
});

test.describe("the note after a save", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("in batch mode it shows inside the form, where its Undo can be reached, and the next entry still saves", async ({ page }) => {
    await openEditor(page, "?example=blank", { entryForm: { afterSave: "new-entry" } });
    const before = await text(page);
    const entry = async (memo: string) => {
      await page.locator("#entry-memo").fill(memo);
      await page.locator(".line-account").nth(0).click();
      await page.locator("#picker-search").fill("cash");
      await page.locator('.picker-list [data-account="cash"]').click();
      await page.locator(".line-amount").nth(0).fill("100");
      await page.locator(".line-account").nth(1).click();
      await page.locator("#picker-search").fill("common");
      await page.locator('.picker-list [data-account="common-stock"]').click();
      await page.locator("#entry-save").click();
    };
    await page.locator("#new-entry").click();
    await entry("Owner invests");
    const undo = page.locator(".entry-form #toast-undo");
    await expect(undo).toBeVisible();
    await undo.click();
    await expect.poll(() => text(page)).toBe(before);
    await expect(page.locator(".entry-form")).toBeVisible();
    await entry("Owner invests again");
    await expect(page.locator(".form-stale")).toHaveCount(0);
    await expect.poll(() => text(page)).toContain("Owner invests again");
  });

  test("stays while its Undo has the focus, and goes once the focus leaves", async ({ page }) => {
    await openEditor(page, "?example=blank", { entryForm: { toastSeconds: 1 } });
    await page.locator(".cm-content").click();
    await page.keyboard.press("Alt+N");
    await page.locator("#entry-memo").fill("Owner invests");
    await page.locator(".line-account").nth(0).click();
    await page.locator("#picker-search").fill("cash");
    await page.locator('.picker-list [data-account="cash"]').click();
    await page.locator(".line-amount").nth(0).fill("100");
    await page.keyboard.press("Control+Enter");
    await expect(page.locator(".entry-form")).toHaveCount(0);
    await page.locator("#toast-undo").focus();
    await page.waitForTimeout(1600);
    await expect(page.locator("#toast-undo")).toBeVisible();
    await page.locator("#new-entry").focus();
    await expect(page.locator("#toast-undo")).toHaveCount(0, { timeout: 3000 });
  });
});

test.describe("the entry form", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("a new entry shows no findings until something is entered, or Save is pressed", async ({ page }) => {
    await openEditor(page, "?example=blank");
    await page.locator("#new-entry").click();
    await expect(page.locator(".entry-form")).toBeVisible();
    await expect(page.locator(".form-findings")).toHaveCount(0);
    await page.locator("#entry-save").click();
    await expect(page.locator(".form-findings")).toHaveCount(1);
    await page.locator("#entry-cancel").click();
    await page.locator("#new-entry").click();
    await expect(page.locator(".form-findings")).toHaveCount(0);
    await page.locator("#entry-memo").fill("Something");
    await expect(page.locator(".form-findings")).toHaveCount(1);
  });
});

test.describe("screen readers", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("a second Journal saved is a new message, so it is said again", async ({ page }) => {
    await openEditor(page);
    await page.locator("#save-journal").click();
    await expect(page.locator("#share-status")).toHaveText("Journal saved");
    const first = await page.locator("#share-status > span").elementHandle();
    await page.locator("#save-journal").click();
    await expect(page.locator("#share-status")).toHaveText("Journal saved");
    expect(await first!.evaluate((el) => el.isConnected)).toBe(false);
  });

  test("names say which key to press on the desktop only, where a keyboard is likely", async ({ page, browser }) => {
    await openEditor(page);
    await expect(page.locator("#cl-e3-1 > title")).toContainText("Press Enter");
    const phone = await browser.newPage({ viewport: touchViewports.phone, hasTouch: true, isMobile: true });
    await openEditor(phone);
    await expect(phone.locator("#cl-e3-1 > title")).toHaveCount(1);
    await expect(phone.locator("#cl-e3-1 > title")).not.toContainText("Press Enter");
    await phone.close();
  });
});

test.describe("reduced motion", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  /** How many times the T-accounts draw for a change made through the editor's API (not typed, so it would animate). */
  async function drawsForAChange(page: Page): Promise<number> {
    await expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
    const start = await page.evaluate(() => window.__editor.renders()["t-accounts"] ?? 0);
    await page.evaluate(() => window.__editor.setText(window.__editor.text().replace("Supplies         2,350", "Supplies         2,450")));
    await expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
    await page.waitForTimeout(400);
    return (await page.evaluate(() => window.__editor.renders()["t-accounts"] ?? 0)) - start;
  }

  test("the device's setting stops the visuals animating a change, unless the editor's setting says otherwise", async ({ page, browser }) => {
    await openEditor(page);
    expect(await drawsForAChange(page)).toBeGreaterThan(2);

    const reduced = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    await openEditor(reduced);
    expect(await drawsForAChange(reduced)).toBeLessThanOrEqual(2);
    await reduced.close();

    const full = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    await openEditor(full, "", { display: { motion: "full" } });
    expect(await drawsForAChange(full)).toBeGreaterThan(2);
    await full.close();

    const off = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    await openEditor(off, "", { display: { motion: "reduced" } });
    expect(await drawsForAChange(off)).toBeLessThanOrEqual(2);
    await expect(off.locator("html")).toHaveAttribute("data-motion", "reduced");
    await off.close();
  });
});

test.describe("an empty book", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("says its T-accounts and cards are empty, with nothing to export, until an entry arrives", async ({ page }) => {
    await openEditor(page, "?example=blank");
    for (const id of ["t-accounts", "cards"]) {
      await expect(page.locator(`#${id} .visual-empty`)).toBeVisible();
      await expect(page.locator(`#${id} .export`)).toHaveCount(0);
    }
    await expect(page.locator("#t-accounts .visual-empty")).toHaveText("No T-accounts yet. Add an entry and each account it posts to shows up here.");
    await expect(page.locator("#cards .visual-empty")).toHaveText("No entries yet. Each entry you add shows up here as a card.");
    await page.evaluate(() => window.__editor.setText(`${window.__editor.text()}Jan 1 Owner invests\n  Cash 10,000\n      Common Stock 10,000\n`));
    await expect(page.locator("#t-cash")).toBeVisible();
    for (const id of ["t-accounts", "cards"]) {
      await expect(page.locator(`#${id} .visual-empty`)).toHaveCount(0);
      await expect(page.locator(`#${id} .export`)).toHaveCount(1);
    }
  });
});

test.describe("on a tablet", () => {
  test.use({ viewport: touchViewports.tablet, hasTouch: true, isMobile: true });

  test("the entries list and the cards open on the same month, the book's latest", async ({ page }) => {
    await openEditor(page, "?example=bakery-2026");
    await expect(page.locator("#entries-month")).toHaveValue("2026-12");
    await expect(page.locator("#cards [data-entrypad-months] select")).toHaveValue("2026-12");
  });

  test("the month arrows and Undo stay focusable at an end, so the focus stays where it is", async ({ page }) => {
    await openEditor(page, "?example=bakery-2026");
    const next = page.locator("#entries-next-month");
    await expect(next).toHaveAttribute("aria-disabled", "true");
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(next).toBeFocused();
    const undo = page.locator("#undo");
    await expect(undo).toHaveAttribute("aria-disabled", "true");
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(undo).toBeFocused();
  });

  test("the problem count is said through a live region, which is on the page from the start", async ({ page }) => {
    await openEditor(page, "?example=blank");
    await expect(page.locator("#status-live")).toHaveAttribute("role", "status");
    await expect(page.locator("#status-live")).toHaveText("No problems");
    await page.evaluate(() => window.__editor.setText(`${window.__editor.text()}Jan 1 Owner invests\n  Cash 10,000\n      Comon Stock 10,000\n`));
    await expect(page.locator("#status-live")).toHaveText("1 error, 0 warnings");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: touchViewports.phone, hasTouch: true, isMobile: true });

  test("typing in the Text tab redraws no visual until typing pauses, since none can be seen", async ({ page }) => {
    await openEditor(page);
    await page.locator("#tab-text").tap();
    await page.evaluate(() => {
      const text = window.__editor.text();
      const at = text.indexOf("2,350");
      window.__editor.select(at, at + 5);
    });
    await expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
    const draws = () => page.evaluate(() => window.__editor.renders()["t-accounts"] ?? 0);
    const before = await draws();
    await page.keyboard.type("2400", { delay: 50 });
    await expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
    // One catch-up once typing pauses (a draw and the engine's measuring draw), not one or more for each of four keystrokes.
    expect((await draws()) - before).toBeLessThanOrEqual(2);
    await page.locator("#tab-visuals").tap();
    await expect(page.locator("#p-e4-0")).toContainText("2,400");
  });

  test("the tabs move with the arrow keys, Home and End, and only the selected one is a Tab stop", async ({ page }) => {
    await openEditor(page);
    const tab = (name: string) => page.locator(`#tab-${name}`);
    await expect(tab("entries")).toHaveAttribute("tabindex", "0");
    await expect(tab("visuals")).toHaveAttribute("tabindex", "-1");
    await tab("entries").focus();
    await page.keyboard.press("ArrowRight");
    await expect(tab("visuals")).toBeFocused();
    await expect(tab("visuals")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End");
    await expect(tab("text")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(tab("entries")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(tab("text")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(tab("entries")).toHaveAttribute("aria-selected", "true");
  });

  test("the key bar stays while the focus is in it, and says the finding under the cursor through a live region", async ({ page }) => {
    await openEditor(page, "?example=blank");
    await expect(page.locator("#key-finding-status")).toHaveAttribute("role", "status");
    await page.evaluate(() => window.__editor.setText(`${window.__editor.text()}Jan 1 Owner invests\n  Cash 10,000\n      Comon Stock 10,000\n`));
    await page.locator("#tab-text").tap();
    await page.evaluate(() => window.__editor.select(window.__editor.text().indexOf("Comon") + 2));
    await expect(page.locator(".key-bar")).toBeVisible();
    await expect(page.locator("#key-finding-status")).not.toHaveText("");
    await expect(page.locator(".key-bar")).toHaveAttribute("role", "group");
    await page.locator("#key-dr").focus();
    await expect(page.locator(".key-bar")).toBeVisible();
    await expect(page.locator("#key-dr")).toBeFocused();
  });

  test("the header and the notice grow with larger text rather than cutting it off", async ({ page }) => {
    await openEditor(page);
    await page.addStyleTag({ content: ".dev-note { font-size: 24px !important; line-height: 32px !important } .app h1 { font-size: 36px !important }" });
    await page.evaluate(() => window.__editor.setText(window.__editor.text().replace('book "Sunrise Bakery"', 'book "Sunrise Bakery and Coffee House of the Valley"')));
    // The notice is as tall as its text, and the book's name wraps inside a header as tall as it, rather than being cut short.
    expect(await page.locator(".dev-note").evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && getComputedStyle(el).overflow !== "hidden")).toBe(true);
    const name = page.locator(".app > header h1");
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const [header, h1] = [await page.locator(".app > header").boundingBox(), await name.boundingBox()];
    expect(header!.height).toBeGreaterThanOrEqual(h1!.height);
  });
});

test.describe("seeing", () => {
  test("the entry form's fields have edges at 3:1", async ({ page }) => {
    await openEditor(page, "?example=blank");
    await page.locator("#new-entry").click();
    for (const selector of ["#entry-memo", ".line-amount", ".line-account"]) {
      expect(await page.locator(selector).first().evaluate((el) => getComputedStyle(el).borderTopColor), selector).toBe("rgb(134, 142, 150)");
    }
  });

  test("the docs pages' inline code wraps at 320 pixels", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of ["/docs/intermediate/", "/docs/finance/", "/docs/managerial/", "/docs/components/"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
    }
  });

  test("the managerial docs' tables have no empty header cells", async ({ page }) => {
    await page.goto("/docs/managerial/");
    expect(await page.locator("th").evaluateAll((ths) => ths.filter((th) => !th.textContent?.trim()).length)).toBe(0);
  });
});
