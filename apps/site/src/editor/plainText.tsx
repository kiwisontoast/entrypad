import type { EditorView } from "@codemirror/view";
import type { Diagnostic, EntrypadSettings } from "@entrypad/core";
import { useRef } from "react";
import { writeBook } from "./analyse.js";
import type { Analysis } from "./analyse.js";

/**
 * The plain text fallback (decision 115, `touch.textEditor: plain`): a
 * `<textarea>` in the Text tab, for a device where CodeMirror's editing
 * turns out to be unusable, with the findings listed under it since a
 * textarea can't draw squiggles. Typing is passed into CodeMirror as the
 * smallest change, so there is still one text and one history.
 */

const SEVERITY: Record<Diagnostic["severity"], string> = { error: "Error", warning: "Warning", hint: "Note" };

/** The change that turns `before` into `after`: what lies between their common start and end. O(n). */
export function smallestChange(before: string, after: string): { from: number; to: number; insert: string } {
  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && before[start] === after[start]) start++;
  let end = 0;
  while (end < max - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}

interface Props {
  view: EditorView;
  analysis: Analysis;
  settings: EntrypadSettings;
}

export function PlainText({ view, analysis, settings }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const findings = settings.display.showDiagnostics ? analysis.findings.filter((f) => f.target.source) : [];
  const show = (f: Diagnostic) => {
    const el = area.current;
    if (!el || !f.target.source) return;
    el.focus();
    el.setSelectionRange(f.target.source.from, f.target.source.to);
  };
  return (
    <div className="plain-text">
      <textarea
        ref={area}
        id="plain-text"
        aria-label="Book text"
        value={analysis.text}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        onChange={(e) => {
          const change = smallestChange(view.state.doc.toString(), e.target.value);
          view.dispatch({ changes: change, userEvent: "input.plain" });
        }}
      />
      {findings.length > 0 && (
        <ul className="plain-findings" aria-label="Findings">
          {findings.map((f, i) => (
            <li key={`${f.code}-${f.target.source!.from}-${i}`} data-severity={f.severity}>
              <button type="button" className="plain-go" onClick={() => show(f)}>
                <span className="finding-severity">{SEVERITY[f.severity]}:</span> {f.message}
              </button>
              {f.fixes?.map((fix) => (
                <button key={fix.label} type="button" className="plain-fix" onClick={() => writeBook(view, analysis, fix.apply(analysis.book), settings)}>
                  {fix.label}
                </button>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
