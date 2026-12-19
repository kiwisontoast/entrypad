import { useEffect, useRef, useState } from "react";
import type { FocusEvent } from "react";
import { refocus } from "./focus.js";

/**
 * The note after a form save or delete: what happened, with
 * an Undo button bound to CodeMirror's history, for `entryForm.toastSeconds`
 * seconds. It sits above the on-screen keyboard and the bottom bar.
 */

export interface ToastMessage {
  /** Changes on every new note, so the timer starts again. */
  id: number;
  text: string;
  undo?: () => void;
  /** The book's text just after the change the note reports; the editor drops the note once the text moves on. */
  after?: string;
  /** How long this note shows, in place of `entryForm.toastSeconds`: a status note's own time. */
  seconds?: number;
}

/**
 * The shortest time a status note shows (a refused paste, rows inserted, a
 * link copied), whatever `entryForm.toastSeconds` says for the note after a
 * save, so there is time to read it. Its text also stays in the More sheet.
 */
export const STATUS_SECONDS = 10;

interface Props {
  toast: ToastMessage | undefined;
  seconds: number;
  onDone: () => void;
  /** Where the focus goes after Undo when the element it came to the note from has gone. */
  fallbackFocus?: () => Element | null | undefined;
}

/**
 * The note itself. Its live region is always on the page, empty between
 * notes, so a screen reader hears each note as it arrives; each note is a
 * new element, so the same words twice are heard twice. While the focus is
 * in it (a keyboard user on Undo), it stays until the focus leaves, then has
 * its full time again (WCAG 2.2.1). After Undo the focus goes back where it
 * came from (WCAG 2.4.3).
 */
export function Toast({ toast, seconds: setting, onDone, fallbackFocus }: Props) {
  const seconds = toast?.seconds ?? setting;
  const [held, setHeld] = useState(false);
  // The element the focus was on before it came into the note.
  const cameFrom = useRef<Element | null>(null);
  useEffect(() => {
    if (!toast || held) return;
    const timer = setTimeout(onDone, seconds * 1000);
    return () => clearTimeout(timer);
    // A new note restarts the timer; onDone is stable enough for this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast?.id, seconds, held]);
  const inside = (e: FocusEvent<HTMLDivElement>) => e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget);
  return (
    <div
      className="toast"
      role="status"
      aria-live="polite"
      onFocus={(e) => {
        if (!inside(e)) cameFrom.current = e.relatedTarget instanceof Element ? e.relatedTarget : null;
        setHeld(true);
      }}
      onBlur={(e) => {
        if (!inside(e)) setHeld(false);
      }}
    >
      {toast && seconds > 0 && (
        <div className="toast-body" key={toast.id} data-toast={toast.id}>
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              id="toast-undo"
              onClick={() => {
                const back = cameFrom.current;
                toast.undo!();
                onDone();
                setHeld(false);
                refocus(() => (back?.isConnected && back !== document.body ? back : fallbackFocus?.()));
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
