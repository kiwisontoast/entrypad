import { history, undo } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parse } from "@entrypad/core";
import type { Book } from "@entrypad/core";
import { TAccount, theme } from "@entrypad/react";
import { StrictMode, useEffect, useRef, useState } from "react";
import type { FocusEvent, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { readViewport, useKeyboardInset } from "../editor/keyboardInset.js";
import { shorthandLanguage } from "../editor/language.js";
import "../typography.js";
import "./probe.css";

/**
 * An internal page for checking touch editing on real phones and tablets
 * before the editor's touch layouts rely on it (decision 114). It shows the
 * visual viewport's figures and the keyboard inset worked out from them,
 * the form inputs the entry form will use, a CodeMirror instance at 16px
 * with a key bar, and a small T-account to drag. Everything that happens is
 * logged, and "Copy report" puts the log on the clipboard for the owner to
 * paste into chat.
 */

const SAMPLE = `book "Probe" period 2026-01-01..2026-01-31

Jan 2  Owner invests
  Cash               10,000
      Common Stock          10,000

Jan 5  Buy supplies
  Supplies              400
      Cash                     400
`;

const BOOK: Book = parse(SAMPLE).book;

interface LogLine {
  at: number;
  text: string;
}

const started = performance.now();
const log: LogLine[] = [];
const listeners = new Set<() => void>();
function note(text: string): void {
  log.push({ at: Math.round(performance.now() - started), text });
  if (log.length > 400) log.splice(0, log.length - 400);
  listeners.forEach((l) => l());
}

const figuresText = () => {
  const f = readViewport();
  return f ? `inner ${window.innerHeight}, visual ${Math.round(f.height)} at ${Math.round(f.offsetTop)}, scale ${f.scale.toFixed(2)}` : "no visualViewport";
};

function environment(): string[] {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const anyFine = matchMedia("(any-pointer: fine)").matches;
  return [
    `Agent: ${navigator.userAgent}`,
    `Screen: ${screen.width}x${screen.height}, device pixel ratio ${devicePixelRatio}`,
    `Pointer: primary ${coarse ? "coarse" : "fine"}, any fine ${anyFine ? "yes" : "no"}, touch points ${navigator.maxTouchPoints}`,
    `EditContext in this browser: ${"EditContext" in window ? "yes" : "no"}`,
    `Viewport now: ${figuresText()}`,
  ];
}

declare global {
  interface Window {
    __probe: { report: () => string; inset: () => number; view: () => EditorView };
  }
}

function Figures({ inset }: { inset: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    const on = () => tick((n) => n + 1);
    vv?.addEventListener("resize", on);
    vv?.addEventListener("scroll", on);
    return () => {
      vv?.removeEventListener("resize", on);
      vv?.removeEventListener("scroll", on);
    };
  }, []);
  const f = readViewport();
  return (
    <dl className="figures" id="figures">
      <dt>Layout height</dt>
      <dd>{window.innerHeight}</dd>
      <dt>Visual height</dt>
      <dd>{f ? Math.round(f.height) : "none"}</dd>
      <dt>Visual top</dt>
      <dd>{f ? Math.round(f.offsetTop) : "none"}</dd>
      <dt>Zoom</dt>
      <dd>{f ? f.scale.toFixed(2) : "none"}</dd>
      <dt>Keyboard inset</dt>
      <dd id="inset">{inset}</dd>
    </dl>
  );
}

/** Logs a field's focus, and whether the page zoomed in on it shortly after. */
function onFieldFocus(name: string) {
  return (e: FocusEvent<HTMLInputElement>) => {
    const size = getComputedStyle(e.currentTarget).fontSize;
    note(`Focus ${name} (${size}): ${figuresText()}`);
    setTimeout(() => note(`  600 ms later: ${figuresText()}`), 600);
  };
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function App() {
  const inset = useKeyboardInset();
  const editorEl = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [book, setBook] = useState(BOOK);
  const [, rerender] = useState(0);
  const [report, setReport] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    const on = () => rerender((n) => n + 1);
    listeners.add(on);
    return () => void listeners.delete(on);
  }, []);

  useEffect(() => {
    note(`Keyboard inset ${inset}: ${figuresText()}`);
  }, [inset]);

  useEffect(() => {
    const view = new EditorView({
      parent: editorEl.current!,
      state: EditorState.create({
        doc: SAMPLE,
        extensions: [
          history(),
          shorthandLanguage,
          EditorView.theme({
            "&": { fontSize: "16px", backgroundColor: theme.surface, maxHeight: "260px" },
            ".cm-scroller": { fontFamily: theme.monoFont, lineHeight: "1.5", overflow: "auto" },
          }),
          EditorView.contentAttributes.of({ "aria-label": "Probe text" }),
          EditorView.updateListener.of((u) => {
            for (const tr of u.transactions) {
              if (tr.docChanged) note(`Text change (${tr.annotation(Transaction.userEvent) ?? "no event"}): ${JSON.stringify(tr.newDoc.lineAt(tr.newSelection.main.head).text)}`);
              else if (tr.selection) note(`Selection ${tr.newSelection.main.from}..${tr.newSelection.main.to}`);
            }
            if (u.focusChanged) note(`Text ${u.view.hasFocus ? "focused" : "blurred"}: ${figuresText()}`);
          }),
        ],
      }),
    });
    viewRef.current = view;
    const editContext = (view.contentDOM as HTMLElement & { editContext?: unknown }).editContext;
    note(`CodeMirror uses EditContext: ${editContext ? "yes" : "no"}`);
    window.__probe = { report: buildReport, inset: () => Number(getComputedStyle(document.documentElement).getPropertyValue("--keyboard-inset").replace("px", "") || 0), view: () => view };
    return () => view.destroy();
  }, []);

  useEffect(() => {
    const onError = (e: ErrorEvent) => note(`Error: ${e.message}`);
    window.addEventListener("error", onError);
    return () => window.removeEventListener("error", onError);
  }, []);

  /** Runs a key bar button without taking focus from the text, so the keyboard stays up. */
  const keyBar = (name: string, run: (view: EditorView) => void) => ({
    onPointerDown: (e: { preventDefault: () => void }) => e.preventDefault(),
    onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
    onClick: () => {
      const view = viewRef.current;
      if (!view) return;
      run(view);
      note(`Key bar ${name}; text has focus: ${view.hasFocus ? "yes" : "no"}`);
    },
  });

  /** Sets the indentation of the cursor's line. */
  const indentTo = (spaces: (current: number) => number) => (view: EditorView) => {
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    const current = /^ */.exec(line.text)![0].length;
    const next = Math.max(0, spaces(current));
    view.dispatch({ changes: { from: line.from, to: line.from + current, insert: " ".repeat(next) }, userEvent: "input.keybar" });
  };

  function buildReport(): string {
    const bar = document.querySelector(".probe-keybar")?.getBoundingClientRect();
    return [
      "Entrypad touch probe report",
      ...environment(),
      `Key bar: top ${bar ? Math.round(bar.top) : "none"}, bottom ${bar ? Math.round(bar.bottom) : "none"}; keyboard inset ${getComputedStyle(document.documentElement).getPropertyValue("--keyboard-inset") || "unset"}`,
      `Text now: ${JSON.stringify(viewRef.current?.state.doc.toString().slice(-160) ?? "")}`,
      "Log (milliseconds since load):",
      ...log.map((l) => `${l.at} ${l.text}`),
    ].join("\n");
  }

  const copy = async () => {
    const text = buildReport();
    setReport(text);
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Report copied. Paste it into the chat.");
    } catch {
      setCopied("This browser didn't allow copying. Select the text below and copy it.");
    }
  };

  return (
    <main>
      <h1>Touch probe</h1>
      <p className="intro">
        Tap each field, type a little, use the key bar, drag a T-account amount, rotate the device, then copy the report.
      </p>
      <Figures inset={inset} />

      <section aria-labelledby="fields-title">
        <h2 id="fields-title">Form fields</h2>
        <Field label="Amount (decimal pad)">
          <input id="probe-amount" type="text" inputMode="decimal" enterKeyHint="next" autoComplete="off" autoCorrect="off" onFocus={onFieldFocus("amount")} onInput={(e) => note(`Amount: ${JSON.stringify(e.currentTarget.value)}`)} />
        </Field>
        <Field label="Date (native picker)">
          <input id="probe-date" type="date" min="2026-01-01" max="2026-01-31" onFocus={onFieldFocus("date")} onChange={(e) => note(`Date: ${JSON.stringify(e.currentTarget.value)}`)} />
        </Field>
        <Field label="Memo (autocorrect on)">
          <input id="probe-memo" type="text" autoCapitalize="sentences" autoCorrect="on" enterKeyHint="done" onFocus={onFieldFocus("memo")} onInput={(e) => note(`Memo: ${JSON.stringify(e.currentTarget.value)}`)} />
        </Field>
        <Field label="Small text (14px, to see whether the page zooms)">
          <input id="probe-small" className="small" type="text" onFocus={onFieldFocus("small text")} />
        </Field>
      </section>

      <section aria-labelledby="text-title">
        <h2 id="text-title">Shorthand at 16px</h2>
        <div className="probe-editor" ref={editorEl} />
      </section>

      <section aria-labelledby="drag-title">
        <h2 id="drag-title">Drag an amount to another account</h2>
        <TAccount
          book={book}
          onBookChange={(next) => {
            setBook(next);
            note(`T-account change: ${next.entries.map((e) => e.lines.map((l) => `${l.account} ${l.side} ${l.amount / 100}`).join(", ")).join("; ")}`);
          }}
          onDragStatus={(s) => note(`Drag ${s}`)}
          maxWidth={Math.min(window.innerWidth - 32, 720)}
        />
      </section>

      <section aria-labelledby="report-title" className="report">
        <h2 id="report-title">Report</h2>
        <button type="button" id="copy-report" onClick={() => void copy()}>
          Copy report
        </button>
        <span role="status">{copied}</span>
        {report && <textarea readOnly value={report} rows={10} aria-label="Report text" />}
        <ol className="log" aria-label="Log">
          {log.slice(-12).map((l, i) => (
            <li key={`${l.at}-${i}`}>{`${l.at} ${l.text}`}</li>
          ))}
        </ol>
      </section>

      <div className="probe-keybar" role="toolbar" aria-label="Key bar">
        <button type="button" {...keyBar("Dr", indentTo(() => 2))}>
          Dr
        </button>
        <button type="button" {...keyBar("Cr", indentTo(() => 6))}>
          Cr
        </button>
        <button type="button" {...keyBar("Indent", indentTo((n) => n + 2))}>
          Indent
        </button>
        <button type="button" {...keyBar("Outdent", indentTo((n) => n - 2))}>
          Outdent
        </button>
        <button type="button" {...keyBar("Undo", (v) => void undo(v))}>
          Undo
        </button>
        <button type="button" {...keyBar("Done", (v) => v.contentDOM.blur())}>
          Done
        </button>
      </div>
    </main>
  );
}

note("Loaded");
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
