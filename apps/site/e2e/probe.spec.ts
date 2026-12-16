import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fakeKeyboard, keyboardInset, touchViewports } from "./keyboard.js";

async function openProbe(page: Page): Promise<void> {
  await page.goto("/touch-probe/");
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__probe !== undefined);
}

const keyBarBottom = (page: Page) => page.locator(".probe-keybar").evaluate((el) => el.getBoundingClientRect().bottom);

for (const [name, viewport] of [
  ["phone", touchViewports.phone],
  ["tablet", touchViewports.tablet],
] as const) {
  test.describe(`touch probe on a ${name}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("the keyboard inset follows a stand-in keyboard, and the key bar sits above it", async ({ page }) => {
      await openProbe(page);
      expect(await keyboardInset(page)).toBe(0);
      expect(Math.round(await keyBarBottom(page))).toBe(viewport.height);

      await fakeKeyboard(page, 300);
      await expect.poll(() => keyboardInset(page)).toBe(300);
      await expect(page.locator("#inset")).toHaveText("300");
      await expect.poll(async () => Math.round(await keyBarBottom(page))).toBe(viewport.height - 300);

      await fakeKeyboard(page, 0);
      await expect.poll(() => keyboardInset(page)).toBe(0);
    });

    test("a visual viewport scrolled inside the layout viewport leaves a smaller inset", async ({ page }) => {
      await openProbe(page);
      await fakeKeyboard(page, 300, { offsetTop: 100 });
      await expect.poll(() => keyboardInset(page)).toBe(200);
    });

    test("the inset holds while the page is pinch-zoomed", async ({ page }) => {
      await openProbe(page);
      await fakeKeyboard(page, 280);
      await expect.poll(() => keyboardInset(page)).toBe(280);
      await fakeKeyboard(page, 500, { scale: 2 });
      await page.waitForTimeout(100);
      expect(await keyboardInset(page)).toBe(280);
    });

    test("the key bar edits the text without taking focus from it", async ({ page }) => {
      await openProbe(page);
      await page.locator(".cm-line", { hasText: /^\s*Supplies/ }).click();
      await page.locator(".probe-keybar button", { hasText: "Cr" }).click();
      expect(await page.evaluate(() => window.__probe.view().hasFocus)).toBe(true);
      expect(await page.evaluate(() => window.__probe.view().state.doc.toString())).toContain("\n      Supplies");
      await page.locator(".probe-keybar button", { hasText: "Undo" }).click();
      expect(await page.evaluate(() => window.__probe.view().state.doc.toString())).toContain("\n  Supplies");
    });

    test("the report lists the environment and what happened", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await openProbe(page);
      await page.locator("#probe-amount").fill("1,200");
      await page.locator("#copy-report").click();
      const report = await page.evaluate(() => window.__probe.report());
      expect(report).toContain("Entrypad touch probe report");
      expect(report).toContain("Pointer: primary coarse");
      expect(report).toContain('Amount: "1,200"');
      expect(report).toContain("CodeMirror uses EditContext: no");
    });
  });
}
