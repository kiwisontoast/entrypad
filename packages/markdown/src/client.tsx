import { parse } from "@entrypad/core";
import type { Book, ParseResult } from "@entrypad/core";
import { HighlightProvider } from "@entrypad/react";
import { Component, StrictMode, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { blockVisual, FIGURE_MARKER, isBlockVisual } from "./render.js";

/**
 * Makes the Entrypad figures on a page live: each `<figure class="entrypad">`
 * that `renderBlock` wrote is replaced by the same visuals, now draggable,
 * with the linked highlight across the visuals of one figure. Drags change
 * only what this reader sees. Returns the number of figures it took over.
 * For a pack's visuals, register the pack and its visuals in this bundle
 * too (see `registerBlockVisuals`).
 *
 * Only figures carrying the attribute `renderBlock` writes are taken over
 * (`entrypad-figure`), so a figure written by hand, or
 * by a visitor in a page's comments, stays as it is.
 *
 * A visual that fails to come alive keeps its plain SVG, the very nodes the
 * page had, so the page reads as it would with no script; the error goes to
 * the console.
 *
 *     import { hydrateEntrypad } from "@entrypad/markdown/client";
 *     hydrateEntrypad();
 */
export function hydrateEntrypad(root: ParentNode = document): number {
  let count = 0;
  for (const figure of Array.from(root.querySelectorAll<HTMLElement>(`figure.entrypad[${FIGURE_MARKER}][data-entrypad-source]`))) {
    if (figure.dataset.entrypadLive) continue;
    const source = figure.dataset.entrypadSource ?? "";
    const width = Number(figure.dataset.entrypadWidth) || 720;
    // The static SVG's own nodes, kept aside when React clears the figure, to put back if a visual fails.
    const visuals = Array.from(figure.querySelectorAll<HTMLElement>(".entrypad-visual"))
      .filter((el) => isBlockVisual(el.dataset.visual))
      .map((el) => ({ visual: el.dataset.visual!, nodes: Array.from(el.childNodes) }));
    figure.dataset.entrypadLive = "true";
    createRoot(figure).render(
      <StrictMode>
        <Fallback to={<StaticFigure visuals={visuals} />}>
          <LiveFigure source={source} visuals={visuals} width={width} />
        </Fallback>
      </StrictMode>,
    );
    count++;
  }
  return count;
}

interface FigureVisual {
  visual: string;
  /** The nodes of the plain SVG `renderBlock` drew, kept in case the live visual fails. */
  nodes: Node[];
}

function LiveFigure({ source, visuals, width }: { source: string; visuals: FigureVisual[]; width: number }) {
  const [parsed] = useState<ParseResult>(() => parse(source));
  const [book, setBook] = useState<Book>(parsed.book);
  const [fit, setFit] = useState(width);

  // Fit the figure's own column, never wider than the width it was drawn for.
  useEffect(() => {
    const onResize = () => setFit(Math.min(width, document.documentElement.clientWidth - 16));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [width]);

  return (
    <HighlightProvider>
      {visuals.map((v) => (
        <Fallback key={v.visual} to={<StaticVisual {...v} />}>
          <LiveVisual visual={v.visual} parsed={parsed} book={book} width={fit} onBookChange={setBook} />
        </Fallback>
      ))}
    </HighlightProvider>
  );
}

/** One live visual. Its own component, so that anything failing while it is drawn stays inside its `Fallback`. */
function LiveVisual(props: { visual: string; parsed: ParseResult; book: Book; width: number; onBookChange: (book: Book) => void }) {
  return (
    <div className="entrypad-visual" data-visual={props.visual}>
      {blockVisual(props.visual, props.parsed, props.book, props.width, props.onBookChange)}
    </div>
  );
}

/**
 * What `renderBlock` drew for one visual, put back as it was: the same
 * nodes, moved back in, never markup read out and parsed again. React draws
 * no children here, so it leaves them alone.
 */
function StaticVisual({ visual, nodes }: FigureVisual) {
  const restore = (el: HTMLDivElement | null) => {
    if (el && !el.firstChild) el.append(...nodes);
  };
  return <div className="entrypad-visual" data-visual={visual} ref={restore} />;
}

function StaticFigure({ visuals }: { visuals: FigureVisual[] }) {
  return (
    <>
      {visuals.map((v) => (
        <StaticVisual key={v.visual} {...v} />
      ))}
    </>
  );
}

/**
 * Draws `to` in place of its children once they fail. Without it, an
 * exception in one visual would empty the whole figure. React reports the
 * error to the console itself.
 */
class Fallback extends Component<{ to: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.to : this.props.children;
  }
}
