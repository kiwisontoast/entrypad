import { bookChanges, diagnose, diagnoseModels, matchAccount, parse, registerPack } from "@entrypad/core";
import type { Book, Diagnostic, EntrypadSettings, Model, ParseResult, TextChange } from "@entrypad/core";
import type { Diagnostic as CmDiagnostic } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";
import { financePack } from "@entrypad/pack-finance";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { managerialPack } from "@entrypad/pack-managerial";
import { fault } from "../faults.js";
import { keep, keepPlaced, share } from "./stable.js";

// Models, projects, loans, leases, bonds, deferred tax and contracts in a file are read and checked like the book, and so are the managerial pack's blocks.
registerPack(financePack);
registerPack(intermediatePack);
registerPack(managerialPack);

export interface Analysis extends ParseResult {
  text: string;
  /** What the parser found, then what the book rules found, in text order. */
  findings: Diagnostic[];
  /**
   * Set when Entrypad itself failed: `reading` when the text couldn't be
   * read at all (the book is then empty), `checking` when the book was read
   * but the checks didn't finish (some findings may be missing).
   */
  failed?: "reading" | "checking";
}

let last: { text: string; settings: EntrypadSettings; analysis: Analysis } | undefined;
/** How many times a text has been read and checked, for the browser tests: once per change to the text. */
let reads = 0;
export const readCount = () => reads;

const inTextOrder = (a: Diagnostic, b: Diagnostic) => (a.target.source?.from ?? Infinity) - (b.target.source?.from ?? Infinity);

/** What an analysis holds when the text couldn't be read: an empty book. */
function emptyResult(settings: EntrypadSettings): ParseResult {
  return {
    book: { chart: [], entries: [], settings: { standard: "us-gaap", currency: "USD", decimals: settings.book.decimals } },
    models: [],
    diagnostics: [],
    shows: [],
    settings: {},
    resolved: settings,
  };
}

/**
 * Reads and checks the text. The page and the linter both ask for the same
 * text in quick succession, so the last result is kept.
 *
 * Never throws. Reading and checking run while the page draws, so an
 * exception from either would blank the whole editor and lose the text in
 * it; instead the analysis is marked `failed`, the page says so, and the
 * error goes to the console.
 */
export function analyse(text: string, settings: EntrypadSettings): Analysis {
  if (last && last.text === text && last.settings === settings) return last.analysis;
  let analysis: Analysis;
  let result: ParseResult | undefined;
  reads++;
  try {
    fault("reading", text);
    result = parse(text, settings);
    fault("checking", text);
    const findings = [...result.diagnostics, ...diagnose(result.book, result.resolved), ...diagnoseModels(result.models, result.book, result.resolved)];
    analysis = { ...result, text, findings: findings.sort(inTextOrder) };
  } catch (error) {
    const failed = result ? "checking" : "reading";
    console.error(`Entrypad failed while ${failed} the book.`, error);
    analysis = result ? { ...result, text, findings: [...result.diagnostics].sort(inTextOrder), failed } : { ...emptyResult(settings), text, findings: [], failed };
  }
  last = { text, settings, analysis };
  return analysis;
}

/**
 * What the visuals are given: the same objects while their content doesn't
 * change, and for the book, the same objects for every part that didn't
 * change (see stable.ts).
 */
export interface VisualInputs {
  book: Book;
  /**
   * The findings without their quick fixes, which only the text editor
   * offers. Kept with the text's own positions, since a visual may pick its
   * findings by where they are (a project's are those inside its block).
   */
  findings: readonly Diagnostic[];
  resolved: EntrypadSettings;
  /**
   * The model blocks (DCF models, projects), each the same object while its
   * block reads the same, with the positions of the text as it now reads. A
   * keystroke elsewhere in the file then doesn't redraw its visual.
   */
  models: readonly Model[];
  /** The accounts the book's `show t-accounts` lines name, if any. */
  tAccounts: string[] | undefined;
  /** The accounts the book's `show trial-balance` lines name, if any. */
  tbAccounts: string[] | undefined;
}

/** Accounts the book's `show` lines for one visual name, as ids; undefined when they name none. */
function namedAccounts({ shows, book, resolved }: ParseResult, visual: string): string[] | undefined {
  const named = shows.filter((s) => s.visual === visual).flatMap((s) => s.options);
  const ids = named.map((n) => matchAccount(n, book.chart, resolved)?.id).filter((id): id is string => id !== undefined);
  return ids.length ? ids : undefined;
}

const visualInputs = new WeakMap<Analysis, VisualInputs>();
let lastInputs: VisualInputs | undefined;

/**
 * The analysis as the visuals take it. Each part is the previous keystroke's
 * object again when its content is the same, so a keystroke that changes
 * nothing they draw redraws nothing.
 */
export function forVisuals(analysis: Analysis): VisualInputs {
  let inputs = visualInputs.get(analysis);
  if (inputs) return inputs;
  const was = lastInputs;
  inputs = {
    book: share(was?.book, analysis.book),
    findings: keepPlaced(
      was?.findings,
      analysis.findings.map(({ fixes: _fixes, ...finding }) => finding),
    ),
    resolved: keep(was?.resolved, analysis.resolved),
    models: keepPlaced(was?.models, analysis.models),
    tAccounts: keep(was?.tAccounts, namedAccounts(analysis, "t-accounts")),
    tbAccounts: keep(was?.tbAccounts, namedAccounts(analysis, "trial-balance")),
  };
  visualInputs.set(analysis, inputs);
  lastInputs = inputs;
  return inputs;
}

/** Writes a changed book back into the editor, rewriting only the entries that changed. */
export function writeBook(view: EditorView, analysis: Analysis, next: Book, settings: EntrypadSettings): void {
  if (view.state.doc.toString() !== analysis.text) return;
  const changes: TextChange[] = bookChanges(analysis.text, analysis.book, next, settings);
  if (changes.length) view.dispatch({ changes, userEvent: "input.entrypad" });
}

/** Writes text changes from a visual (a model block's new inputs, say) into the editor, if the text is still the one they were made for. */
export function writeChanges(view: EditorView, analysis: Analysis, changes: readonly TextChange[]): void {
  if (view.state.doc.toString() !== analysis.text || !changes.length) return;
  view.dispatch({ changes: [...changes], userEvent: "input.entrypad" });
}

/** A finding about a whole entry underlines only its first line, not every posting. */
function range(text: string, from: number, to: number): { from: number; to: number } {
  const nl = text.indexOf("\n", from);
  if (nl !== -1 && nl < to) to = text[nl - 1] === "\r" ? nl - 1 : nl;
  return { from, to: Math.max(to, from) };
}

/** The findings as CodeMirror squiggles, with each fix as a quick action. */
export function lintDiagnostics(analysis: Analysis, settings: EntrypadSettings): CmDiagnostic[] {
  const out: CmDiagnostic[] = [];
  for (const d of analysis.findings) {
    if (!d.target.source) continue;
    out.push({
      ...range(analysis.text, d.target.source.from, d.target.source.to),
      severity: d.severity,
      source: d.code,
      message: d.message,
      ...(d.fixes?.length && {
        actions: d.fixes.map((fix) => ({
          name: fix.label,
          apply: (view: EditorView) => writeBook(view, analysis, fix.apply(analysis.book), settings),
        })),
      }),
    });
  }
  return out;
}
