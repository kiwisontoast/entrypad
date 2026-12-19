import { useSyncExternalStore } from "react";

/** The media query for a device that asks for reduced motion. */
const REDUCE = "(prefers-reduced-motion: reduce)";

function subscribe(changed: () => void): () => void {
  const query = matchMedia(REDUCE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/**
 * Whether the device asks for reduced motion, following any change to that
 * setting while the page is open. The visuals then draw each change at once
 * rather than animating it (WCAG 2.3.3). False where there is no window.
 */
export function useSystemReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => matchMedia(REDUCE).matches,
    () => false,
  );
}
