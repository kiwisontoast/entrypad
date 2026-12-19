import { importHledger, importRows } from "@entrypad/core";
import type { Diagnostic, EntrypadSettings, RowField, RowImport, RowMapping } from "@entrypad/core";
import type { EditorView } from "@codemirror/view";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { bookFindings, dataRows, importContext, importedMessage, insertImport } from "./paste.js";
import { track } from "../metrics.js";
import type { Imported, ImportRequest } from "./paste.js";
import "./importDialog.css";

/**
 * The import preview: how the columns were read (with a select per column
 * to change that), the shorthand that will go in, and what is worth
 * checking. Nothing changes until Insert, and Cancel or Escape leaves the
 * text as it was.
 */

const FIELDS: { value: RowField; label: string }[] = [
  { value: "date", label: "Date" },
  { value: "ref", label: "Ref" },
  { value: "account", label: "Account" },
  { value: "memo", label: "Memo" },
  { value: "debit", label: "Debit" },
  { value: "credit", label: "Credit" },
  { value: "amount", label: "Amount" },
  { value: "side", label: "Dr/Cr" },
];
const IGNORE = "ignore";
/** Rows shown in the column table; the preview below shows every entry. */
const SHOWN_ROWS = 6;
/** Notes listed before the rest are counted. */
const SHOWN_NOTES = 8;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const fieldOf = (mapping: RowMapping, column: number): RowField | undefined =>
  (Object.entries(mapping) as [RowField, number][]).find(([, c]) => c === column)?.[0];

/** Assigns a field to a column, taking it from whichever column had it. */
function assign(mapping: RowMapping, column: number, field: RowField | typeof IGNORE): RowMapping {
  const next: RowMapping = {};
  for (const [f, c] of Object.entries(mapping) as [RowField, number][]) if (c !== column && f !== field) next[f] = c;
  if (field !== IGNORE) next[field] = column;
  return next;
}

/** A note to show: what it says, how serious, the line of the preview it is on, and where that is in words. */
interface Note {
  severity: Diagnostic["severity"];
  message: string;
  line?: number;
  where?: string;
}

const RANK = { error: 0, warning: 1, hint: 2 } as const;

const lineOf = (text: string, pos: number) => text.slice(0, pos).split("\n").length - 1;

/** The first line of the entry a preview line belongs to, as a reader would name it ("Jan 4 Buy flour"); a comment names itself. */
function entryAt(lines: string[], line: number): string {
  let i = line;
  while (i > 0 && /^\s/.test(lines[i]!)) i--;
  return lines[i]!.replace(/^#\s*/, "").replace(/\s+/g, " ").trim();
}

export interface ImportDialogProps {
  request: ImportRequest;
  view: EditorView;
  settings: EntrypadSettings;
  /** Called with the status line to show, or nothing when the import was cancelled. */
  onDone: (status?: string) => void;
  /** A touch layout is in use, so the status points to the Undo button rather than a key. */
  touch?: boolean;
}

export function ImportDialog({ request, view, settings, onDone, touch = false }: ImportDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  // The book as it stood when the dialog opened: nothing else can change it while the dialog is up.
  const ctx = useMemo(() => importContext(view.state.doc.toString(), settings), [view, settings]);
  const [mapping, setMapping] = useState<RowMapping | undefined>(undefined);
  const [header, setHeader] = useState<boolean | undefined>(undefined);

  const result: Imported = useMemo(() => {
    if (request.kind === "hledger") {
      const { chart, period } = ctx.options;
      return importHledger(request.text, ctx.settings, { ...(chart && { chart }), ...(period && { period }) });
    }
    return importRows(request.text, ctx.settings, { ...ctx.options, ...(mapping && { mapping }), ...(header !== undefined && { header }) });
  }, [request, ctx, mapping, header]);
  const rows = request.kind === "rows" ? (result as RowImport) : undefined;

  const inBook = useMemo(
    () => bookFindings(view.state.doc, request.from, request.to, result.text, ctx.settings),
    [view, request, result, ctx],
  );

  const lines = result.text.replace(/\n+$/, "").split("\n");

  // Errors first, then warnings, then hints, each in text order; the same note on the same entry once.
  const notes: Note[] = useMemo(() => {
    const out: Note[] = [];
    const seen = new Set<string>();
    const add = (d: Diagnostic, at: Diagnostic | undefined, named: boolean) => {
      const line = at && lineOf(result.text, at.target.source!.from);
      const where = named && line !== undefined ? entryAt(lines, line) : undefined;
      const key = `${d.severity} ${where ?? ""} ${d.message}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ severity: d.severity, message: d.message, ...(line !== undefined && { line }), ...(where && { where }) });
    };
    // Row findings already say which row they are about.
    for (const d of result.diagnostics) add(d, result.textDiagnostics.find((t) => t.code === d.code && t.message === d.message), !rows);
    for (const d of inBook) add(d, d, true);
    return out.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
    // `lines` and `rows` follow `result`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, inBook]);

  // Errors and warnings are marked in the preview; hints are only listed.
  const marks = new Map<number, Note>();
  for (const n of notes) {
    if (n.line === undefined || n.severity === "hint") continue;
    const had = marks.get(n.line);
    if (!had || RANK[n.severity] < RANK[had.severity]) marks.set(n.line, n);
  }

  const firstFocus = rows && (rows.ambiguous.length > 0 || !result.book.entries.length) ? "#import-column-0" : "#import-insert";
  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    el.showModal();
    el.querySelector<HTMLElement>(firstFocus)?.focus();
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = (status?: string) => {
    dialog.current?.close();
    onDone(status);
    // Back to the text, wherever focus was before: a drop leaves it nowhere.
    view.focus();
  };
  const insert = () => {
    insertImport(view, request.from, request.to, result, settings);
    track(request.kind === "rows" ? "import-rows" : "import-journal");
    close(importedMessage(request, result, touch));
  };

  // Tab and Shift+Tab stay inside the dialog.
  const trapFocus = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== "Tab") return;
    const focusable = [...e.currentTarget.querySelectorAll<HTMLElement>("button, select, input, [tabindex='0']")].filter((el) => !el.hasAttribute("disabled"));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const entries = result.book.entries.length;
  const title = request.kind === "hledger" ? "Import an hledger journal" : request.name ? "Import rows from a file" : "Import pasted rows";
  const source = request.name ?? "Rows pasted from a spreadsheet";
  const summary =
    request.kind === "hledger"
      ? `${plural(entries, "entry", "entries")} from ${request.name}.`
      : `${plural(dataRows(rows!), "row")} into ${plural(entries, "entry", "entries")}.`;
  const shownMapping = mapping ?? rows?.mapping ?? {};
  const firstData = rows ? (rows.headerRow === undefined ? 0 : rows.headerRow + 1) : 0;
  const sample = rows ? rows.rows.slice(firstData).filter((r) => r.some((c) => c !== "")) : [];
  const width = rows ? Math.max(rows.columns.length, ...sample.slice(0, SHOWN_ROWS).map((r) => r.length)) : 0;
  const columns = Array.from({ length: width }, (_, c) => c);

  return (
    <dialog
      ref={dialog}
      className="import-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-summary`}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={trapFocus}
    >
      <div className="import-head">
        <h2 id={`${id}-title`}>{title}</h2>
        <p className="import-source">{source}</p>
      </div>

      {rows && (
        <section className="import-columns" aria-labelledby={`${id}-columns`}>
          <div className="import-section-head">
            <h3 id={`${id}-columns`}>Columns</h3>
            <label className="import-header-toggle">
              <input
                type="checkbox"
                id="import-header"
                checked={rows.headerRow !== undefined}
                onChange={(e) => setHeader(e.target.checked)}
              />{" "}
              Header row
            </label>
          </div>
          {rows.ambiguous.length > 0 && (
            <div className="import-ambiguous" role="note">
              <p>Check how the columns were read:</p>
              <ul>
                {rows.ambiguous.map((a, i) => (
                  <li key={i}>{a.message}.</li>
                ))}
              </ul>
            </div>
          )}
          <div className="import-table-wrap">
            <table className="import-table" aria-label="The first rows, and what each column is read as">
              <thead>
                <tr>
                  {columns.map((c) => {
                    const name = rows.columns[c] ?? "";
                    return (
                      <th key={c} scope="col">
                        <select
                          id={`import-column-${c}`}
                          aria-label={`Column ${c + 1}${name ? `, ${name}` : ""}, read as`}
                          value={fieldOf(shownMapping, c) ?? IGNORE}
                          onChange={(e) => setMapping(assign(shownMapping, c, e.target.value as RowField | typeof IGNORE))}
                          className={fieldOf(shownMapping, c) ? "" : "ignored"}
                        >
                          {FIELDS.map((f) => (
                            <option key={f.value} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                          <option value={IGNORE}>Ignore</option>
                        </select>
                        {rows.headerRow !== undefined && <span className="import-column-name">{name || " "}</span>}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {sample.slice(0, SHOWN_ROWS).map((r, i) => (
                  <tr key={i}>
                    {columns.map((c) => (
                      <td key={c} className={fieldOf(shownMapping, c) ? "" : "ignored"}>
                        {r[c] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sample.length > SHOWN_ROWS && (
            <p className="import-more">
              Showing the first {SHOWN_ROWS} of {plural(sample.length, "row")}.
            </p>
          )}
        </section>
      )}

      <section className="import-preview" aria-labelledby={`${id}-preview`}>
        <div className="import-section-head">
          <h3 id={`${id}-preview`}>Shorthand to insert</h3>
          <span id={`${id}-summary`} className="import-summary" aria-live="polite">
            {summary}
          </span>
        </div>
        <pre className="import-shorthand" id="import-shorthand" tabIndex={0} aria-label="Shorthand to insert">
          {result.text ? (
            lines.map((l, i) => {
              const mark = marks.get(i);
              return (
                <span key={i} className={mark ? `line has-${mark.severity}` : "line"} {...(mark && { title: mark.message })}>
                  {l || " "}
                  {"\n"}
                </span>
              );
            })
          ) : (
            <span className="import-empty">Nothing to insert yet. Choose an Account column and the amount columns above.</span>
          )}
        </pre>
      </section>

      {notes.length > 0 && (
        <section className="import-notes" aria-labelledby={`${id}-notes`}>
          <h3 id={`${id}-notes`}>To check ({notes.length})</h3>
          <ul>
            {notes.slice(0, SHOWN_NOTES).map((n, i) => (
              <li key={i} className={`note-${n.severity}`}>
                <span className="import-severity">{n.severity === "error" ? "Error" : n.severity === "warning" ? "Warning" : "Note"}</span>
                <span>
                  {n.where && <span className="import-where">{n.where}: </span>}
                  {n.message}
                </span>
              </li>
            ))}
          </ul>
          {notes.length > SHOWN_NOTES && <p className="import-more">And {plural(notes.length - SHOWN_NOTES, "more")}, underlined after inserting.</p>}
        </section>
      )}

      <div className="import-actions">
        <button type="button" id="import-cancel" onClick={() => close()}>
          Cancel
        </button>
        <button type="button" id="import-insert" className="primary" onClick={insert} disabled={!result.text}>
          Insert
        </button>
      </div>
    </dialog>
  );
}
