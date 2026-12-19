import { parse, toCents } from "@entrypad/core";
import type { Book } from "@entrypad/core";
import { CashFlow, EntryCards, Equation, HighlightProvider, PostingBoard, Schedule, StatementFlow, TAccount, TrialBalance } from "@entrypad/react";
import type { BoardValue } from "@entrypad/react";
import { StrictMode, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import bakery from "../../../../examples/sunrise-bakery.entrypad?raw";
import { bookUrl } from "../share.js";
import { GalleryCard, Island } from "./parts.js";
import { startMetrics, track } from "../metrics.js";
import { useSystemReducedMotion } from "../motion.js";
import "../typography.js";
import "./home.css";

/**
 * The landing page. The text is plain HTML in home/index.html, so it reads
 * without JavaScript; each live figure is a small React island mounted here.
 */

startMetrics();

const SAMPLE = `book "Sunrise Bakery" period 2026-01-01..2026-01-31

Jan 1  Owner invests cash
  Cash                25,000
      Common Stock                      25,000

Jan 3  Buy ovens, half cash, half note   [investing]
  Equipment           12,000
      Cash                               6,000
      Notes Payable                      6,000

Jan 9  Cash sales for the week
  Cash                 3,654
      Sales Revenue                      3,654

Jan 31 Depreciation on the ovens   [adjusting]
  Depreciation Expense   200
      Accumulated Depreciation, Equipment  200
`;

const DEV_EXAMPLE = `import { parse, TAccount } from "entrypad";
import { useState } from "react";

const text = \`Jan 1  Owner invests cash
  Cash            10,000
      Common Stock         10,000\`;

export function Books() {
  const [book, setBook] = useState(() => parse(text).book);
  return <TAccount book={book} onBookChange={setBook} />;
}`;

function mount(id: string, node: ReactNode): void {
  const el = document.getElementById(id);
  if (el) createRoot(el).render(<StrictMode>{node}</StrictMode>);
}

/**
 * Runs `start` once an element comes within a screen of view, so a phone
 * isn't busy drawing a dozen live visuals before the first one can be
 * touched.
 */
function whenNear(id: string, start: () => void): void {
  const el = document.getElementById(id);
  if (!el) return;
  if (!("IntersectionObserver" in window)) return start();
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      start();
    },
    { rootMargin: "400px 0px" },
  );
  observer.observe(el);
}

/** Mounts a figure once it comes within a screen of view. */
const mountNear = (id: string, node: ReactNode) => whenNear(id, () => mount(id, node));

// The hero: three unposted cards and four T-accounts.

function heroStart(): BoardValue {
  const book = parse(`Jan 1  Owner invests cash
  Cash  10,000
      Common Stock  10,000
`).book;
  return {
    book,
    drafts: [
      { id: "rent", memo: "Pay January rent", amount: toCents(1_200), fixed: { account: "cash", side: "cr" } },
      { id: "supplies", memo: "Buy supplies on account", amount: toCents(450), fixed: { account: "accounts-payable", side: "cr" } },
      { id: "pay", memo: "Pay the supplier", amount: toCents(450), fixed: { account: "accounts-payable", side: "dr" } },
    ],
  };
}

function Hero() {
  const [value, setValue] = useState(heroStart);
  useEffect(() => {
    const button = document.getElementById("hero-reset");
    const reset = () => setValue(heroStart());
    button?.addEventListener("click", reset);
    return () => button?.removeEventListener("click", reset);
  }, []);
  return (
    <Island>
      {(width) => (
        <PostingBoard
          {...value}
          onChange={setValue}
          accounts={["cash", "supplies", "accounts-payable", "rent-expense"]}
          showDiagnostics={false}
          maxWidth={width}
          idPrefix="hero-"
        />
      )}
    </Island>
  );
}

// How it works: the same short book, as text, as T-accounts, and live.

const sampleBook = parse(SAMPLE).book;
const STEP_ACCOUNTS = ["cash", "equipment", "notes-payable", "sales-revenue"];

function StepDrag() {
  const [book, setBook] = useState<Book>(sampleBook);
  // A device that asks for reduced motion gets each change drawn at once, here and in the galleries.
  const animateChanges = !useSystemReducedMotion();
  return (
    <Island>{(width) => <TAccount book={book} onBookChange={setBook} accounts={STEP_ACCOUNTS} maxWidth={width} idPrefix="drag-" animateChanges={animateChanges} />}</Island>
  );
}

// The gallery: each visual on the bakery's month, live in place.

const bakeryBook = parse(bakery).book;
const bakeryLink = bookUrl("/editor/", bakery);

function Gallery() {
  const [book, setBook] = useState<Book>(bakeryBook);
  const animateChanges = !useSystemReducedMotion();
  return (
    <HighlightProvider>
      <GalleryCard card="t-accounts" href={bakeryLink} title="T-accounts" note="Every posting, a running total and the balance. Drag to reclassify or change an amount.">
        {(width) => (
          <TAccount book={book} onBookChange={setBook} accounts={["cash", "accounts-receivable", "sales-revenue", "rent-expense"]} maxWidth={width} animateChanges={animateChanges} />
        )}
      </GalleryCard>
      <GalleryCard card="equation" href={bakeryLink} title="The accounting equation" note="Assets against liabilities and equity, drawn to scale, with net income shown until it is closed.">
        {(width) => <Equation book={book} maxWidth={width} />}
      </GalleryCard>
      <GalleryCard card="entry-cards" href={bakeryLink} title="Journal entries" note="Each transaction as a card. Drag a line across to move it to the other side.">
        {(width) => <EntryCards book={book} onBookChange={setBook} at={3} maxWidth={width} animateChanges={animateChanges} />}
      </GalleryCard>
      <GalleryCard card="trial-balance" href={bakeryLink} title="Trial balance" note="Debit and credit balances with their totals. Rows light up when you point at an entry in another visual.">
        {(width) => <TrialBalance book={book} maxWidth={width} />}
      </GalleryCard>
      <GalleryCard
        wide
        card="statement-flow"
        href={bakeryLink}
        title="Financial statements"
        note="The income statement, retained earnings and the balance sheet, with net income carried through. Drag a revenue or expense figure to change it."
      >
        {(width) => <StatementFlow book={book} onBookChange={setBook} maxWidth={width} animateChanges={animateChanges} />}
      </GalleryCard>
      <GalleryCard card="cash-flow" href={bakeryLink} title="Cash flow statement" note="By the indirect or the direct method. Drag a cash entry to another section to change where it is reported.">
        {(width) => <CashFlow book={book} onBookChange={setBook} maxWidth={width} animateChanges={animateChanges} />}
      </GalleryCard>
      <GalleryCard card="schedule" href={bakeryLink} title="Depreciation schedule" note="Straight-line, double-declining balance or units of production. Drag the cost, salvage value or useful life on the chart.">
        {(width) => <Schedule book={book} onBookChange={setBook} maxWidth={width} animateChanges={animateChanges} />}
      </GalleryCard>
    </HighlightProvider>
  );
}

// Try it: a plain text box with the T-accounts and the equation under it.

function TryIt() {
  const [text, setText] = useState(SAMPLE);
  const book = parse(text).book;
  return (
    <div className="try">
      <label className="try-label" htmlFor="try-text">
        Journal entries
      </label>
      <textarea id="try-text" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} rows={18} />
      <HighlightProvider>
        <Island>{(width) => <TAccount book={book} maxWidth={width} idPrefix="try-" />}</Island>
        <Island>{(width) => <Equation book={book} maxWidth={Math.min(width, 520)} idPrefix="try-" />}</Island>
      </HighlightProvider>
      <a className="open" href={bookUrl("/editor/", text)} onClick={() => track("home-try-it")}>
        Open these entries in the full editor
      </a>
    </div>
  );
}

const stepText = document.getElementById("step-text");
if (stepText) stepText.textContent = SAMPLE.split("\n").slice(2).join("\n").trimEnd();
const devExample = document.getElementById("dev-example");
if (devExample) devExample.textContent = DEV_EXAMPLE;

mount("hero-demo", <Hero />);
// Every island on the page has its own id prefix, so no two elements share an id.
mountNear("step-books", <Island>{(width) => <TAccount book={sampleBook} accounts={STEP_ACCOUNTS} maxWidth={width} idPrefix="books-" />}</Island>);
mountNear("step-drag", <StepDrag />);
mountNear("gallery", <Gallery />);
mountNear("try", <TryIt />);
// The pack galleries load with their packs, which the rest of the page doesn't need, once they come near.
whenNear("finance-gallery", () => void import("./packs.js").then((m) => mount("finance-gallery", <m.FinanceGallery />)));
whenNear("intermediate-gallery", () => void import("./packs.js").then((m) => mount("intermediate-gallery", <m.IntermediateGallery />)));
whenNear("managerial-gallery", () => void import("./packs.js").then((m) => mount("managerial-gallery", <m.ManagerialGallery />)));
