import { formatCents, formatTerm } from "@entrypad/core";
import type { Book, Diagnostic } from "@entrypad/core";
import { useHighlight } from "@entrypad/react";
import type { InteractionProps, StaticProps, Theme, VisualProps } from "@entrypad/react";
import {
  amountStep,
  closestWith,
  DRAG_HANDLE,
  DraggableRenderer,
  handleArea,
  hitArea,
  KEEP_CLICKS,
  outOfTabOrder,
  renderStateReadOnly,
  resolveTheme,
  squiggle,
  staticSvg,
  STEPS,
  translate,
  useDragReporter,
  useFindings,
  useLatest,
  useRedrawKey,
  viewBook,
  VisualShell,
} from "@entrypad/react/pack-kit";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "@entrypad/react/pack-kit";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { formatPercent, toRate } from "@entrypad/core/exact";
import { loansOf, MAX_TERM, withLoan } from "../loan/loan.js";
import type { Loan } from "../loan/loan.js";
import { loanSchedule, loanYears } from "../loan/schedule.js";

export type LoanGrain = "year" | "payment";

export interface LoanScheduleProps extends Omit<VisualProps, "accounts">, InteractionProps, StaticProps {
  /** The loan to show, by id or name. Defaults to the book's first loan; with several, a menu picks another. */
  loan?: string;
  /** A row for each calendar year (the default) or each payment. The on-screen switch changes it. */
  grain?: LoanGrain;
  /** Show the loan menu and the yearly/by-payment switch above the schedule. On by default; exports leave them out. */
  controls?: boolean;
}

/** The scale of the chart, fixed for the length of a drag so a handle stays under the pointer. */
interface Axis {
  months: number;
  top: number;
}

interface LState {
  book: Book;
  loanId: string;
  grain: LoanGrain;
  axis: Axis;
}

type Handle = "principal" | "rate" | "term";
const HANDLE_NAMES: Record<Handle, string> = { principal: "Principal", rate: "Interest rate", term: "Term" };

const MAX_W = 760;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A rate handle step, in millionths: a quarter of a percent. */
const RATE_STEP = 2_500;
/** The highest rate the handles reach, in millionths: 30%. */
const MAX_RATE = 300_000;
/** Pixels of drag per rate step. */
const RATE_PIXELS = 8;

const monthIndex = (iso: string) => +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1);
const monthLabel = (i: number) => `${MONTHS[i % 12]} ${Math.floor(i / 12)}`;
const shortDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
/** Loan figures always show cents: a payment is made to the cent, even in a whole-dollar book. */
const money = (cents: number) => formatCents(cents, 2);
/** A figure as a screen reader should say it: "negative 1,200.00" rather than "(1,200.00)". */
const spoken = (cents: number) => (cents < 0 ? `negative ${money(-cents)}` : money(cents));

/** The smallest of 1, 2, 2.5 or 5 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

/** Room above the principal and beyond the term, so both can be dragged out. */
function axisFor(loan: Loan): Axis {
  return { months: Math.max(12, Math.ceil((loan.term * 1.4) / 12) * 12), top: niceCeil(Math.max(loan.principal, 100) * 1.3) };
}

/** The term moves a year at a time when it is written in years (or paid annually), otherwise a month. */
const termUnit = (loan: Loan) => (loan.payments === "annually" || loan.term % 12 === 0 ? 12 : 1);

/** The loan with one handle moved by a number of steps (the arrow keys), within its limits. */
export function nudgeLoan(loan: Loan, handle: Handle, steps: number): Loan {
  if (handle === "term") {
    const unit = termUnit(loan);
    return { ...loan, term: Math.max(unit, Math.min(MAX_TERM, loan.term + steps * unit)) };
  }
  if (handle === "rate") return { ...loan, rate: toRate(Math.max(0, Math.min(MAX_RATE, loan.rate + steps * RATE_STEP))) };
  const step = amountStep(loan.principal, 2);
  return { ...loan, principal: Math.max(step, loan.principal + steps * step) };
}

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotH: number;
  /** Right edges of the amount columns: opening, payment, interest, principal, closing (the first is left out when narrow). */
  cols: number[];
  colW: number;
}

function geometry(maxWidth: number): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 520;
  const pad = narrow ? 16 : 24;
  const right = width - pad - 8;
  const count = narrow ? 4 : 5;
  const colW = narrow ? Math.floor((width - 2 * pad - 64) / 4) : 100;
  const cols = Array.from({ length: count }, (_, i) => right - (count - 1 - i) * colW);
  return { width, pad, narrow, plotLeft: pad + (narrow ? 44 : 60), plotRight: width - pad - 16, plotTop: 104, plotH: narrow ? 150 : 180, cols, colW };
}

const ROW_H = 20;
const HEADER_H = 36;

const caption = (loan: Loan, payment: number, periods: number, first: string) =>
  `${money(loan.principal)} at ${formatPercent(loan.rate)}: ${periods} ${loan.payments === "monthly" ? "monthly" : "annual"} payment${periods === 1 ? "" : "s"} of ${money(payment)} from ${shortDate(first)}`;

interface TitleProps {
  name: string;
  width: number;
  theme: Theme;
}

/** The heading, which only changes when the loan does: a memoised static part, so Dragology doesn't walk it on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, width, theme }: TitleProps): Svgx {
  return (
    <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
      {`${name}: loan schedule`}
    </text>
  );
}

/** The book's date for the "now" marker: its last dated entry so far, or the end of its period. */
function bookDate(book: Book, at: number | undefined): string | undefined {
  if (at === undefined && book.period) return book.period.end;
  const dates = viewBook(book, at)
    .entries.map((e) => e.date)
    .filter((d): d is string => d !== undefined)
    .sort();
  return dates[dates.length - 1];
}

/**
 * Dragging a handle. The principal follows the pointer on the chart's fixed
 * scale in `amountStep`s, the term in whole years (or months, for a term
 * written in months), and the rate a quarter of a percent for every few
 * pixels up or down.
 */
function dragHandle(d: DragSpecBuilder<LState>, state: LState, loan: Loan, handle: Handle, g: Geometry): DragSpec<LState> {
  const { axis } = state;
  const perCent = g.plotH / axis.top;
  const perMonth = (g.plotRight - g.plotLeft) / axis.months;
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let origin: { x: number; y: number } | undefined;
    return (frame) => {
      const { x, y } = frame.pointer;
      origin ??= { x, y };
      let next: Loan;
      let key: number;
      if (handle === "term") {
        const unit = termUnit(loan);
        const months = loan.term + (x - origin.x) / perMonth;
        const term = Math.max(unit, Math.min(Math.floor(axis.months / unit) * unit, Math.round(months / unit) * unit));
        next = { ...loan, term };
        key = term;
      } else if (handle === "rate") {
        const rate = toRate(Math.max(0, Math.min(MAX_RATE, loan.rate + Math.round((origin.y - y) / RATE_PIXELS) * RATE_STEP)));
        next = { ...loan, rate };
        key = rate;
      } else {
        const step = amountStep(loan.principal, 2);
        const raw = loan.principal + (origin.y - y) / perCent;
        const principal = Math.max(step, Math.min(axis.top, loan.principal + Math.round((raw - loan.principal) / step) * step));
        next = { ...loan, principal };
        key = principal;
      }
      const dropState = { ...state, book: withLoan(state.book, next) };
      const preview = () => {
        let p = previews.get(key);
        if (!p) previews.set(key, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

const POINTS = 96;


function makeDraggable(maxWidth: number, at: number | undefined, findings: readonly Diagnostic[], theme: Theme, frames: boolean, editable: boolean, targetSize?: number): Draggable<LState> {
  const hs = handleArea(targetSize);
  return ({ state, d, draggedId }) => {
    const book = state.book;
    const loan = loansOf(book).find((l) => l.id === state.loanId);
    if (!loan) return <g />;
    const g = geometry(maxWidth);
    const width = g.width;
    const { axis } = state;
    // The date the visual shows: the book's end, or its latest entry while stepping through.
    const date = bookDate(book, at);
    const schedule = loanSchedule(loan, date);
    const per = loan.payments === "monthly" ? 1 : 12;
    const plotW = g.plotRight - g.plotLeft;
    const base = g.plotTop + g.plotH;
    const xAt = (months: number) => g.plotLeft + (Math.max(0, Math.min(axis.months, months)) / axis.months) * plotW;
    const yAt = (cents: number) => base - (Math.max(0, Math.min(axis.top, cents)) / axis.top) * g.plotH;
    const firstMonth = monthIndex(loan.from);

    // Balance after each payment, from the principal down to nothing, joined by straight lines.
    const closing = [loan.principal, ...schedule.rows.map((r) => r.closing)];
    const span = schedule.rows.length * per;
    const valueAt = (m: number) => {
      const k = Math.max(0, Math.min(schedule.rows.length, m / per));
      const lo = Math.floor(k);
      const hi = Math.min(schedule.rows.length, lo + 1);
      return closing[lo]! + (closing[hi]! - closing[lo]!) * (k - lo);
    };
    // A fixed number of points, so the line can blend between any two states.
    const pts = Array.from({ length: POINTS + 1 }, (_, i) => (i / POINTS) * span);
    const line = pts.map((m, i) => `${i ? "L" : "M"}${xAt(m).toFixed(1)} ${yAt(valueAt(m)).toFixed(1)}`).join("");
    const area = `${line}L${xAt(span).toFixed(1)} ${base}L${g.plotLeft} ${base}Z`;

    // Axis ticks: every year on a long axis, every quarter or half on a short one.
    const every = axis.months > 36 ? 12 : axis.months > 18 ? 6 : 3;
    const ticks: number[] = [];
    for (let m = 0; m <= axis.months; m += every) ticks.push(m);
    const labelEvery = Math.ceil((8 * 6 + 10) / ((every / axis.months) * plotW));
    const yTicks = [0, axis.top / 2, axis.top];

    const now = date ? monthIndex(date) - firstMonth + (+date.slice(8, 10) >= +loan.from.slice(8, 10) ? 0 : -1) : undefined;
    const showNow = date !== undefined && now !== undefined && now >= 0 && now <= axis.months && date > loan.from;

    const principalY = yAt(loan.principal);
    const z = (id: string) => (draggedId === id ? "/1" : 4);
    const handleAttrs = (handle: Handle, value: number, min: number, max: number) => ({
      ...(editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...STEPS,
        "data-entrypad-handle": handle,
        tabIndex: 0,
        role: "slider",
        // A fixed name per handle, since Dragology mustn't see an attribute change between two strings; the value is in aria-valuenow and the <title>.
        "aria-label": HANDLE_NAMES[handle],
        "aria-valuenow": value,
        "aria-valuemin": min,
        "aria-valuemax": max,
        dragologyOnDrag: () => dragHandle(d, state, loan, handle, g),
      }),
    });
    const hint = (what: string, keys: string) => (editable ? `. Drag it, press the ${keys} arrow keys, or click it for minus and plus buttons, to change the ${what}.` : "");

    // The table: a row per calendar year or per payment.
    const tableTop = base + 58;
    const rowsTop = tableTop + HEADER_H;
    type Row = { id: number; label: string; title: string; current: boolean; values: number[] };
    const pick = (opening: number, payment: number, interest: number, principal: number, closingBalance: number) =>
      g.narrow ? [payment, interest, principal, closingBalance] : [opening, payment, interest, principal, closingBalance];
    const rows: Row[] =
      state.grain === "year"
        ? loanYears(schedule).map((y, i) => ({
            id: i + 1,
            label: String(y.year),
            title: `${y.year}, ${y.count} payment${y.count === 1 ? "" : "s"}: opening balance ${money(y.opening)}, payments ${money(y.payments)}, interest ${money(y.interest)}, principal ${money(y.principal)}, closing balance ${money(y.closing)}`,
            current: date !== undefined && +date.slice(0, 4) === y.year,
            values: pick(y.opening, y.payments, y.interest, y.principal, y.closing),
          }))
        : schedule.rows.map((r, i) => {
            const previous = i === 0 ? loan.from : schedule.rows[i - 1]!.date;
            return {
              id: r.number,
              label: monthLabel(monthIndex(r.date)),
              title: `Payment ${r.number}, ${shortDate(r.date)}: opening balance ${money(r.opening)}, payment ${money(r.payment)}, interest ${money(r.interest)}, principal ${money(r.principal)}, closing balance ${money(r.closing)}`,
              current: date !== undefined && date > previous && date <= r.date,
              values: pick(r.opening, r.payment, r.interest, r.principal, r.closing),
            };
          });
    const heads: [string, string][] = [
      ...(g.narrow ? [] : ([["Opening", "balance"]] as [string, string][])),
      ["", "Payment"],
      ["", "Interest"],
      ["", "Principal"],
      ["Closing", "balance"],
    ];
    const totals = [schedule.totalPayments, schedule.totalInterest, loan.principal];
    const totalCols = g.narrow ? [0, 1, 2] : [1, 2, 3];
    const headSize = g.narrow ? 10.5 : 11;
    const height = rowsTop + (rows.length + 1) * ROW_H + 4 + g.pad;
    const flagged = findings.filter((f) => f.code === "loan-mismatch" && f.message.startsWith(`The ${loan.name} schedule`));
    const first = schedule.rows[0]?.date ?? loan.from;
    // Shown from the day the loan is taken out.
    const portions = schedule.portions && date !== undefined && date >= loan.from ? schedule.portions : undefined;

    return (
      <g>
        <rect width={width} height={height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="loan-title">
          <rect width={width} height={44} fill="none" />
          {frames ? <TitleBlock name={loan.name} width={width} theme={theme} /> : titleBlock({ name: loan.name, width, theme })}
        </g>
        <text id="loan-caption" transform={translate(width / 2, 54)} textAnchor="middle" fontSize={g.narrow ? 11 : 12} fill={theme.muted}>
          {caption(loan, schedule.payment, schedule.periods, first)}
        </text>
        {portions && (
          // The id goes on the group: Dragology lifts any element with an id to the root, and a lifted <tspan> isn't drawn.
          <g id="loan-portions" transform={translate(width / 2, 72)}>
            <title>{`At ${shortDate(portions.asOf)}: balance ${money(portions.balance)}, of which ${money(portions.current)} is due within 12 months (current portion) and ${money(portions.longTerm)} after (long-term portion)`}</title>
            <text textAnchor="middle" fontSize={g.narrow ? 11 : 12} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
              {g.narrow
                ? `${shortDate(portions.asOf)}: current ${money(portions.current)}, long-term ${money(portions.longTerm)}`
                : `At ${shortDate(portions.asOf)}: balance ${money(portions.balance)}, current portion ${money(portions.current)}, long-term portion ${money(portions.longTerm)}`}
            </text>
          </g>
        )}
        {flagged.length > 0 && (
          <path
            id="dx-loan"
            data-entrypad-layer="diagnostics"
            transform={translate(width / 2 - 70, 40)}
            d={squiggle(140)}
            fill="none"
            stroke={theme[flagged[0]!.severity]}
            strokeWidth={1.25}
          >
            <title>{flagged.map((f) => f.message).join(". ")}</title>
          </path>
        )}

        <g id="loan-grid">
          {yTicks.map((v, i) => (
            <g id={`loan-y-${i}`} transform={translate(0, yAt(v))}>
              <line x1={g.plotLeft} x2={g.plotRight} y1={0} y2={0} stroke={i === 0 ? theme.ink : theme.border} strokeWidth={i === 0 ? 1 : 0.75} />
              <text transform={translate(g.plotLeft - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
                {formatCents(v, 0)}
              </text>
            </g>
          ))}
          {ticks.map((m, i) => {
            const label = i % labelEvery ? "" : monthLabel(firstMonth + m);
            // Keeps the last label inside the card; the anchor stays the same, since Dragology mustn't see an attribute change between two strings.
            const room = width - 14 - xAt(m) - label.length * 3;
            return (
              <g id={`loan-x-${i}`} transform={translate(xAt(m), base)}>
                <line x1={0} x2={0} y1={0} y2={4} stroke={theme.ink} strokeWidth={1} />
                <text transform={translate(Math.min(0, room), 30)} textAnchor="middle" fontSize={11} fill={theme.muted}>
                  {label}
                </text>
              </g>
            );
          })}
        </g>

        <path id="loan-area" dragologyZIndex={1} d={area} fill={theme.accentSoft} opacity={0.7} />
        <path id="loan-line" dragologyZIndex={2} d={line} stroke={theme.accent} strokeWidth={2} fill="none" strokeLinejoin="round" />

        {showNow && (
          <g id="loan-now" dragologyZIndex={3} transform={translate(xAt(now!), 0)}>
            <title>{`${shortDate(date!)}: balance ${money(Math.round(valueAt(now!)))}`}</title>
            <line x1={0} x2={0} y1={g.plotTop - 6} y2={base} stroke={theme.ink} strokeWidth={0.75} strokeDasharray="1 2" />
            <text transform={translate(0, g.plotTop - 12)} textAnchor="middle" fontSize={11} fill={theme.ink}>
              {shortDate(date!)}
            </text>
          </g>
        )}

        <g
          id="loan-handle-principal"
          transform={translate(g.plotLeft, principalY)}
          dragologyZIndex={z("loan-handle-principal")}
          {...handleAttrs("principal", loan.principal / 100, amountStep(loan.principal, 2) / 100, axis.top / 100)}
        >
          <title>{`Principal, ${money(loan.principal)}${hint("principal", "up or down")}`}</title>
          {hitArea(-hs / 2, -hs / 2, hs, hs)}
          <circle r={6} fill={theme.surface} stroke={theme.accent} strokeWidth={2} />
          <text transform={translate(12, -8)} fontSize={12} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {`Principal ${money(loan.principal)}`}
          </text>
        </g>
        <g
          id="loan-handle-rate"
          transform={translate(g.plotRight - 52, g.plotTop - 14)}
          dragologyZIndex={z("loan-handle-rate")}
          {...handleAttrs("rate", loan.rate / 10_000, 0, MAX_RATE / 10_000)}
        >
          <title>{`Interest rate, ${formatPercent(loan.rate)} a year${hint("rate", "up or down")}`}</title>
          {/* The pill is 22 high; its touch area is at least 24 (WCAG 2.5.8). */}
          {hitArea(-52, -hs / 2, 104, hs)}
          <rect transform={translate(-52, -11)} width={104} height={22} rx={11} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {`Rate ${formatPercent(loan.rate)}`}
          </text>
        </g>
        <g id="loan-handle-term" transform={translate(xAt(loan.term), base)} dragologyZIndex={z("loan-handle-term")} {...handleAttrs("term", loan.term, termUnit(loan), axis.months)}>
          <title>{`Term, ${formatTerm(loan.term)}${hint("term", "left or right")}`}</title>
          {hitArea(-38, -hs / 2, 76, hs)}
          <rect transform={translate(-38, -10)} width={76} height={20} rx={10} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
            {formatTerm(loan.term)}
          </text>
        </g>

        <g id="loan-head" transform={translate(0, tableTop)}>
          <line x1={g.pad + 4} x2={width - g.pad - 4} y1={HEADER_H - 6} y2={HEADER_H - 6} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, HEADER_H - 12)} fontSize={11} fontWeight={600} fill={theme.muted}>
            {state.grain === "year" ? "Year" : "Payment"}
          </text>
          {heads.map(([a, b], i) => (
            <g id={`loan-head-${i}`} transform={translate(g.cols[i]!, 0)}>
              <text transform={translate(0, HEADER_H - 26)} textAnchor="end" fontSize={headSize} fontWeight={600} fill={theme.muted}>
                {a}
              </text>
              <text transform={translate(0, HEADER_H - 12)} textAnchor="end" fontSize={headSize} fontWeight={600} fill={theme.muted}>
                {b}
              </text>
            </g>
          ))}
        </g>
        {rows.map((r) => (
          <g id={`loan-row-${r.id}`} transform={translate(0, rowsTop + (r.id - 1) * ROW_H)}>
            <title>{r.title}</title>
            <rect transform={translate(g.pad + 2, 0)} width={width - 2 * g.pad - 4} height={ROW_H} rx={3} fill={r.current ? theme.accentSoft : "transparent"} />
            <text transform={translate(g.pad + 8, 14)} fontSize={12} fill={theme.ink}>
              {r.label}
            </text>
            {r.values.map((v, i) => (
              <text id={`loan-row-${r.id}-${i}`} transform={translate(g.cols[i]!, 14)} textAnchor="end" fontSize={g.narrow ? 11 : 12} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
                {money(v)}
              </text>
            ))}
          </g>
        ))}
        <g id="loan-total" transform={translate(0, rowsTop + rows.length * ROW_H)}>
          <line x1={g.cols[totalCols[0]!]! - g.colW + 16} x2={g.cols[totalCols[2]!]!} y1={1} y2={1} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, 15)} fontSize={12} fontWeight={600} fill={theme.ink}>
            Total
          </text>
          {totals.map((v, i) => (
            <text id={`loan-total-${i}`} transform={translate(g.cols[totalCols[i]!]!, 15)} textAnchor="end" fontSize={g.narrow ? 11 : 12} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
              {money(v)}
            </text>
          ))}
        </g>
      </g>
    );
  };
}

/**
 * The schedule as a table for screen readers, with the drawing's rows and
 * figures (all five columns, whatever the width), like the lease's and the
 * bond's, and the loan's terms and portions above it. O(payments).
 */
function ScreenReaderTable({ loan, grain, date }: { loan: Loan; grain: LoanGrain; date: string | undefined }) {
  const schedule = loanSchedule(loan, date);
  const first = schedule.rows[0]?.date ?? loan.from;
  // Given from the day the loan is taken out, as the drawing does.
  const portions = schedule.portions && date !== undefined && date >= loan.from ? schedule.portions : undefined;
  const rows =
    grain === "year"
      ? loanYears(schedule).map((y) => ({ key: y.year, label: String(y.year), values: [y.opening, y.payments, y.interest, y.principal, y.closing] }))
      : // The payment's full date, where the drawing has room only for its month.
        schedule.rows.map((r) => ({ key: r.number, label: shortDate(r.date), values: [r.opening, r.payment, r.interest, r.principal, r.closing] }));
  return (
    <>
      <p>
        {`${caption(loan, schedule.payment, schedule.periods, first)}.`}
        {portions && ` At ${shortDate(portions.asOf)}: balance ${spoken(portions.balance)}, current portion ${spoken(portions.current)}, long-term portion ${spoken(portions.longTerm)}.`}
      </p>
      <table>
        <caption>{`${loan.name}: loan schedule by ${grain === "year" ? "year" : "payment"}`}</caption>
        <thead>
          <tr>
            <th scope="col">{grain === "year" ? "Year" : "Payment date"}</th>
            <th scope="col">Opening balance</th>
            <th scope="col">Payment</th>
            <th scope="col">Interest</th>
            <th scope="col">Principal</th>
            <th scope="col">Closing balance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              {r.values.map((v, i) => (
                <td key={i}>{spoken(v)}</td>
              ))}
            </tr>
          ))}
          <tr>
            <th scope="row">Total</th>
            <td />
            <td>{spoken(schedule.totalPayments)}</td>
            <td>{spoken(schedule.totalInterest)}</td>
            <td>{spoken(loan.principal)}</td>
            <td />
          </tr>
        </tbody>
      </table>
    </>
  );
}

/**
 * A loan's schedule: the balance owed over the term as a line chart, and
 * the payments as a table by calendar year or by payment, with their
 * interest and principal. Drag the handles to change the principal, the
 * rate or the term (or focus one and use the arrow keys); the schedule
 * follows, and the change goes to the loan's line in the book. Figures
 * always show cents, since a loan is paid to the cent.
 */
export function LoanSchedule(props: LoanScheduleProps) {
  const { book, onBookChange, showDiagnostics = false, at, maxWidth = 1200, controls = true, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const loans = loansOf(book);
  const [chosen, setChosen] = useState<string | undefined>(props.loan);
  useEffect(() => setChosen(props.loan), [props.loan]);
  const loan = loans.find((l) => l.id === chosen || l.name === chosen) ?? loans[0];
  const [grain, setGrain] = useState<LoanGrain>(props.grain ?? "year");
  useEffect(() => {
    if (props.grain) setGrain(props.grain);
  }, [props.grain]);
  const findings = useFindings(book, props.diagnostics, showDiagnostics);
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onBookChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);

  const axis = useMemo(() => (loan ? axisFor(loan) : { months: 12, top: 100 }), [loan]);
  const g = geometry(maxWidth);

  useEffect(() => {
    const selector = focusNext.current;
    if (!selector) return;
    focusNext.current = null;
    let tries = 0;
    // Dragology may still replace the element while it animates the change, so try for a few frames.
    const attempt = () => {
      const el = wrapper.current?.querySelector<SVGElement>(selector);
      el?.focus();
      if (document.activeElement !== el && ++tries < 12) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
  });

  const handlers = {
    ...(editable && {
      onKeyDown: (e: KeyboardEvent) => {
        const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle") as Handle | undefined;
        if (!handle || !loan) return;
        const up = e.key === "ArrowUp" || e.key === "ArrowRight";
        const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
        if (!up && !down) return;
        e.preventDefault();
        e.stopPropagation();
        const steps = (up ? 1 : -1) * (e.shiftKey && handle !== "term" ? (handle === "rate" ? 4 : 10) : 1);
        const next = nudgeLoan(loan, handle, steps);
        if (JSON.stringify(next) === JSON.stringify(loan)) return;
        focusNext.current = `[data-entrypad-handle="${handle}"]`;
        onBookChange?.(withLoan(book, next));
      },
    }),
  };

  const draggable = useMemo(
    () => makeDraggable(maxWidth, at, findings, theme, staticPartsAsComponents, editable, props.targetSize),
    [maxWidth, at, findings, theme, staticPartsAsComponents, editable, props.targetSize],
  );
  const state = useMemo<LState | undefined>(() => (loan ? { book, loanId: loan.id, grain, axis } : undefined), [book, loan, grain, axis]);
  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const dropped = useLatest((s: LState) => {
    if (s.book !== book) onBookChange?.(s.book);
  });
  const dragStatus = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  // Called before the early return, as every hook must be, so removing the last line of its kind draws the note instead of failing.
  const redraw = useRedrawKey([book, at], animateChanges);

  if (!loan || !state) {
    return (
      <div role="note" style={{ font: `13px/1.5 ${theme.font}`, color: theme.muted, padding: "12px 0" }}>
        No loans in this book. Add a loan line to draw a loan schedule.
      </div>
    );
  }

  const schedule = loanSchedule(loan);
  const tableRows = grain === "year" ? loanYears(schedule).length : schedule.rows.length;
  const height = g.plotTop + g.plotH + 58 + HEADER_H + (tableRows + 1) * ROW_H + 4 + g.pad;
  const button = (pressed?: boolean): CSSProperties => ({
    font: `13px/1.3 ${theme.font}`,
    padding: "4px 11px",
    border: `1px solid ${pressed ? theme.accent : theme.border}`,
    background: pressed ? theme.accentSoft : theme.surface,
    color: theme.ink,
    borderRadius: 6,
    cursor: "pointer",
  });

  if (props.staticRender) return staticSvg(draggable, state, g.width, height, theme, `Loan schedule, ${loan.name}`);

  return (
    <VisualShell
      label={`Loan schedule, ${loan.name}`}
      theme={theme}
      singlePointerDrags={singlePointerDrags}
      touchScroll={touchScroll}
      fingerDrags={props.fingerDrags}
      stepSize={props.targetSize}
      onAbort={() => report("idle")}
      handlers={handlers}
      screenReader={<ScreenReaderTable loan={loan} grain={grain} date={bookDate(book, at)} />}
    >
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%" }}>
          {controls && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", margin: "0 0 8px" }}>
              {loans.length > 1 && (
                <label style={{ font: `13px/1.3 ${theme.font}`, color: theme.ink }}>
                  Loan{" "}
                  <select value={loan.id} onChange={(e) => setChosen(e.target.value)} style={{ font: "inherit" }}>
                    {loans.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div role="group" aria-label="Rows" style={{ display: "inline-flex", gap: 4 }}>
                {(["year", "payment"] as const).map((v) => (
                  <button key={v} type="button" data-entrypad-grain={v} aria-pressed={grain === v} style={button(grain === v)} onClick={() => setGrain(v)}>
                    {v === "year" ? "Yearly" : "By payment"}
                  </button>
                ))}
              </div>
            </div>
          )}
          <DraggableRenderer<LState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={height}
            onDropState={dropped}
            onDragStatus={dragStatus}
          />
        </div>
      )}
    </VisualShell>
  );
}
