import { columnField, diagnose, importHledger, importRows, keepYears, parse } from "@entrypad/core";
import type { Diagnostic, EntrypadSettings, HledgerImport, RowImport, RowImportOptions, TextChange } from "@entrypad/core";
import type { Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { isolateHistory } from "@codemirror/commands";
import { StateEffect, StateField } from "@codemirror/state";
import type { Extension, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { analyse } from "./analyse.js";
import { fileTooLarge, pasteTooLarge, tooLarge } from "../limits.js";
import { track } from "../metrics.js";

/**
 * Bringing rows and journals into the editor: spreadsheet rows pasted from
 * Excel or Google Sheets, and `.csv`, `.tsv`, `.txt`, hledger and ledger
 * files dropped on it or opened. Each is turned into shorthand by core and
 * inserted as one change, so a single undo takes it out again.
 */

/** An import the person confirms in the dialog before it goes in. */
export interface ImportRequest {
  kind: "rows" | "hledger";
  text: string;
  /** The file it came from; absent for a paste. */
  name?: string;
  /** The range the shorthand replaces: the selection of a paste, or an empty range. */
  from: number;
  to: number;
}

export interface ImportHooks {
  /** The editor's own settings, before the book's set lines. */
  settings: () => EntrypadSettings;
  request: (request: ImportRequest) => void;
  status: (message: string) => void;
  /** Opens a `.entrypad` file in place of the current book. */
  open: (name: string, text: string) => void;
  /** Whether a touch layout is in use, where undo is a button rather than a key. */
  touch: () => boolean;
}

/** What the book being edited says about reading the rows: its settings, chart and period. */
export interface ImportContext {
  settings: EntrypadSettings;
  options: RowImportOptions;
}

export function importContext(doc: string, settings: EntrypadSettings): ImportContext {
  const { book, resolved } = analyse(doc, settings);
  return { settings: resolved, options: { chart: book.chart, ...(book.period && { period: book.period }) } };
}

const isBlankRow = (row: string[]) => row.every((c) => c === "");

/** The rows have a header Entrypad knows, as their first row: at least two of its cells name columns. */
function startsWithHeader(r: RowImport): boolean {
  if (r.headerRow === undefined || r.rows.findIndex((row) => !isBlankRow(row)) !== r.headerRow) return false;
  return r.rows[r.headerRow]!.filter((c) => columnField(c) !== undefined).length >= 2;
}

/**
 * Pasted text is taken for spreadsheet rows only when it is unmistakably a
 * copied range: tab-separated, at least two rows, every row with at least
 * two cells, and a first row that is a header naming at least two columns
 * Entrypad knows. Shorthand never looks like that (its lines hold dates and
 * amounts, which a header can't), so an ordinary paste is left alone.
 */
export function pastedRows(text: string, ctx: ImportContext): RowImport | undefined {
  if (!text.includes("\t") || !text.trim().includes("\n")) return undefined;
  const r = importRows(text, ctx.settings, ctx.options);
  if (r.delimiter !== "\t") return undefined;
  const filled = r.rows.filter((row) => !isBlankRow(row));
  if (filled.length < 2 || filled.some((row) => row.length < 2)) return undefined;
  return startsWithHeader(r) ? r : undefined;
}

export type FileKind = "rows" | "hledger" | "book" | "workbook" | "unknown";

/** What a file holds, by its extension; a `.txt` file is rows when it starts with a header, and a book otherwise. */
export function fileKind(name: string, text: string, ctx: ImportContext): FileKind {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  switch (ext) {
    case "csv":
    case "tsv":
      return "rows";
    case "journal":
    case "hledger":
    case "ledger":
      return "hledger";
    case "entrypad":
      return "book";
    case "txt":
      return startsWithHeader(importRows(text, ctx.settings, ctx.options)) ? "rows" : "book";
    case "xlsx":
    case "xls":
    case "xlsm":
    case "ods":
    case "numbers":
      return "workbook";
    default:
      return "unknown";
  }
}

/**
 * Where an import goes for a cursor at `pos`: there, when it is on a blank
 * line or at the start of a paragraph; otherwise after the paragraph, so an
 * entry is never split in two.
 */
export function insertionPoint(doc: Text, pos: number): number {
  const line = doc.lineAt(pos);
  if (!line.text.trim()) return pos;
  if (pos === line.from && (line.number === 1 || !doc.line(line.number - 1).text.trim())) return pos;
  let n = line.number;
  while (n < doc.lines && doc.line(n + 1).text.trim()) n++;
  return doc.line(n).to;
}

const newlinesAtEnd = (text: string) => text.length - text.replace(/\n+$/, "").length;
const newlinesAtStart = (text: string) => text.length - text.replace(/^\n+/, "").length;

/** The text to insert so the shorthand has a blank line on each side, and where the shorthand starts in it. */
export function spaced(doc: Text, from: number, to: number, shorthand: string): { insert: string; offset: number } {
  const body = shorthand.replace(/\n+$/, "");
  const before = doc.sliceString(Math.max(0, from - 2), from);
  const after = doc.sliceString(to, Math.min(doc.length, to + 2));
  const prefix = from === 0 ? "" : "\n".repeat(Math.max(0, 2 - newlinesAtEnd(before)));
  const suffix = to === doc.length ? "\n" : "\n".repeat(Math.max(0, 2 - newlinesAtStart(after)));
  return { insert: prefix + body + suffix, offset: prefix.length };
}

/** A finding from an import, underlined in the editor until its line is edited. */
interface ImportFinding {
  from: number;
  to: number;
  severity: Diagnostic["severity"];
  code: string;
  message: string;
}

const addImportFindings = StateEffect.define<ImportFinding[]>();

const importFindings = StateField.define<ImportFinding[]>({
  create: () => [],
  update(value, tr) {
    let next = value;
    if (tr.docChanged && next.length) {
      next = next
        .filter((f) => !tr.changes.touchesRange(f.from, f.to))
        .map((f) => ({ ...f, from: tr.changes.mapPos(f.from), to: tr.changes.mapPos(f.to) }));
    }
    for (const e of tr.effects) if (e.is(addImportFindings)) next = [...next, ...e.value];
    return next;
  },
});

/** The import's findings that are still in the text, as squiggles. */
export function importLintDiagnostics(view: EditorView): CmDiagnostic[] {
  return view.state.field(importFindings, false)?.map((f) => ({ from: f.from, to: f.to, severity: f.severity, source: `${f.code}, from the import`, message: f.message })) ?? [];
}

export type Imported = RowImport | HledgerImport;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const undoKey = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "Command+Z" : "Ctrl+Z");

/** The rows after the header that hold something. */
export function dataRows(r: RowImport): number {
  return r.rows.slice(r.headerRow === undefined ? 0 : r.headerRow + 1).filter((row) => !isBlankRow(row)).length;
}

/** What the status line says once an import is in: how to undo it is a key on the desktop, the Undo button on touch layouts. */
export function importedMessage(request: Pick<ImportRequest, "kind" | "name">, result: Imported, touch = false): string {
  const entries = plural(result.book.entries.length, "entry", "entries");
  const from = request.name ? ` from ${request.name}` : "";
  const what =
    request.kind === "rows"
      ? `Converted ${plural(dataRows(result as RowImport), "row")}${from} into ${entries}`
      : `Imported ${entries}${from}`;
  const check = result.diagnostics.length ? `, with ${plural(result.diagnostics.length, "note")} to check` : "";
  return `${what}${check}. ${touch ? "Tap Undo to take it out again." : `Press ${undoKey()} to undo.`}`;
}

/**
 * The changes that put an import's shorthand in place of `from` to `to`,
 * with a blank line on each side, and where the shorthand starts in the new
 * text. An entry below whose date has no year would take its year from the
 * last imported entry, so any such entry whose year would change gets it
 * written out (core's `keepYears`).
 */
export function importChanges(doc: Text, from: number, to: number, result: Imported, settings: EntrypadSettings): { changes: TextChange[]; start: number } {
  const { insert, offset } = spaced(doc, from, to, result.text);
  const change = { from, to, insert };
  return { changes: [change, ...keepYears(doc.toString(), [change], settings)], start: from + offset };
}

/** Inserts an import's shorthand as one change that a single undo reverts, and underlines its findings. */
export function insertImport(view: EditorView, from: number, to: number, result: Imported, settings: EntrypadSettings): void {
  const doc = view.state.doc;
  from = Math.min(from, doc.length);
  to = Math.max(from, Math.min(to, doc.length));
  // The years written below the import come after it, so they don't move the shorthand or its findings.
  const { changes, start } = importChanges(doc, from, to, result, settings);
  const findings = result.textDiagnostics.map((d) => ({
    from: start + d.target.source!.from,
    to: start + d.target.source!.to,
    severity: d.severity,
    code: d.code,
    message: d.message,
  }));
  view.dispatch({
    changes,
    selection: { anchor: start + result.text.replace(/\n+$/, "").length },
    scrollIntoView: true,
    userEvent: "input.import",
    annotations: isolateHistory.of("full"),
    effects: addImportFindings.of(findings),
  });
  view.focus();
}

/**
 * The findings the book itself would raise on the inserted entries, such as
 * an unknown account, located in the shorthand rather than the book.
 */
export function bookFindings(doc: Text, from: number, to: number, shorthand: string, settings: EntrypadSettings): Diagnostic[] {
  const { insert, offset } = spaced(doc, from, to, shorthand);
  const start = from + offset;
  const end = start + shorthand.replace(/\n+$/, "").length;
  const text = doc.sliceString(0, from) + insert + doc.sliceString(to);
  const result = parse(text, settings);
  return [...result.diagnostics, ...diagnose(result.book, result.resolved)]
    .filter((d) => d.target.source && d.target.source.from >= start && d.target.source.from < end)
    .map((d) => ({ ...d, target: { ...d.target, source: { from: d.target.source!.from - start, to: Math.min(d.target.source!.to, end) - start } } }))
    .sort((a, b) => a.target.source!.from - b.target.source!.from);
}

/** Reads a file that was dropped or opened, and imports, previews or opens it. A file over the size limit isn't read at all. */
export async function takeFile(file: File, view: EditorView, hooks: ImportHooks, at: number): Promise<void> {
  if (tooLarge(file.size, hooks.settings())) {
    hooks.status(fileTooLarge(file.name, file.size, hooks.settings()));
    return;
  }
  const text = (await file.text()).replace(/^﻿/, "");
  const ctx = importContext(view.state.doc.toString(), hooks.settings());
  const kind = fileKind(file.name, text, ctx);
  if (kind === "book" || kind === "rows" || kind === "hledger") track("file-open");
  if (kind === "book") hooks.open(file.name, text);
  else if (kind === "rows" || kind === "hledger") hooks.request({ kind, text, name: file.name, from: at, to: at });
  else if (kind === "workbook") hooks.status(`Entrypad can't read ${file.name} directly. Save the sheet as a CSV file and drop that, or copy the rows and paste them.`);
  else hooks.status(`Entrypad can't read ${file.name}. It reads .entrypad books, .csv, .tsv and .txt rows, and hledger or ledger journals.`);
}

/** Paste, drop and the import findings, for the editor's extensions. */
export function importInput(hooks: ImportHooks): Extension {
  return [
    importFindings,
    EditorView.domEventHandlers({
      paste(event, view) {
        const mode = hooks.settings().spreadsheet.pasteRows;
        const text = event.clipboardData?.getData("text/plain");
        if (text && tooLarge(text.length, hooks.settings())) {
          event.preventDefault();
          hooks.status(pasteTooLarge(text.length, hooks.settings()));
          return true;
        }
        if (mode === "off" || !text) return false;
        const ctx = importContext(view.state.doc.toString(), hooks.settings());
        const rows = pastedRows(text, ctx);
        if (!rows) return false;
        event.preventDefault();
        const sel = view.state.selection.main;
        const from = sel.empty ? insertionPoint(view.state.doc, sel.head) : sel.from;
        const to = sel.empty ? from : sel.to;
        if (mode === "preview" || rows.ambiguous.length || !rows.book.entries.length) {
          hooks.request({ kind: "rows", text, from, to });
        } else {
          insertImport(view, from, to, rows, hooks.settings());
          track("import-rows");
          hooks.status(importedMessage({ kind: "rows" }, rows, hooks.touch()));
        }
        return true;
      },
      dragover(event) {
        if (event.dataTransfer?.types.includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          return true;
        }
        return false;
      },
      drop(event, view) {
        const file = event.dataTransfer?.files[0];
        if (!file) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
        void takeFile(file, view, hooks, insertionPoint(view.state.doc, pos));
        return true;
      },
    }),
  ];
}
