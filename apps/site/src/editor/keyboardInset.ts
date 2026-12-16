import { useEffect, useState } from "react";

/**
 * Where the on-screen keyboard is, worked out from the visual viewport.
 *
 * The page keeps the default viewport (no `interactive-widget`), so on iOS
 * Safari and on Chrome for Android (108 and later) an on-screen keyboard
 * shrinks only the visual viewport; the layout viewport, and everything
 * fixed to it, stays where it was. The keyboard then covers the bottom of
 * the layout viewport, from `visualViewport.offsetTop + height` down to
 * `innerHeight`. Sheets, the key bar and the toast sit above that strip by
 * reading `--keyboard-inset`.
 *
 * Headless browsers show no keyboard; the browser tests stand one in by
 * overriding the visual viewport's figures (see e2e/keyboard.ts).
 */

/** The figures the inset is worked out from, as the browser reports them. */
export interface ViewportFigures {
  /** `window.innerHeight`: the layout viewport's height. */
  innerHeight: number;
  /** `visualViewport.height`. */
  height: number;
  /** `visualViewport.offsetTop`: how far the visual viewport is scrolled down inside the layout viewport. */
  offsetTop: number;
  /** `visualViewport.scale`: 1 unless the reader has pinch-zoomed. */
  scale: number;
}

/**
 * How many CSS pixels at the bottom of the layout viewport the keyboard
 * covers. While the page is pinch-zoomed the visual viewport moves about
 * with the reader's fingers, so the last figure is held rather than
 * following it (MDN warns of flicker when emulating fixed positions then).
 *
 * O(1).
 */
export function keyboardInset(figures: ViewportFigures, last: number): number {
  if (figures.scale > 1.01) return last;
  const covered = figures.innerHeight - figures.height - figures.offsetTop;
  // Sub-pixel differences come from rounding, not a keyboard.
  return covered < 1 ? 0 : Math.round(covered);
}

/** The current figures, or undefined in a browser without `visualViewport`. */
export function readViewport(): ViewportFigures | undefined {
  const vv = typeof window === "undefined" ? undefined : window.visualViewport;
  if (!vv) return undefined;
  return { innerHeight: window.innerHeight, height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale };
}

/**
 * Follows the on-screen keyboard. Sets three properties on the root
 * element: `--keyboard-inset` (the strip the keyboard covers),
 * `--visual-top` and `--visual-height` (where the visible part of the
 * layout viewport starts, and how tall it is), all held while the page is
 * pinch-zoomed. Returns the inset so components can react to it.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    let last = 0;
    const update = () => {
      const figures = readViewport();
      if (!figures) return;
      const zoomed = figures.scale > 1.01;
      last = keyboardInset(figures, last);
      if (!zoomed) {
        const top = last ? Math.max(0, Math.round(figures.offsetTop)) : 0;
        root.style.setProperty("--visual-top", `${top}px`);
        root.style.setProperty("--visual-height", `${Math.round(figures.innerHeight - last - top)}px`);
      }
      root.style.setProperty("--keyboard-inset", `${last}px`);
      setInset(last);
    };
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      root.style.removeProperty("--keyboard-inset");
      root.style.removeProperty("--visual-height");
      root.style.removeProperty("--visual-top");
    };
  }, []);
  return inset;
}
