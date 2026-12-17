import { useEffect } from "react";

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
}

export function Toast({ toast, seconds: setting, onDone }: Props) {
  const seconds = toast?.seconds ?? setting;
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(onDone, seconds * 1000);
    return () => clearTimeout(timer);
    // A new note restarts the timer; onDone is stable enough for this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast?.id, seconds]);
  return (
    <div className="toast" role="status" aria-live="polite">
      {toast && seconds > 0 && (
        <div className="toast-body" data-toast={toast.id}>
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              id="toast-undo"
              onClick={() => {
                toast.undo!();
                onDone();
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
