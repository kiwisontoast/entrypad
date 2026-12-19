import { formatCents } from "@entrypad/core";
import type { Book, Diagnostic, EntrypadSettings } from "@entrypad/core";
import { useHighlight } from "@entrypad/react";
import type { InteractionProps, StaticProps, Theme, VisualProps } from "@entrypad/react";
import {
  amountStep,
  closestWith,
  DRAG_HANDLE,
  DraggableRenderer,
  fixedLines,
  handleArea,
  hitArea,
  KEEP_CLICKS,
  mirroredAria,
  outOfTabOrder,
  renderStateReadOnly,
  resolveTheme,
  squiggle,
  SR_ONLY,
  staticSvg,
  STEPS,
  translate,
  useDragReporter,
  useFindings,
  useFocusKeeper,
  useLatest,
  useRedrawKey,
  viewBook,
  VisualShell,
  wrapLines,
} from "@entrypad/react/pack-kit";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "@entrypad/react/pack-kit";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";
import { periodDate } from "../dates.js";
import { formatPercent, toRate } from "../rates.js";
import type { Rate } from "../rates.js";
import { describeTest, formatShare } from "../lease/classify.js";
import type { LeaseClassification } from "../lease/classify.js";
import { formatMonths, leasesOf, MAX_TERM, withLease } from "../lease/read.js";
import type { Lease, LeaseType } from "../lease/read.js";
import { commencementFigures, fitsLease, leaseSchedule, leaseYears, MONTHS_PER_PERIOD, periodsOf } from "../lease/schedule.js";
import type { LeaseSchedule as Schedule } from "../lease/schedule.js";
import { leaseSettings } from "../lease/settings.js";
import type { LeaseSettings } from "../lease/settings.js";
import { fitColumns, widest } from "./fit.js";

export type LeaseGrain = "year" | "period";

export interface LeaseScheduleProps extends Omit<VisualProps, "accounts">, InteractionProps, StaticProps {
  /** The lease to show, by id or name. Defaults to the book's first lease; with several, a menu picks another. */
  lease?: string;
  /** A row for each lease year or each payment period. Defaults to `display.leaseGrain`; the on-screen switch changes it. */
  grain?: LeaseGrain;
  /** The file's settings: the classification thresholds, the short-term election, the rate step and the default rows. */
  settings?: EntrypadSettings;
  /** Show the lease menu and the rows switch above the schedule. On by default; exports leave them out. */
  controls?: boolean;
}

/** The scales of the charts, fixed for the length of a drag so a handle stays under the pointer. */
interface Axis {
  /** Payment periods along the balances chart. */
  periods: number;
  /** Cents at the top of the balances chart. */
  top: number;
  /** Cents at the top of the payment strip. */
  payTop: number;
  /** Cents at the top of the expense chart. */
  expTop: number;
}

interface LState {
  book: Book;
  leaseId: string;
  grain: LeaseGrain;
  axis: Axis;
  /** The lines the caption takes up, held for the length of a drag like the scales, so nothing under it moves. */
  captionLines: number;
  /** How the classification tests sit, held for the length of a drag likewise. */
  strip: StripFit;
}

type Handle = "payment" | "rate" | "term";
const HANDLE_NAMES: Record<Handle, string> = { payment: "First payment", rate: "Discount rate", term: "Lease term" };

const MAX_W = 760;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The highest rate the handle reaches, in millionths: 30%. */
const MAX_RATE = 300_000;
/** Pixels of drag per rate step. */
const RATE_PIXELS = 8;
/** Payments drawn one by one up to this many; beyond it, one bar per lease year. */
const MAX_BARS = 120;
/** Points on each balance line, the same in every state so the lines can blend. */
const POINTS = 96;
const ROW_H = 20;
const HEADER_H = 36;

const shortDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
const monthLabel = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
/** Lease figures always show cents: a payment is made to the cent, even in a whole-dollar book. */
const money = (cents: number) => formatCents(cents, 2);
const FIGURES: CSSProperties = { fontVariantNumeric: "tabular-nums" };

/** The smallest of 1, 2, 2.5 or 5 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

const otherType = (t: LeaseType): LeaseType => (t === "finance" ? "operating" : "finance");

/** Room beyond the term and above the balances and payments, so each can be dragged out. */
function axisFor(lease: Lease, opts: Partial<LeaseSettings>): Axis {
  const s = leaseSchedule(lease, opts);
  const o = leaseSchedule(lease, { ...opts, as: otherType(s.type) });
  const most = Math.max(1, ...leaseYears(s).map((y) => y.expense), ...leaseYears(o).map((y) => y.expense));
  return {
    periods: Math.max(4, Math.ceil(s.rows.length * 1.4)),
    top: niceCeil(Math.max(s.liability, s.rightOfUse, commencementFigures(lease).rightOfUse, 100) * 1.3),
    payTop: niceCeil(Math.max(...s.payments, s.purchaseOption, 100) * 1.3),
    expTop: niceCeil(most * 1.15),
  };
}

/** Whether a changed lease still reads: its figures can be shown, and its right-of-use asset can't go below zero. */
const readable = (lease: Lease) => fitsLease(lease) && commencementFigures(lease).rightOfUse >= 0;

/**
 * The lease with one handle moved by a number of steps (the arrow keys),
 * within its limits: the payment in `amountStep`s, the rate to the next
 * multiple of `rateStep`, and the term in whole payment
 * periods, never past the asset's life. A change that would make the
 * right-of-use asset negative is refused.
 */
export function nudgeLease(lease: Lease, handle: Handle, steps: number, rateStep: Rate = toRate(2_500)): Lease {
  let next: Lease;
  if (handle === "term") {
    const per = MONTHS_PER_PERIOD[lease.frequency];
    const most = Math.min(MAX_TERM, lease.life ?? MAX_TERM);
    next = { ...lease, term: Math.max(per, Math.min(Math.floor(most / per) * per, lease.term + steps * per)) };
  } else if (handle === "rate") {
    const target = lease.rate + steps * rateStep;
    const snapped = steps > 0 ? Math.floor(target / rateStep) * rateStep : Math.ceil(target / rateStep) * rateStep;
    next = { ...lease, rate: toRate(Math.max(0, Math.min(MAX_RATE, snapped))) };
  } else {
    const step = amountStep(lease.payment, 2);
    next = { ...lease, payment: Math.max(step, lease.payment + steps * step) };
  }
  return readable(next) ? next : lease;
}

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  /** Baseline of the portions line, under the caption. */
  portionsY: number;
  stripTop: number;
  cellW: number;
  cellH: number;
  perRow: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotH: number;
  base: number;
  payTop: number;
  payH: number;
  payBase: number;
  expTop: number;
  expH: number;
  expBase: number;
  tableTop: number;
}

const GAP = 6;

/** The caption's type size, and the distance between its lines. */
const captionSize = (narrow: boolean) => (narrow ? 10.5 : 12);
const captionLeading = (narrow: boolean) => (narrow ? 13 : 15);
/** The most lines the caption is drawn on; a longer caption runs on in its last line. */
const CAPTION_LINES = 3;
/** The distance between the lines of a test's name in its cell. */
const NAME_LEADING = 12;

/**
 * How the classification tests sit across the drawing: how many cells to a
 * row, the lines the longest name takes (one or two), and the type size of
 * the results. Held for the length of a drag like the scales.
 */
interface StripFit {
  perRow: number;
  nameLines: number;
  valueSize: number;
}

function geometry(maxWidth: number, captionLines = 1, strip: StripFit = { perRow: 2, nameLines: 1, valueSize: 12 }): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 520;
  const pad = narrow ? 16 : 24;
  const perRow = strip.perRow;
  const cellW = (width - 2 * pad - (perRow - 1) * GAP) / perRow;
  const cellH = 46 + (strip.nameLines - 1) * NAME_LEADING;
  const stripRows = Math.ceil(6 / perRow);
  // Each line of the caption after the first moves everything under it down.
  const below = (Math.min(CAPTION_LINES, Math.max(1, captionLines)) - 1) * captionLeading(narrow);
  const stripTop = 84 + below;
  const stripBottom = stripTop + stripRows * cellH + (stripRows - 1) * GAP;
  const plotTop = stripBottom + 58;
  const plotH = narrow ? 140 : 170;
  const base = plotTop + plotH;
  const payTop = base + 58;
  const payH = 34;
  const payBase = payTop + payH;
  const expTop = payBase + 58;
  const expH = narrow ? 90 : 110;
  const expBase = expTop + expH;
  return {
    width,
    pad,
    narrow,
    portionsY: 72 + below,
    stripTop,
    cellW,
    cellH,
    perRow,
    plotLeft: pad + (narrow ? 44 : 60),
    plotRight: width - pad - 16,
    plotTop,
    plotH,
    base,
    payTop,
    payH,
    payBase,
    expTop,
    expH,
    expBase,
    tableTop: expBase + 44,
  };
}

/** The type sizes of a test's name and of the switch's two words. */
const nameSize = (narrow: boolean) => (narrow ? 10 : 10.5);
const switchSize = (narrow: boolean) => (narrow ? 10.5 : 11);

/**
 * The most cells to a row (six, three or two) at which every test's name fits
 * its cell on at most two lines, its result on one, and the switch's two
 * words side by side. A ratio's result is measured at its widest, so the
 * cells don't change shape while a handle is dragged.
 */
function fitStrip(maxWidth: number, cells: readonly Cell[]): StripFit {
  const { width, pad, narrow } = geometry(maxWidth);
  const values = cells.flatMap((c) => (c.value.includes("%") ? [c.value, "Not met: 100.00%"] : [c.value]));
  for (const perRow of [6, 3, 2]) {
    const cellW = (width - 2 * pad - (perRow - 1) * GAP) / perRow;
    const room = cellW - 16;
    const names = cells.map((c) => wrapLines(c.name, room, nameSize(narrow)));
    const switchFits = widest(["Finance", "Operating"], switchSize(narrow), true) + 8 <= (cellW - 12) / 2 && widest(["Classified as", "Stated type"], nameSize(narrow)) <= room;
    if (perRow > 2 && (!switchFits || names.some((lines) => lines.length > 2 || widest(lines, nameSize(narrow)) > room))) continue;
    const nameLines = Math.min(2, Math.max(1, ...names.map((lines) => lines.length)));
    const valueSize = [narrow ? 11 : 12, 10.5].find((size) => widest(values, size, true) <= room);
    // Two to a row is the last resort, taken whatever fits.
    if (valueSize === undefined && perRow > 2) continue;
    return { perRow, nameLines, valueSize: valueSize ?? 10.5 };
  }
  return { perRow: 2, nameLines: 2, valueSize: 10.5 };
}

/** A rectangle as path data, always the same commands, so it blends between any two sizes, zero included. */
const bar = (x: number, y: number, w: number, h: number) => `M${x.toFixed(2)} ${y.toFixed(2)}h${w.toFixed(2)}v${h.toFixed(2)}h${(-w).toFixed(2)}Z`;

const heightFor = (g: Geometry, rows: number) => g.tableTop + HEADER_H + (rows + 1) * ROW_H + 4 + g.pad;

/** The book's date for the portions line: its last dated entry so far, or the end of its period. */
function bookDate(book: Book, at: number | undefined): string | undefined {
  if (at === undefined && book.period) return book.period.end;
  const dates = viewBook(book, at)
    .entries.map((e) => e.date)
    .filter((d): d is string => d !== undefined)
    .sort();
  return dates[dates.length - 1];
}

const FREQUENCY_WORD = { monthly: "monthly", quarterly: "quarterly", annually: "annual" } as const;

function caption(s: Schedule): string {
  const { lease } = s;
  const kind = s.shortTerm ? "Short-term lease" : s.type === "finance" ? "Finance lease" : "Operating lease";
  const count = `${s.periods} ${FREQUENCY_WORD[lease.frequency]} payment${s.periods === 1 ? "" : "s"}`;
  const amount = lease.escalation ? `from ${money(lease.payment)}, rising ${formatPercent(lease.escalation)} a year,` : `of ${money(lease.payment)}`;
  return `${kind}: ${count} ${amount} in ${lease.timing} from ${shortDate(lease.from)}, at ${formatPercent(lease.rate)}`;
}

/** The caption broken at spaces into lines that fit across the drawing, as many as it needs. */
function captionWrap(s: Schedule, maxWidth: number): string[] {
  const { width, pad, narrow } = geometry(maxWidth);
  return wrapLines(caption(s), width - 2 * pad, captionSize(narrow));
}

/** The liability's current and long-term portions in full when they fit across the drawing, otherwise in short. */
function portionsText(p: { asOf: string; balance: number; current: number; longTerm: number }, room: number, size: number): string {
  const full = `At ${shortDate(p.asOf)}: liability ${money(p.balance)}, current portion ${money(p.current)}, long-term portion ${money(p.longTerm)}`;
  return widest([full], size) <= room ? full : `${shortDate(p.asOf)}: current ${money(p.current)}, long-term ${money(p.longTerm)}`;
}

/** A lease year's label: the calendar year when lease years are calendar years, otherwise its number. */
const yearLabel = (lease: Lease, year: number, start: string) => (lease.from.slice(5) === "01-01" ? start.slice(0, 4) : `Year ${year}`);

/** A period's label: the month it starts in, or its year for annual payments. */
const periodLabel = (lease: Lease, start: string) => (lease.frequency === "annually" ? start.slice(0, 4) : monthLabel(start));

interface Row {
  id: number;
  label: string;
  title: string;
  current: boolean;
  /** Payment, interest, liability, amortization, asset, expense. */
  values: [number, number, number, number, number, number];
}

/** The table's rows, by lease year or by period. */
function tableRows(s: Schedule, grain: LeaseGrain, date: string | undefined): Row[] {
  const { lease } = s;
  const interest = s.type === "finance" && !s.shortTerm ? "interest" : "accretion";
  const expense = s.type === "finance" && !s.shortTerm ? "expense" : "lease cost";
  const describe = (head: string, v: Row["values"]) =>
    `${head}: payments ${money(v[0])}, ${interest} ${money(v[1])}, lease liability ${money(v[2])}, amortization ${money(v[3])}, right-of-use asset ${money(v[4])}, ${expense} ${money(v[5])}`;
  if (grain === "year") {
    return leaseYears(s).map((y) => {
      const values: Row["values"] = [y.payments, y.interest, y.closing, y.amortization, y.asset, y.expense];
      return {
        id: y.year,
        label: yearLabel(lease, y.year, y.start),
        title: describe(`Lease year ${y.year}, ${shortDate(y.start)} to ${shortDate(y.end)}`, values),
        current: date !== undefined && date >= y.start && date < y.end,
        values,
      };
    });
  }
  return s.rows.map((r) => {
    const values: Row["values"] = [r.payment, r.interest, r.closing, r.amortization, r.asset, r.expense];
    return {
      id: r.period,
      label: periodLabel(lease, r.start),
      title: describe(`Period ${r.period}, ${shortDate(r.start)} to ${shortDate(r.date)}`, values),
      current: date !== undefined && date >= r.start && date < r.date,
      values,
    };
  });
}

interface StaticPartProps {
  width: number;
  theme: Theme;
}

/** The heading, which only changes when the lease's name does. As a memoised component it is opaque to Dragology, so it isn't walked or blended on every frame. */
const TitleBlock = memo(function TitleBlock(props: StaticPartProps & { name: string }) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, width, theme }: StaticPartProps & { name: string }): Svgx {
  return (
    <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
      {`${name}: lease schedule`}
    </text>
  );
}

/** The balance lines' key, which never changes. */
const BalanceKey = memo(function BalanceKey(props: StaticPartProps) {
  return <g ref={outOfTabOrder}>{balanceKey(props)}</g>;
});

function balanceKey({ theme }: StaticPartProps): Svgx {
  return (
    <g>
      <line x1={0} x2={18} y1={0} y2={0} stroke={theme.accent} strokeWidth={2} />
      <text transform={translate(24, 4)} fontSize={11.5} fill={theme.ink}>
        Lease liability
      </text>
      <line x1={118} x2={136} y1={0} y2={0} stroke={theme.ink} strokeWidth={1.5} strokeDasharray="5 3" />
      <text transform={translate(142, 4)} fontSize={11.5} fill={theme.ink}>
        Right-of-use asset
      </text>
    </g>
  );
}

/** The five tests' short names and what each needs. */
const TEST_NAMES = ["Ownership transfers", "Purchase option", "Term vs. life", "PV vs. fair value", "Specialized asset"] as const;

interface Cell {
  name: string;
  value: string;
  met: boolean;
  title: string;
}

function testCells(c: LeaseClassification): Cell[] {
  const flag = (name: string, met: boolean, yes: string, no: string): Cell => ({ name, value: met ? "Met" : "Not met", met, title: `${name}: ${met ? yes : no}` });
  const ratio = (i: 2 | 3, which: "term" | "presentValue", missing: string): Cell => {
    const t = c[which];
    const threshold = t ? ` (${t.threshold / 100}%)` : "";
    if (!t) return { name: TEST_NAMES[i], value: missing, met: false, title: `${TEST_NAMES[i]}: not tested. ${missing}.` };
    return { name: `${TEST_NAMES[i]}${threshold}`, value: `${t.met ? "Met" : "Not met"}: ${formatShare(t)}`, met: t.met, title: `${TEST_NAMES[i]}: ${describeTest(which, t)}.` };
  };
  return [
    flag(TEST_NAMES[0], c.transfersOwnership, "ownership passes to the lessee by the end of the term.", "the line doesn't say ownership transfers."),
    flag(TEST_NAMES[1], c.purchaseOption, "the lessee is reasonably certain to exercise a purchase option.", "the line gives no purchase option."),
    ratio(2, "term", "No life given"),
    ratio(3, "presentValue", "No fair value given"),
    flag(TEST_NAMES[4], c.specialized, "the asset has no alternative use to the lessor.", "the line doesn't say the asset is specialized."),
  ];
}

/**
 * Dragging a handle. The payment moves one `amountStep` for every pixel up
 * or down; the rate one `lease.rateStep` for every few pixels; the term one
 * payment period at a time along the chart's fixed scale.
 */
function dragHandle(d: DragSpecBuilder<LState>, state: LState, lease: Lease, handle: Handle, g: Geometry, rateStep: Rate): DragSpec<LState> {
  const { axis } = state;
  const perPeriod = (g.plotRight - g.plotLeft) / axis.periods;
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let origin: { x: number; y: number } | undefined;
    return (frame) => {
      const { x, y } = frame.pointer;
      origin ??= { x, y };
      let next: Lease;
      if (handle === "term") next = nudgeLease(lease, "term", Math.round((x - origin.x) / perPeriod));
      else if (handle === "rate") {
        const steps = Math.round((origin.y - y) / RATE_PIXELS);
        next = steps === 0 ? lease : nudgeLease(lease, "rate", steps, rateStep);
      } else next = nudgeLease(lease, "payment", Math.round(origin.y - y));
      const key = handle === "term" ? next.term : handle === "rate" ? next.rate : next.payment;
      const dropState = { ...state, book: withLease(state.book, next) };
      const preview = () => {
        let p = previews.get(key);
        if (!p) previews.set(key, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

function makeDraggable(
  maxWidth: number,
  at: number | undefined,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  opts: LeaseSettings,
  onRender: { current: (() => void) | undefined },
  targetSize: number | undefined,
): Draggable<LState> {
  // The touch area of each handle (WCAG 2.5.8, `touch.handleSize`).
  const hs = handleArea(targetSize);
  return ({ state, d, draggedId }) => {
    // Counted for the editor, which checks a keystroke that changes nothing drawn draws nothing.
    onRender.current?.();
    const book = state.book;
    const lease = leasesOf(book).find((l) => l.id === state.leaseId && fitsLease(l));
    if (!lease) return <g />;
    const g = geometry(maxWidth, state.captionLines, state.strip);
    const { width, narrow } = g;
    const { axis } = state;
    const date = bookDate(book, at);
    const s = leaseSchedule(lease, { ...opts, ...(date !== undefined && { asOf: date }) });
    // Always CAPTION_LINES lines, the unused ones empty; a caption that grows during a drag runs on in its last line.
    const captionText = fixedLines(caption(s), width - 2 * g.pad, captionSize(narrow), state.captionLines, CAPTION_LINES);
    const other = leaseSchedule(lease, { ...opts, as: otherType(s.type) });
    const c = s.classification;
    const finance = s.type === "finance" && !s.shortTerm;
    const months = MONTHS_PER_PERIOD[lease.frequency];
    const n = periodsOf(lease);
    const R = s.rows.length;

    // The balances chart.
    const plotW = g.plotRight - g.plotLeft;
    const xAt = (p: number) => g.plotLeft + (Math.max(0, Math.min(axis.periods, p)) / axis.periods) * plotW;
    const yAt = (cents: number) => g.base - (Math.max(0, Math.min(axis.top, cents)) / axis.top) * g.plotH;
    const liability = [s.liability, ...s.rows.map((r) => r.closing)];
    const asset = [s.rightOfUse, ...s.rows.map((r) => r.asset)];
    const valueAt = (series: number[], p: number) => {
      const k = Math.max(0, Math.min(R, p));
      const lo = Math.floor(k);
      const hi = Math.min(R, lo + 1);
      return series[lo]! + (series[hi]! - series[lo]!) * (k - lo);
    };
    const line = (series: number[]) =>
      Array.from({ length: POINTS + 1 }, (_, i) => (i / POINTS) * R)
        .map((p, i) => `${i ? "L" : "M"}${xAt(p).toFixed(1)} ${yAt(valueAt(series, p)).toFixed(1)}`)
        .join("");

    // Axis ticks: every lease year, or every few when the lease is long.
    const yearsOnAxis = axis.periods / s.periodsPerYear;
    const tickEvery = s.periodsPerYear * Math.max(1, Math.ceil(yearsOnAxis / 10));
    const ticks: number[] = [];
    for (let p = 0; p <= axis.periods; p += tickEvery) ticks.push(p);
    const labelEvery = Math.ceil(64 / ((tickEvery / axis.periods) * plotW));
    const yTicks = [0, axis.top / 2, axis.top];

    // Payments as bars at their dates: one by one, or one per lease year when there are many.
    const timeOf = (k: number) => (lease.timing === "advance" ? k - 1 : k);
    const bars = (n <= MAX_BARS ? s.payments.map((p, i) => ({ t: timeOf(i + 1), amount: p })) : s.yearPayments.map((p, y) => ({ t: timeOf(y * s.periodsPerYear + 1), amount: p }))).concat(
      s.purchaseOption ? [{ t: n, amount: s.purchaseOption }] : [],
    );
    const barW = Math.max(1.5, Math.min(8, (plotW / axis.periods) * (n <= MAX_BARS ? 0.6 : s.periodsPerYear * 0.5)));
    const barH = (cents: number) => (Math.max(0, Math.min(axis.payTop, cents)) / axis.payTop) * g.payH;

    // The expense profile: a bar per lease year, the other classification's outline behind it.
    const years = leaseYears(s);
    const otherYears = leaseYears(other);
    const groups = Math.max(years.length, otherYears.length);
    const groupW = plotW / Math.max(1, groups);
    const expBarW = Math.max(4, Math.min(40, groupW * 0.55));
    const yE = (cents: number) => g.expBase - (Math.max(0, Math.min(axis.expTop, cents)) / axis.expTop) * g.expH;
    // The key's swatches: beside the heading when they fit there, otherwise on a line of their own; no gap where an operating lease has no interest.
    const expHeading = finance ? "Expense by lease year" : "Lease cost by lease year";
    const keyLast = s.shortTerm ? "" : `As ${finance ? "an operating" : "a finance"} lease`;
    const keySpan = (finance ? 172 : 120) + 14 + widest([keyLast], 11);
    const beside = Math.max(170, widest([expHeading], 12, true) + 24);
    const keyStart = beside + keySpan <= width - 2 * g.pad - 16 ? beside : 0;
    const keyY = keyStart ? 0 : 17;
    const key = finance ? [keyStart, keyStart + 70, keyStart + 172] : [keyStart, keyStart, keyStart + 120];

    // The table.
    const rows = tableRows(s, state.grain, date);
    const heads: [string, string][] = [
      ["", "Payment"],
      ["", finance ? "Interest" : "Accretion"],
      ["Lease", "liability"],
      ["", "Amortization"],
      ["Right-of-use", "asset"],
      ["", finance ? "Expense" : "Lease cost"],
    ];
    const totals: (number | undefined)[] = [s.totalPayments, s.totalInterest, undefined, s.rows.reduce((t, r) => t + r.amortization, 0), undefined, s.totalExpense];
    // Every column, each as wide as its figures, while they fit; then without the payments and the
    // amortization, then the interest, before the type gets smaller. A column left out keeps its
    // place, empty, so every row always draws the same texts.
    const firstHead = state.grain === "year" ? "Lease year" : "Period";
    const fit = fitColumns(
      g.pad + 8,
      width - g.pad - 8,
      [firstHead, "Total", ...rows.map((r) => r.label)],
      heads.map((h, i) => ({ head: h, cells: [...rows.map((r) => money(r.values[i]!)), ...(totals[i] === undefined ? [] : [money(totals[i]!)])] })),
      [0, 3, 1],
      [12, 11, 10.5, 10],
    );
    const shownText = (i: number, text: string) => (fit.shown[i] ? text : "");
    const rowsTop = g.tableTop + HEADER_H;
    const height = heightFor(g, rows.length);

    const classFindings = findings.filter((f) => f.code === "lease-classification" && f.message.startsWith(`${lease.name}: `));
    const bookFindings = findings.filter((f) => f.code === "lease-mismatch" && f.message.startsWith(`The ${lease.name} lease schedule`));
    const portions = s.portions && date !== undefined && date >= lease.from && !s.shortTerm ? s.portions : undefined;

    const z = (id: string) => (draggedId === id ? "/1" : 6);
    const handleAttrs = (handle: Handle, value: number, min: number, max: number, text: string) => ({
      ...(editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...STEPS,
        "data-entrypad-handle": handle,
        // Dragology blends every attribute but data ones, and aria-valuetext changes between strings, so it goes through a data attribute (see mirroredAria).
        ...mirroredAria("valuetext", text),
        tabIndex: 0,
        role: "slider",
        // A fixed name per handle (never two different strings); the value is in aria-valuenow, aria-valuetext and the <title>.
        "aria-label": HANDLE_NAMES[handle],
        "aria-valuenow": value,
        "aria-valuemin": min,
        "aria-valuemax": max,
        dragologyOnDrag: () => dragHandle(d, state, lease, handle, g, opts.rateStep),
      }),
    });
    const hint = (what: string, keys: string) => (editable ? `. Drag it, press the ${keys} arrow keys, or click it for minus and plus buttons, to change the ${what}.` : "");
    const termText = formatMonths(lease.term, lease.term % 12 === 0 ? "years" : "months");
    const firstX = xAt(timeOf(1));
    const firstH = barH(s.payments[0]!);

    const cells = testCells(c);
    const cellAt = (i: number) => ({ x: g.pad + (i % g.perRow) * (g.cellW + GAP), y: g.stripTop + Math.floor(i / g.perRow) * (g.cellH + GAP) });
    const typeCell = cellAt(5);
    const segW = (g.cellW - 12) / 2;

    return (
      <g>
        <rect width={width} height={height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="lease-title">
          <rect width={width} height={44} fill="none" />
          {frames ? <TitleBlock name={lease.name} width={width} theme={theme} /> : titleBlock({ name: lease.name, width, theme })}
        </g>
        {/* Wrapped to the drawing's width, so it isn't cut off on a phone. */}
        <g id="lease-caption" transform={translate(width / 2, 54)}>
          {captionText.map((line, k) => (
            <text transform={translate(0, k * captionLeading(narrow))} textAnchor="middle" fontSize={captionSize(narrow)} fill={theme.muted}>
              {line}
            </text>
          ))}
        </g>
        {portions && (
          // The id sits on a group: Dragology lifts an element with an id to the top level, and a lifted <tspan> isn't drawn.
          <g id="lease-portions" transform={translate(width / 2, g.portionsY)}>
            <title>{`At ${shortDate(portions.asOf)}: lease liability ${money(portions.balance)}, of which ${money(portions.current)} is repaid within 12 months (current portion) and ${money(portions.longTerm)} after (long-term portion)`}</title>
            <text textAnchor="middle" fontSize={narrow ? 11 : 12} fill={theme.ink} style={FIGURES}>
              {portionsText(portions, width - 2 * g.pad, narrow ? 11 : 12)}
            </text>
          </g>
        )}
        {bookFindings.length > 0 && (
          <path id="dx-lease" data-entrypad-layer="diagnostics" transform={translate(width / 2 - 70, 40)} d={squiggle(140)} fill="none" stroke={theme[bookFindings[0]!.severity]} strokeWidth={1.25}>
            <title>{bookFindings.map((f) => f.message).join(". ")}</title>
          </path>
        )}

        {cells.map((cell, i) => {
          const { x, y } = cellAt(i);
          return (
            <g id={`lease-test-${i}`} transform={translate(x, y)}>
              <title>{cell.title}</title>
              <rect width={g.cellW} height={g.cellH} rx={5} fill={cell.met ? theme.accentSoft : theme.surface} stroke={cell.met ? theme.accent : theme.border} strokeWidth={1} />
              {/* Always two lines for the name, the second empty when it fits on one. */}
              {fixedLines(cell.name, g.cellW - 16, nameSize(narrow), state.strip.nameLines, 2).map((line, k) => (
                <text transform={translate(8, 17 + k * NAME_LEADING)} fontSize={nameSize(narrow)} fill={theme.muted}>
                  {line}
                </text>
              ))}
              <text id={`lease-test-${i}-value`} transform={translate(8, 35 + (state.strip.nameLines - 1) * NAME_LEADING)} fontSize={state.strip.valueSize} fontWeight={600} fill={theme.ink} style={FIGURES}>
                {cell.value}
              </text>
            </g>
          );
        })}
        <g id="lease-type" transform={translate(typeCell.x, typeCell.y)}>
          <title>{`${s.shortTerm ? "Short-term lease (lease.shortTerm), " : ""}${s.type === "finance" ? "Finance" : "Operating"} lease, ${c.stated ? "as the line states" : "by the classification tests"}${c.stated && c.stated !== c.classifiedAs && c.tested ? `; the tests point to ${c.classifiedAs}` : ""}`}</title>
          <rect width={g.cellW} height={g.cellH} rx={5} fill={theme.surface} stroke={theme.border} strokeWidth={1} />
          <text transform={translate(8, 15)} fontSize={nameSize(narrow)} fill={theme.muted}>
            {c.stated ? "Stated type" : "Classified as"}
          </text>
        </g>
        {(["finance", "operating"] as const).map((t, i) => {
          const on = s.type === t;
          return (
            <g
              id={`lease-switch-${t}`}
              transform={translate(typeCell.x + 6 + i * segW, typeCell.y + 21)}
              data-entrypad-lease-type={t}
              {...(editable && { role: "button", tabIndex: 0, "aria-label": t === "finance" ? "Finance lease" : "Operating lease" })}
              {...(on && { "aria-pressed": "true" })}
            >
              <title>{`${t === "finance" ? "Finance" : "Operating"} lease${on ? ", in force" : editable ? ". Press to state this type on the lease line." : ""}`}</title>
              {/* At least 24 tall to point at (WCAG 2.5.8). */}
              {hitArea(0, -2.5, segW, 24)}
              <rect width={segW} height={19} rx={4} fill={on ? theme.accent : theme.surface} stroke={theme.accent} strokeWidth={1} />
              <text transform={translate(segW / 2, 13.5)} textAnchor="middle" fontSize={switchSize(narrow)} fontWeight={600} fill={on ? theme.surface : theme.accent}>
                {t === "finance" ? "Finance" : "Operating"}
              </text>
            </g>
          );
        })}
        {classFindings.length > 0 && (
          <path
            id="dx-lease-class"
            data-entrypad-layer="diagnostics"
            transform={translate(typeCell.x + 4, typeCell.y + g.cellH + 3)}
            d={squiggle(g.cellW - 8)}
            fill="none"
            stroke={theme[classFindings[0]!.severity]}
            strokeWidth={1.25}
          >
            <title>{classFindings.map((f) => f.message).join(". ")}</title>
          </path>
        )}

        <g id="lease-key" transform={translate(g.plotLeft, g.plotTop - 36)}>
          <rect transform={translate(0, -8)} width={240} height={16} fill="none" />
          {frames ? <BalanceKey width={width} theme={theme} /> : balanceKey({ width, theme })}
        </g>
        <g id="lease-grid">
          {yTicks.map((v, i) => (
            <g id={`lease-y-${i}`} transform={translate(0, yAt(v))}>
              <line x1={g.plotLeft} x2={g.plotRight} y1={0} y2={0} stroke={i === 0 ? theme.ink : theme.border} strokeWidth={i === 0 ? 1 : 0.75} />
              <text transform={translate(g.plotLeft - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={FIGURES}>
                {formatCents(v, 0)}
              </text>
            </g>
          ))}
          {ticks.map((p, i) => {
            const label = i % labelEvery ? "" : monthLabel(periodDate(lease.from, p, months));
            const room = width - 14 - xAt(p) - label.length * 3;
            return (
              <g id={`lease-x-${i}`} transform={translate(xAt(p), g.base)}>
                <line x1={0} x2={0} y1={0} y2={4} stroke={theme.ink} strokeWidth={1} />
                <text transform={translate(Math.min(0, room), 30)} textAnchor="middle" fontSize={11} fill={theme.muted}>
                  {label}
                </text>
              </g>
            );
          })}
        </g>
        <path id="lease-asset-line" dragologyZIndex={2} d={line(asset)} stroke={theme.ink} strokeWidth={1.5} strokeDasharray="5 3" fill="none" strokeLinejoin="round" />
        <path id="lease-liability-line" dragologyZIndex={3} d={line(liability)} stroke={theme.accent} strokeWidth={2} fill="none" strokeLinejoin="round" />
        {s.shortTerm && (
          <text id="lease-short-note" transform={translate((g.plotLeft + g.plotRight) / 2, g.base - g.plotH / 2)} textAnchor="middle" fontSize={12} fill={theme.muted}>
            Short-term lease: no liability or right-of-use asset
          </text>
        )}

        <text id="lease-pay-label" transform={translate(g.pad + 8, g.payTop - 6)} fontSize={11} fill={theme.muted}>
          Payments
        </text>
        <line id="lease-pay-base" x1={g.plotLeft} x2={g.plotRight} y1={g.payBase} y2={g.payBase} stroke={theme.border} strokeWidth={0.75} />
        {bars.map((b, i) => (
          <rect
            id={`lease-bar-${i}`}
            transform={translate(xAt(b.t) - barW / 2, g.payBase - barH(b.amount))}
            width={barW}
            height={barH(b.amount)}
            fill={theme.accent}
            opacity={0.45}
          >
            <title>{`${i === bars.length - 1 && s.purchaseOption ? "Purchase option" : "Payment"} on ${shortDate(periodDate(lease.from, b.t, months))}: ${money(b.amount)}`}</title>
          </rect>
        ))}

        <g
          id="lease-handle-payment"
          transform={translate(firstX, g.payBase - firstH)}
          dragologyZIndex={z("lease-handle-payment")}
          {...handleAttrs("payment", lease.payment / 100, amountStep(lease.payment, 2) / 100, axis.payTop / 100, money(lease.payment))}
        >
          <title>{`First payment, ${money(lease.payment)}${hint("payment", "up or down")}`}</title>
          {hitArea(-hs / 2, -hs / 2, hs, hs)}
          <circle r={6} fill={theme.surface} stroke={theme.accent} strokeWidth={2} />
          <text transform={translate(11, -7)} fontSize={11.5} fontWeight={600} fill={theme.ink} style={FIGURES}>
            {money(lease.payment)}
          </text>
        </g>
        <g id="lease-handle-rate" transform={translate(g.plotRight - 52, g.plotTop - 14)} dragologyZIndex={z("lease-handle-rate")} {...handleAttrs("rate", lease.rate / 10_000, 0, MAX_RATE / 10_000, formatPercent(lease.rate))}>
          <title>{`Discount rate, ${formatPercent(lease.rate)} a year${hint("rate", "up or down")}`}</title>
          {hitArea(-52, -hs / 2, 104, hs)}
          <rect transform={translate(-52, -11)} width={104} height={22} rx={11} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink} style={FIGURES}>
            {`Rate ${formatPercent(lease.rate)}`}
          </text>
        </g>
        <g
          id="lease-handle-term"
          transform={translate(xAt(n), g.base)}
          dragologyZIndex={z("lease-handle-term")}
          {...handleAttrs("term", lease.term, months, Math.min(MAX_TERM, lease.life ?? MAX_TERM), termText)}
        >
          <title>{`Lease term, ${termText}${hint("term", "left or right")}`}</title>
          {hitArea(-40, -hs / 2, 80, hs)}
          <rect transform={translate(-40, -10)} width={80} height={20} rx={10} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
            {termText}
          </text>
        </g>

        <g id="lease-exp-head" transform={translate(g.pad + 8, g.expTop - 30)}>
          <text fontSize={12} fontWeight={600} fill={theme.ink}>
            {expHeading}
          </text>
          <rect transform={translate(key[0]!, keyY - 9)} width={10} height={10} fill={theme.accent} opacity={finance ? 1 : 0} />
          <text transform={translate(key[0]! + 14, keyY)} fontSize={11} fill={theme.muted}>
            {finance ? "Interest" : ""}
          </text>
          <rect transform={translate(key[1]!, keyY - 9)} width={10} height={10} fill={theme.accentSoft} stroke={theme.accent} strokeWidth={0.75} />
          <text transform={translate(key[1]! + 14, keyY)} fontSize={11} fill={theme.muted}>
            {finance ? "Amortization" : s.shortTerm ? "Lease cost" : "Single lease cost"}
          </text>
          <rect transform={translate(key[2]!, keyY - 9)} width={10} height={10} fill="none" stroke={theme.muted} strokeWidth={1} strokeDasharray="3 2" opacity={s.shortTerm ? 0 : 1} />
          <text transform={translate(key[2]! + 14, keyY)} fontSize={11} fill={theme.muted}>
            {s.shortTerm ? "" : `As ${finance ? "an operating" : "a finance"} lease`}
          </text>
        </g>
        <line id="lease-exp-base" x1={g.plotLeft} x2={g.plotRight} y1={g.expBase} y2={g.expBase} stroke={theme.ink} strokeWidth={1} />
        <text id="lease-exp-top" transform={translate(g.plotLeft - 8, g.expTop + 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={FIGURES}>
          {formatCents(axis.expTop, 0)}
        </text>
        {Array.from({ length: groups }, (_, i) => {
          const y = years[i];
          const o = otherYears[i];
          const main = y ? (finance ? y.amortization : y.expense) : 0;
          const interest = y && finance ? y.interest : 0;
          const otherTotal = o && !s.shortTerm ? o.expense : 0;
          const cx = g.plotLeft + (i + 0.5) * groupW;
          const label = y ? yearLabel(lease, y.year, y.start) : o ? yearLabel(lease, o.year, o.start) : "";
          const short = label.startsWith("Year ") ? String(i + 1) : narrow && groups > 6 ? `'${label.slice(2)}` : label;
          const shownLabel = groups > 12 && i % Math.ceil(groups / 12) ? "" : short;
          return (
            <g id={`lease-exp-${i}`} transform={translate(cx, 0)}>
              <title>{`${label}: ${finance ? `interest ${money(interest)}, amortization ${money(main)}, expense ${money(interest + main)}` : `lease cost ${money(main)}`}${s.shortTerm ? "" : `; as ${finance ? "an operating" : "a finance"} lease, ${money(otherTotal)}`}`}</title>
              {/* Paths, not rects: Dragology's animation overshoots a little, and a rect's height can't go below zero while a bar shrinks to nothing. */}
              <path d={bar(-expBarW / 2 - 3, yE(otherTotal), expBarW + 6, g.expBase - yE(otherTotal))} fill="none" stroke={theme.muted} strokeWidth={1} strokeDasharray="3 2" />
              <path d={bar(-expBarW / 2, yE(main), expBarW, g.expBase - yE(main))} fill={theme.accentSoft} stroke={theme.accent} strokeWidth={0.75} />
              <path d={bar(-expBarW / 2, yE(main + interest), expBarW, yE(main) - yE(main + interest))} fill={theme.accent} />
              <text transform={translate(0, g.expBase + 14)} textAnchor="middle" fontSize={10.5} fill={theme.muted}>
                {shownLabel}
              </text>
            </g>
          );
        })}

        <g id="lease-head" transform={translate(0, g.tableTop)}>
          <line x1={g.pad + 4} x2={width - g.pad - 4} y1={HEADER_H - 6} y2={HEADER_H - 6} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, HEADER_H - 12)} fontSize={fit.size - 1} fontWeight={600} fill={theme.muted}>
            {firstHead}
          </text>
          {heads.map(([a, b], i) => (
            <g id={`lease-head-${i}`} transform={translate(fit.right[i]!, 0)}>
              <text transform={translate(0, HEADER_H - 26)} textAnchor="end" fontSize={fit.size - 1} fontWeight={600} fill={theme.muted}>
                {shownText(i, a)}
              </text>
              <text transform={translate(0, HEADER_H - 12)} textAnchor="end" fontSize={fit.size - 1} fontWeight={600} fill={theme.muted}>
                {shownText(i, b)}
              </text>
            </g>
          ))}
        </g>
        {rows.map((r) => (
          <g id={`lease-row-${r.id}`} transform={translate(0, rowsTop + (r.id - 1) * ROW_H)}>
            <title>{r.title}</title>
            <rect transform={translate(g.pad + 2, 0)} width={width - 2 * g.pad - 4} height={ROW_H} rx={3} fill={r.current ? theme.accentSoft : "transparent"} />
            <text transform={translate(g.pad + 8, 14)} fontSize={fit.size} fill={theme.ink}>
              {r.label}
            </text>
            {r.values.map((v, i) => (
              <text id={`lease-row-${r.id}-${i}`} transform={translate(fit.right[i]!, 14)} textAnchor="end" fontSize={fit.size} fill={theme.ink} style={FIGURES}>
                {shownText(i, money(v))}
              </text>
            ))}
          </g>
        ))}
        <g id="lease-total" transform={translate(0, rowsTop + rows.length * ROW_H)}>
          <line x1={g.pad + 4} x2={width - g.pad - 4} y1={1} y2={1} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, 15)} fontSize={fit.size} fontWeight={600} fill={theme.ink}>
            Total
          </text>
          {totals.map((v, i) => (
            <text id={`lease-total-${i}`} transform={translate(fit.right[i]!, 15)} textAnchor="end" fontSize={fit.size} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {v === undefined ? "" : shownText(i, money(v))}
            </text>
          ))}
        </g>
      </g>
    );
  };
}

/** The schedule as a table for screen readers, like the trial balance's. */
function ScreenReaderTable({ s, grain, date }: { s: Schedule; grain: LeaseGrain; date: string | undefined }) {
  const finance = s.type === "finance" && !s.shortTerm;
  const rows = tableRows(s, grain, date);
  const c = s.classification;
  const tests = testCells(c).map((cell) => cell.title);
  return (
    <div style={SR_ONLY}>
      <p>{`${caption(s)}. ${c.stated ? `The line states the type${c.stated !== c.classifiedAs && c.tested ? `; the tests point to a ${c.classifiedAs} lease` : ""}.` : "Classified by the tests."} ${tests.join(" ")}`}</p>
      <table>
        <caption>{`${s.lease.name}: lease schedule by ${grain === "year" ? "lease year" : "period"}`}</caption>
        <thead>
          <tr>
            <th scope="col">{grain === "year" ? "Lease year" : "Period"}</th>
            <th scope="col">Payment</th>
            <th scope="col">{finance ? "Interest" : "Accretion"}</th>
            <th scope="col">Lease liability</th>
            <th scope="col">Amortization</th>
            <th scope="col">Right-of-use asset</th>
            <th scope="col">{finance ? "Expense" : "Lease cost"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.label}</th>
              {r.values.map((v, i) => (
                <td key={i}>{money(v)}</td>
              ))}
            </tr>
          ))}
          <tr>
            <th scope="row">Total</th>
            <td>{money(s.totalPayments)}</td>
            <td>{money(s.totalInterest)}</td>
            <td />
            <td>{money(s.rows.reduce((t, r) => t + r.amortization, 0))}</td>
            <td />
            <td>{money(s.totalExpense)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * A lease's schedule, lessee side: the five classification tests and the
 * classification in force, the liability and right-of-use asset over the
 * lease with the payments beneath, the expense by lease year against the
 * other classification's, and a table by lease year or by period. Drag the
 * handles to change the first payment, the discount rate or the term (or
 * focus one and use the arrow keys), and press Finance or Operating to
 * state the type; the schedule follows, and the change goes to the lease's
 * line in the book. Figures always show cents.
 */
export function LeaseSchedule(props: LeaseScheduleProps) {
  const { book, onBookChange, showDiagnostics = false, at, maxWidth = 1200, controls = true, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const opts = useMemo(() => leaseSettings(props.settings), [props.settings]);
  // A lease too large to show is reported where it is written, and has nothing to draw.
  const leases = leasesOf(book).filter(fitsLease);
  const [chosen, setChosen] = useState<string | undefined>(props.lease);
  useEffect(() => setChosen(props.lease), [props.lease]);
  const lease = leases.find((l) => l.id === chosen || l.name === chosen) ?? leases[0];
  const [grain, setGrain] = useState<LeaseGrain>(props.grain ?? opts.grain);
  useEffect(() => {
    if (props.grain) setGrain(props.grain);
  }, [props.grain]);
  const findings = useFindings(book, props.diagnostics, showDiagnostics);
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onBookChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(wrapper);
  // Read on each draw; a ref, so a new callback doesn't make the drawing new.
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;

  // The scales follow the lease as it was when the drawing settled, so they hold still while a handle moves.
  const leaseKey = lease ? JSON.stringify({ ...lease, source: undefined }) : "";
  const axis = useMemo(() => (lease ? axisFor(lease, opts) : { periods: 4, top: 100, payTop: 100, expTop: 100 }), [leaseKey, opts]);
  const date = bookDate(book, at);
  const schedule = lease && leaseSchedule(lease, { ...opts, ...(date !== undefined && { asOf: date }) });
  const captionLines = schedule ? captionWrap(schedule, maxWidth).length : 1;
  const stripKey = schedule ? JSON.stringify(testCells(schedule.classification).map((c) => [c.name, c.value.includes("%") ? "%" : c.value])) : "";
  const strip = useMemo(() => (schedule ? fitStrip(maxWidth, testCells(schedule.classification)) : fitStrip(maxWidth, [])), [stripKey, maxWidth]); // eslint-disable-line react-hooks/exhaustive-deps
  const g = geometry(maxWidth, captionLines, strip);

  const setType = (t: LeaseType) => {
    if (!lease) return;
    const s = leaseSchedule(lease, opts);
    if (s.type === t && lease.type === t) return;
    // Dragology may draw the button anew while it animates the change; the focus follows it.
    focus(`[data-entrypad-lease-type="${t}"]`);
    onBookChange?.(withLease(book, { ...lease, type: t }));
  };

  const handlers = {
    ...(editable && {
      onClick: (e: MouseEvent) => {
        const t = closestWith(e.target, "entrypad-lease-type")?.getAttribute("data-entrypad-lease-type") as LeaseType | undefined;
        if (t) setType(t);
      },
      onKeyDown: (e: KeyboardEvent) => {
        if (!lease) return;
        const t = closestWith(e.target, "entrypad-lease-type")?.getAttribute("data-entrypad-lease-type") as LeaseType | undefined;
        if (t && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          setType(t);
          return;
        }
        const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle") as Handle | undefined;
        if (!handle) return;
        const up = e.key === "ArrowUp" || e.key === "ArrowRight";
        const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
        if (!up && !down) return;
        e.preventDefault();
        e.stopPropagation();
        const next = nudgeLease(lease, handle, (up ? 1 : -1) * (e.shiftKey ? 10 : 1), opts.rateStep);
        if (next === lease || JSON.stringify(next) === JSON.stringify(lease)) return;
        focus(`[data-entrypad-handle="${handle}"]`);
        onBookChange?.(withLease(book, next));
      },
    }),
  };

  const draggable = useMemo(
    () => makeDraggable(maxWidth, at, findings, theme, staticPartsAsComponents, editable, opts, onRender, props.targetSize),
    [maxWidth, at, findings, theme, staticPartsAsComponents, editable, opts, props.targetSize],
  );
  const state = useMemo<LState | undefined>(() => (lease ? { book, leaseId: lease.id, grain, axis, captionLines, strip } : undefined), [book, lease, grain, axis, captionLines, strip]);
  // The same functions on every render, or Dragology would redraw the whole visual each time the editor redraws the page (see useLatest).
  const onDropState = useLatest((s: LState) => {
    if (s.book !== book) onBookChange?.(s.book);
  });
  const onRendererStatus = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  // Called before the early return, as every hook must be, so removing the last line of its kind draws the note instead of failing.
  const redraw = useRedrawKey([book, at], animateChanges);

  if (!lease || !schedule || !state) {
    return (
      <div role="note" style={{ font: `13px/1.5 ${theme.font}`, color: theme.muted, padding: "12px 0" }}>
        No leases in this book. Add a lease line to draw a lease schedule.
      </div>
    );
  }

  const rowCount = grain === "year" ? leaseYears(schedule).length : schedule.rows.length;
  const height = heightFor(g, rowCount);
  const label = `Lease schedule, ${lease.name}`;
  const table = <ScreenReaderTable s={schedule} grain={grain} date={date} />;

  if (props.staticRender) {
    return (
      <div style={{ display: "inline-block", position: "relative", maxWidth: "100%" }}>
        {staticSvg(draggable, state, g.width, height, theme, label)}
        {table}
      </div>
    );
  }

  const button = (pressed?: boolean): CSSProperties => ({
    font: `13px/1.3 ${theme.font}`,
    padding: "4px 11px",
    border: `1px solid ${pressed ? theme.accent : theme.border}`,
    background: pressed ? theme.accentSoft : theme.surface,
    color: theme.ink,
    borderRadius: 6,
    cursor: "pointer",
  });

  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} fingerDrags={props.fingerDrags} stepSize={props.targetSize} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%", position: "relative" }}>
          {controls && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", margin: "0 0 8px" }}>
              {leases.length > 1 && (
                <label style={{ font: `13px/1.3 ${theme.font}`, color: theme.ink }}>
                  Lease{" "}
                  <select value={lease.id} onChange={(e) => setChosen(e.target.value)} style={{ font: "inherit" }}>
                    {leases.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div role="group" aria-label="Rows" style={{ display: "inline-flex", gap: 4 }}>
                {(["year", "period"] as const).map((v) => (
                  <button key={v} type="button" data-entrypad-grain={v} aria-pressed={grain === v} style={button(grain === v)} onClick={() => setGrain(v)}>
                    {v === "year" ? "By lease year" : "By period"}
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
            onDropState={onDropState}
            onDragStatus={onRendererStatus}
          />
          {table}
        </div>
      )}
    </VisualShell>
  );
}
