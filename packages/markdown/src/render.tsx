import { matchAccount, parse } from "@entrypad/core";
import type { Book, EntrypadSettings, ParseResult } from "@entrypad/core";
import { CashFlow, EntryCards, Equation, Schedule, StatementFlow, TAccount, TrialBalance } from "@entrypad/react";
import type { PackVisual } from "@entrypad/react";
import { useState } from "react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/** Core's visuals an `entrypad` block can show, by the names `show` lines use. Packs add theirs with `registerBlockVisuals`. */
export const blockVisuals = ["t-accounts", "equation", "entry-cards", "trial-balance", "statement-flow", "cash-flow", "schedule"] as const;
export type BlockVisual = (typeof blockVisuals)[number];

const packVisuals = new Map<string, PackVisual>();

/**
 * Lets blocks show a pack's visuals by their `show` names, such as the
 * finance pack's `show npv`. Register the pack with core too, so its blocks
 * are read, and do both wherever blocks are drawn: on the server for
 * `renderBlock` and in the browser for `hydrateEntrypad`.
 *
 *     registerPack(financePack);
 *     registerBlockVisuals(financeVisuals);
 */
export function registerBlockVisuals(visuals: Readonly<Record<string, PackVisual>>): void {
  for (const [name, visual] of Object.entries(visuals)) {
    if ((blockVisuals as readonly string[]).includes(name)) throw new Error(`"${name}" is one of core's visuals`);
    packVisuals.set(name, visual);
  }
}

/** Removes visuals `registerBlockVisuals` added, by name. */
export function unregisterBlockVisuals(visuals: Readonly<Record<string, PackVisual>>): void {
  for (const name of Object.keys(visuals)) packVisuals.delete(name);
}

/** Whether a block can show a visual of this name: core's, or a registered pack's. */
export const isBlockVisual = (name: string | undefined): name is string =>
  name !== undefined && ((blockVisuals as readonly string[]).includes(name) || packVisuals.has(name));

export interface BlockOptions {
  /** The width the visuals fit inside, in pixels. They scale down on narrower screens. Default 720, also used for anything that isn't a positive number. */
  width?: number;
  /** The reader's settings; a `set` line in the block overrides them. */
  settings?: EntrypadSettings;
}

/** What a block draws: the visuals its `show` lines name (core's and registered packs'), in order, or T-accounts when it names none. */
export function visualsFor(parsed: Pick<ParseResult, "shows">): string[] {
  const named = parsed.shows.map((s) => s.visual).filter(isBlockVisual);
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

/**
 * A pack's visual in a block: the subject its first `show` line picks.
 * Drags change the model's inputs or the book for this reader only.
 */
function PackBlock({ name, visual, parsed, book, width, onBookChange }: { name: string; visual: PackVisual; parsed: ParseResult; book: Book; width: number; onBookChange?: ((book: Book) => void) | undefined }) {
  const [models, setModels] = useState(parsed.models);
  const live = onBookChange !== undefined;
  const file = { book, models, settings: parsed.resolved };
  const subject = visual.pick(file, parsed.shows.find((s) => s.visual === name));
  return visual.render({
    file,
    ...(subject !== undefined && { subject }),
    maxWidth: width,
    showDiagnostics: false,
    controls: live,
    ...(live
      ? { onBookChange, onModelChange: (model, next) => setModels((ms) => ms.map((m) => (m === model ? { ...m, data: next } : m))) }
      : { staticRender: true }),
  });
}

/** One visual of a block, as a React element. Live when `onBookChange` is given, otherwise plain SVG. */
export function blockVisual(visual: BlockVisual | (string & {}), parsed: ParseResult, book: Book, width: number, onBookChange?: (book: Book) => void): ReactElement {
  const pack = packVisuals.get(visual);
  if (pack) return <PackBlock name={visual} visual={pack} parsed={parsed} book={book} width={width} onBookChange={onBookChange} />;
  const live = onBookChange !== undefined;
  const common = { book, maxWidth: width, showDiagnostics: false, ...(live ? { onBookChange } : { staticRender: true }) };
  const accounts = shownAccounts(parsed, visual as BlockVisual);
  const method = shownMethod(parsed);
  switch (visual as BlockVisual) {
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
    default:
      // A name no visual answers to draws nothing.
      return <></>;
  }
}

/** What a visual that fails to draw shows instead, so one bad block doesn't stop the rest of the page. */
export const FAILED_NOTE = "This visual couldn't be drawn.";

/**
 * One visual as static markup, or the failure note when drawing it throws.
 * The visuals flag what they can't draw rather than throwing, but a block
 * on a page is the author's text, so nothing in it may stop the page.
 */
function visualMarkup(v: string, parsed: ParseResult, width: number): string {
  try {
    return renderToStaticMarkup(blockVisual(v, parsed, parsed.book, width));
  } catch {
    return `<p class="entrypad-failed" role="note">${FAILED_NOTE}</p>`;
  }
}

/**
 * The attribute `renderBlock` writes on every figure it draws, and the only
 * figures `hydrateEntrypad` takes over. It has no `data-` prefix on purpose:
 * HTML sanitisers keep `data-` attributes by default but drop names they
 * don't know, so HTML a page lets its visitors write can't pass for a figure.
 */
export const FIGURE_MARKER = "entrypad-figure";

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
  const parts = visualsFor(parsed).map((v) => `<div class="entrypad-visual" data-visual="${escapeHtml(v)}">${visualMarkup(v, parsed, width)}</div>`);
  return `<figure class="entrypad" ${FIGURE_MARKER} data-entrypad-source="${escapeHtml(source)}" data-entrypad-width="${width}">${parts.join("")}</figure>\n`;
}
