import { indentLess, indentMore, undo } from "@codemirror/commands";
import { forEachDiagnostic } from "@codemirror/lint";
import type { Diagnostic as CmDiagnostic } from "@codemirror/lint";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { formatDate, keepYears, lineSideChange, OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, EntrypadSettings, Side, TextChange } from "@entrypad/core";
import { useEffect, useRef, useState } from "react";
import { track } from "../metrics.js";
import { newEntryDate } from "./entryDraft.js";
import { textEvents } from "./touchText.js";

/**
 * The key bar: a row of keys on top of the on-screen
 * keyboard while the shorthand has focus on a touch layout. Indentation
 * decides debit or credit, and spaces are the hardest thing to count on a
 * phone, so "Dr" and "Cr" set the side of the cursor's line through core
 * (`lineSideChange`) rather than by typing spaces. The bar also shows the
 * finding under the cursor, with each fix as a button, since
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
 * The changes that insert a date line for a new entry after the entry the
 * cursor is in, or otherwise after the block of lines the cursor is in (a
 * `project`, `loan` or `model` block, say, which a date line would split),
 * dated as `entryForm.newEntryDate` says, and where the cursor goes: after
 * the date, ready for the memo. An entry below whose date has no year would
 * take its year from the new date, so any such entry whose year would
 * change gets it written out (core's `keepYears`).
 */
export function newEntryChanges(doc: Text, head: number, book: Book, settings: EntrypadSettings): { changes: TextChange[]; cursor: number } {
  const entry = book.entries.find((e) => e.id !== OPENING_ENTRY_ID && e.source && e.source.from <= head && head <= e.source.to);
  let at = entry ? entry.source!.to : doc.lineAt(head).to;
  if (!entry) {
    // To the end of the run of lines the cursor is in: a block ends at a blank line.
    let n = doc.lineAt(head).number;
    while (n < doc.lines && doc.line(n + 1).text.trim()) n++;
    at = doc.line(n).to;
  }
  const iso = newEntryDate(book, settings.entryForm.newEntryDate);
  const above = book.entries.filter((e) => e.id !== OPENING_ENTRY_ID && e.date && e.source && e.source.to <= at);
  const date = formatDate(iso, {
    chart: book.chart,
    settings,
    ...(book.period && { period: book.period }),
    ...(above.length && { previousDate: above[above.length - 1]!.date! }),
  });
  const line = doc.lineAt(at);
  const next = line.number < doc.lines ? doc.line(line.number + 1) : undefined;
  const lead = line.text.trim() ? "\n\n" : "\n";
  const trail = next && next.text.trim() ? "\n" : "";
  const change = { from: at, to: at, insert: `${lead}${date} ${trail}` };
  // The years written below come after the new line, so the cursor's place in it holds.
  return { changes: [change, ...keepYears(doc.toString(), [change], settings)], cursor: at + lead.length + date.length + 1 };
}

/** Inserts a new entry's date line (see `newEntryChanges`) and puts the cursor after it. */
function insertEntry(view: EditorView, book: Book, settings: EntrypadSettings): void {
  const { changes, cursor } = newEntryChanges(view.state.doc, view.state.selection.main.head, book, settings);
  view.dispatch({
    changes,
    selection: { anchor: cursor },
    scrollIntoView: true,
    userEvent: "input.keybar",
  });
}

/** A small line drawing for a key, in the text colour. */
function KeyIcon({ d }: { d: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function KeyBar({ view, book, settings }: Props) {
  const [, tick] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  // Shown while the text has the focus, or the bar itself does (a keyboard user who tabs into it). It waits a
  // frame before going, so the focus moving from the text to one of its keys doesn't take the key away mid-move.
  const [shown, setShown] = useState(view.hasFocus);
  const check = useRef(() => {});
  useEffect(() => {
    let frame = 0;
    check.current = () => {
      cancelAnimationFrame(frame);
      if (view.hasFocus) setShown(true);
      else frame = requestAnimationFrame(() => setShown(view.hasFocus || !!bar.current?.contains(document.activeElement)));
    };
    const on = () => {
      tick((n) => n + 1);
      check.current();
    };
    textEvents.addEventListener("change", on);
    return () => {
      cancelAnimationFrame(frame);
      textEvents.removeEventListener("change", on);
    };
  }, [view]);

  const setSide = (side: Side) => {
    const changes = lineSideChange(view.state.doc.toString(), view.state.selection.main.head, side, settings);
    if (changes.length) view.dispatch({ changes, userEvent: "input.keybar" });
  };
  const here = shown && settings.display.showDiagnostics ? findingsAt(view) : [];
  const finding = here[0];

  return (
    <>
      {shown && (
        // Any key counts as a use of the key bar (repeats within two seconds count once); never which key.
        // A group rather than a toolbar: Tab moves through its keys, as through the page's other controls.
        <div
          ref={bar}
          className="key-bar"
          role="group"
          aria-label="Keys"
          onBlur={() => check.current()}
          onClick={(e) => {
            if ((e.target as Element).closest("button")) track("key-bar");
          }}
        >
          {finding && (
            <div className="key-finding" data-severity={finding.severity}>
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
            <button type="button" id="key-indent" className="icon" aria-label="Indent" title="Indent" {...keepFocus} onClick={() => indentMore(view)}>
              <KeyIcon d="M3 5h14M9 10h8M3 15h14M3 8l3 2-3 2" />
            </button>
            <button type="button" id="key-outdent" className="icon" aria-label="Outdent" title="Outdent" {...keepFocus} onClick={() => indentLess(view)}>
              <KeyIcon d="M3 5h14M9 10h8M3 15h14M6 8l-3 2 3 2" />
            </button>
            {/* "New" on the key, "New entry" to a screen reader: the visible word starts the name (WCAG 2.5.3). */}
            <button type="button" id="key-new-entry" aria-label="New entry" title="New entry" {...keepFocus} onClick={() => insertEntry(view, book, settings)}>
              New
            </button>
            <button type="button" id="key-undo" className="icon" aria-label="Undo" title="Undo" {...keepFocus} onClick={() => undo(view)}>
              <KeyIcon d="M7 4 3 8l4 4M3.5 8H12a5 5 0 0 1 0 10H8" />
            </button>
            <button type="button" id="key-done" {...keepFocus} onClick={() => view.contentDOM.blur()}>
              Done
            </button>
          </div>
        </div>
      )}
      {/* The finding under the cursor, said as it changes: the region is on the page before the bar is. */}
      <p className="visually-hidden" id="key-finding-status" role="status">
        {finding?.message ?? ""}
      </p>
    </>
  );
}
