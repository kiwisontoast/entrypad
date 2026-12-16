import type { EditorView } from "@codemirror/view";
import { OPENING_ENTRY_ID } from "@entrypad/core";
import type { Diagnostic, EntrypadSettings } from "@entrypad/core";
import { useEffect, useRef } from "react";
import { writeBook } from "./analyse.js";
import type { Analysis } from "./analyse.js";
import { shortDate } from "./entriesList.js";
import type { TouchLayout } from "./layout.js";

/**
 * The Problems sheet (decision 104): every finding in the book, opened from
 * the status count in the header. Tapping a finding goes to its entry, in
 * the form, or to its line in the text; each fix is a button, applied
 * through `writeBook` as the squiggles' quick fixes are. Findings never
 * block anything; this only makes them reachable without hover.
 */

const SEVERITY: Record<Diagnostic["severity"], string> = { error: "Error", warning: "Warning", hint: "Note" };

interface Props {
  analysis: Analysis;
  settings: EntrypadSettings;
  view: EditorView;
  layout: TouchLayout | undefined;
  onClose: () => void;
  /** Opens an entry in the form. */
  onEntry: (entryId: string) => void;
  /** Shows a range of the text in the Text tab. */
  onText: (from: number, to: number) => void;
}

/** Where a finding is: its entry's date and memo, or its line number. */
function place(f: Diagnostic, analysis: Analysis): string {
  const entry = f.target.entry ? analysis.book.entries.find((e) => e.id === f.target.entry) : undefined;
  if (entry?.id === OPENING_ENTRY_ID) return "Opening balances";
  if (entry) return `${shortDate(entry.date)}, ${entry.memo || "no memo"}`;
  if (f.target.source) return `Line ${analysis.text.slice(0, f.target.source.from).split("\n").length}`;
  return "The book";
}

export function Problems({ analysis, settings, view, layout, onClose, onEntry, onText }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
    onClose();
  };
  // Squiggles off (display.showDiagnostics) hides the findings here too, as it does in the text.
  const findings = settings.display.showDiagnostics ? analysis.findings : [];
  /** Applies a fix, then keeps the focus in the sheet: on the next finding, or on Close when none are left. */
  const fixAndStay = (apply: () => void) => {
    apply();
    requestAnimationFrame(() => (dialog.current?.querySelector<HTMLElement>(".problem-go") ?? dialog.current?.querySelector<HTMLElement>("#problems-close"))?.focus());
  };
  const go = (f: Diagnostic) => {
    const entry = f.target.entry ? analysis.book.entries.find((e) => e.id === f.target.entry) : undefined;
    close();
    if (entry) onEntry(entry.id);
    else if (f.target.source) onText(f.target.source.from, f.target.source.to);
  };
  const sheet = layout === "phone" ? "bottom" : layout ? "side" : "center";

  return (
    <dialog
      ref={dialog}
      className="problems"
      data-sheet={sheet}
      aria-labelledby="problems-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="problems-head">
        <h2 id="problems-title">Problems</h2>
        <button type="button" id="problems-close" onClick={close}>
          Close
        </button>
      </div>
      {findings.length === 0 ? (
        <p className="problems-empty">{settings.display.showDiagnostics ? "No problems." : "Problems are hidden, because Show squiggles is off in the settings."}</p>
      ) : (
        <ul className="problems-list">
          {findings.map((f, i) => (
            <li key={`${f.code}-${f.target.entry ?? ""}-${f.target.source?.from ?? i}-${i}`} data-severity={f.severity} data-code={f.code} data-entry={f.target.entry}>
              <button type="button" className="problem-go" onClick={() => go(f)}>
                <span className="problem-place">{place(f, analysis)}</span>
                <span>
                  <span className="finding-severity">{SEVERITY[f.severity]}:</span> {f.message}
                </span>
              </button>
              {f.fixes?.length ? (
                <div className="problem-fixes">
                  {f.fixes.map((fix) => (
                    <button key={fix.label} type="button" className="problem-fix" onClick={() => fixAndStay(() => writeBook(view, analysis, fix.apply(analysis.book), settings))}>
                      {fix.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
