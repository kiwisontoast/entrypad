import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { CDPSession, Page } from "@playwright/test";
import { assertOnScreen, center, grabPoint, journal, openSpike, waitForSettled } from "./helpers.js";
import type { Point } from "./helpers.js";

/**
 * Finger input goes through Chromium's DevTools protocol
 * (Input.dispatchTouchEvent), which feeds the same pipeline as a real
 * touchscreen: touch-action applies and pages see pointerType "touch".
 */
class Finger {
  constructor(
    private cdp: CDPSession,
    private page: Page,
  ) {}

  static async on(page: Page) {
    // WebKit has no DevTools protocol to drive a finger through, so a test that needs one runs in Chromium only.
    test.skip(page.context().browser()?.browserType().name() !== "chromium", "Fingers are driven through Chromium's DevTools protocol, which WebKit doesn't have");
    return new Finger(await page.context().newCDPSession(page), page);
  }

  async down(...points: Point[]) {
    assertOnScreen(this.page, ...points);
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points.map(tp) });
  }

  async move(...points: Point[]) {
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points.map(tp) });
  }

  async glide(from: Point, to: Point, steps = 12) {
    for (let i = 1; i <= steps; i++) {
      await this.move({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
    }
  }

  async up() {
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }

  async cancel() {
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  }
}

const tp = (p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y), radiusX: 8, radiusY: 8, force: 1 });

async function recordPointerTypes(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __pointerTypes: string[] };
    w.__pointerTypes = [];
    document.addEventListener("pointerdown", (e) => w.__pointerTypes.push(e.pointerType), { capture: true });
  });
}
const pointerTypes = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pointerTypes: string[] }).__pointerTypes);

test.describe("touch", () => {
  test.use({ hasTouch: true });

  test("a finger drag posts a card", async ({ page }) => {
    await openSpike(page);
    await recordPointerTypes(page);
    const finger = await Finger.on(page);
    const from = await grabPoint(page.locator("#card-rent"));
    const to = await center(page.locator("#t-rent-expense"));

    await finger.down(from);
    await finger.glide(from, to);
    await finger.up();

    expect(await pointerTypes(page)).toEqual(["touch"]);
    await expect.poll(async () => (await journal(page)).book.entries.at(-1)?.lines[0]?.account).toBe("rent-expense");
    await expect(page.locator("#t-rent-expense")).toContainText("1,200");
  });

  test("a finger drag reclassifies a posted amount", async ({ page }) => {
    await openSpike(page);
    const finger = await Finger.on(page);
    let from = await grabPoint(page.locator("#card-rent"));
    let to = await center(page.locator("#t-rent-expense"));
    await finger.down(from);
    await finger.glide(from, to);
    await finger.up();

    const posting = page.locator("#p-je-rent-0");
    await waitForSettled(posting);
    from = await center(posting);
    to = await center(page.locator("#t-prepaid-rent"));
    await finger.down(from);
    await finger.glide(from, to);
    await finger.up();
    await expect
      .poll(async () => (await journal(page)).book.entries.find((e) => e.id === "je-rent")?.lines[0]?.account)
      .toBe("prepaid-rent");
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true });

    test("a finger drag posts a card", async ({ page }) => {
      await openSpike(page);
      const finger = await Finger.on(page);
      const card = page.locator("#card-supplies");
      const target = page.locator("#t-supplies");
      // Scroll so the card and its target are both on screen.
      const cardBox = (await card.boundingBox())!;
      await page.evaluate((y) => window.scrollTo(0, y), cardBox.y - 40);
      await page.waitForTimeout(100);
      const from = await grabPoint(card);
      const to = await center(target);

      await finger.down(from);
      await finger.glide(from, to, 16);
      await finger.up();
      await expect
        .poll(async () => (await journal(page)).book.entries.at(-1)?.lines[0]?.account)
        .toBe("supplies");
    });

    /** A point on the board with nothing draggable under it: right of the card tray. */
    async function emptyBoardPoint(page: Page) {
      const box = (await page.locator("#board svg").boundingBox())!;
      return { x: Math.min(box.x + box.width - 12, 380), y: 600 };
    }

    async function swipeUp(page: Page, finger: Finger, start: Point) {
      await finger.down(start);
      await finger.glide(start, { x: start.x, y: start.y - 400 }, 10);
      await finger.up();
      await page.waitForTimeout(400);
    }

    test("a finger on an empty part of the board scrolls the page", async ({ page }) => {
      await openSpike(page);
      const finger = await Finger.on(page);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await swipeUp(page, finger, await emptyBoardPoint(page));
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
      // Nothing was dragged or posted on the way.
      expect((await journal(page)).book.entries).toHaveLength(2);
    });

    test("a finger on a card drags it instead of scrolling", async ({ page }) => {
      await openSpike(page);
      const finger = await Finger.on(page);
      const from = await grabPoint(page.locator("#card-rent"));
      await finger.down(from);
      await finger.glide(from, { x: from.x + 20, y: from.y + 300 }, 10);
      expect(await page.evaluate(() => window.__spike.status())).toBe("dragging");
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await finger.up();
    });

    test("with touch scrolling turned off, the board holds the page still", async ({ page }) => {
      await openSpike(page);
      await page.evaluate(() =>
        localStorage.setItem("entrypad.spike.settings", JSON.stringify({ display: { touchScroll: false } })),
      );
      await openSpike(page);
      const finger = await Finger.on(page);
      await swipeUp(page, finger, await emptyBoardPoint(page));
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await page.evaluate(() => localStorage.clear());
    });
  });

  test.describe("the core visuals", () => {
    const openVisuals = async (page: Page) => {
      await page.goto("/visuals/");
      await page.locator("#t-accounts svg").waitFor();
      await page.waitForFunction(() => window.__visuals !== undefined);
    };
    const line = (page: Page, entry: string, index: number) =>
      page.evaluate(([e, i]) => window.__visuals.book().entries.find((x) => x.id === e)?.lines[i], [entry, index] as const);
    /** Scrolls so an element sits near the top of the viewport. */
    const bringUp = async (page: Page, selector: string) => {
      const box = (await page.locator(selector).boundingBox())!;
      await page.evaluate((y) => window.scrollBy(0, y), box.y - 80);
      await page.waitForTimeout(100);
    };

    test("a finger drag reclassifies a T-account amount", async ({ page }) => {
      await openVisuals(page);
      await recordPointerTypes(page);
      const finger = await Finger.on(page);
      const from = await center(page.locator("#p-e2-0"));
      const to = await center(page.locator("#t-prepaid-insurance"));
      await finger.down(from);
      await finger.glide(from, to);
      await finger.up();
      expect(await pointerTypes(page)).toEqual(["touch"]);
      await expect.poll(() => line(page, "e2", 0).then((l) => l?.account)).toBe("prepaid-insurance");
    });

    test("a finger drag up a T-account amount raises it", async ({ page }) => {
      await openVisuals(page);
      const finger = await Finger.on(page);
      const from = await center(page.locator("#p-e2-0"));
      await finger.down(from);
      await finger.glide(from, { x: from.x, y: from.y - 30 }, 10);
      await finger.up();
      await expect.poll(() => line(page, "e2", 0).then((l) => l?.amount)).toBeGreaterThan(180_000);
      expect((await line(page, "e2", 1))!.amount).toBe((await line(page, "e2", 0))!.amount);
    });

    test("a cancelled touch on a T-account amount leaves the books alone", async ({ page }) => {
      await openVisuals(page);
      const finger = await Finger.on(page);
      const from = await center(page.locator("#p-e2-0"));
      const to = await center(page.locator("#t-prepaid-insurance"));
      await finger.down(from);
      await finger.glide(from, to);
      expect(await page.evaluate(() => window.__visuals.status())).toBe("dragging");
      await finger.cancel();
      await expect.poll(() => page.evaluate(() => window.__visuals.status())).toBe("idle");
      expect((await line(page, "e2", 0))!.account).toBe("rent-expense");
    });

    test("a finger drag flips an entry card line to the other side", async ({ page }) => {
      await openVisuals(page);
      await bringUp(page, "#cl-e1-1");
      const finger = await Finger.on(page);
      const credit = page.locator("#cl-e1-1");
      await waitForSettled(credit);
      const c = await center(credit);
      const from = { x: c.x + 100, y: c.y };
      await finger.down(from);
      await finger.glide(from, { x: c.x - 60, y: c.y });
      await finger.up();
      await expect.poll(() => line(page, "e1", 1).then((l) => l?.side)).toBe("dr");
    });

    test.describe("on a phone", () => {
      test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true });

      test("every visual fits the screen's width", async ({ page }) => {
        await openVisuals(page);
        for (const id of ["#equation", "#t-accounts", "#cards"]) {
          const box = (await page.locator(`${id} svg`).first().boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(391);
        }
      });

      test("a finger on the equation scrolls the page", async ({ page }) => {
        await openVisuals(page);
        const finger = await Finger.on(page);
        const box = (await page.locator("#equation svg").boundingBox())!;
        const start = { x: box.x + box.width / 2, y: Math.min(box.y + box.height / 2, 700) };
        await finger.down(start);
        await finger.glide(start, { x: start.x, y: start.y - 300 }, 10);
        await finger.up();
        await page.waitForTimeout(400);
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(150);
      });

      test("a finger on a T-account amount drags it instead of scrolling", async ({ page }) => {
        await openVisuals(page);
        await bringUp(page, "#p-e2-0");
        const before = await page.evaluate(() => window.scrollY);
        const finger = await Finger.on(page);
        const from = await center(page.locator("#p-e2-0"));
        await finger.down(from);
        await finger.glide(from, { x: from.x + 10, y: from.y + 200 }, 10);
        expect(await page.evaluate(() => window.__visuals.status())).toBe("dragging");
        expect(await page.evaluate(() => window.scrollY)).toBe(before);
        await finger.up();
      });
    });
  });

  test.describe("the editor on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true });

    test("scrolling the page from a visual doesn't redraw it from scratch", async ({ page }) => {
      await page.goto("/editor/");
      await page.locator(".cm-content").waitFor({ state: "attached" });
      await page.waitForFunction(() => window.__editor !== undefined);
      // The touch layout shows the visuals in their own pane, which scrolls rather than the page.
      if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").click();
      const scroller = () =>
        page.evaluate(() => {
          const pane = document.querySelector<HTMLElement>(".app:not([data-layout=desktop]) .visuals");
          return pane ? pane.scrollTop : window.scrollY;
        });
      const svg = page.locator("#t-accounts svg").first();
      await svg.scrollIntoViewIfNeeded();
      // A remounted renderer draws a new <svg>, which wouldn't carry this mark.
      await svg.evaluate((el) => el.setAttribute("data-mark", ""));
      const box = (await svg.boundingBox())!;
      const scrolled = await scroller();
      const finger = await Finger.on(page);
      // The left edge of the T-accounts, where nothing can be dragged.
      const from = { x: box.x + 4, y: box.y + 40 };
      await finger.down(from);
      await finger.glide(from, { x: from.x, y: from.y - 250 }, 20);
      await finger.up();
      await page.waitForTimeout(300);
      expect(await scroller()).toBeGreaterThan(scrolled);
      await expect(page.locator("#t-accounts svg[data-mark]")).toHaveCount(1);
    });
  });

  test("a cancelled touch abandons the drag and leaves the books alone", async ({ page }) => {
    // Dragology 0.2.0 ignores pointercancel on its own; usePointerGuard handles it.
    await openSpike(page);
    const finger = await Finger.on(page);
    const from = await grabPoint(page.locator("#card-rent"));
    const to = await center(page.locator("#t-rent-expense"));
    await finger.down(from);
    await finger.glide(from, to);
    expect(await page.evaluate(() => window.__spike.status())).toBe("dragging");
    await finger.cancel();

    await expect.poll(() => page.evaluate(() => window.__spike.status())).toBe("idle");
    expect((await journal(page)).book.entries).toHaveLength(2);
    // The card is back in the tray and a later mouse movement drags nothing.
    await page.mouse.move(to.x + 200, to.y + 50, { steps: 5 });
    await page.mouse.click(1250, 120);
    await page.waitForTimeout(300);
    expect((await journal(page)).drafts.map((d) => d.id)).toContain("rent");
    expect((await journal(page)).book.entries).toHaveLength(2);
    // And the board still works afterwards.
    const again = await grabPoint(page.locator("#card-rent"));
    await finger.down(again);
    await finger.glide(again, to);
    await finger.up();
    await expect.poll(async () => (await journal(page)).book.entries.length).toBe(3);
  });

  test("a second finger can't take over a drag", async ({ page }) => {
    // Dragology 0.2.0 doesn't track pointer ids; usePointerGuard filters them.
    await openSpike(page);
    const finger = await Finger.on(page);
    const from = await grabPoint(page.locator("#card-rent"));
    const target = await center(page.locator("#t-rent-expense"));
    await finger.down(from);
    await finger.glide(from, target, 10);

    // A second finger lands on another account and moves; the first holds.
    const other = await center(page.locator("#t-advertising-expense"));
    await finger.down(target, other);
    await finger.move(target, { x: other.x + 30, y: other.y });
    await finger.move(target, { x: other.x + 60, y: other.y });
    await page.waitForTimeout(200);
    const card = (await page.locator("#card-rent").boundingBox())!;
    expect(Math.abs(card.y + card.height / 2 - target.y)).toBeLessThan(80);

    await finger.up();
    await expect
      .poll(async () => (await journal(page)).book.entries.at(-1)?.lines[0]?.account)
      .toBe("rent-expense");
  });
});

/**
 * Touch in the editor: finger drags, the action
 * bar a tap brings up, finger drags turned off, and touch-sized handles.
 */
for (const [name, viewport] of [
  ["phone", { width: 390, height: 844 }],
  ["tablet", { width: 820, height: 1180 }],
] as const) {
  test.describe(`touch in the editor, ${name}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    const openEditor = async (page: Page, settings?: object) => {
      if (settings) await page.addInitScript((s) => localStorage.setItem("entrypad.editor.settings", JSON.stringify(s)), settings);
      await page.goto("/editor/");
      await page.locator(".cm-content").waitFor({ state: "attached" });
      await page.waitForFunction(() => window.__editor !== undefined);
      if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").tap();
    };
    const text = (page: Page) => page.evaluate(() => window.__editor.text());
    /** The text with the Jan 4 supplies entry taken out, to check nothing else changed. */
    const withoutE4 = (t: string) => t.replace(/Jan 4 {2}Flour, sugar and boxes on account\n(?:[ \t]+[^\n]*\n)*/, "");
    const account = (page: Page) => page.evaluate(() => window.__editor.book().entries.find((e) => e.id === "e4")!.lines[0]!.account);
    const tap = async (page: Page, point: Point) => {
      const finger = await Finger.on(page);
      await finger.down(point);
      await finger.up();
    };
    /** Scrolls an element to the middle of the screen and waits until it stops moving, so it is measured where it will be tapped. */
    const into = async (page: Page, selector: string) => {
      await page.locator(selector).evaluate((el) => el.scrollIntoView({ block: "center" }));
      await waitForSettled(page.locator(selector));
    };

    test("a finger drag reclassifies a posting, and only that entry's text changes", async ({ page }) => {
      await openEditor(page);
      const before = await text(page);
      await into(page, "#p-e4-0");
      await waitForSettled(page.locator("#t-equipment"));
      const finger = await Finger.on(page);
      const from = await center(page.locator("#p-e4-0"));
      const to = await center(page.locator("#t-equipment"));
      await finger.down(from);
      await finger.glide(from, to);
      await finger.up();
      await expect.poll(() => account(page)).toBe("equipment");
      expect(withoutE4(await text(page))).toBe(withoutE4(before));
      // The release at the end of a drag isn't a tap.
      await expect(page.locator(".action-bar")).toHaveCount(0);
    });

    test("Move to account does the same by taps", async ({ page }) => {
      await openEditor(page);
      const before = await text(page);
      await into(page, "#p-e4-0");
      await tap(page, await center(page.locator("#p-e4-0")));
      await expect(page.locator(".action-bar")).toContainText("Supplies, debit 2,350");
      await page.locator("#action-move").tap();
      await page.locator("#picker-search").fill("equip");
      await page.locator('.picker-list [data-account="equipment"]').tap();
      await expect.poll(() => account(page)).toBe("equipment");
      expect(withoutE4(await text(page))).toBe(withoutE4(before));
      await expect(page.locator(".action-bar")).toHaveCount(0);
    });

    test("Flip side on a card line, through core", async ({ page }) => {
      await openEditor(page);
      await into(page, "#cl-e3-1");
      await tap(page, await center(page.locator("#cl-e3-1")));
      await page.locator("#action-flip").tap();
      await expect.poll(() => page.evaluate(() => window.__editor.book().entries.find((e) => e.id === "e3")!.lines[1]!.side)).toBe("dr");
      // Only the line's indentation changed.
      expect(await text(page)).toMatch(/Equipment +12,000\n {2}Cash +6,000\n/);
    });

    test("Change amount and Edit entry open the form on the tapped line", async ({ page }) => {
      await openEditor(page);
      await into(page, "#p-e4-0");
      await tap(page, await center(page.locator("#p-e4-0")));
      await page.locator("#action-amount").tap();
      await expect(page.locator(".entry-form")).toBeVisible();
      await expect(page.locator('[data-line="0"] .line-amount')).toBeFocused();
      await expect(page.locator('[data-line="0"] .line-amount')).toHaveValue("2,350");
    });

    test("with touch.tapAction set to edit, a tap goes straight to the form", async ({ page }) => {
      await openEditor(page, { touch: { tapAction: "edit" } });
      await into(page, "#p-e4-0");
      await tap(page, await center(page.locator("#p-e4-0")));
      await expect(page.locator("#entry-form-title")).toHaveText("Edit entry");
      await expect(page.locator("#entry-memo")).toHaveValue("Flour, sugar and boxes on account");
    });

    test("with finger drags off, a finger on a posting scrolls and changes nothing", async ({ page }) => {
      await openEditor(page, { touch: { dragging: false } });
      const before = await text(page);
      await into(page, "#p-e4-0");
      const pane = page.locator(".visuals");
      const scrolled = () => pane.evaluate((el) => el.scrollTop);
      const start = await scrolled();
      const finger = await Finger.on(page);
      const from = await center(page.locator("#p-e4-0"));
      await finger.down(from);
      await finger.glide(from, { x: from.x, y: from.y - 250 }, 10);
      await finger.up();
      await page.waitForTimeout(400);
      expect(await scrolled()).toBeGreaterThan(start + 100);
      expect(await text(page)).toBe(before);
    });

    test("every handle's touch area is at least 24 by 24, and none overlap", async ({ page }) => {
      await openEditor(page);
      const boxes = await page.locator(".visuals [data-entrypad-drag]").evaluateAll((els) =>
        els.map((el) => {
          const b = el.getBoundingClientRect();
          return { id: el.id, left: b.left, top: b.top, right: b.right, bottom: b.bottom };
        }),
      );
      expect(boxes.length).toBeGreaterThan(20);
      const small = boxes.filter((b) => b.right - b.left < 24 - 0.01 || b.bottom - b.top < 24 - 0.01).map((b) => b.id);
      expect(small).toEqual([]);
      const overlaps: string[] = [];
      boxes.forEach((a, i) =>
        boxes.slice(i + 1).forEach((c) => {
          const w = Math.min(a.right, c.right) - Math.max(a.left, c.left);
          const h = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
          if (w > 0.5 && h > 0.5) overlaps.push(`${a.id} ${c.id}`);
        }),
      );
      expect(overlaps).toEqual([]);
    });
  });
}

/**
 * The pack visuals in the phone editor: the full-year book draws its bank
 * loan, whose handles take `touch.handleSize` and step by tap.
 */
test.describe("touch in the editor, pack visuals on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const openYear = async (page: Page, handleSize: number) => {
    await page.addInitScript((s) => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ touch: { handleSize: s } })), handleSize);
    await page.goto("/editor/?example=bakery-2026", { timeout: 120_000 });
    await page.locator(".cm-content").waitFor({ state: "attached", timeout: 120_000 });
    await page.waitForFunction(() => window.__editor !== undefined);
    await page.locator("#tab-visuals").tap();
    await page.locator('#loan [data-entrypad-handle="principal"]').waitFor({ timeout: 120_000 });
  };

  for (const size of [32, 44]) {
    test(`the loan's handles take touch.handleSize ${size}`, async ({ page }) => {
      test.setTimeout(240_000);
      await openYear(page, size);
      for (const name of ["principal", "rate", "term"]) {
        const box = (await page.locator(`#loan [data-entrypad-handle="${name}"]`).boundingBox())!;
        expect(box.height, name).toBeGreaterThanOrEqual(size - 0.5);
      }
    });
  }

  test("the intermediate and managerial visuals' handles take touch.handleSize 44 too", async ({ page }) => {
    const read = (name: string) => readFileSync(new URL(`../../../examples/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    await page.addInitScript(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ touch: { handleSize: 44 } })));
    await page.goto("/editor/?example=blank&year=2026");
    await page.locator(".cm-content").waitFor({ state: "attached" });
    await page.waitForFunction(() => window.__editor !== undefined);
    await page.locator("#tab-visuals").tap();
    for (const [file, section, handles] of [
      ["leases.entrypad", "#lease", ["payment", "rate", "term"]],
      ["cvp.entrypad", "#cvp", ["price", "fixed", "sales"]],
    ] as const) {
      await page.evaluate((t) => window.__editor.setText(t), read(file));
      for (const name of handles) {
        const handle = page.locator(`${section} [data-entrypad-handle="${name}"]`).first();
        await handle.waitFor();
        const box = (await handle.boundingBox())!;
        expect(box.height, `${file} ${name}`).toBeGreaterThanOrEqual(44 - 0.5);
      }
    }
  });

  test("a tap on a loan handle shows its stepper, not the action bar, and Increase rewrites only the loan line", async ({ page }) => {
    test.setTimeout(240_000);
    await openYear(page, 32);
    const before = await page.evaluate(() => window.__editor.text());
    const handle = page.locator('#loan [data-entrypad-handle="principal"]');
    await handle.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(300);
    const finger = await Finger.on(page);
    const at = await center(handle);
    await finger.down(at);
    await finger.up();
    await expect(page.locator("#loan [data-entrypad-stepper]")).toBeVisible();
    await expect(page.locator(".action-bar")).toHaveCount(0);
    await page.locator("#loan [data-entrypad-stepper]").getByRole("button", { name: "Increase" }).tap();
    await expect.poll(() => page.evaluate(() => window.__editor.text())).not.toBe(before);
    const changed = (await page.evaluate(() => window.__editor.text())).split("\n").filter((l, i) => l !== before.split("\n")[i]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/^loan "Bank loan"/);
  });
});
