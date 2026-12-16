import { useCallback, useEffect, useRef } from "react";
import type { CSSProperties, RefObject } from "react";

/**
 * Local copies of the accessibility helpers on the `hotfix-a11y` branch
 * (`mirroredAria`, `useFocusKeeper` in `@entrypad/react`'s visual.tsx),
 * which this branch doesn't have yet. Fold these into the shared ones when
 * both have landed.
 *
 * Dragology blends every attribute between two renders and throws on two
 * different strings, but it never blends `data-` attributes. So a value
 * such as `aria-valuetext` or `aria-expanded`, which changes with the state,
 * is set as `data-entrypad-aria-<name>` and copied across here.
 */
const MIRRORED = ["valuetext", "expanded"] as const;
export const mirroredAria = (name: (typeof MIRRORED)[number], value: string) => ({ [`data-entrypad-aria-${name}`]: value });

export function useAriaMirror(container: RefObject<Element | null>, active: boolean): void {
  useEffect(() => {
    const root = container.current;
    if (!root || !active) return;
    const sync = () => {
      for (const name of MIRRORED) {
        for (const el of root.querySelectorAll(`[data-entrypad-aria-${name}]`)) {
          const value = el.getAttribute(`data-entrypad-aria-${name}`)!;
          if (el.getAttribute(`aria-${name}`) !== value) el.setAttribute(`aria-${name}`, value);
        }
      }
    };
    sync();
    // Dragology replaces elements while it animates, so new ones are caught as they arrive.
    const observer = new MutationObserver(sync);
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: MIRRORED.map((n) => `data-entrypad-aria-${n}`) });
    return () => observer.disconnect();
  }, [container, active]);
}

/**
 * Moves the focus to an element once a change has drawn, and keeps it there
 * for a second while the change animates, since Dragology may replace the
 * element more than once. A deliberate move elsewhere is left alone.
 */
export function useFocusKeeper(container: RefObject<Element | null>): (selector: string) => void {
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return useCallback(
    (selector: string) => {
      cancelAnimationFrame(frame.current);
      const until = performance.now() + 1000;
      let placed = false;
      const tick = () => {
        const el = container.current?.querySelector<HTMLElement | SVGElement>(selector);
        const active = document.activeElement;
        const lost = active === null || active === document.body || !active.isConnected;
        if (el && el !== active && (!placed || lost)) el.focus();
        if (el && document.activeElement === el) placed = true;
        if (performance.now() < until) frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    },
    [container],
  );
}

/**
 * Dragology draws a component (a memoised static part, Phase 0 rule 2)
 * through a React portal into a bare <g>, which Chrome makes a Tab stop
 * because React listens for focus on it. Given as the ref of a part's outer
 * <g>, this takes that container out of the Tab order (as `outOfTabOrder`
 * on `hotfix-a11y` does).
 */
export function outOfTabOrder(el: Element | null): void {
  const container = el?.parentElement;
  if (container?.tagName === "g" && container.attributes.length === 0) container.setAttribute("tabindex", "-1");
}

/** Hidden from sight but read by screen readers. On a wrapper: a table ignores a 1px width and would widen the page. */
export const SR_ONLY: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
  border: 0,
};

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten that is at least `n`: a chart's scale. */
export function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}
