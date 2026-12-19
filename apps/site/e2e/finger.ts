import { test } from "@playwright/test";
import type { CDPSession, Page } from "@playwright/test";
import { assertOnScreen } from "./helpers.js";
import type { Point } from "./helpers.js";

/**
 * A finger on the touchscreen, through Chromium's DevTools protocol
 * (Input.dispatchTouchEvent), which feeds the same pipeline as a real
 * touchscreen: touch-action applies and pages see pointerType "touch".
 */
export class Finger {
  constructor(
    private cdp: CDPSession,
    private page: Page,
  ) {}

  static async on(page: Page) {
    // WebKit has no DevTools protocol to drive a finger through, so a test that needs one runs in Chromium only.
    test.skip(page.context().browser()?.browserType().name() !== "chromium", "Fingers are driven through Chromium's DevTools protocol, which WebKit doesn't have");
    return new Finger(await page.context().newCDPSession(page), page);
  }

  async down(point: Point) {
    assertOnScreen(this.page, point);
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [tp(point)] });
  }

  async glide(from: Point, to: Point, steps = 12) {
    for (let i = 1; i <= steps; i++) {
      const p = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps };
      await this.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [tp(p)] });
    }
  }

  async up() {
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
}

const tp = (p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y), radiusX: 8, radiusY: 8, force: 1 });
