import { indentLess, indentMore, undo } from "@codemirror/commands";
import { forEachDiagnostic } from "@codemirror/lint";
import type { Diagnostic as CmDiagnostic } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";
import { formatDate, lineSideChange, OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, EntrypadSettings, Side } from "@entrypad/core";
import { useEffect, useState } from "react";
import { newEntryDate } from "./entryDraft.js";
import { textEvents } from "./touchText.js";

/**
 * The key bar (decision 101): a row of keys on top of the on-screen
 * keyboard while the shorthand has focus on a touch layout. Indentation
 * decides debit or credit, and spaces are the hardest thing to count on a
 * phone, so "Dr" and "Cr" set the side of the cursor's line through core
 * (`lineSideChange`) rather than by typing spaces. The bar also shows the
 * finding under the cursor, with each fix as a button (decision 104), since
 * a finger can't hover over a squiggle.
 *
 * It sits in the page's own flow at the bottom of the app, which follows
 * the visible area above the keyboard (keyboardInset.ts), so it needs no
 * positioning of its own. Its buttons never take focus from the text, so
 * the keyboard stays up.
 */

interface Props {
  view: EditorView;
  book: Book;
  settings: EntrypadSettings;
}

/** Keeps a press on a key from taking focus away from the text. */
const keepFocus = { onPointerDown: (e: { preventDefault: () => void }) => e.preventDefault(), onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() };

/**
 * The squiggles on the cursor's line, as CodeMirror's linter holds them,
 * those under the cursor itself first: a tap at the end of a line should
 * still show what is wrong with it.
 */
function findingsAt(view: EditorView): CmDiagnostic[] {
  const at = view.state.selection.main.head;
  const line = view.state.doc.lineAt(at);
  const under: CmDiagnostic[] = [];
  const near: CmDiagnostic[] = [];
  forEachDiagnostic(view.state, (d, from, to) => {
    if (from <= at && at <= to) under.push({ ...d, from, to });
    else if (from <= line.to && to >= line.from) near.push({ ...d, from, to });
  });
  return [...under, ...near];
}

/**
 * Inserts a date line for a new entry after the entry the cursor is in (or
 * at the cursor's line otherwise), dated as `entryForm.newEntryDate` says,
 * and puts the cursor after it, ready for the memo.
 */
function insertEntry(view: EditorView, book: Book, settings: EntrypadSettings): void {
  const state = view.state;
  const head = state.selection.main.head;
  const entry = book.entries.find((e) => e.id !== OPENING_ENTRY_ID && e.source && e.source.from <= head && head <= e.source.to);
  const at = entry ? entry.source!.to : state.doc.lineAt(head).to;
  const iso = newEntryDate(book, settings.entryForm.newEntryDate);
  const above = book.entries.filter((e) => e.id !== OPENING_ENTRY_ID && e.date && e.source && e.source.to <= at);
  const date = formatDate(iso, {
    chart: book.chart,
    settings,
    ...(book.period && { period: book.period }),
    ...(above.length && { previousYear: +above[above.length - 1]!.date!.slice(0, 4) }),
  });
  const line = state.doc.lineAt(at);
  const next = line.number < state.doc.lines ? state.doc.line(line.number + 1) : undefined;
  const lead = line.text.trim() ? "\n\n" : "\n";
  const trail = next && next.text.trim() ? "\n" : "";
  const insert = `${lead}${date} ${trail}`;
  view.dispatch({
    changes: { from: at, insert },
    selection: { anchor: at + lead.length + date.length + 1 },
    scrollIntoView: true,
    userEvent: "input.keybar",
  });
}

export function KeyBar({ view, book, settings }: Props) {
  const [, tick] = useState(0);
  useEffect(() => {
    const on = () => tick((n) => n + 1);
    textEvents.addEventListener("change", on);
    return () => textEvents.removeEventListener("change", on);
  }, []);
  if (!view.hasFocus) return null;

  const setSide = (side: Side) => {
    const changes = lineSideChange(view.state.doc.toString(), view.state.selection.main.head, side, settings);
    if (changes.length) view.dispatch({ changes, userEvent: "input.keybar" });
  };
  const here = settings.display.showDiagnostics ? findingsAt(view) : [];
  const finding = here[0];

  return (
    <div className="key-bar" role="toolbar" aria-label="Keys">
      {finding && (
        <div className="key-finding" data-severity={finding.severity} role="status">
          <span className="key-finding-text">{finding.message}</span>
          {finding.actions?.map((a) => (
            <button key={a.name} type="button" className="key-fix" {...keepFocus} onClick={() => a.apply(view, finding.from, finding.to)}>
              {a.name}
            </button>
          ))}
        </div>
      )}
      <div className="key-row">
        <button type="button" id="key-dr" {...keepFocus} onClick={() => setSide("dr")}>
          Dr
        </button>
        <button type="button" id="key-cr" {...keepFocus} onClick={() => setSide("cr")}>
          Cr
        </button>
        <button type="button" id="key-indent" {...keepFocus} onClick={() => indentMore(view)}>
          Indent
        </button>
        <button type="button" id="key-outdent" {...keepFocus} onClick={() => indentLess(view)}>
          Outdent
        </button>
        <button type="button" id="key-new-entry" {...keepFocus} onClick={() => insertEntry(view, book, settings)}>
          New entry
        </button>
        <button type="button" id="key-undo" {...keepFocus} onClick={() => undo(view)}>
          Undo
        </button>
        <button type="button" id="key-done" {...keepFocus} onClick={() => view.contentDOM.blur()}>
          Done
        </button>
      </div>
    </div>
  );
}
