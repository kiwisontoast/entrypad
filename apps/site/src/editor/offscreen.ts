import { startTransition, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/**
 * Visuals scrolled out of sight don't hold up typing. A keystroke redraws
 * the visuals in view straight away, as before; the others wait until the
 * text has been still for a moment (`QUIET_MS`), then catch up in the
 * background (a React transition, which gives way to the next keystroke),
 * and redraw afresh instead of animating, since nobody would see the
 * animation. One scrolled back into view is already up to date, or brought
 * up to date at once, without animating from what it showed before.
 */

/** How long the text must be still before visuals out of sight redraw. Nobody sees them, so nobody sees the wait. */
export const QUIET_MS = 400;

/**
 * Whether an element is on screen or close to it, or holds the focus (a
 * reader working in a visual by keyboard is always drawn at once). Until it
 * is first measured, it counts as on screen.
 */
export function useInView(ref: RefObject<HTMLElement | null>, margin = "200px"): boolean {
  const [onScreen, setOnScreen] = useState(true);
  const [focused, setFocused] = useState(false);
  const watched = useRef<{ el: HTMLElement; stop: () => void } | null>(null);
  // The element can come and go (the schedule's section only exists for a book with assets), so check after every render.
  useEffect(() => {
    const el = ref.current;
    if (watched.current?.el === el) return;
    watched.current?.stop();
    watched.current = null;
    if (!el) {
      setOnScreen(true);
      setFocused(false);
      return;
    }
    const observer = new IntersectionObserver((entries) => setOnScreen(entries[entries.length - 1]!.isIntersecting), { rootMargin: margin });
    observer.observe(el);
    const focusIn = () => setFocused(true);
    const focusOut = (e: FocusEvent) => setFocused(e.relatedTarget instanceof Node && el.contains(e.relatedTarget));
    el.addEventListener("focusin", focusIn);
    el.addEventListener("focusout", focusOut);
    setFocused(el.contains(document.activeElement));
    watched.current = {
      el,
      stop: () => {
        observer.disconnect();
        el.removeEventListener("focusin", focusIn);
        el.removeEventListener("focusout", focusOut);
      },
    };
  });
  useEffect(
    () => () => {
      watched.current?.stop();
      watched.current = null;
    },
    [],
  );
  return onScreen || focused;
}

/** Inputs for a visual, numbered so the newer of two can be told apart. */
export interface Versioned {
  version: number;
}

/**
 * The inputs once they have stopped changing for `ms`: what visuals out of
 * sight draw (see useLagging). Typing keeps putting the update off, so a
 * burst of keystrokes costs the visuals out of sight nothing until it ends.
 * O(1) per render.
 */
export function useSettled<T>(inputs: T, ms = QUIET_MS): T {
  const [settled, setSettled] = useState(inputs);
  useEffect(() => {
    if (Object.is(settled, inputs)) return;
    const timer = setTimeout(() => startTransition(() => setSettled(() => inputs)), ms);
    return () => clearTimeout(timer);
  }, [inputs, settled, ms]);
  return settled;
}

/**
 * What a visual in a section should draw now. In view, that's the latest
 * inputs, animated as usual. Out of view, it's the settled inputs (see
 * useSettled), never older than what the visual already shows, drawn
 * without animating; and when a visual comes back into view with older
 * inputs, the latest are drawn without animating too. `hidden` puts it out
 * of view whatever its place: on a phone, while another tab is shown.
 */
export function useLagging<T extends Versioned>(section: RefObject<HTMLElement | null>, inputs: T, settled: T, hidden = false): { inputs: T; animate: boolean } {
  const visible = useInView(section) && !hidden;
  const drawn = useRef({ inputs, visible });
  const shown = visible ? inputs : settled.version >= drawn.current.inputs.version ? settled : drawn.current.inputs;
  const animate = visible && drawn.current.visible;
  useLayoutEffect(() => {
    drawn.current = { inputs: shown, visible };
  });
  return { inputs: shown, animate };
}
