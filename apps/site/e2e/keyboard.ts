import type { Page } from "@playwright/test";

/**
 * Stands in for an on-screen keyboard, which headless Chromium never shows.
 *
 * On a phone the keyboard shrinks the visual viewport and leaves the layout
 * viewport alone, so this overrides `visualViewport.height` (and, when
 * given, `offsetTop` and `scale`) and fires the `resize` event that
 * `useKeyboardInset` listens to. A height of 0 puts the real figures back.
 */
export async function fakeKeyboard(page: Page, height: number, options: { offsetTop?: number; scale?: number } = {}): Promise<void> {
  await page.evaluate(
    ([h, offsetTop, scale]) => {
      const vv = window.visualViewport;
      if (!vv) throw new Error("This browser has no visualViewport");
      for (const key of ["height", "offsetTop", "scale"]) delete (vv as unknown as Record<string, unknown>)[key];
      if (h > 0 || offsetTop !== undefined || scale !== undefined) {
        const proto = Object.getPrototypeOf(vv) as object;
        const real = (key: string) => Object.getOwnPropertyDescriptor(proto, key)!.get!.call(vv) as number;
        Object.defineProperty(vv, "height", { configurable: true, get: () => real("height") - h });
        Object.defineProperty(vv, "offsetTop", { configurable: true, get: () => offsetTop ?? real("offsetTop") });
        Object.defineProperty(vv, "scale", { configurable: true, get: () => scale ?? real("scale") });
      }
      vv.dispatchEvent(new Event("resize"));
    },
    [height, options.offsetTop, options.scale] as const,
  );
}

/** The keyboard inset the page has worked out, from `--keyboard-inset` on the root. */
export function keyboardInset(page: Page): Promise<number> {
  return page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--keyboard-inset") || "0"));
}

/** The five viewports touch editing is tested on: two phones, two tablets and a desktop. */
export const touchViewports = {
  phone: { width: 390, height: 844 },
  smallPhone: { width: 360, height: 800 },
  phoneLandscape: { width: 844, height: 390 },
  tablet: { width: 820, height: 1180 },
  tabletLandscape: { width: 1180, height: 820 },
} as const;
