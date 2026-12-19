/**
 * Putting the focus back somewhere sensible when what had it goes away: a
 * bar or a note that closes, a form whose opener has gone, or a visual that
 * redraws the element after an undo (WCAG 2.4.3).
 */

/** Whether the focus has been lost: on the page itself, or on an element no longer in it. */
export const focusLost = (): boolean => {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
};

/**
 * Puts the focus on what `find` returns, if the focus has been lost by the
 * next frame, and keeps it there for `ms` while the visuals redraw: Dragology
 * may replace the element as it animates, which drops the focus to the page
 * again. If the reader has already put the focus somewhere (a click on
 * another control, say), it is left there. O(1) a frame.
 */
export function refocus(find: () => Element | null | undefined, ms = 1000): void {
  const until = performance.now() + ms;
  let placed = false;
  const tick = () => {
    const lost = focusLost();
    if (!placed && !lost) return;
    const el = find();
    if (el instanceof HTMLElement || el instanceof SVGElement) {
      if (el !== document.activeElement && (!placed || lost)) el.focus();
      if (document.activeElement === el) placed = true;
    }
    if (performance.now() < until) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * The element a visual draws for an entry's line (or for the entry), in the
 * section given or else anywhere among the visuals, preferring one that can
 * take the focus.
 */
export function lineElement(entry: string, line: number | undefined, section?: string): Element | null {
  const root = (section !== undefined && document.getElementById(section)) || document.querySelector(".visuals");
  if (!root) return null;
  const at = `[data-entrypad-entry="${CSS.escape(entry)}"]${line === undefined ? "" : `[data-entrypad-line="${line}"]`}`;
  return root.querySelector(`${at}[tabindex]`) ?? root.querySelector(`[data-entrypad-entry="${CSS.escape(entry)}"][tabindex]`) ?? root.querySelector(at);
}
