import { diagnose, diagnoseModels, parse } from "@entrypad/core";
import type { Book, Diagnostic, ParseResult } from "@entrypad/core";
import { blockVisual, visualsFor } from "@entrypad/markdown";
import { HighlightProvider } from "@entrypad/react";
import { Component, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

/** The widest the visuals are drawn, in pixels; they shrink to fit a narrower note. */
export const MAX_WIDTH = 720;
/** The narrowest they are drawn, so a collapsed pane doesn't squash them to nothing. */
export const MIN_WIDTH = 280;

/** The width to draw at for a container of the given width. */
export function fitWidth(available: number): number {
  if (!Number.isFinite(available) || available <= 0) return MAX_WIDTH;
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(available)));
}

/** The 1-based line of a character offset in the block's text. */
export function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) if (source[i] === "\n") line++;
  return line;
}

/** The block's errors as short lines for the reader, such as "Line 3: Debits ($5,000) don't equal credits ($4,500)". */
export function errorLines(source: string, diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => (d.target.source ? `Line ${lineOf(source, d.target.source.from)}: ${d.message}` : d.message));
}

/** Everything wrong with a block: what the parser found, then the book's and the packs' checks. */
export function blockDiagnostics(parsed: ParseResult): Diagnostic[] {
  return [...parsed.diagnostics, ...diagnose(parsed.book, parsed.resolved), ...diagnoseModels(parsed.models, parsed.book, parsed.resolved)];
}

/**
 * One `entrypad` code block: the visuals its `show` lines name (T-accounts
 * when it names none), live like `@entrypad/markdown/client` makes them.
 * Drags change only what the reader sees, never the note. Errors in the
 * block are listed under the visuals.
 */
export function EntrypadBlock({ parsed, source }: { parsed: ParseResult; source: string }) {
  const [book, setBook] = useState<Book>(parsed.book);
  const [width, setWidth] = useState(MAX_WIDTH);
  const box = useRef<HTMLDivElement>(null);

  // Fit the note's column, which changes with the pane, the window and the
  // readable line length setting. ResizeObserver is in every Obsidian app.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(fitWidth(el.clientWidth)));
    observer.observe(el);
    setWidth(fitWidth(el.clientWidth));
    return () => observer.disconnect();
  }, []);

  const errors = errorLines(source, blockDiagnostics(parsed));
  return (
    <div ref={box} className="entrypad-block-inner">
      <HighlightProvider>
        {visualsFor(parsed).map((v) => (
          <div key={v} className="entrypad-visual" data-visual={v}>
            {blockVisual(v, parsed, book, width, setBook)}
          </div>
        ))}
      </HighlightProvider>
      {errors.length > 0 && (
        <ul className="entrypad-errors" aria-label="Errors in this block">
          {errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const failure = (error: unknown) => `Entrypad couldn't draw this block: ${error instanceof Error ? error.message : String(error)}`;

/** Keeps a visual that throws while drawing from blanking the rest of the note. */
class Guard extends Component<{ children: ReactNode }, { error?: unknown }> {
  override state: { error?: unknown } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override render() {
    return this.state.error === undefined ? this.props.children : <p className="entrypad-failed">{failure(this.state.error)}</p>;
  }
}

/**
 * Draws a block into `el` and returns the function that tears it down.
 * Nothing here touches Obsidian or Node, and React builds the DOM, so no
 * HTML is ever set from a string.
 */
export function mountBlock(source: string, el: HTMLElement): () => void {
  el.classList.add("entrypad-block");
  const host = el.ownerDocument.createElement("div");
  el.appendChild(host);
  let root: Root | undefined;
  try {
    const parsed = parse(source);
    root = createRoot(host);
    root.render(
      <Guard>
        <EntrypadBlock parsed={parsed} source={source} />
      </Guard>,
    );
  } catch (error) {
    // A bug in the parser must not take the note down with it.
    const note = el.ownerDocument.createElement("p");
    note.className = "entrypad-failed";
    note.textContent = failure(error);
    host.replaceChildren(note);
  }
  return () => {
    root?.unmount();
    root = undefined;
    host.remove();
  };
}
