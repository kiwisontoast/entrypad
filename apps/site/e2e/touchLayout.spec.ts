import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, waitForSettled } from "./helpers.js";
import { touchViewports } from "./keyboard.js";

/**
 * The editor's touch layouts on the five viewports touch editing is tested
 * on (two phones, two tablets and a desktop), with touch emulation.
 */

export async function openTouchEditor(page: Page, query = ""): Promise<void> {
  await page.goto(`/editor/${query}`);
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());

/** Controls outside the visuals that are smaller than 44 by 44 pixels, as "tag#id label WxH". */
function smallControls(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll(".app :is(button, select, input, summary, a, [role=tab])")]
      .filter((el) => el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }))
      // Links inside a sentence are exempt from the target size rules (WCAG 2.5.5 and 2.5.8).
      .filter((el) => !el.closest(".visuals, .cm-editor, .dev-note, .entrypad-settings"))
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 44 || box.height < 44)
      .map(({ el, box }) => `${el.tagName.toLowerCase()}#${el.id} ${el.textContent?.trim().slice(0, 20)} ${Math.round(box.width)}x${Math.round(box.height)}`),
  );
}

/** Anything wider than its box: the page, or a pane scrolling sideways. */
function sideways(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth) out.push(`page ${document.documentElement.scrollWidth}`);
    for (const pane of document.querySelectorAll<HTMLElement>(".entries-pane, .visuals")) {
      if (pane.checkVisibility({ visibilityProperty: true }) && pane.scrollWidth > pane.clientWidth + 1) out.push(`${pane.className} ${pane.scrollWidth} > ${pane.clientWidth}`);
    }
    return out;
  });
}

const tabsOf = async (page: Page) => page.locator("[role=tab]").evaluateAll((els) => els.map((e) => e.id.replace("tab-", "")));

for (const [name, viewport] of Object.entries(touchViewports)) {
  test.describe(`touch layout, ${name} ${viewport.width} by ${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("nothing scrolls sideways and every control is at least 44 by 44", async ({ page }) => {
      await openTouchEditor(page);
      expect(await page.locator(".app").getAttribute("data-layout")).toBe(viewport.width < 600 ? "phone" : viewport.height < 500 ? "landscape" : "tablet");
      for (const tab of await tabsOf(page)) {
        await page.locator(`#tab-${tab}`).click();
        await expect(page.locator(`#tab-${tab}`)).toHaveAttribute("aria-selected", "true");
        // A pane drawn while it was hidden is redrawn at its own width once its tab shows, a moment later in WebKit.
        await expect.poll(() => sideways(page), { message: tab, timeout: 3000 }).toEqual([]);
        expect(await smallControls(page), tab).toEqual([]);
      }
      await page.locator("#more").click();
      await expect(page.locator("#controls")).toBeVisible();
      // Measure once the sheet has finished sliding in.
      await page.locator("#controls").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      expect(await smallControls(page), "More").toEqual([]);
      expect(await sideways(page), "More").toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.locator("#controls")).toBeHidden();
    });

    test("the tabs switch panes and keep the text's history", async ({ page }) => {
      await openTouchEditor(page, "?example=blank");
      const before = await text(page);
      await page.locator("#tab-text").click();
      await expect(page.locator(".cm-content")).toBeVisible();
      await page.locator(".cm-content").click();
      await page.keyboard.press("Control+End");
      await page.keyboard.insertText("Jan 1 Owner invests\n  Cash 100\n      Common Stock 100\n");
      await expect.poll(() => text(page)).not.toBe(before);
      await page.locator("#tab-entries").click();
      await expect(page.locator(".cm-content")).toBeHidden();
      await expect(page.locator(".entries-list")).toContainText("Owner invests");
      await page.locator("#tab-text").click();
      await page.locator("#undo").click();
      await expect.poll(() => text(page)).toBe(before);
      await page.locator("#redo").click();
      await expect.poll(() => text(page)).toContain("Owner invests");
    });

    test("Undo and Redo undo a T-account drag", async ({ page }) => {
      await openTouchEditor(page);
      if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").click();
      const before = await text(page);
      const posting = page.locator("#p-e4-0");
      const target = page.locator("#t-equipment");
      await posting.evaluate((el) => el.scrollIntoView({ block: "center" }));
      // Measured once nothing is moving: a redraw just after opening could still be under way.
      await waitForSettled(posting);
      await waitForSettled(target);
      const finger = await Finger.on(page);
      const from = await center(posting);
      const to = await center(target);
      await finger.down(from);
      await finger.glide(from, to);
      await finger.up();
      await expect.poll(() => text(page)).not.toBe(before);
      const after = await text(page);
      await page.locator("#undo").click();
      await expect.poll(() => text(page)).toBe(before);
      await page.locator("#redo").click();
      await expect.poll(() => text(page)).toBe(after);
    });

    test("the accessibility checker finds nothing", async ({ page }) => {
      await openTouchEditor(page);
      for (const tab of await tabsOf(page)) {
        await page.locator(`#tab-${tab}`).click();
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          // CodeMirror's scroller holds the editable text, which takes keyboard focus and scrolls with the caret.
          .exclude(".cm-scroller")
          .analyze();
        expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`), tab).toEqual([]);
      }
    });
  });
}

test.describe("touch layout, the header", () => {
  test.use({ viewport: touchViewports.phone, hasTouch: true, isMobile: true });

  test("a file with only a pack's blocks shows its pack visuals on the Visuals tab, and the book's return with an entry", async ({ page }) => {
    await openTouchEditor(page, "?example=second-oven");
    await page.locator("#tab-visuals").tap();
    const sections = () => page.locator(".visuals > section").evaluateAll((els) => els.map((el) => el.id));
    await expect.poll(sections).toEqual(["npv"]);
    await expect(page.locator("#npv svg").first()).toBeVisible();
    await page.evaluate(() => window.__editor.setText(window.__editor.text() + "\nJan 2 Owner invests\n  Cash 10,000\n      Common Stock\n"));
    await expect.poll(sections).toContain("t-accounts");
  });

  test("doesn't move while the page and its fonts load", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __shift: number };
      w.__shift = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
          if (!entry.hadRecentInput) w.__shift += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    await openTouchEditor(page);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __shift: number }).__shift)).toBeLessThan(0.1);
  });

  test("a desktop layout can be chosen on a touch screen", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ touch: { layout: "desktop" } })));
    await openTouchEditor(page);
    await expect(page.locator(".app")).toHaveAttribute("data-layout", "desktop");
    await expect(page.locator(".touch-bar")).toHaveCount(0);
  });

  test("the phone opens form first, on its entries with the text one tap away", async ({ page }) => {
    await openTouchEditor(page);
    await expect(page.locator("#tab-entries")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".entries-list")).toBeVisible();
    await page.locator('.entry-row[data-entry="e2"]').tap();
    await expect(page.locator("#entry-form-title")).toHaveText("Edit entry");
    await page.locator("#entry-cancel").tap();
    await page.locator("#tab-text").tap();
    await expect(page.locator(".cm-content")).toBeVisible();
  });

  test("with touch.startTab set to new-entry, the phone opens with a new entry's form", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ touch: { startTab: "new-entry" } })));
    await openTouchEditor(page);
    await expect(page.locator("#entry-form-title")).toHaveText("New entry");
    await page.locator("#entry-cancel").tap();
    await expect(page.locator("#tab-entries")).toHaveAttribute("aria-selected", "true");
  });

  test("the phone opens on the tab the settings name, with text at the size they set", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ touch: { startTab: "text", textSize: 18 } })));
    await openTouchEditor(page);
    await expect(page.locator("#tab-text")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".cm-content")).toBeVisible();
    expect(await page.locator(".cm-editor").evaluate((el) => getComputedStyle(el).fontSize)).toBe("18px");
    // No line numbers on a phone unless asked for.
    await expect(page.locator(".cm-lineNumbers")).toHaveCount(0);
  });
});
