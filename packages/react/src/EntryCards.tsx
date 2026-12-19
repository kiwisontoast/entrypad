import { entryMonths, monthOfEntry } from "@entrypad/core";
import type { Book, Diagnostic, Entry, EntryMonth, Line } from "@entrypad/core";
import { DraggableRenderer, translate } from "dragology";
import type { Draggable, Svgx } from "dragology";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactElement } from "react";
import { useHighlight } from "./highlight.js";
import type { Highlight } from "./highlight.js";
import type { Theme } from "./theme.js";
import {
  closestWith,
  DRAG_HANDLE,
  entryAttrs,
  highlightHandlers,
  hitArea,
  KEEP_CLICKS,
  money,
  outOfTabOrder,
  resolveTheme,
  squiggle,
  staticSvg,
  touchRow,
  useDragReporter,
  useLatest,
  useRedrawKey,
  useFindings,
  viewBook,
  VisualShell,
} from "./visual.js";
import type { InteractionProps, StaticProps, VisualProps } from "./visual.js";

export interface MonthProps {
  /**
   * In a book that spans several months, show one month's cards at a time,
   * with a month picker (`display.cardsByMonth`). On by default. A book
   * within one month is drawn the same either way.
   */
  byMonth?: boolean;
  /**
   * The month to show, as `YYYY-MM`. Without it (or when the book has no
   * entries that month) the cards start on the month of the last entry
   * shown when `at` is set, otherwise on the first month, and the picker
   * moves them from there.
   */
  month?: string;
  /** Called with the month (`YYYY-MM`) the reader picks. */
  onMonthChange?: (month: string) => void;
}

export type EntryCardsProps = VisualProps & InteractionProps & StaticProps & MonthProps;

interface CState {
  book: Book;
  highlight: Highlight | null;
}

// Layout, in SVG user units.
const PAD = 16;
const GAP = 16;
const CARD_W = 320;
/** The narrowest a card gets, on a phone, before the visual scrolls instead. */
const CARD_MIN = 256;
const HEAD_H = 44;
/** Baseline of the first line, below the memo. */
const FIRST_LINE = HEAD_H + 14;
const ROW_H = 20;
const FOOT = 12;
/** Where debit and credit names start. */
const DR_X = 14;
const CR_X = 40;
/** The smallest a target may be in either direction (WCAG 2.5.8). */
const TARGET = 24;

/** Where the two amount columns end on a card of this width, and the line between them that decides a dragged line's side. */
function columns(cardW: number) {
  const drRight = cardW - 96;
  const crRight = cardW - 16;
  return { drRight, crRight, split: (drRight + crRight) / 2 - 30 };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const showDate = (iso?: string) => (iso ? `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : "No date");
/** "2026-03" as "March 2026". */
const monthName = (key: string) => `${MONTH_NAMES[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}`;

/** Keys that move to the previous or next month while the cards have focus. */
const MONTH_KEYS: Record<string, -1 | 1> = { ArrowLeft: -1, PageUp: -1, ArrowRight: 1, PageDown: 1 };

export const cardId = (entryId: string) => `card-${entryId}`;
export const cardLineId = (entryId: string, index: number) => `cl-${entryId}-${index}`;
const zoneId = (entryId: string, side: Line["side"]) => `zone-${entryId}-${side}`;

const cardHeight = (e: Entry, rowH: number) => FIRST_LINE + Math.max(1, e.lines.length) * rowH - rowH + FOOT + 8;

interface Placed {
  entry: Entry;
  x: number;
  y: number;
  h: number;
}

/** Lines are `rowH` apart: 20 on the desktop, `targetSize` (at least 24) with touch-sized targets. */
function place(entries: readonly Entry[], maxWidth: number, rowH = ROW_H): { placed: Placed[]; width: number; height: number; cardW: number; rowH: number } {
  // Narrower cards on a phone, so the visual fits the screen (WCAG 1.4.10).
  const cardW = Math.max(CARD_MIN, Math.min(CARD_W, Math.floor(maxWidth - 2 * PAD)));
  const cols = Math.max(1, Math.min(entries.length || 1, Math.floor((maxWidth - 2 * PAD + GAP) / (cardW + GAP))));
  const placed: Placed[] = [];
  let y = PAD;
  for (let i = 0; i < entries.length; i += cols) {
    const row = entries.slice(i, i + cols);
    const h = Math.max(...row.map((e) => cardHeight(e, rowH)));
    row.forEach((entry, j) => placed.push({ entry, x: PAD + j * (cardW + GAP), y, h }));
    y += h + GAP;
  }
  const width = 2 * PAD + cols * (cardW + GAP) - GAP;
  return { placed, width, height: Math.max(y - GAP + PAD, 2 * PAD + HEAD_H), cardW, rowH };
}

/** A copy of the book with one line moved to the other side. */
export function flipSide(book: Book, entryId: string, index: number): Book {
  return {
    ...book,
    entries: book.entries.map((e) =>
      e.id !== entryId ? e : { ...e, lines: e.lines.map((l, i) => (i === index ? { ...l, side: l.side === "dr" ? "cr" : "dr" } : l)) },
    ),
  };
}

interface FrameProps {
  date: string;
  memo: string;
  tags: string;
  width: number;
  height: number;
  lit: boolean;
  theme: Theme;
}

/** The parts of a card that don't move during a drag. As a memoised component it is opaque to Dragology, so it isn't walked or blended on every frame. */
const CardFrame = memo(function CardFrame(props: FrameProps) {
  return <g ref={outOfTabOrder}>{cardFrame(props)}</g>;
});

function cardFrame({ date, memo, tags, width, height, lit, theme }: FrameProps): Svgx {
  const maxChars = Math.floor((width - 80) / 6.6);
  return (
    <g>
      <rect width={width} height={height} rx={8} fill={theme.surface} stroke={lit ? theme.accent : theme.border} strokeWidth={lit ? 1.5 : 1} />
      <text transform={translate(14, 20)} fontSize={11} fontWeight={600} fill={theme.muted} letterSpacing={0.4}>
        {date.toUpperCase()}
      </text>
      <text transform={translate(width - 14, 20)} textAnchor="end" fontSize={11} fill={theme.muted}>
        {tags}
      </text>
      <text transform={translate(14, 36)} fontSize={12.5} fontWeight={600} fill={theme.ink}>
        {memo.length > maxChars ? memo.slice(0, maxChars - 1) + "…" : memo}
      </text>
    </g>
  );
}

function makeDraggable(
  layout: ReturnType<typeof place>,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRenderState: () => void,
): Draggable<CState> {
  const cardW = layout.cardW;
  const { drRight: DR_RIGHT, crRight: CR_RIGHT, split: SPLIT } = columns(cardW);
  return ({ state, d, draggedId }) => {
    onRenderState();
    const names = new Map(state.book.chart.map((a) => [a.id, a.name]));
    const z = (id: string) => (draggedId === id ? "/1" : false);

    const drawLine = (entry: Entry, line: Line, index: number, origin: Placed): Svgx => {
      const id = cardLineId(entry.id, index);
      const name = names.get(line.account) ?? line.account;
      const lit = state.highlight?.entry === entry.id;
      const focus = lit && state.highlight?.line === index;
      const amount = line.blank && !line.inferred ? "" : money(line.amount, state.book);
      const side = line.side === "dr" ? "debit" : "credit";
      const other = line.side === "dr" ? "credit" : "debit";
      const x = line.side === "dr" ? DR_X : CR_X;
      const right = line.side === "dr" ? DR_RIGHT : CR_RIGHT;
      // A credit's name may run under the empty debit column.
      const maxChars = Math.floor(((line.side === "dr" ? DR_RIGHT : CR_RIGHT) - 72 - x) / 6.2);
      return (
        <g
          id={id}
          transform={translate(origin.x, origin.y + FIRST_LINE + index * layout.rowH)}
          dragologyZIndex={z(id)}
          {...entryAttrs(entry.id, index)}
          {...(editable && {
            ...DRAG_HANDLE,
            ...KEEP_CLICKS,
            tabIndex: 0,
            role: "button",
            dragologyOnDrag: () =>
              d
                .closest([d.dropTarget(zoneId(entry.id, line.side === "dr" ? "cr" : "dr"), { ...state, book: flipSide(state.book, entry.id, index) })])
                .whenFar(state)
                .withFloating(),
          })}
        >
          {/* A <title>, not aria-label: Dragology can't blend two different strings between states. */}
          {/* Which key to press only where a keyboard is likely: touch-sized rows mean a touch layout. */}
          <title>{`${name}, ${side}${amount ? ` ${amount}` : ""}${editable && layout.rowH === ROW_H ? `. Press Enter to make it a ${other}.` : ""}`}</title>
          {/* At least 24 tall to point at (WCAG 2.5.8); it reaches down under the next line, which covers it there. */}
          {/* With touch-sized rows the area is the whole row, so neighbours touch but never overlap. */}
          {editable && (layout.rowH === ROW_H ? hitArea(6, -14, cardW - 12, TARGET) : hitArea(6, -4 - layout.rowH / 2, cardW - 12, layout.rowH))}
          <rect x={6} y={-14} width={cardW - 12} height={ROW_H - 1} rx={3} fill={focus || draggedId === id ? theme.accentSoft : "transparent"} />
          <text transform={translate(x, 0)} fontSize={12} fill={theme.ink}>
            {name.length > maxChars ? name.slice(0, maxChars - 1) + "…" : name}
          </text>
          <text
            transform={translate(right, 0)}
            textAnchor="end"
            fontSize={12}
            fill={line.inferred ? theme.muted : theme.ink}
            {...(line.inferred && { fontStyle: "italic" })}
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {amount}
          </text>
        </g>
      );
    };

    const drawCard = (p: Placed): Svgx => {
      const { entry } = p;
      const lit = state.highlight?.entry === entry.id;
      const frame: FrameProps = {
        date: showDate(entry.date),
        memo: entry.memo ?? "",
        tags: (entry.tags ?? []).join(", "),
        width: cardW,
        height: p.h,
        lit,
        theme,
      };
      const linesTop = p.y + FIRST_LINE - 16;
      const linesH = Math.max(1, entry.lines.length) * layout.rowH + 4;
      return (
        <g id={cardId(entry.id)}>
          <g id={`frame-${entry.id}`} transform={translate(p.x, p.y)}>
            <title>{`${frame.date}, ${frame.memo}`}</title>
            {/* Dragology can't see inside components, so this invisible box keeps the card's size. */}
            <rect width={cardW} height={p.h} fill="none" />
            {frames ? <CardFrame {...frame} /> : cardFrame(frame)}
          </g>
          <rect id={zoneId(entry.id, "dr")} transform={translate(p.x, linesTop)} width={SPLIT} height={linesH} fill="none" />
          <rect id={zoneId(entry.id, "cr")} transform={translate(p.x + SPLIT, linesTop)} width={cardW - SPLIT} height={linesH} fill="none" />
          {entry.lines.map((line, i) => drawLine(entry, line, i, p))}
        </g>
      );
    };

    // Squiggles: under the memo for a finding about the whole entry, under
    // the account name for one about a line. Each carries the layer marker.
    const placedById = new Map(layout.placed.map((p) => [p.entry.id, p]));
    const squiggles: Svgx[] = [];
    // Ids come from the finding, not its position in the list, so a squiggle
    // never takes over another's id (and its different code and shape) when
    // the cards change month: Dragology can't blend two different strings.
    const seen = new Map<string, number>();
    findings.forEach((f) => {
      const p = f.target.entry ? placedById.get(f.target.entry) : undefined;
      if (!p) return;
      const base = `dx-card-${f.code}-${p.entry.id}-${f.target.line ?? "entry"}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const onLine = f.target.line !== undefined && f.target.line < p.entry.lines.length;
      const line = onLine ? p.entry.lines[f.target.line!] : undefined;
      const x = p.x + (line ? (line.side === "dr" ? DR_X : CR_X) : 14);
      const y = p.y + (line ? FIRST_LINE + f.target.line! * layout.rowH + 4 : 40);
      squiggles.push(
        <path
          id={n ? `${base}-${n}` : base}
          data-entrypad-layer="diagnostics"
          data-code={f.code}
          transform={translate(x, y)}
          d={squiggle(line ? 110 : cardW - 28)}
          fill="none"
          stroke={theme[f.severity]}
          strokeWidth={1.25}
        >
          <title>{f.message}</title>
        </path>,
      );
    });

    return (
      <g>
        <rect width={layout.width} height={layout.height} fill={theme.canvas} />
        {layout.placed.map(drawCard)}
        <g id="card-diagnostics" data-entrypad-layer="diagnostics" dragologyZIndex={2}>
          {squiggles}
        </g>
      </g>
    );
  };
}

/** The month picker's look: small, quiet controls in the visual's own font. */
function pickerStyles(theme: Theme) {
  const control: CSSProperties = {
    font: `13px/1.3 ${theme.font}`,
    color: theme.ink,
    background: theme.surface,
    border: `1px solid ${theme.border}`,
    borderRadius: 6,
  };
  return {
    row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, margin: "0 0 8px" } satisfies CSSProperties,
    button: (enabled: boolean): CSSProperties => ({
      ...control,
      padding: "4px 10px",
      minWidth: 32,
      cursor: enabled ? "pointer" : "default",
      ...(!enabled && { color: theme.border }),
    }),
    select: { ...control, padding: "4px 6px", cursor: "pointer" } satisfies CSSProperties,
    count: { font: `13px/1.3 ${theme.font}`, color: theme.muted, marginLeft: 4 } satisfies CSSProperties,
  };
}

const entriesLabel = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;

interface PickerProps {
  months: readonly EntryMonth[];
  index: number;
  theme: Theme;
  onPick: (key: string) => void;
}

/**
 * Previous and next buttons around a list of the book's months. The buttons
 * stay focusable at either end (marked aria-disabled), so focus is never
 * lost to the page when the last month is reached.
 */
function MonthPicker({ months, index, theme, onPick }: PickerProps): ReactElement {
  const st = pickerStyles(theme);
  const prev = months[index - 1];
  const next = months[index + 1];
  const current = months[index]!;
  return (
    <div role="group" aria-label="Month" data-entrypad-months="" style={st.row}>
      <button type="button" data-entrypad-month-step="previous" aria-label="Previous month" {...(!prev && { "aria-disabled": true })} style={st.button(!!prev)} onClick={() => prev && onPick(prev.key)}>
        ←
      </button>
      <select aria-label="Month to show" value={current.key} style={st.select} onChange={(e) => onPick(e.target.value)}>
        {months.map((m) => (
          <option key={m.key} value={m.key}>
            {monthName(m.key)}
          </option>
        ))}
      </select>
      <button type="button" data-entrypad-month-step="next" aria-label="Next month" {...(!next && { "aria-disabled": true })} style={st.button(!!next)} onClick={() => next && onPick(next.key)}>
        →
      </button>
      <span role="status" style={st.count}>
        {entriesLabel(current.entries.length)}
      </span>
    </div>
  );
}

/** The findings the cards draw: those about an entry or one of its lines. */
const drawnHere = (f: Diagnostic) => f.target.entry !== undefined;

/**
 * Each entry as a card: date, memo, tags, then its debit and credit lines.
 * Drag a line across to the other amount column to flip its side, or focus
 * it and press Enter.
 *
 * When the book spans several months the cards show one month at a time
 * (unless `byMonth` is off), with a month picker; the left and right arrow
 * keys, or Page Up and Page Down, change the month while the cards or the
 * picker have focus. A year of cards drawn at once is thousands of elements,
 * which makes every keystroke in the editor slow.
 */
export function EntryCards(props: EntryCardsProps) {
  const {
    book,
    onBookChange,
    showDiagnostics = false,
    at,
    maxWidth = 1200,
    staticPartsAsComponents = true,
    animateChanges = true,
    singlePointerDrags = true,
    touchScroll = true,
    onDragStatus,
    byMonth = true,
  } = props;
  const theme = resolveTheme(props.theme);
  const view = useMemo(() => viewBook(book, at), [book, at]);
  const findings = useFindings(view, props.diagnostics, showDiagnostics, drawnHere);
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);

  // The months to page through; none when the cards all fit in one.
  const months = useMemo(() => {
    const all = byMonth ? entryMonths(view.entries) : [];
    return all.length > 1 ? all : [];
  }, [byMonth, view.entries]);
  // The reader's own pick, kept while the step-through position stays put.
  const [own, setOwn] = useState<{ month: string; at: number | undefined } | null>(null);
  const has = (key: string | undefined) => key !== undefined && months.some((m) => m.key === key);
  const last = view.entries[view.entries.length - 1];
  const fallback = at !== undefined && last ? monthOfEntry(view.entries, last.id) : months[0]?.key;
  const month = !months.length
    ? undefined
    : has(props.month)
      ? props.month
      : own && own.at === at && has(own.month)
        ? own.month
        : has(fallback)
          ? fallback
          : months[0]!.key;
  const index = months.findIndex((m) => m.key === month);
  const shown = index === -1 ? view.entries : months[index]!.entries;

  const wrapper = useRef<HTMLDivElement>(null);
  // Set when a key changes the month while a card line has focus: the line
  // is gone, so focus moves to the first line of the new month.
  const focusFirstLine = useRef(false);
  useEffect(() => {
    if (!focusFirstLine.current) return;
    focusFirstLine.current = false;
    let tries = 0;
    // Dragology may still be replacing elements while it draws the change, so try for a few frames.
    const attempt = () => {
      const el = wrapper.current?.querySelector<SVGElement>("[data-entrypad-line][tabindex]");
      el?.focus();
      if (document.activeElement !== el && ++tries < 12) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
  });

  const pick = (key: string) => {
    if (key === month) return;
    setOwn({ month: key, at });
    props.onMonthChange?.(key);
  };

  const rowH = touchRow(ROW_H, props.targetSize);
  const layout = useMemo(() => place(shown, maxWidth, rowH), [shown, maxWidth, rowH]);
  const editable = onBookChange !== undefined && !props.staticRender;
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const draggable = useMemo(
    () => makeDraggable(layout, findings, theme, staticPartsAsComponents, editable, () => onRender.current?.()),
    [layout, findings, theme, staticPartsAsComponents, editable],
  );
  // The renderer draws the view, though only the month's cards are placed;
  // changes are applied to the whole book.
  const state = useMemo<CState>(() => ({ book: view, highlight: store.value }), [view, store.value]);
  const apply = (next: Book) => {
    if (next === view) return;
    // Entries after `at` aren't drawn, so carry them over unchanged.
    onBookChange?.({ ...next, entries: [...next.entries, ...book.entries.slice(next.entries.length)] });
  };

  /** Moves the line under an event to the other side. */
  const flipAt = (target: EventTarget | null) => {
    const el = closestWith(target, "entrypad-line");
    if (!el) return false;
    apply(flipSide(view, el.getAttribute("data-entrypad-entry")!, Number(el.getAttribute("data-entrypad-line"))));
    return true;
  };
  // Keys are handled on the container, from the line's data attributes (see entryAttrs). A click
  // doesn't flip a line: a stray click silently reversing a debit is too risky.
  // A host page offers the single-pointer way through onSelect, as the editor's tap action bar does.
  const handlers = {
    ...highlightHandlers(store),
    onKeyDown: (e: KeyboardEvent) => {
      const by = MONTH_KEYS[e.key];
      if (by && months.length && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        // Keep the keys from also scrolling the page or stepping a page's entries.
        e.preventDefault();
        e.stopPropagation();
        const next = months[index + by];
        if (!next) return;
        if (closestWith(e.target, "entrypad-line")) focusFirstLine.current = true;
        pick(next.key);
        return;
      }
      if (!editable || (e.key !== "Enter" && e.key !== " ")) return;
      if (flipAt(e.target)) e.preventDefault();
    },
  };

  const label = month ? `Journal entries, ${monthName(month)}` : "Journal entries";

  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const dropped = useLatest((s: CState) => apply(s.book));
  const status = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));
  const redraw = useRedrawKey([book, at, month], animateChanges);

  if (props.staticRender) {
    const svg = staticSvg(draggable, state, layout.width, layout.height, theme, label);
    if (!month) return svg;
    // No picker on a static page: a caption says which month this is.
    return (
      <div style={{ display: "inline-block", maxWidth: "100%" }}>
        <p style={{ ...pickerStyles(theme).count, margin: "0 0 8px", marginLeft: 0 }}>
          {`${monthName(month)}, ${entriesLabel(shown.length)} (month ${index + 1} of ${months.length})`}
        </p>
        {svg}
      </div>
    );
  }

  return (
    <VisualShell
      label={label}
      theme={theme}
      singlePointerDrags={singlePointerDrags}
      touchScroll={touchScroll}
      fingerDrags={props.fingerDrags}
      onSelect={props.onSelect}
      onAbort={() => report("idle")}
      handlers={handlers}
    >
      {(epoch) => (
        <div ref={wrapper}>
          {index !== -1 && <MonthPicker months={months} index={index} theme={theme} onPick={pick} />}
          <DraggableRenderer<CState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={layout.width}
            height={layout.height}
            onDropState={dropped}
            onDragStatus={status}
          />
        </div>
      )}
    </VisualShell>
  );
}
