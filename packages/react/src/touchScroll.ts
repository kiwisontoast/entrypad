import { useEffect } from "react";
import type { RefObject } from "react";

/** Marks an element as a drag handle: a finger on it drags rather than scrolls. */
export const DRAG_HANDLE_ATTR = "data-entrypad-drag";

/**
 * Dragology sets `touch-action: none` on the whole <svg>, so on a touchscreen
 * a finger anywhere on a visual can't scroll the page, and a visual taller
 * than the screen traps the reader.
 *
 * Browsers only honour touch-action on the <svg> itself, not on the shapes
 * inside it, so this works in two steps instead:
 * 1. A stylesheet lets the <svg> scroll and zoom like the rest of the page.
 * 2. A touch that starts on a drag handle cancels that scroll from a
 *    non-passive touchmove listener. Pointer events keep flowing, so
 *    Dragology sees an ordinary drag. The touchstart itself is left alone:
 *    cancelling it would also cancel the click a tap makes, and taps on
 *    handles do things too (the single-pointer alternatives to dragging).
 *
 * `className` must be on an ancestor of the renderer's <svg>. With
 * `handlesDrag` false, handles scroll too (finger drags turned off).
 */
export function useTouchScroll(container: RefObject<Element | null>, enabled: boolean, handlesDrag = true): void {
  useEffect(() => {
    const el = container.current;
    if (!enabled || !el) return;
    let onHandle = false;

    const onStart = (e: TouchEvent) => {
      // The first finger decides: a second one landing elsewhere mid-drag mustn't let the page pan.
      if (e.touches.length > 1) return;
      // With finger drags off (handlesDrag false), a finger on a handle scrolls like anywhere else.
      onHandle = handlesDrag && e.target instanceof Element && e.target.closest(`[${DRAG_HANDLE_ATTR}]`) !== null;
    };
    const onMove = (e: TouchEvent) => {
      if (onHandle && e.cancelable) e.preventDefault();
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) onHandle = false;
    };

    const active = { passive: false } as const;
    el.addEventListener("touchstart", onStart as EventListener, active);
    el.addEventListener("touchmove", onMove as EventListener, active);
    el.addEventListener("touchend", onEnd as EventListener);
    el.addEventListener("touchcancel", onEnd as EventListener);
    return () => {
      el.removeEventListener("touchstart", onStart as EventListener);
      el.removeEventListener("touchmove", onMove as EventListener);
      el.removeEventListener("touchend", onEnd as EventListener);
      el.removeEventListener("touchcancel", onEnd as EventListener);
    };
  }, [container, enabled, handlesDrag]);
}

/** Lets the empty parts of a visual scroll and zoom; must beat Dragology's inline style. */
export const TOUCH_SCROLL_CSS = ".entrypad-board svg { touch-action: manipulation !important; }";
