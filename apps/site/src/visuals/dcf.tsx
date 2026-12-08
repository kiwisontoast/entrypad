import { applyChanges, parse, registerPack } from "@entrypad/core";
import type { Book, Model } from "@entrypad/core";
import { financePack, modelChanges } from "@entrypad/pack-finance";
import type { DcfInputs } from "@entrypad/pack-finance";
import { Dcf } from "@entrypad/pack-finance/react";
import { CashFlow, HighlightProvider } from "@entrypad/react";
import { useEffect, useMemo, useRef, useState } from "react";
import yearBook from "../../../../examples/sunrise-bakery-2026.entrypad?raw";

registerPack(financePack);

/**
 * The DCF section of the visuals page: the full-year bakery with a model
 * linked to it, the DCF and the book's cash flow statement under one
 * highlight (`/visuals/?view=dcf`). Drags go back into the text through `modelChanges`, as the
 * editor will write them. `&dcf=plan` shows the plan's unlinked example.
 */
const LINKED = `model "Sunrise Bakery, five years out" years 2027..2031
base-year from book "Sunrise Bakery"
revenue growth 12% 10% 8% 6% 4%
operating-margin 30% 31% 32% 32.5%
tax 21%
d&a 2.5% of revenue
capex 3% of revenue
working-capital 1.5% of revenue
wacc 11.25%
terminal growth 3%
net-debt -71,157.17
`;

const PLAN = `model "Sunrise Bakery DCF" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
d&a 4% of revenue
capex 5% of revenue
working-capital 10% of revenue
wacc 9%
terminal growth 2.5%
terminal multiple 7.5x
net-debt 300,000
shares 100,000
`;

declare global {
  interface Window {
    __dcf: {
      text: () => string;
      setText: (text: string) => void;
      status: () => "idle" | "dragging";
      /** How many states the DCF has drawn, previews included. */
      renders: number;
    };
  }
}

export function DcfSection({ width }: { width: number }) {
  const params = new URLSearchParams(location.search);
  const initial = params.get("dcf") === "plan" ? PLAN : `${yearBook.replace(/\r\n/g, "\n").replace(/\n+$/, "\n")}\n${LINKED}`;
  const [text, setText] = useState(initial);
  const status = useRef<"idle" | "dragging">("idle");
  const textRef = useRef(text);
  textRef.current = text;
  const parsed = useMemo(() => parse(text), [text]);
  // A drag changes only the model, but reading the text again makes a new
  // book; the same book is kept while its content is, so the cash flow
  // statement beside the DCF isn't drawn again for nothing.
  const kept = useRef<{ key: string; book: Book } | null>(null);
  const bookKey = useMemo(() => JSON.stringify(parsed.book, (k, v: unknown) => (k === "source" ? undefined : v)), [parsed.book]);
  if (!kept.current || kept.current.key !== bookKey) kept.current = { key: bookKey, book: parsed.book };
  const book = kept.current.book;
  const model = parsed.models.find((m) => m.kind === "model") as Model<DcfInputs> | undefined;

  useEffect(() => {
    window.__dcf = {
      text: () => textRef.current,
      setText,
      status: () => status.current,
      renders: 0,
    };
  }, []);

  if (!model) return <p role="alert">The model didn't read.</p>;
  const linked = model.data.baseYearBook !== undefined;
  return (
    <HighlightProvider>
      <div id="dcf">
        <Dcf
          model={model}
          book={book}
          settings={parsed.resolved}
          showDiagnostics
          maxWidth={width}
          onModelChange={(next) => setText((t) => applyChanges(t, modelChanges(t, model, next)))}
          onDragStatus={(s) => (status.current = s)}
          onRenderState={() => {
            if (window.__dcf) window.__dcf.renders++;
          }}
        />
      </div>
      {linked && (
        <div id="dcf-cash-flow">
          <CashFlow book={book} settings={parsed.resolved} maxWidth={width} controls={false} />
        </div>
      )}
    </HighlightProvider>
  );
}
