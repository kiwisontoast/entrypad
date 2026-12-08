import { matchAccount, parse } from "@entrypad/core";
import type { Book, EntrypadSettings, ParseResult } from "@entrypad/core";
import { CashFlow, EntryCards, Equation, Schedule, StatementFlow, TAccount, TrialBalance } from "@entrypad/react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/** The visuals an `entrypad` block can show, by the names `show` lines use. */
export const blockVisuals = ["t-accounts", "equation", "entry-cards", "trial-balance", "statement-flow", "cash-flow", "schedule"] as const;
export type BlockVisual = (typeof blockVisuals)[number];

export interface BlockOptions {
  /** The width the visuals fit inside, in pixels. They scale down on narrower screens. Default 720, also used for anything that isn't a positive number. */
  width?: number;
  /** The reader's settings; a `set` line in the block overrides them. */
  settings?: EntrypadSettings;
}

/** What a block draws: the visuals its `show` lines name, in order, or T-accounts when it names none. */
export function visualsFor(parsed: Pick<ParseResult, "shows">): BlockVisual[] {
  const named = parsed.shows.map((s) => s.visual).filter((v): v is BlockVisual => (blockVisuals as readonly string[]).includes(v));
  return named.length ? [...new Set(named)] : ["t-accounts"];
}

/** The accounts a `show t-accounts:` (or other) line names, as ids, if any. */
export function shownAccounts(parsed: ParseResult, visual: BlockVisual = "t-accounts"): string[] | undefined {
  const names = parsed.shows.filter((s) => s.visual === visual).flatMap((s) => s.options);
  const ids = names.map((n) => matchAccount(n, parsed.book.chart, parsed.resolved)?.id).filter((id): id is string => id !== undefined);
  return ids.length ? ids : undefined;
}

/** The cash flow method a `show cash-flow: direct` (or `indirect`) line asks for, if any. */
function shownMethod(parsed: ParseResult): "direct" | "indirect" | undefined {
  const options = parsed.shows.filter((s) => s.visual === "cash-flow").flatMap((s) => s.options.map((o) => o.toLowerCase()));
  return options.includes("direct") ? "direct" : options.includes("indirect") ? "indirect" : undefined;
}

/** One visual of a block, as a React element. Live when `onBookChange` is given, otherwise plain SVG. */
export function blockVisual(visual: BlockVisual, parsed: ParseResult, book: Book, width: number, onBookChange?: (book: Book) => void): ReactElement {
  const live = onBookChange !== undefined;
  const common = { book, maxWidth: width, showDiagnostics: false, ...(live ? { onBookChange } : { staticRender: true }) };
  const accounts = shownAccounts(parsed, visual);
  const method = shownMethod(parsed);
  switch (visual) {
    case "t-accounts":
      return <TAccount {...common} {...(accounts && { accounts })} />;
    case "entry-cards":
      return <EntryCards {...common} byMonth={parsed.resolved.display.cardsByMonth} />;
    case "equation":
      return <Equation book={book} maxWidth={width} showDiagnostics={false} />;
    case "trial-balance":
      return <TrialBalance book={book} maxWidth={width} showDiagnostics={false} {...(accounts && { accounts })} />;
    case "statement-flow":
      return <StatementFlow {...common} />;
    case "cash-flow":
      // The method switch and step buttons are page controls; a static figure leaves them out.
      return <CashFlow {...common} settings={parsed.resolved} controls={live} {...(method && { method })} />;
    case "schedule":
      return <Schedule {...common} settings={parsed.resolved} controls={live} />;
  }
}

/** Text made safe to put in HTML, between tags or in a quoted attribute. */
export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The width option as a number of pixels. Options often come from a config
 * file, so a width that isn't a positive number falls back to the default
 * rather than going into the HTML as written.
 */
const widthOf = (width: unknown) => (typeof width === "number" && Number.isFinite(width) && width > 0 ? width : 720);

/**
 * Renders the text of an `entrypad` code block as HTML: a `<figure>` with
 * each visual drawn as plain SVG, so the page reads well with no script at
 * all. The block's text rides along in `data-entrypad-source`, and
 * `@entrypad/markdown/client` turns the figures live in the browser.
 * Squiggles never appear: a block is a finished visual, not an editor.
 */
export function renderBlock(source: string, options: BlockOptions = {}): string {
  const width = widthOf(options.width);
  const parsed = parse(source, options.settings);
  const parts = visualsFor(parsed).map(
    (v) => `<div class="entrypad-visual" data-visual="${v}">${renderToStaticMarkup(blockVisual(v, parsed, parsed.book, width))}</div>`,
  );
  return `<figure class="entrypad" data-entrypad-source="${escapeHtml(source)}" data-entrypad-width="${width}">${parts.join("")}</figure>\n`;
}
