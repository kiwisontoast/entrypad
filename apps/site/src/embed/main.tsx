import { defaultSettings, matchAccount, parse, registerPack } from "@entrypad/core";
import type { Book, Model, ParseResult } from "@entrypad/core";
import { CashFlow, EntryCards, Equation, HighlightProvider, Schedule, StatementFlow, TAccount, TrialBalance } from "@entrypad/react";
import { StrictMode, useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Boundary } from "../boundary.js";
import { fault } from "../faults.js";
import { decodeBook } from "../share.js";
import { isVisualName, startMetrics, track } from "../metrics.js";
import { embedTooLarge, sizeLimit } from "../limits.js";
import { useSystemReducedMotion } from "../motion.js";
import "../typography.js";
import "./embed.css";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import { managerialPack } from "@entrypad/pack-managerial";
import { managerialVisuals } from "@entrypad/pack-managerial/react";
import type { PackVisual } from "@entrypad/react";

// Books with models, projects, loans, leases, bonds, deferred tax or contracts, or the managerial pack's blocks, read without errors.
registerPack(financePack);
registerPack(intermediatePack);
registerPack(managerialPack);

/**
 * The embed player: one visual, full-bleed, in present mode. No squiggles
 * and no editor. Left and right arrow keys, the on-screen buttons, or a
 * horizontal swipe step through the entries. Drags still work, but only
 * change what this viewer sees.
 *
 * URL: /embed/?visual=t-accounts#v2:<check>.<book> (see share.ts). `visual` is t-accounts,
 * equation, entry-cards, trial-balance, statement-flow, cash-flow, schedule
 * or a pack visual's show name (npv, lease, cvp); without it, the book's first show
 * line that names one of them, else t-accounts. `at=n` starts after n
 * entries. `method=direct` (or indirect) draws the statement of cash flows
 * by that method, over what the book's show lines say. A pack visual draws
 * what the file's first show line for it picks.
 */

type CoreVisual = "t-accounts" | "equation" | "entry-cards" | "trial-balance" | "statement-flow" | "cash-flow" | "schedule";
const CORE: readonly CoreVisual[] = ["t-accounts", "equation", "entry-cards", "trial-balance", "statement-flow", "cash-flow", "schedule"];
const PACKS: Readonly<Record<string, PackVisual>> = { ...financeVisuals, ...intermediateVisuals, ...managerialVisuals };
type VisualName = CoreVisual | (string & {});
/** Each core visual's name, for the page's heading and title; a pack visual gives its own label. */
const TITLES: Record<CoreVisual, string> = {
  "t-accounts": "T-accounts",
  equation: "Accounting equation",
  "entry-cards": "Journal entries",
  "trial-balance": "Trial balance",
  "statement-flow": "Financial statements",
  "cash-flow": "Statement of cash flows",
  schedule: "Depreciation schedule",
};
const isVisual = (v: string | null | undefined): v is VisualName => CORE.includes(v as CoreVisual) || (v != null && Object.hasOwn(PACKS, v));

const params = new URLSearchParams(location.search);
// The embed has no settings of its own, so the default size limit applies.
const defaults = defaultSettings();
const shared = decodeBook(location.hash, sizeLimit(defaults));
const refusal = shared.kind === "too-large" ? embedTooLarge(shared.size, defaults) : undefined;
const text = shared.kind === "book" && !refusal ? shared.text : "";
/** The book, read once. Reading runs before anything is drawn, so a failure in it is caught here rather than blanking the page. */
let parsed: ParseResult | undefined;
let unreadable = false;
if (shared.kind === "book" && !refusal) {
  try {
    fault("reading", text);
    parsed = parse(text);
  } catch (error) {
    console.error("Entrypad failed while reading the book.", error);
    unreadable = true;
  }
}
const visual: VisualName = isVisual(params.get("visual"))
  ? (params.get("visual") as VisualName)
  : (parsed?.shows.map((s) => s.visual).find(isVisual) ?? "t-accounts");

// The embed counts its load, with the framing page's origin, and which visual it shows; nothing else.
startMetrics({ embed: true });
if (parsed && isVisualName(visual)) track(`embed:${visual}`);

declare global {
  interface Window {
    __embed: { book: () => Book; models: () => readonly Model[]; at: () => number; visual: VisualName };
  }
}

/** Accounts a `show t-accounts:` (or `show trial-balance:`) line names, as ids. */
function namedAccounts(book: Book, name: VisualName = "t-accounts"): string[] | undefined {
  const names = parsed?.shows.filter((s) => s.visual === name).flatMap((s) => s.options) ?? [];
  const ids = names.map((n) => matchAccount(n, book.chart, parsed!.resolved)?.id).filter((id): id is string => id !== undefined);
  return ids.length ? ids : undefined;
}

function Player({ initial }: { initial: Book }) {
  const [book, setBook] = useState(initial);
  const reduced = useSystemReducedMotion();
  // A pack visual's drags change its model's inputs, kept here like the book.
  const [models, setModels] = useState<readonly Model[]>(() => parsed?.models ?? []);
  const count = book.entries.length;
  const [at, setAt] = useState(() => {
    const n = Number(params.get("at"));
    return params.has("at") && Number.isInteger(n) ? Math.max(0, Math.min(count, n)) : count;
  });
  const [width, setWidth] = useState(() => window.innerWidth);
  const stateRef = useRef({ book, models, at });
  stateRef.current = { book, models, at };

  const step = (by: number) => setAt((a) => Math.max(0, Math.min(count, a + by)));

  useEffect(() => {
    window.__embed = { book: () => stateRef.current.book, models: () => stateRef.current.models, at: () => stateRef.current.at, visual };
    const onResize = () => setWidth(window.innerWidth);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "PageDown") step(1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") step(-1);
      else if (e.key === "Home") setAt(0);
      else if (e.key === "End") setAt(count);
      else return;
      e.preventDefault();
    };
    // A horizontal swipe that starts off the draggable parts steps through.
    let start: { x: number; y: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      const onHandle = e.target instanceof Element && e.target.closest("[data-entrypad-drag], button");
      start = e.touches.length === 1 && t && !onHandle ? { x: t.clientX, y: t.clientY } : null;
    };
    const onTouchEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      start = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKey);
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
    // count only changes if a drag adds or removes entries, which they don't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = at >= count ? undefined : at;
  // A device that asks for reduced motion gets each change drawn at once.
  const animateChanges = !reduced;
  const common = { book, onBookChange: setBook, showDiagnostics: false, maxWidth: width - 16, animateChanges, ...(shown !== undefined && { at: shown }) };
  const accounts = namedAccounts(book);
  const tbAccounts = namedAccounts(book, "trial-balance");
  const methods = parsed?.shows.filter((s) => s.visual === "cash-flow").flatMap((s) => s.options.map((o) => o.toLowerCase())) ?? [];
  // The link's `method` is the one the editor showed when it was copied; older links have none.
  const asked = params.get("method");
  const cashFlowMethod = asked === "direct" || asked === "indirect" ? asked : methods.includes("direct") ? "direct" : methods.includes("indirect") ? "indirect" : undefined;
  const pack = PACKS[visual];
  const view: Record<CoreVisual, () => ReactElement> = {
    "t-accounts": () => <TAccount {...common} {...(accounts && { accounts })} />,
    equation: () => <Equation {...common} />,
    "entry-cards": () => <EntryCards {...common} />,
    "trial-balance": () => <TrialBalance {...common} {...(tbAccounts && { accounts: tbAccounts })} />,
    "statement-flow": () => <StatementFlow {...common} />,
    "cash-flow": () => <CashFlow {...common} {...(cashFlowMethod && { method: cashFlowMethod })} {...(parsed && { settings: parsed.resolved })} />,
    schedule: () => <Schedule {...common} {...(parsed && { settings: parsed.resolved })} />,
  };

  const drawPack = (v: PackVisual) => {
    const file = { book, models, settings: parsed!.resolved };
    const show = parsed?.shows.find((s) => s.visual === visual);
    const subject = v.pick(file, show);
    return v.render({
      file,
      ...(subject !== undefined && { subject }),
      onBookChange: setBook,
      onModelChange: (model, next) => setModels((ms) => ms.map((m) => (m === model ? { ...m, data: next } : m))),
      showDiagnostics: false,
      maxWidth: width - 16,
      animateChanges,
      ...(v.stepsThrough && shown !== undefined && { at: shown }),
    });
  };

  return (
    <main>
      {/* A heading for screen readers; the visual itself is the page. */}
      <h1 className="sr-only">{heading(book)}</h1>
      <div className="visual">
        <Boundary
          resetKeys={[book, models, at, width]}
          fallback={
            <p className="empty" role="alert">
              This visual couldn&apos;t be drawn because of a bug in Entrypad. The details are in your browser&apos;s console.
            </p>
          }
        >
          <Fault />
          {pack ? drawPack(pack) : view[visual as CoreVisual]()}
        </Boundary>
      </div>
      {count > 0 && (!pack || pack.stepsThrough) && (
        <nav className="steps" aria-label="Step through the entries">
          {/* aria-disabled rather than disabled at either end: a disabled button would drop the focus to the page. */}
          <button type="button" id="prev" onClick={() => step(-1)} aria-disabled={at === 0 || undefined} aria-label="Previous entry">
            ←
          </button>
          <span id="position" aria-live="polite">
            {at >= count ? `All ${count} entries` : `${at} of ${count}`}
          </span>
          <button type="button" id="next" onClick={() => step(1)} aria-disabled={at >= count || undefined} aria-label="Next entry">
            →
          </button>
        </nav>
      )}
    </main>
  );
}

function Fault() {
  fault("embed", text);
  return null;
}

/** "T-accounts, Sunrise Bakery". */
const heading = (book: Book) => `${PACKS[visual]?.label ?? TITLES[visual as CoreVisual]}${book.name ? `, ${book.name}` : ""}`;

/** The page when there is no visual to show. */
function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main>
      <div className="empty" role={shared.kind === "none" ? undefined : "alert"}>
        <h1>{title}</h1>
        <p>{children}</p>
      </div>
    </main>
  );
}

function Page() {
  if (parsed) return <Player initial={parsed.book} />;
  if (refusal) return <Message title="This book is too large to show">{refusal}</Message>;
  if (shared.kind === "broken") {
    return (
      <Message title="This link couldn't be read">
        It may have been cut off when it was copied. Copy the embed link from the Entrypad editor again and use that instead.
      </Message>
    );
  }
  if (unreadable) {
    return (
      <Message title="This book couldn't be shown">
        Entrypad hit a bug while reading it. The details are in your browser&apos;s console.
      </Message>
    );
  }
  return <Message title="No book to show">This embed link has no book in it. Copy an embed link from the Entrypad editor and use that instead.</Message>;
}

// A title that says what the embed shows, for the tab and for a host page's frame.
const pageTitle = parsed
  ? heading(parsed.book)
  : refusal
    ? "This book is too large to show"
    : shared.kind === "broken"
      ? "This link couldn't be read"
      : unreadable
        ? "This book couldn't be shown"
        : "No book to show";
document.title = `${pageTitle} | Entrypad`;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HighlightProvider>
      <Page />
    </HighlightProvider>
  </StrictMode>,
);
