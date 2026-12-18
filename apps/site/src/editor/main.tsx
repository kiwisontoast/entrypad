import { defaultKeymap, history, historyKeymap, isolateHistory, undo } from "@codemirror/commands";
import { forceLinting, lintGutter, linter, lintKeymap } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import type { Transaction } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, keymap } from "@codemirror/view";
import { exportHledger, monthOfEntry, resolveSettings } from "@entrypad/core";
import type { Book, EntrypadSettings, Model } from "@entrypad/core";
import type { TapTarget } from "@entrypad/react";
import { CashFlow, EntryCards, Equation, HighlightProvider, Schedule, SettingsPanel, StatementFlow, TAccount, theme, TrialBalance } from "@entrypad/react";
import type { PackVisual } from "@entrypad/react";
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import bikes from "../../../../examples/spoke-and-chain-bikes.entrypad?raw";
import bakery from "../../../../examples/sunrise-bakery.entrypad?raw";
import bakeryYear from "../../../../examples/sunrise-bakery-2026.entrypad?raw";
import advisory from "../../../../examples/northfield-advisory.entrypad?raw";
import copperline from "../../../../examples/copperline-fabrication-2027.entrypad?raw";
import { Boundary } from "../boundary.js";
import { fault } from "../faults.js";
import "../typography.js";
import { analyse, forVisuals, lintDiagnostics, writeBook, writeChanges } from "./analyse.js";
import { ExportMenu, slug } from "./exportMenu.js";
import { useLagging } from "./offscreen.js";
import { ImportDialog } from "./importDialog.js";
import { PACK_VISUALS, PackSection, packRenders, packSections } from "./packSections.js";
import { importInput, importLintDiagnostics, takeFile } from "./paste.js";
import type { ImportHooks, ImportRequest } from "./paste.js";
import { bookUrl, decodeBook, shareableText } from "../share.js";
import { linkTooLarge, tooLarge } from "../limits.js";
import type { Analysis } from "./analyse.js";
import { shorthandLanguage } from "./language.js";
import { RIDGELINE, SECOND_OVEN } from "../samples.js";
import { isExampleId, startMetrics, track } from "../metrics.js";
import type { ExampleId, VisualName } from "../metrics.js";
import { ActionBar } from "./actionBar.js";
import { EntriesList } from "./entriesList.js";
import { EntryForm } from "./entryForm.js";
import type { FormRequest } from "./entryForm.js";
import { Problems } from "./problems.js";
import { STATUS_SECONDS, Toast } from "./toast.js";
import type { ToastMessage } from "./toast.js";
import { useKeyboardInset } from "./keyboardInset.js";
import { shownTab, TouchBar, useMoreMenu, useTouchLayout } from "./layout.js";
import type { Tab } from "./layout.js";
import { KeyBar } from "./keyBar.js";
import { PlainText } from "./plainText.js";
import { layoutText, layoutTextExtensions, textWatcher } from "./touchText.js";
import "./editor.css";
import "./touch.css";

startMetrics();

/**
 * The editor: shorthand on the left, the visuals on the right. The text is
 * the only state. Typing re-reads it; a drag in a visual, or a quick fix,
 * rewrites just the entries it changed.
 */

// Each example has an event name of its own in metrics.ts; `satisfies` keeps the two lists the same.
const EXAMPLES: Record<string, { label: string; text: string }> = {
  bakery: { label: "Sunrise Bakery (January)", text: bakery },
  "bakery-2026": { label: "Sunrise Bakery (2026)", text: bakeryYear },
  bikes: { label: "Spoke & Chain Bikes (March)", text: bikes },
  advisory: { label: "Northfield Advisory (April)", text: advisory },
  "copperline-2027": { label: "Copperline Fabrication (2027)", text: copperline },
  "second-oven": { label: "Second oven (NPV)", text: SECOND_OVEN },
  ridgeline: { label: "Ridgeline Snowshoes (CVP)", text: RIDGELINE },
  blank: { label: "Blank book", text: 'book "My company" period 2026-01-01..2026-01-31\n\n' },
} satisfies Record<ExampleId, { label: string; text: string }>;

const params = new URLSearchParams(location.search);
const STORAGE_KEY = "entrypad.editor.settings";
// A share link carries the book in the hash; otherwise start from an example.
const shared = decodeBook(location.hash);
const reader = loadSettings();
/** Why the link's book wasn't opened, when it is over the size limit; the editor then starts as if there were no link. */
const sharedRefusal = shared.kind === "book" && tooLarge(shared.text.length, reader) ? linkTooLarge(shared.text.length, reader) : undefined;
if (shared.kind === "book" && !sharedRefusal) EXAMPLES.shared = { label: "Shared book", text: shared.text };
// A link that can't be read opens an example instead, with a message. The
// hash goes, so that a reload opens the editor as usual.
if (shared.kind === "broken") window.history.replaceState(window.history.state, "", location.pathname + location.search);
const firstExample = EXAMPLES.shared ? "shared" : (params.get("example") ?? "bakery");

/**
 * The copy of the text kept in the browser tab (`editor.keepTextInTab`), so
 * a reload or a failure in the page doesn't lose it. It is restored only at
 * the address it was kept for: a different share link opens that link.
 * While a link's book is over the size limit, the text open is the editor's
 * own, so it is kept for the address without the link; once the limit
 * allows, a reload opens the link instead.
 */
const TEXT_KEY = "entrypad.editor.text";
const kept = { address: location.pathname + location.search + (sharedRefusal ? "" : location.hash), text: "", example: "", on: false, timer: 0 };

function readKept(): { text: string; example: string } | undefined {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(TEXT_KEY) ?? "null");
    if (saved && typeof saved === "object") {
      const { address: at, text, example } = saved as Record<string, unknown>;
      if (at === kept.address && typeof text === "string" && typeof example === "string") return { text, example };
    }
  } catch {
    // Unreadable or unavailable storage: start as if nothing was kept.
  }
  return undefined;
}

function writeKept(): void {
  clearTimeout(kept.timer);
  try {
    if (kept.on) sessionStorage.setItem(TEXT_KEY, JSON.stringify({ address: kept.address, example: kept.example, text: kept.text }));
    else sessionStorage.removeItem(TEXT_KEY);
  } catch {
    // Storage can be full or blocked; the text then lasts as long as the page.
  }
}

/** Keeps the text a moment after typing stops, rather than on every keystroke. */
function keepSoon(): void {
  clearTimeout(kept.timer);
  kept.timer = window.setTimeout(writeKept, 300);
}
addEventListener("pagehide", writeKept);

function loadSettings(): EntrypadSettings {
  try {
    return resolveSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")).settings;
  } catch {
    return resolveSettings().settings;
  }
}

function storeSettings(settings: EntrypadSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be unavailable (private windows, blocked site data); settings then last for this visit.
  }
}

/** Settings the editor doesn't use yet; they stay editable and are marked. */
const notHere = (_key: string) => false;

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * What the header says once a journal is saved. The journal is written as
 * exportHledger writes it, errors and all, as Save file saves a book with
 * errors; the message says when hledger may not read it as Entrypad does
 * (it refuses an unbalanced entry, say). The count is the status line's.
 */
function journalSaved(entries: number, errors: number): string {
  if (errors > 0) return `Journal saved, but the book has ${errors} ${errors === 1 ? "error" : "errors"}, so hledger may reject it or read it differently.`;
  return entries > 0 ? "Journal saved" : "Journal saved. The book has no entries yet.";
}

/** The visual an embed link shows, from the book's first show line it can draw. */
const EMBEDDABLE = ["t-accounts", "equation", "entry-cards", "trial-balance", "statement-flow", "cash-flow", "schedule", ...Object.keys(PACK_VISUALS)];

/**
 * A view that a visual's own controls can change, such as the cash flow
 * method or the schedule's rows, kept here so an export shows what is on
 * screen. Like the visual, it goes back to `base` whenever `base` changes.
 */
function useShownView<T>(base: T): [T, (shown: T) => void] {
  const [view, setView] = useState({ base, shown: base });
  if (view.base !== base) setView({ base, shown: base });
  return [view.base === base ? view.shown : base, (shown: T) => setView({ base, shown })];
}

/** Long lines wrap on a narrow screen, so the text never scrolls sideways (WCAG 1.4.10); on a wide one they stay whole. */
const NARROW = "(max-width: 860px)";
const wrapping = new Compartment();
const wrapFor = (narrow: boolean) => (narrow ? EditorView.lineWrapping : []);

/**
 * Whether a change came from the reader working in the text (typing,
 * deleting, moving the cursor, undo), as opposed to a drag in a visual or a
 * new example. Only these move the entry cards to the cursor's month.
 */
const byReader = (tr: Transaction) =>
  (tr.isUserEvent("input") && !tr.isUserEvent("input.entrypad")) ||
  tr.isUserEvent("delete") ||
  tr.isUserEvent("select") ||
  tr.isUserEvent("move") ||
  tr.isUserEvent("undo") ||
  tr.isUserEvent("redo");

/** The month (`YYYY-MM`) of the entry the cursor is in, if it is in one. */
function cursorMonth(state: EditorState, settings: EntrypadSettings): string | undefined {
  // The page reads the same text straight after, so this parse is reused (see analyse).
  const { book } = analyse(state.doc.toString(), settings);
  const pos = state.selection.main.head;
  const entry = book.entries.find((e) => e.source && e.source.from <= pos && pos <= e.source.to);
  return entry && monthOfEntry(book.entries, entry.id);
}

/** Numbers each new set of inputs for the visuals, so the newer of two can be told apart (see useLagging). */
let inputsVersion = 0;

const editorTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "13.5px", backgroundColor: theme.surface },
  ".cm-scroller": { fontFamily: theme.monoFont, lineHeight: "1.55" },
  ".cm-gutters": { backgroundColor: theme.canvas, borderRight: `1px solid ${theme.border}`, color: theme.muted },
  ".cm-activeLine": { backgroundColor: "#f3f6fa" },
  ".cm-activeLineGutter": { backgroundColor: "#e9eef5" },
});

declare global {
  interface Window {
    __editor: {
      text: () => string;
      setText: (text: string) => void;
      book: () => Book;
      analysis: () => Analysis;
      /** Puts the cursor (or a selection) in the text, as a reader would. */
      select: (from: number, to?: number) => void;
      /** How many times each pack visual (`dcf`, `npv`, `loan`) has drawn, to tell whether a keystroke redrew it. */
      renders: () => Record<string, number>;
    };
  }
}

/** A failure while drawing one visual shows this in its place; the rest of the page keeps working. */
function Guarded({ part, text, resetKeys, children }: { part: string; text: string; resetKeys: readonly unknown[]; children: ReactNode }) {
  return (
    <Boundary
      resetKeys={resetKeys}
      fallback={
        <p className="visual-failed" role="alert">
          This visual couldn&apos;t be drawn because of a bug in Entrypad. The rest of the page still works, and the details are in your
          browser&apos;s console.
        </p>
      }
    >
      <Fault part={part} text={text} />
      {children}
    </Boundary>
  );
}

function Fault({ part, text }: { part: string; text: string }) {
  fault(part, text);
  return null;
}

/** Clears the saved settings, in case one of them is what made the editor fail, and starts again. */
function resetAndReload(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage unavailable: there are no saved settings to clear.
  }
  location.reload();
}

/** What the page shows if the editor itself fails: the text, to copy, and a way back. */
function Crashed() {
  useEffect(writeKept, []);
  return (
    <main className="crashed" role="alert">
      <h1>The editor stopped because of a bug in Entrypad</h1>
      <p>
        Your text is below, so you can copy it.{" "}
        {kept.on ? "Reloading the editor opens it again." : "Copy it before reloading the editor."} The details are in your browser&apos;s console.
      </p>
      <textarea readOnly value={kept.text} aria-label="Book text" spellCheck={false} />
      <p>
        <button type="button" onClick={() => location.reload()}>
          Reload the editor
        </button>{" "}
        <button type="button" onClick={resetAndReload}>
          Reset settings and reload
        </button>{" "}
        <a href="https://github.com/kiwisontoast/entrypad/issues">Report a problem</a>
      </p>
    </main>
  );
}

function App() {
  const [settings, setSettings] = useState<EntrypadSettings>(loadSettings);
  // A broken link opens the example it names, not a kept text, as its message says.
  const [restored] = useState(() => (settings.editor.keepTextInTab && shared.kind !== "broken" ? readKept() : undefined));
  // CodeMirror keeps lines joined by "\n" whatever the source used, and the
  // text kept here must match it exactly, or drags can't find their entries.
  // It also starts the copy kept in the tab; later changes reach that copy through the update listener.
  const [text, setText] = useState(() => (kept.text = (restored?.text ?? EXAMPLES[firstExample]?.text ?? EXAMPLES.bakery!.text).replace(/\r\n?/g, "\n")));
  const [example, setExample] = useState(() =>
    restored && (restored.example === "file" || EXAMPLES[restored.example]) ? restored.example : EXAMPLES[firstExample] ? firstExample : "bakery",
  );
  // After a link that can't be read: which book is open instead.
  const [linkNote, setLinkNote] = useState<"example" | "kept" | undefined>(shared.kind === "broken" ? "example" : undefined);
  kept.example = example;
  kept.on = settings.editor.keepTextInTab;
  // The text as it was last loaded. Once it has been edited, another example replaces it only when confirmed.
  // Text kept in the tab counts as edited unless it is still the example it was kept with (an opened file always does).
  const loadedText = useRef<string | undefined>(restored ? EXAMPLES[restored.example]?.text.replace(/\r\n?/g, "\n") : text);
  const [pendingExample, setPendingExample] = useState<string | undefined>(undefined);
  const exampleSelect = useRef<HTMLSelectElement>(null);
  const [at, setAt] = useState<number | undefined>(undefined);
  // The month the entry cards show; undefined starts them on the first month.
  const [cardsMonth, setCardsMonth] = useState<string | undefined>(undefined);
  // A first guess at the visuals column, from the layout in editor.css (62% beside the text, full width when
  // stacked), so the first draw is already the right size and nothing jumps when it is measured.
  const [width, setWidth] = useState(() => Math.max(320, Math.floor(window.innerWidth >= 860 ? window.innerWidth * 0.62 : window.innerWidth)));
  const editorEl = useRef<HTMLDivElement>(null);
  const visualsEl = useRef<HTMLDivElement>(null);
  const equationEl = useRef<HTMLElement>(null);
  const tAccountsEl = useRef<HTMLElement>(null);
  const cardsEl = useRef<HTMLElement>(null);
  const trialBalanceEl = useRef<HTMLElement>(null);
  const statementFlowEl = useRef<HTMLElement>(null);
  const cashFlowEl = useRef<HTMLElement>(null);
  const scheduleEl = useRef<HTMLElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [shareStatus, setShareStatus] = useState(sharedRefusal ?? "");
  // Says a status: in the share status, and on phones and tablets in the note at the bottom too (set below, once the layout is known).
  const sayRef = useRef<(message: string) => void>(setShareStatus);
  const [importRequest, setImportRequest] = useState<ImportRequest | undefined>(undefined);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // Read by the paste and drop handlers, which are created with the editor.
  const importHooks = useRef<ImportHooks>({
    settings: () => settingsRef.current,
    request: setImportRequest,
    status: (message) => sayRef.current(message),
    open: (name, text) => {
      replaceText(text);
      loadedText.current = text.replace(/\r\n?/g, "\n");
      setExample("file");
      sayRef.current(`Opened ${name}.`);
    },
  }).current;

  const analysis = analyse(text, settings);
  const { book, findings } = analysis;
  fault("page", text);
  // The visuals draw from these, which stay the same objects while what they draw is unchanged.
  const visual = forVisuals(analysis);

  // Phones and tablets get the touch layouts (layout.tsx, touch.css); the desktop is unchanged.
  const touch = useTouchLayout(settings.touch.layout);
  const touchRef = useRef(touch);
  touchRef.current = touch;
  // The first touch layout a visit opens, counted once a page load; a phone on its side counts as a phone.
  const touchCounted = useRef(false);
  useEffect(() => {
    if (!touch || touchCounted.current) return;
    touchCounted.current = true;
    track(`touch-layout:${touch === "tablet" ? "tablet" : "phone"}`);
  }, [touch]);
  // "new-entry" starts on the entries with a new entry's form open, on a phone only; a tablet starts on the entries.
  const startTab = settings.touch.startTab;
  const startForm = startTab === "new-entry";
  const [tab, setTab] = useState<Tab>(startTab === "new-entry" ? "entries" : startTab);
  const keyboard = useKeyboardInset();
  const more = useMoreMenu(touch !== undefined);
  // The entry form (entryForm.tsx) and the note it leaves after a save.
  const [form, setForm] = useState<(FormRequest & { n: number }) | undefined>(() => (startForm && touch === "phone" ? { n: Date.now() } : undefined));
  const [toast, setToast] = useState<ToastMessage | undefined>(undefined);
  // The share status is in the More sheet on phones and tablets, where it can't be seen or announced
  // while the sheet is closed, so then the note at the bottom says it as well (WCAG 4.1.3).
  sayRef.current = (message: string) => {
    setShareStatus(message);
    if (touch !== undefined && !more.open) setToast({ id: Date.now(), text: message, seconds: Math.max(settings.entryForm.toastSeconds, STATUS_SECONDS) });
  };
  const say = useCallback((message: string) => sayRef.current(message), []);
  // A shared link refused on opening is said that way too.
  useEffect(() => {
    if (sharedRefusal) sayRef.current(sharedRefusal);
  }, []);
  const [problems, setProblems] = useState(false);
  // A posting or card line tapped in a visual, with its action bar (actionBar.tsx).
  const [tapped, setTapped] = useState<TapTarget | undefined>(undefined);
  const tapRef = useRef<(target: TapTarget) => void>(() => {});
  const onTap = useCallback((target: TapTarget) => tapRef.current(target), []);
  // The entries list follows the month of the entry last saved.
  const [savedMonth, setSavedMonth] = useState<string | undefined>(undefined);
  const openForm = (request: FormRequest = {}) => {
    more.setOpen(false);
    if (request.entryId === undefined) track("entry-form:new");
    setForm({ ...request, n: Date.now() });
  };

  useEffect(() => {
    const view = new EditorView({
      parent: editorEl.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          layoutText.of(layoutTextExtensions(touchRef.current !== undefined, settingsRef.current)),
          history(),
          drawSelection(),
          highlightActiveLine(),
          keymap.of([...defaultKeymap, ...historyKeymap, ...lintKeymap]),
          shorthandLanguage,
          linter(
            (v) => {
              const s = settingsRef.current;
              return s.display.showDiagnostics ? [...lintDiagnostics(analyse(v.state.doc.toString(), s), s), ...importLintDiagnostics(v)] : [];
            },
            { delay: 150 },
          ),
          lintGutter(),
          importInput(importHooks),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              // Kept before the page draws the new text, in case drawing it fails.
              kept.text = update.state.doc.toString();
              keepSoon();
              setText(kept.text);
            }
            // Typing in, or moving to, an entry of another month brings the cards to that month.
            if ((update.docChanged || update.selectionSet) && update.transactions.some(byReader)) {
              const month = cursorMonth(update.state, settingsRef.current);
              if (month) setCardsMonth(month);
            }
          }),
          EditorView.contentAttributes.of({ "aria-label": "Book text", spellcheck: "false" }),
          textWatcher,
          editorTheme,
          wrapping.of(wrapFor(matchMedia(NARROW).matches)),
        ],
      }),
    });
    viewRef.current = view;
    const narrow = matchMedia(NARROW);
    const rewrap = () => view.dispatch({ effects: wrapping.reconfigure(wrapFor(narrow.matches)) });
    narrow.addEventListener("change", rewrap);
    window.__editor = {
      text: () => view.state.doc.toString(),
      setText: (t) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t } }),
      book: () => analyse(view.state.doc.toString(), settingsRef.current).book,
      analysis: () => analyse(view.state.doc.toString(), settingsRef.current),
      select: (from, to = from) => {
        view.focus();
        view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true, userEvent: "select" });
      },
      renders: packRenders,
    };
    return () => {
      narrow.removeEventListener("change", rewrap);
      view.destroy();
    };
    // The editor is created once; later text comes from the editor itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (viewRef.current) forceLinting(viewRef.current);
  }, [settings]);

  // Entry ids are positional, so the action bar closes on any change to the text.
  useEffect(() => setTapped(undefined), [text, touch]);
  // The note's Undo undoes the save it reports, so it goes as soon as anything else changes the text.
  useEffect(() => setToast((t) => (t?.after !== undefined && t.after !== text ? undefined : t)), [text]);

  // When the text's pane shrinks (the on-screen keyboard or the key bar coming up), keep the cursor in view.
  useEffect(() => {
    const el = editorEl.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const view = viewRef.current;
      if (view?.hasFocus) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "nearest", yMargin: 16 }) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: layoutText.reconfigure(layoutTextExtensions(touch !== undefined, settings)) });
  }, [touch, settings]);

  // The text stays mounted while its tab is hidden; it measures itself again when shown.
  const shown = touch ? shownTab(touch, tab) : undefined;
  useEffect(() => {
    if (shown === "text") viewRef.current?.requestMeasure();
  }, [shown]);

  // Alt+N opens a new entry anywhere; Alt+E opens the entry under the cursor in the text.
  const shortcuts = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcuts.current = (e: KeyboardEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || form || importRequest || problems) return;
    const view = viewRef.current;
    // The key, not just its place: on a Mac, Option+N and Option+E are dead keys that start an accent.
    const key = e.key.toLowerCase();
    if (e.code === "KeyN" && key === "n") {
      e.preventDefault();
      openForm();
    } else if (e.code === "KeyE" && key === "e" && view?.hasFocus) {
      const at = view.state.selection.main.head;
      const entry = book.entries.find((x) => x.source && (x.lines.some((l) => l.source && l.source.line.from <= at && at <= l.source.line.to) || (x.source.from <= at && at <= x.source.to)));
      if (!entry) return;
      e.preventDefault();
      openForm({ entryId: entry.id });
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => shortcuts.current(e);
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  useEffect(() => {
    const el = visualsEl.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(320, Math.floor(el.clientWidth))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Settings are saved only once the page has drawn with them, so a setting
  // that made the page fail can't fail every later visit too.
  const firstSettings = useRef(settings);
  useEffect(() => {
    if (settings === firstSettings.current) return;
    storeSettings(settings);
    writeKept();
  }, [settings]);

  // Another share link opened in this tab changes only the hash, which
  // doesn't load the page again, so its book is opened here. Replacing the
  // text is one step in the editor's history: undo brings back the text that
  // was there.
  useEffect(() => {
    const onHashChange = () => {
      const view = viewRef.current;
      const next = decodeBook(location.hash);
      if (!view || next.kind === "none") return;
      if (next.kind === "broken") {
        window.history.replaceState(window.history.state, "", location.pathname + location.search);
        // The text stays, and is kept for the address as it now is, so a reload still opens it.
        kept.address = location.pathname + location.search;
        writeKept();
        setLinkNote("kept");
        return;
      }
      const limits = settingsRef.current;
      if (tooLarge(next.text.length, limits)) {
        // The text stays, and is kept for the address without the link, where a reload looks for it while the link is over the limit.
        kept.address = location.pathname + location.search;
        writeKept();
        sayRef.current(linkTooLarge(next.text.length, limits));
        return;
      }
      EXAMPLES.shared = { label: "Shared book", text: next.text };
      kept.address = location.pathname + location.search + location.hash;
      kept.example = "shared";
      setExample("shared");
      setLinkNote(undefined);
      setAt(undefined);
      setCardsMonth(undefined);
      const had = view.state.doc.toString();
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next.text }, annotations: isolateHistory.of("full") });
      loadedText.current = view.state.doc.toString();
      if (view.state.doc.toString() !== had) sayRef.current("Opened the shared book. Undo brings back the text you had before.");
    };
    addEventListener("hashchange", onHashChange);
    return () => removeEventListener("hashchange", onHashChange);
  }, []);

  const updateSettings = (next: EntrypadSettings) => {
    track("settings-change");
    setSettings(next);
    kept.on = next.editor.keepTextInTab;
  };

  const loadExample = (key: string) => {
    const view = viewRef.current;
    const next = EXAMPLES[key];
    if (!view || !next) return;
    if (isExampleId(key)) track(`example:${key}`);
    setExample(key);
    kept.example = key;
    setLinkNote(undefined);
    setAt(undefined);
    setCardsMonth(undefined);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next.text } });
    loadedText.current = view.state.doc.toString();
  };

  /**
   * A choice on the Example list. An unedited book switches straight away;
   * an edited one waits for Replace, so an arrow key on the closed list
   * (which changes its value at once) can't throw away the reader's work.
   */
  const chooseExample = (key: string) => {
    const view = viewRef.current;
    if (key === example) setPendingExample(undefined);
    else if (view && view.state.doc.toString() !== loadedText.current) setPendingExample(key);
    else loadExample(key);
  };
  // Typing on instead of answering keeps the book.
  useEffect(() => setPendingExample(undefined), [text]);
  const settleExample = (replace: boolean) => {
    if (replace && pendingExample !== undefined) loadExample(pendingExample);
    setPendingExample(undefined);
    exampleSelect.current?.focus();
  };

  const replaceText = (next: string) => {
    const view = viewRef.current;
    if (!view) return;
    setAt(undefined);
    setCardsMonth(undefined);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });
  };

  /** The book as it should travel: with set lines for the reader's own file settings. */
  const outgoing = () => shareableText(text, analysis, settings);
  const fileBase = slug(book.name ?? "book");

  const copy = async (link: string, what: string) => {
    try {
      await navigator.clipboard.writeText(link);
      const limit = settings.sharing.linkWarningLength;
      say(
        link.length > limit
          ? `${what} copied. It is ${link.length.toLocaleString("en-US")} characters long, and some apps cut links over ${limit.toLocaleString("en-US")}; saving a file may be safer.`
          : `${what} copied.`,
      );
    } catch {
      say("This browser didn't allow copying. Try again, or save a file instead.");
    }
  };
  const shareLink = () => bookUrl("/editor/", outgoing());
  const packs = packSections(analysis);
  // A file with no entries and no opening balances (only a pack's blocks, such as a project) shows its
  // pack visuals alone, so they come first; the book's visuals return with its first entry or opening
  // balance. A file with neither keeps the book's, so the pane is never empty.
  const bookVisuals = book.entries.length > 0 || packs.length === 0;
  const embedVisual = analysis.shows.find((s) => EMBEDDABLE.includes(s.visual))?.visual ?? (bookVisuals ? "t-accounts" : packs[0]!);
  // The embed reads the method from the book's show lines, else draws the indirect method, so the link
  // names the method on screen when that differs: the reader's setting, or the statement's own switch.
  const embedMethod = () => (embedVisual === "cash-flow" && shownCashFlowMethod !== (namedCashFlowMethod ?? "indirect") ? `&method=${shownCashFlowMethod}` : "");
  const embedLink = () => bookUrl("/embed/", outgoing(), `?visual=${embedVisual}${embedMethod()}`);

  /** A book opens in place of this one; rows and journals are previewed, then added at the end. */
  const openFile = (file: File | undefined) => {
    const view = viewRef.current;
    if (file && view) void takeFile(file, view, importHooks, view.state.doc.length);
  };

  /**
   * A drag in any visual: write the changed entries back into the text. The
   * same function on every render, so the visuals see no new props.
   */
  const onBookChange = useCallback((base: Book, next: Book) => {
    const view = viewRef.current;
    if (!view) return;
    const current = analyse(view.state.doc.toString(), settingsRef.current);
    // A visual still drawing an older book (one out of sight while the text
    // changed) must not write it back over the newer text.
    if (base !== forVisuals(current).book) return;
    writeBook(view, current, next, settingsRef.current);
  }, []);
  /** A drag (or a move from the keyboard) in one of the core visuals, counted by the visual's name. */
  const dragIn = (name: VisualName, base: Book) => (next: Book) => {
    track(`drag:${name}`);
    onBookChange(base, next);
  };

  /**
   * A drag in a pack visual's model (a project's cash flows, say): write just
   * the values it changed, at their places in the text as it now reads. The
   * visual draws the model `forVisuals` kept; the text's own reading of the
   * same block is the one written from.
   */
  const onModelChange = (visual: PackVisual, model: Model, next: unknown) => {
    const view = viewRef.current;
    if (!view || !visual.modelChanges) return;
    const current = analyse(view.state.doc.toString(), settingsRef.current);
    const at = forVisuals(current).models.indexOf(model);
    // A visual still drawing a block the text no longer has must not write it back.
    if (at < 0) return;
    writeChanges(view, current, visual.modelChanges(current.text, current.models[at]!, next));
  };

  // `show t-accounts: ...` lines pick the T-accounts; otherwise every account in use.
  const tAccounts = visual.tAccounts;
  // `show trial-balance: ...` lines pick its rows the same way; otherwise every account with a balance.
  const tbAccounts = visual.tbAccounts;

  // `show cash-flow: direct` (or indirect) picks the method; otherwise the setting does.
  const namedCashFlowMethod = useMemo(() => {
    const named = analysis.shows.filter((s) => s.visual === "cash-flow").flatMap((s) => s.options.map((o) => o.toLowerCase()));
    return named.includes("direct") ? "direct" : named.includes("indirect") ? "indirect" : undefined;
  }, [analysis]);
  const cashFlowMethod = namedCashFlowMethod ?? settings.display.cashFlowMethod;
  // What the cash flow's switch and the schedule's menu and switch show, for the exports.
  const [shownCashFlowMethod, showCashFlowMethod] = useShownView(cashFlowMethod);
  const [shownGrain, showGrain] = useShownView(settings.display.scheduleGrain);
  const [shownAsset, showAsset] = useState<string | undefined>(undefined);
  const assetProp = shownAsset !== undefined && { asset: shownAsset };

  const count = book.entries.length;
  // A GIF is "of the month" only when every dated entry falls in one month.
  const oneMonth = new Set(book.entries.flatMap((e) => (e.date ? [e.date.slice(0, 7)] : []))).size <= 1;
  const shownAt = at === undefined || at >= count ? undefined : at;
  const step = (by: number) => {
    const next = Math.max(0, Math.min(count, (shownAt ?? count) + by));
    setAt(next);
    // The cards follow the step-through to the month of the latest entry shown.
    const latest = book.entries[next - 1];
    if (latest) setCardsMonth(monthOfEntry(book.entries, latest.id));
  };
  const display = settings.display;
  // One function for the life of the page, so a redraw of the editor doesn't hand every visual a new prop (see useLagging).
  // A click on a card line on the desktop always shows the bar; touch.tapAction is for touch layouts.
  tapRef.current = (target: TapTarget) =>
    touch && settings.touch.tapAction === "edit" ? openForm({ entryId: target.entry, ...(target.line !== undefined && { line: target.line }) }) : setTapped(target);
  const interaction = {
    staticPartsAsComponents: display.staticPartsAsComponents,
    singlePointerDrags: display.singlePointerDrags,
    touchScroll: display.touchScroll,
    // Touch layouts: finger drags can be turned off, handles get touch-sized areas, and a tap offers the drags' changes.
    fingerDrags: settings.touch.dragging,
    ...(touch && {
      targetSize: settings.touch.handleSize,
      onSelect: onTap,
    }),
  };
  // Everything the visuals draw from. Each section draws the latest of these
  // while it is in view; out of view it catches up in the background.
  const inputs = useMemo(
    () => ({
      version: ++inputsVersion,
      book: visual.book,
      findings: visual.findings,
      resolved: visual.resolved,
      tAccounts,
      tbAccounts,
      at: shownAt,
      month: cardsMonth,
      width,
      display,
      cashFlowMethod: shownCashFlowMethod,
      grain: shownGrain,
      asset: shownAsset,
    }),
    [visual.book, visual.findings, visual.resolved, tAccounts, tbAccounts, shownAt, cardsMonth, width, display, shownCashFlowMethod, shownGrain, shownAsset],
  );
  const { inputs: eq } = useLagging(equationEl, inputs);
  const { inputs: ta, animate: taAnimate } = useLagging(tAccountsEl, inputs);
  const { inputs: ec, animate: ecAnimate } = useLagging(cardsEl, inputs);
  const { inputs: tb } = useLagging(trialBalanceEl, inputs);
  const { inputs: sf, animate: sfAnimate } = useLagging(statementFlowEl, inputs);
  const { inputs: cf, animate: cfAnimate } = useLagging(cashFlowEl, inputs);
  const { inputs: sc, animate: scAnimate } = useLagging(scheduleEl, inputs);

  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  // A visual that failed to draw tries again when anything it draws from changes.
  const redraw = [analysis, shownAt, width, settings];

  // The plain text fallback replaces CodeMirror in the Text tab when chosen.
  const plain = touch !== undefined && settings.touch.textEditor === "plain";
  const statusText = errors || warnings ? `${errors} ${errors === 1 ? "error" : "errors"}, ${warnings} ${warnings === 1 ? "warning" : "warnings"}` : "No problems";

  return (
    <HighlightProvider>
      <div className="app" data-layout={touch ?? "desktop"} data-tab={shown} data-keyboard={keyboard > 0 ? "up" : undefined}>
      {/* In a landmark of its own, so nothing on the page sits outside one. */}
      <aside aria-label="Development notice">
        <p className="dev-note" role="note">
          Entrypad is in active development. Version 0.2 works today, and its features and the shorthand format may still
          change. <a href="https://github.com/kiwisontoast/entrypad/issues">Report a problem</a>
        </p>
      </aside>
      {linkNote && (
        <p id="link-note" className="page-note" role="alert">
          This link couldn&apos;t be read. It may have been cut off when it was copied or sent, so ask for it again, or for the book as a file.{" "}
          {linkNote === "example" ? `The ${EXAMPLES[example]?.label ?? "Sunrise Bakery"} example is open instead.` : "The book you had open is unchanged."}{" "}
          <button type="button" onClick={() => setLinkNote(undefined)}>
            Dismiss
          </button>
        </p>
      )}
      {analysis.failed && (
        <p id="failure-note" className="page-note" role="alert">
          {analysis.failed === "reading"
            ? "Entrypad hit a bug while reading this book, so the visuals are empty."
            : "Entrypad hit a bug while checking this book, so some problems may not be marked."}{" "}
          Your text is safe, and you can keep editing it. The details are in your browser&apos;s console.{" "}
          <a href="https://github.com/kiwisontoast/entrypad/issues">Report a problem</a>
        </p>
      )}
      <header>
        <h1>{book.name ?? "Untitled book"}</h1>
        {touch && (
          <div className="touch-head">
            <button type="button" id="status" className={errors ? "has-errors" : ""} aria-haspopup="dialog" onClick={() => setProblems(true)}>
              {statusText}
            </button>
            {more.button}
          </div>
        )}
        <div className="controls" id="controls" data-open={more.open || undefined} {...(more.open && { role: "dialog", "aria-modal": true, "aria-label": "More" })}>
          {!touch && (
            <button type="button" id="new-entry" onClick={() => openForm()} aria-keyshortcuts="Alt+N">
              New entry
            </button>
          )}
          <span
            className="example-picker"
            onKeyDown={(e) => {
              if (e.key === "Escape" && pendingExample !== undefined) {
                e.preventDefault();
                settleExample(false);
              }
            }}
          >
            <label>
              Example{" "}
              <select id="example" ref={exampleSelect} value={pendingExample ?? example} onChange={(e) => chooseExample(e.target.value)}>
                {example === "file" && <option value="file">Opened file</option>}
                {Object.entries(EXAMPLES).map(([key, e]) => (
                  <option key={key} value={key}>
                    {e.label}
                  </option>
                ))}
              </select>
            </label>
            <span id="example-confirm" role="status">
              {pendingExample !== undefined && `Replace your edited book with ${EXAMPLES[pendingExample]?.label ?? "this example"}?`}
            </span>
            {pendingExample !== undefined && (
              <>
                <button type="button" id="replace-book" onClick={() => settleExample(true)}>
                  Replace
                </button>
                <button type="button" id="keep-book" onClick={() => settleExample(false)}>
                  Keep editing
                </button>
              </>
            )}
          </span>
          <span className="share">
            <button type="button" id="open-file" onClick={() => fileInput.current?.click()}>
              Open file
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".entrypad,.txt,.csv,.tsv,.journal,.hledger,.ledger,text/plain,text/csv,text/tab-separated-values"
              hidden
              onChange={(e) => {
                openFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              id="save-file"
              onClick={() => {
                track("file-save");
                download(new Blob([outgoing()], { type: "text/plain;charset=utf-8" }), `${fileBase}.entrypad`);
              }}
            >
              Save file
            </button>
            <button
              type="button"
              id="save-journal"
              onClick={() => {
                track("export:hledger");
                // With the settings the book was read with, so its own set lines for the hledger settings apply.
                download(new Blob([exportHledger(book, analysis.resolved)], { type: "text/plain;charset=utf-8" }), `${fileBase}.journal`);
                say(journalSaved(count, errors));
              }}
            >
              Save hledger journal
            </button>
            <button
              type="button"
              id="copy-link"
              onClick={() => {
                track("share-link");
                void copy(shareLink(), "Link");
              }}
            >
              Copy link
            </button>
            <button
              type="button"
              id="copy-embed"
              onClick={() => {
                track("embed-link");
                void copy(embedLink(), "Embed link");
              }}
            >
              Copy embed link
            </button>
            <span id="share-status" role="status">
              {shareStatus}
            </span>
          </span>
          <span className="step">
            <button type="button" id="prev" onClick={() => step(-1)} aria-label="Previous entry">
              ←
            </button>
            <span id="position" role="status">
              {shownAt === undefined ? `All ${count} entries` : `After ${shownAt} of ${count}`}
            </span>
            <button type="button" id="next" onClick={() => step(1)} aria-label="Next entry">
              →
            </button>
          </span>
          {!touch && (
            <span id="status" role="status" className={errors ? "has-errors" : ""}>
              {statusText}
            </span>
          )}
          <details id="settings">
            <summary>Settings</summary>
            <p className="note">A set line in the book overrides these for that book.</p>
            <SettingsPanel settings={settings} onChange={updateSettings} inactive={notHere} inactiveNote="Not used in the editor yet" />
          </details>
        </div>
      </header>
      {more.backdrop}
      <main className="workspace">
        {touch && (
          <section className="entries-pane" id="pane-entries" role="tabpanel" aria-labelledby="tab-entries">
            <EntriesList
              book={book}
              findings={display.showDiagnostics ? findings : []}
              follow={savedMonth}
              onOpen={(entryId) => openForm({ entryId })}
            />
          </section>
        )}
        <div
          className="editor"
          ref={editorEl}
          {...(touch && !plain && { id: "pane-text", role: "tabpanel", "aria-labelledby": "tab-text" })}
          {...(plain && { "data-replaced": "", inert: true })}
        />
        {plain && viewRef.current && (
          <section className="plain-pane" id="pane-text" role="tabpanel" aria-labelledby="tab-text">
            <PlainText view={viewRef.current} analysis={analysis} settings={settings} />
          </section>
        )}
        <div className="visuals" ref={visualsEl} {...(touch && { id: "pane-visuals", ...(touch === "phone" && { role: "tabpanel", "aria-labelledby": "tab-visuals" }) })}>
          {/* Left out altogether while hidden, so they have no export menu and nothing to tab to or read out. */}
          {bookVisuals && (
            <>
              <section id="equation" ref={equationEl} aria-label="Accounting equation">
                <Guarded part="equation" text={text} resetKeys={redraw}>
                  <Equation book={eq.book} {...(eq.at !== undefined && { at: eq.at })} showDiagnostics={eq.display.showDiagnostics} maxWidth={eq.width} />
                  <ExportMenu
                    section={equationEl}
                    name="the accounting equation"
                    fileName={slug(book.name ?? "book", "equation")}
                    settings={settings}
                    count={count}
                    oneMonth={oneMonth}
                    shareLink={shareLink}
                    renderAt={(n) => <Equation book={visual.book} at={n} showDiagnostics={false} maxWidth={width} />}
                  />
                </Guarded>
              </section>
              <section id="t-accounts" ref={tAccountsEl} aria-label="T-accounts">
                <Guarded part="t-accounts" text={text} resetKeys={redraw}>
                  <TAccount
                    book={ta.book}
                    onBookChange={dragIn("t-accounts", ta.book)}
                    {...(ta.at !== undefined && { at: ta.at })}
                    {...(ta.tAccounts && { accounts: ta.tAccounts })}
                    showDiagnostics={ta.display.showDiagnostics}
                    diagnostics={ta.findings}
                    maxWidth={ta.width}
                    {...interaction}
                    animateChanges={taAnimate}
                  />
                  <ExportMenu
                    section={tAccountsEl}
                    name="T-accounts"
                    fileName={slug(book.name ?? "book", "t-accounts")}
                    settings={settings}
                    count={count}
                    oneMonth={oneMonth}
                    shareLink={shareLink}
                    renderAt={(n) => <TAccount book={visual.book} at={n} {...(tAccounts && { accounts: tAccounts })} maxWidth={width} />}
                  />
                </Guarded>
              </section>
              <section id="cards" ref={cardsEl} aria-label="Journal entries">
                <Guarded part="cards" text={text} resetKeys={redraw}>
                  <EntryCards
                    book={ec.book}
                    onBookChange={dragIn("entry-cards", ec.book)}
                    {...(ec.at !== undefined && { at: ec.at })}
                    byMonth={ec.display.cardsByMonth}
                    {...(ec.month !== undefined && { month: ec.month })}
                    onMonthChange={setCardsMonth}
                    showDiagnostics={ec.display.showDiagnostics}
                    diagnostics={ec.findings}
                    maxWidth={ec.width}
                    {...interaction}
                    // On the desktop a click on a card line shows the action bar too, so flipping takes two
                    // deliberate clicks and a stray one changes nothing (WCAG 2.5.7).
                    {...(!touch && { onSelect: onTap })}
                    animateChanges={ecAnimate}
                  />
                  <ExportMenu
                    section={cardsEl}
                    name="journal entries"
                    fileName={slug(book.name ?? "book", "entries")}
                    settings={settings}
                    count={count}
                    oneMonth={oneMonth}
                    shareLink={shareLink}
                    renderAt={(n) => <EntryCards book={visual.book} at={n} byMonth={display.cardsByMonth} maxWidth={width} />}
                  />
                </Guarded>
              </section>
              <section id="trial-balance" ref={trialBalanceEl} aria-label="Trial balance">
                <Guarded part="trial-balance" text={text} resetKeys={redraw}>
                  <TrialBalance
                    book={tb.book}
                    {...(tb.at !== undefined && { at: tb.at })}
                    {...(tb.tbAccounts && { accounts: tb.tbAccounts })}
                    showDiagnostics={tb.display.showDiagnostics}
                    footColumns={tb.display.footColumns}
                    maxWidth={tb.width}
                  />
                  <ExportMenu
                    section={trialBalanceEl}
                    name="trial balance"
                    fileName={slug(book.name ?? "book", "trial-balance")}
                    settings={settings}
                    count={count}
                    oneMonth={oneMonth}
                    shareLink={shareLink}
                    renderAt={(n) => <TrialBalance book={visual.book} at={n} {...(tbAccounts && { accounts: tbAccounts })} footColumns={display.footColumns} maxWidth={width} />}
                  />
                </Guarded>
              </section>
              <section id="statement-flow" ref={statementFlowEl} aria-label="Financial statements">
                <Guarded part="statement-flow" text={text} resetKeys={redraw}>
                  <StatementFlow
                    book={sf.book}
                    onBookChange={dragIn("statement-flow", sf.book)}
                    {...(sf.at !== undefined && { at: sf.at })}
                    showDiagnostics={sf.display.showDiagnostics}
                    footColumns={sf.display.footColumns}
                    maxWidth={sf.width}
                    {...interaction}
                    animateChanges={sfAnimate}
                  />
                  <ExportMenu
                    section={statementFlowEl}
                    name="financial statements"
                    fileName={slug(book.name ?? "book", "statements")}
                    settings={settings}
                    count={count}
                    oneMonth={oneMonth}
                    shareLink={shareLink}
                    renderAt={(n) => <StatementFlow book={visual.book} at={n} footColumns={display.footColumns} maxWidth={width} />}
                  />
                </Guarded>
              </section>
              <section id="cash-flow" ref={cashFlowEl} aria-label="Statement of cash flows">
                <Guarded part="cash-flow" text={text} resetKeys={redraw}>
                  <CashFlow
                    book={cf.book}
                    onBookChange={dragIn("cash-flow", cf.book)}
                    {...(cf.at !== undefined && { at: cf.at })}
                    method={cf.cashFlowMethod}
                    onMethodChange={showCashFlowMethod}
                    settings={cf.resolved}
                    showDiagnostics={cf.display.showDiagnostics}
                    diagnostics={cf.findings}
                    maxWidth={cf.width}
                    {...interaction}
                    animateChanges={cfAnimate}
                  />
                  <ExportMenu
                    section={cashFlowEl}
                    name="statement of cash flows"
                    fileName={slug(book.name ?? "book", "cash-flow")}
                    settings={settings}
                    count={count}
                    oneMonth={oneMonth}
                    shareLink={shareLink}
                    renderAt={(n) => <CashFlow book={visual.book} at={n} method={shownCashFlowMethod} settings={visual.resolved} controls={false} maxWidth={width} />}
                  />
                </Guarded>
              </section>
              {book.assets?.length ? (
                <section id="schedule" ref={scheduleEl} aria-label="Depreciation schedule">
                  <Guarded part="schedule" text={text} resetKeys={redraw}>
                    <Schedule
                      book={sc.book}
                      onBookChange={dragIn("schedule", sc.book)}
                      {...(sc.at !== undefined && { at: sc.at })}
                      {...(sc.asset !== undefined && { asset: sc.asset })}
                      onAssetChange={showAsset}
                      grain={sc.grain}
                      onGrainChange={showGrain}
                      settings={sc.resolved}
                      showDiagnostics={sc.display.showDiagnostics}
                      diagnostics={sc.findings}
                      maxWidth={sc.width}
                      {...interaction}
                      animateChanges={scAnimate}
                    />
                    <ExportMenu
                      section={scheduleEl}
                      name="depreciation schedule"
                      fileName={slug(book.name ?? "book", "schedule")}
                      settings={settings}
                      count={count}
                      oneMonth={oneMonth}
                      shareLink={shareLink}
                      renderAt={(n) => <Schedule book={visual.book} at={n} {...assetProp} grain={shownGrain} settings={visual.resolved} controls={false} maxWidth={width} />}
                    />
                  </Guarded>
                </section>
              ) : null}
            </>
          )}
          {packs.map((name) => (
            <Guarded key={name} part={name} text={text} resetKeys={redraw}>
              <PackSection
                name={name}
                analysis={analysis}
                settings={settings}
                at={shownAt}
                width={width}
                interaction={interaction}
                shareLink={shareLink}
                onBookChange={(next) => onBookChange(visual.book, next)}
                onModelChange={onModelChange}
              />
            </Guarded>
          ))}
        </div>
        {tapped && viewRef.current && (
          <ActionBar
            target={tapped}
            floating={!touch}
            analysis={analysis}
            settings={settings}
            view={viewRef.current}
            onClose={() => setTapped(undefined)}
            onEdit={(request) => {
              setTapped(undefined);
              openForm(request);
            }}
          />
        )}
      </main>
      {touch && !plain && settings.touch.keyBar && viewRef.current && <KeyBar view={viewRef.current} book={book} settings={settings} />}
      {touch && (
        <TouchBar layout={touch} tab={tab} onTab={setTab} view={viewRef.current}>
          {/* "New" on a narrow phone (touch.css), "New entry" to a screen reader: the visible word starts the name (WCAG 2.5.3). */}
          <button type="button" id="new-entry" aria-label="New entry" onClick={() => openForm()}>
            New<span className="touch-wide"> entry</span>
          </button>
        </TouchBar>
      )}
      </div>
      <Toast toast={toast} seconds={settings.entryForm.toastSeconds} onDone={() => setToast(undefined)} />
      {form && viewRef.current && (
        <EntryForm
          key={form.n}
          request={form}
          view={viewRef.current}
          analysis={analysis}
          settings={settings}
          layout={touch}
          onClose={() => setForm(undefined)}
          onSaved={(note, date) => {
            if (date) setSavedMonth(date.slice(0, 7));
            setToast({
              id: Date.now(),
              text: note,
              ...(note !== "No changes" && viewRef.current && { after: viewRef.current.state.doc.toString(), undo: () => viewRef.current && undo(viewRef.current) }),
            });
          }}
        />
      )}
      {problems && viewRef.current && (
        <Problems
          analysis={analysis}
          settings={settings}
          view={viewRef.current}
          layout={touch}
          onClose={() => setProblems(false)}
          onEntry={(entryId) => openForm({ entryId })}
          onText={(from, to) => {
            const view = viewRef.current;
            if (!view) return;
            setTab("text");
            view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
          }}
        />
      )}
      {importRequest && viewRef.current && (
        <ImportDialog
          request={importRequest}
          view={viewRef.current}
          settings={settings}
          onDone={(status) => {
            setImportRequest(undefined);
            if (status) say(status);
          }}
        />
      )}
    </HighlightProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Boundary resetKeys={[]} fallback={<Crashed />}>
      <App />
    </Boundary>
  </StrictMode>,
);
