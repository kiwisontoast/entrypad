import { defaultSettings, formatCents, formatTerm } from "@entrypad/core";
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
  namedSteps,
  outOfTabOrder,
  renderStateReadOnly,
  resolveTheme,
  squiggle,
  SR_ONLY,
  staticSvg,
  STEPS,
  textWidth,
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
import type { CSSProperties, KeyboardEvent, ReactElement } from "react";
import { addMonths, periodDate } from "../dates.js";
import { formatDecimal, formatPercent, fraction, mul, roundHalfUp, toRate } from "../rates.js";
import type { Rate } from "../rates.js";
import { bondsOf, MAX_TERM, withBond } from "../bond/read.js";
import type { Bond } from "../bond/read.js";
import { annualRate, bondAt, bondRate, bondSchedule, perYearOf } from "../bond/schedule.js";
import type { BondMethod, BondSchedule as Schedule, DayCount } from "../bond/schedule.js";
import { bondSettings } from "../bond/settings.js";
import { fitColumns, fitTitle, widest } from "./fit.js";

export interface BondScheduleProps extends Omit<VisualProps, "accounts">, InteractionProps, StaticProps {
  /** The bond to show, by id or name. Defaults to the book's first bond; with several, a menu picks another. */
  bond?: string;
  /** Settings the schedule follows: `bond.amortization`, `bond.dayCount` and `bond.rateStep`. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Show the bond menu and the method switch above the schedule. On by default; exports leave them out. */
  controls?: boolean;
}

/** The scales, fixed for the length of a drag so a handle stays under the pointer. */
interface Axis {
  months: number;
  lo: number;
  hi: number;
  barTop: number;
}

interface BState {
  book: Book;
  bondId: string;
  method: BondMethod;
  axis: Axis;
  /** How many lines each line under the title takes, held for the length of a drag like the scales, so nothing under them moves. */
  head: readonly number[];
}

export type BondHandle = "yield" | "price" | "coupon" | "term" | "retire";
const HANDLE_NAMES: Record<Exclude<BondHandle, "retire">, string> = { yield: "Yield", price: "Issue price", coupon: "Coupon rate", term: "Term" };

const MAX_W = 760;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The highest rate the handles reach, in millionths: 30%. */
const MAX_RATE = 300_000;
/** Pixels of drag per rate step. */
const RATE_PIXELS = 8;
/** Points on the carrying amount line, the same in every state so Dragology can blend it. */
const POINTS = 96;
const ROW_H = 20;
const HEADER_H = 36;

const monthIndex = (iso: string) => +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1);
const shortDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
const monthYear = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
/** Bond figures always show cents. */
const money = (cents: number) => formatCents(cents, 2);
/** A retirement's gain or loss in words: "a loss of 2,329.47", or as a label, "Loss 2,329.47". */
const gainWords = (gain: number, label = false) =>
  gain === 0 ? (label ? "No gain or loss" : "no gain or loss") : `${label ? (gain < 0 ? "Loss" : "Gain") : gain < 0 ? "a loss of" : "a gain of"} ${money(Math.abs(gain))}`;
const percentOf = (num: bigint, den: bigint) => `${formatDecimal(fraction(num * 100n, den), 2)}%`;
const FIGURES: CSSProperties = { fontVariantNumeric: "tabular-nums" };

/** The smallest of 1, 2, 2.5 or 5 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/** Months from the bond's date to a date, with the part of a month by days: for drawing only, never a figure. */
function monthsTo(bond: Bond, iso: string): number {
  let whole = monthIndex(iso) - monthIndex(bond.from);
  if (addMonths(bond.from, whole) > iso) whole--;
  const a = dayNumber(addMonths(bond.from, whole));
  const b = dayNumber(addMonths(bond.from, whole + 1));
  return whole + (dayNumber(iso) - a) / (b - a);
}

/** The carrying amount as points in time (months from the bond's date): straight within a period, a step down at each retirement. */
function knots(s: Schedule): [number, number][] {
  const bond = s.bond;
  const out: [number, number][] = [[monthsTo(bond, s.issueDate), s.carrying]];
  for (const row of s.rows) {
    for (const r of s.retirements.filter((x) => x.period === row.number)) {
      const t = monthsTo(bond, r.date);
      out.push([t, r.carrying], [t, r.carrying - r.retiredCarrying]);
    }
    if (row.face > 0) out.push([row.number * s.monthsPerPeriod, row.closing]);
  }
  return out;
}

/** The value of a line through points at a time, straight between them; at a step (two points at one time) the later value. */
function valueAt(points: readonly [number, number][], t: number): number {
  let i = 0;
  while (i + 1 < points.length && points[i + 1]![0] <= t) i++;
  const [t0, v0] = points[i]!;
  const next = points[i + 1];
  if (!next || t <= t0) return v0;
  const [t1, v1] = next;
  return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
}

function axisFor(bond: Bond, s: Schedule | undefined, method: BondMethod): Axis {
  const months = Math.max(24, Math.ceil((bond.term * 1.25) / 12) * 12);
  const values = s ? [bond.face, ...knots(s).map(([, v]) => v).filter((v) => v > 0)] : [bond.face];
  const low = Math.min(...values);
  const high = Math.max(...values);
  // Room for a yield drag to swing the line through face: a quarter of the range, and at least 5% of face.
  const room = Math.max((high - low) * 0.25, bond.face * 0.05);
  const step = niceCeil(room / 2);
  const lo = Math.max(0, Math.floor((low - room) / step) * step);
  const hi = Math.ceil((high + room) / step) * step;
  const effective = s && method === "straight-line" ? bondSchedule(bond, { method: "effective-interest", dayCount: s.dayCount }) : undefined;
  const top = Math.max(1, ...(s?.rows ?? []).map((r) => Math.max(r.coupon, r.interest)), ...(effective?.rows ?? []).map((r) => r.interest));
  return { months, lo, hi, barTop: Math.ceil(top * 1.2) };
}

/** The term moves a year at a time when it is a whole number of years, otherwise one coupon period. */
const termUnit = (bond: Bond) => (bond.term % 12 === 0 ? 12 : 12 / perYearOf(bond));

/** The shortest term that keeps every retirement before maturity. */
function minTerm(bond: Bond): number {
  const unit = termUnit(bond);
  const latest = (bond.retire ?? []).reduce((m, r) => (r.on > m ? r.on : m), bond.issued ?? bond.from);
  let term = unit;
  while (term < MAX_TERM && periodDate(bond.from, term, 1) <= latest) term += unit;
  return term;
}

/** A rate moved a number of steps along the grid of `step`. */
function stepRate(r: Rate, steps: number, step: Rate): Rate {
  const base = steps > 0 ? Math.floor(r / step) : Math.ceil(r / step);
  return toRate(Math.max(0, Math.min(MAX_RATE, (base + steps) * step)));
}

/** Whether a bond can be drawn: its carrying amount at issue has an effective rate, and every figure can be shown. */
const drawable = (bond: Bond) => bondRate(bond).ok && bondSchedule(bond) !== undefined;

/** Months from the bond's date to each month a retirement can fall in: after issue, before maturity. */
function retireRange(bond: Bond): [number, number] {
  const issue = bond.issued ?? bond.from;
  let first = 1;
  while (periodDate(bond.from, first, 1) <= issue) first++;
  return [first, bond.term - 1];
}

/** A retirement of what is left of the face, at the carrying amount on the date, so it shows no gain or loss until its price is changed. */
function newRetirement(bond: Bond, months: number, method: BondMethod): Bond | undefined {
  const s = bondSchedule(bond, { method });
  if (!s) return undefined;
  const on = periodDate(bond.from, months, 1);
  // As the retirement itself takes the bonds on its date.
  const at = bondAt(s, on, { settlement: true });
  const retired = (bond.retire ?? []).reduce((sum, r) => sum + r.face, 0);
  const face = bond.face - retired;
  if (face <= 0 || at.face < face) return undefined;
  const price = roundHalfUp(fraction(BigInt(at.carrying) * BigInt(face), BigInt(at.face)));
  return { ...bond, retire: [...(bond.retire ?? []), { face, on, price }] };
}

/** A retirement moved to another month; to maturity or beyond, it is removed. */
function moveRetirement(bond: Bond, index: number, months: number): Bond {
  const retire = [...(bond.retire ?? [])];
  const [first] = retireRange(bond);
  if (months >= bond.term) {
    retire.splice(index, 1);
    const { retire: _gone, ...rest } = bond;
    return retire.length ? { ...bond, retire } : rest;
  }
  retire[index] = { ...retire[index]!, on: periodDate(bond.from, Math.max(first, months), 1) };
  return { ...bond, retire };
}

/** The bond with one handle moved by a number of steps (the arrow keys), within its limits. */
export function nudgeBond(bond: Bond, handle: BondHandle, steps: number, rateStep: Rate = toRate(2_500), retirement?: number | "new"): Bond {
  if (handle === "yield") return { ...bond, yield: stepRate(bond.yield ?? toRate(0), steps, rateStep) };
  if (handle === "coupon") return { ...bond, coupon: stepRate(bond.coupon, steps, rateStep) };
  if (handle === "term") {
    const unit = termUnit(bond);
    return { ...bond, term: Math.max(minTerm(bond), Math.min(MAX_TERM, bond.term + steps * unit)) };
  }
  if (handle === "price") {
    const step = amountStep(bond.price ?? bond.face, 2);
    const price = Math.max(step + (bond.costs ?? 0), (bond.price ?? bond.face) + steps * step);
    // Only a price whose effective rate exists: below the coupons and face added up.
    return drawable({ ...bond, price }) ? { ...bond, price } : bond;
  }
  if (retirement === "new") {
    if (steps >= 0) return bond;
    const [first, last] = retireRange(bond);
    return newRetirement(bond, Math.max(first, last + 1 + steps), "effective-interest") ?? bond;
  }
  if (retirement === undefined) return bond;
  const r = bond.retire?.[retirement];
  if (!r) return bond;
  const [first] = retireRange(bond);
  const months = monthIndex(r.on) - monthIndex(bond.from) + steps;
  return moveRetirement(bond, retirement, Math.max(first, months));
}

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotH: number;
  trackY: number;
  barsTop: number;
  barsH: number;
  tableTop: number;
}

/** The type size of the lines under the title, and the distance between the lines of one that wraps. */
const captionSize = (narrow: boolean) => (narrow ? 11 : 12);
const captionLeading = (narrow: boolean) => (narrow ? 14 : 16);
/** The most lines each of them is drawn on; a longer one runs on in its last line. */
const HEAD_LINES = 2;

function geometry(maxWidth: number, head: readonly number[] = []): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 520;
  const pad = narrow ? 16 : 24;
  // Each wrapped line under the title moves the charts and the table down.
  const below = head.reduce((sum, lines) => sum + Math.min(HEAD_LINES, Math.max(1, lines)) - 1, 0) * captionLeading(narrow);
  const plotTop = 150 + below;
  const plotH = narrow ? 140 : 170;
  const base = plotTop + plotH;
  const trackY = base + 50;
  const barsTop = trackY + 46;
  const barsH = narrow ? 70 : 90;
  return {
    width,
    pad,
    narrow,
    plotLeft: pad + (narrow ? 52 : 66),
    plotRight: width - pad - 16,
    plotTop,
    plotH,
    trackY,
    barsTop,
    barsH,
    tableTop: barsTop + barsH + 34,
  };
}

const heightOf = (g: Geometry, rows: number, retirements: number) => g.tableTop + HEADER_H + (rows + 1) * ROW_H + 8 + retirements * 18 + g.pad + 8;

interface TitleProps {
  name: string;
  width: number;
  theme: Theme;
}

/** The heading, which only changes when the bond does. As a memoised component it is opaque to Dragology, so it isn't walked or blended on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, width, theme }: TitleProps): Svgx {
  // The heading's serif runs wider than the measure, which is made for the figures' type.
  const title = fitTitle([`${name}: bond schedule`, name], (width - 48) / 1.12, 16, 12);
  return (
    <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={title.size} fontWeight={600} fill={theme.ink}>
      {title.text}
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

/** The lines under the title: what the bonds are, and what they were issued at. */
export function bondCaptions(s: Schedule): { caption: string; price: string; rate: string } {
  const bond = s.bond;
  const n = s.periods;
  const word = s.perYear === 2 ? "semiannual" : "annual";
  const first = s.rows[0]?.date ?? bond.from;
  const caption = `${money(bond.face)} face at ${formatPercent(bond.coupon)}: ${n} ${word} coupon${n === 1 ? "" : "s"} of ${money(s.coupon)} from ${shortDate(first)}`;
  const diff = s.carrying - bond.face;
  const versus = diff < 0 ? `a discount of ${money(-diff)}` : diff > 0 ? `a premium of ${money(diff)}` : "at par";
  const costs = bond.costs ? ` after costs of ${money(bond.costs)}` : "";
  const price = `Issued at ${money(s.price)}, ${percentOf(BigInt(s.price), BigInt(bond.face))} of face${bond.yield !== undefined ? ` to yield ${formatPercent(bond.yield)}` : ""}: ${versus}${costs}`;
  const rate = `Effective rate ${formatDecimal(mul(annualRate(s), fraction(100)), 2)}% a year; total interest cost ${money(s.totalInterest)}`;
  return { caption, price, rate };
}

/** Where the bonds stand at the book's date, when it falls after issue and within the chart. */
function standing(bond: Bond, s: Schedule, date: string | undefined, months: number) {
  const now = date ? monthsTo(bond, date) : undefined;
  const showNow = date !== undefined && now !== undefined && date > s.issueDate && now <= months;
  return { now, showNow, position: showNow && date! < s.maturity ? bondAt(s, date!) : undefined };
}

/** The lines under the title: what the bonds are, what they were issued at, their effective rate and, part way through, where they stand. */
function headTexts(s: Schedule, position: ReturnType<typeof bondAt> | undefined): string[] {
  const { caption, price, rate } = bondCaptions(s);
  const at = position ? `At ${shortDate(position.date)}: carrying amount ${money(position.carrying)}, coupon interest accrued ${money(position.couponToDate)}` : "";
  return [caption, price, rate, at];
}

/** How many lines each of them needs to fit across the drawing, at most HEAD_LINES. */
function headCounts(texts: readonly string[], maxWidth: number): number[] {
  const { width, pad, narrow } = geometry(maxWidth);
  return texts.map((t) => Math.min(HEAD_LINES, wrapLines(t, width - 2 * pad, captionSize(narrow)).length));
}

/**
 * Dragging a handle. The yield and coupon move a step of `bond.rateStep` for
 * every few pixels up or down, the price follows the pointer on the chart's
 * fixed scale in `amountStep`s, the term moves in whole years (or coupon
 * periods), and a retirement marker moves a month at a time along the time
 * axis.
 */
function dragHandle(
  d: DragSpecBuilder<BState>,
  state: BState,
  bond: Bond,
  handle: BondHandle,
  g: Geometry,
  rateStep: Rate,
  dayCount: DayCount,
  retirement?: number | "new",
): DragSpec<BState> {
  const { axis } = state;
  const perCent = g.plotH / Math.max(1, axis.hi - axis.lo);
  const perMonth = (g.plotRight - g.plotLeft) / axis.months;
  return d.custom((ctx) => {
    const previews = new Map<string, LayeredSvgx>();
    let origin: { x: number; y: number } | undefined;
    return (frame) => {
      const { x, y } = frame.pointer;
      origin ??= { x, y };
      let next: Bond = bond;
      if (handle === "yield" || handle === "coupon") {
        const steps = Math.round((origin.y - y) / RATE_PIXELS);
        const from = handle === "yield" ? (bond.yield ?? toRate(0)) : bond.coupon;
        const r = steps === 0 ? from : stepRate(from, steps, rateStep);
        next = handle === "yield" ? { ...bond, yield: r } : { ...bond, coupon: r };
      } else if (handle === "price") {
        const step = amountStep(bond.price ?? bond.face, 2);
        const raw = (bond.price ?? bond.face) + (origin.y - y) / perCent;
        const price = Math.max(step + (bond.costs ?? 0), Math.round(raw / step) * step);
        if (drawable({ ...bond, price })) next = { ...bond, price };
      } else if (handle === "term") {
        const unit = termUnit(bond);
        const months = bond.term + (x - origin.x) / perMonth;
        const term = Math.max(minTerm(bond), Math.min(Math.floor(axis.months / unit) * unit, Math.round(months / unit) * unit));
        next = { ...bond, term };
      } else {
        const [first] = retireRange(bond);
        const startMonths = retirement === "new" ? bond.term : monthIndex(bond.retire![retirement!]!.on) - monthIndex(bond.from);
        const months = Math.max(first, Math.round(startMonths + (x - origin.x) / perMonth));
        if (retirement === "new") next = months < bond.term ? (newRetirement(bond, months, state.method) ?? bond) : bond;
        else next = moveRetirement(bond, retirement!, months);
      }
      // A change that would take a figure beyond what can be shown stops where the bond still has a schedule.
      if (next !== bond && !bondSchedule(next, { method: state.method, dayCount })) next = bond;
      const key = JSON.stringify([next.yield, next.coupon, next.price, next.term, next.retire]);
      const dropState = next === bond ? state : { ...state, book: withBond(state.book, next) };
      const preview = () => {
        let p = previews.get(key);
        if (!p) previews.set(key, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

/** A retirement moves along the timeline, so its buttons are arrows. */
const RETIRE_STEPS = namedSteps({ x: ["A month earlier", "A month later"], y: false });

function makeDraggable(
  maxWidth: number,
  at: number | undefined,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  settings: EntrypadSettings,
  onRender: { current: (() => void) | undefined },
  targetSize: number | undefined,
): Draggable<BState> {
  // The touch area of each handle (WCAG 2.5.8, `touch.handleSize`).
  const hs = handleArea(targetSize);
  const { dayCount, rateStep } = bondSettings(settings);
  return ({ state, d, draggedId }) => {
    // Counted for the editor, which checks a keystroke that changes nothing drawn draws nothing.
    onRender.current?.();
    const book = state.book;
    const bond = bondsOf(book).find((b) => b.id === state.bondId);
    const s = bond && bondSchedule(bond, { method: state.method, dayCount });
    if (!bond || !s) return <g />;
    const g = geometry(maxWidth, state.head);
    const { width } = g;
    const { axis } = state;
    const date = bookDate(book, at);
    const plotW = g.plotRight - g.plotLeft;
    const base = g.plotTop + g.plotH;
    const xAt = (months: number) => g.plotLeft + (Math.max(0, Math.min(axis.months, months)) / axis.months) * plotW;
    const yAt = (cents: number) => base - ((Math.max(axis.lo, Math.min(axis.hi, cents)) - axis.lo) / Math.max(1, axis.hi - axis.lo)) * g.plotH;
    const firstMonth = monthIndex(bond.from);
    const between = !!bond.issued;
    const can = (h: BondHandle) => editable && (!between || h === "term" || h === "retire");

    // The carrying amount, from issue to maturity (or the last retirement), at a fixed number of points.
    const points = knots(s);
    const t0 = points[0]![0];
    const t1 = points[points.length - 1]![0];
    const samples = Array.from({ length: POINTS + 1 }, (_, i) => t0 + ((t1 - t0) * i) / POINTS);
    const path = (value: (t: number) => number) => samples.map((t, i) => `${i ? "L" : "M"}${xAt(t).toFixed(1)} ${yAt(value(t)).toFixed(1)}`).join("");
    const line = path((t) => valueAt(points, t));
    const faceSteps: [number, number][] = [[t0, bond.face]];
    for (const r of s.retirements) {
      const t = monthsTo(bond, r.date);
      faceSteps.push([t, r.outstanding], [t, r.outstanding - r.face]);
    }
    faceSteps.push([t1, s.rows[s.rows.length - 1]!.face]);
    const faceLine = path((t) => valueAt(faceSteps, t));

    // The face line's label goes where no other label on the chart is: at the start of the line, past
    // the price's label, or at the line's end. Boxes are [left, top, right, bottom].
    type Box = [number, number, number, number];
    const meets = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    const textBox = (x: number, baseline: number, w: number, size: number, anchor: "start" | "middle" | "end" = "start"): Box => {
      const left = anchor === "start" ? x : anchor === "middle" ? x - w / 2 : x - w;
      return [left, baseline - size, left + w, baseline + 3];
    };
    const priceText = `Price ${money(s.price)}`;
    const priceBox = bond.yield === undefined ? textBox(xAt(points[0]![0]) + 12, yAt(s.carrying) - 8, widest([priceText], 12, true), 12) : undefined;
    const retireBoxes = s.retirements.map((r) => textBox(xAt(monthsTo(bond, r.date)), Math.max(g.plotTop - 4, yAt(r.carrying) - 10), widest([gainWords(r.gain, true)], 11, true), 11, "middle"));
    const couponX = g.plotRight - (g.narrow ? 170 : 176);
    const pills: Box[] = [[couponX - 58, g.plotTop - 25, couponX + 58, g.plotTop - 3], ...(bond.yield !== undefined ? [[g.plotRight - 108, g.plotTop - 25, g.plotRight, g.plotTop - 3] as Box] : [])];
    const faceText = `Face ${money(bond.face)}`;
    const faceW = widest([faceText], 11);
    const faceY = yAt(bond.face) - 6;
    const others = [...(priceBox ? [priceBox] : []), ...retireBoxes, ...pills];
    const faceX =
      [g.plotLeft + 6, ...(priceBox ? [priceBox[2] + 12] : []), g.plotRight - 6 - faceW].find((x) => x + faceW <= g.plotRight && !others.some((b) => meets(textBox(x, faceY, faceW, 11), b))) ??
      g.plotLeft + 6;
    // The retirements' dates under the track, each left out where it would run into the one before.
    const trackLabels: string[] = [];
    let trackEnd = -Infinity;
    for (const r of [...(bond.retire ?? [])].map((r, i) => ({ r, i, x: xAt(monthIndex(r.on) - firstMonth) })).sort((a, b) => a.x - b.x)) {
      const half = widest([monthYear(r.r.on)], 10.5) / 2;
      const fits = r.x - half >= trackEnd + 6 && r.x - half >= 0 && r.x + half <= width;
      trackLabels[r.i] = fits ? monthYear(r.r.on) : "";
      if (fits) trackEnd = r.x + half;
    }

    // Time axis ticks: every year, or every two or five on a long axis.
    const every = axis.months > 240 ? 60 : axis.months > 120 ? 24 : 12;
    const ticks: number[] = [];
    for (let m = 0; m <= axis.months; m += every) ticks.push(m);
    const labelEvery = Math.ceil(46 / ((every / axis.months) * plotW));
    const yTicks = [axis.lo, bond.face, axis.hi];

    const { now, showNow, position } = standing(bond, s, date, axis.months);

    const z = (id: string) => (draggedId === id ? "/1" : 5);
    const handleAttrs = (handle: BondHandle, label: string, value: number, min: number, max: number, text: string, retirement?: number | "new") => ({
      ...(can(handle) && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...(handle === "retire" ? RETIRE_STEPS : STEPS),
        "data-entrypad-handle": handle,
        ...(retirement !== undefined && { "data-entrypad-retire": String(retirement) }),
        tabIndex: 0,
        role: "slider",
        // A fixed name per handle (Dragology throws on blending two different strings); the value is in aria-valuenow, aria-valuetext and the <title>.
        "aria-label": label,
        "aria-valuenow": value,
        "aria-valuemin": min,
        "aria-valuemax": max,
        // The value with its unit: a changing string, so through a data attribute (see mirroredAria).
        ...mirroredAria("valuetext", text),
        dragologyOnDrag: () => dragHandle(d, state, bond, handle, g, rateStep, dayCount, retirement),
      }),
    });
    const hint = (what: string, keys: string) => (can("term") ? `. Drag it, press the ${keys} arrow keys, or click it for minus and plus buttons, to change the ${what}.` : "");
    // The bars' key on one line: in full where it fits, otherwise naming the two methods alone, as on a phone.
    const fullKey = 215 + textWidth("Effective interest", 11) <= g.plotRight - g.plotLeft;
    const key = fullKey
      ? { straightLine: "Interest, straight-line", effective: "Effective interest", effectiveAt: 202 }
      : { straightLine: "Straight-line", effective: "Effective", effectiveAt: 79 + Math.ceil(textWidth("Interest expense", 11)) + 12 };
    // The lines under the title, one under another; a line that wraps pushes the rest down.
    const head = headTexts(s, position).map((text, k, all) => {
      const before = state.head.slice(0, k).reduce((sum, lines) => sum + Math.min(HEAD_LINES, Math.max(1, lines)) - 1, 0);
      return {
        id: ["bond-caption", "bond-price", "bond-rate", "bond-position"][k]!,
        y: [56, 76, 94, 112][k]! + before * captionLeading(g.narrow),
        muted: k === 0 || k === all.length - 1,
        lines: fixedLines(text, width - 2 * g.pad, captionSize(g.narrow), state.head[k] ?? 1, HEAD_LINES),
      };
    });

    // Coupon against interest expense, a bar pair per period on the same time axis.
    const effective = state.method === "straight-line" ? bondSchedule(bond, { method: "effective-interest", dayCount }) : undefined;
    const barsBase = g.barsTop + g.barsH;
    const barY = (cents: number) => barsBase - (Math.max(0, Math.min(axis.barTop, cents)) / axis.barTop) * g.barsH;
    const slot = (s.monthsPerPeriod / axis.months) * plotW;
    const barW = Math.max(1, Math.min(18, slot * 0.36));

    // The table: a row per coupon period. Every column, each as wide as its figures, while they fit;
    // then without the opening carrying amount, then the amortization, before the type gets smaller,
    // with the dates shortened to the month when that keeps more columns. A column left out keeps
    // its place, empty, so every row always draws the same texts.
    const rowsTop = g.tableTop + HEADER_H;
    const heads: [string, string][] = [
      ["Opening", "carrying"],
      ["Interest", "expense"],
      ["", "Coupon"],
      ["", "Amortization"],
      ["Closing", "carrying"],
    ];
    const values = (r: Schedule["rows"][number]) => [r.opening, r.interest, r.coupon, r.amortization, r.closing];
    // The totals, under the interest, coupon and amortization columns.
    const totals: (number | undefined)[] = [undefined, s.totalInterest, s.totalCoupons, s.totalAmortization, undefined];
    const columns = heads.map((h, i) => ({ head: h, cells: [...s.rows.map((r) => money(values(r)[i]!)), ...(totals[i] === undefined ? [] : [money(totals[i]!)])] }));
    const tableFit = (label: (iso: string) => string) =>
      fitColumns(g.pad + 8, width - g.pad - 8, ["Coupon date", "Total", ...s.rows.map((r) => label(r.date))], columns, [0, 3], [12, 11, 10.5, 10]);
    const full = tableFit(shortDate);
    const short = tableFit(monthYear);
    const count = (f: typeof full) => f.shown.filter(Boolean).length * 100 + f.size;
    const [fit, rowLabel] = count(short) > count(full) ? [short, monthYear] : [full, shortDate];
    const shownText = (i: number, text: string) => (fit.shown[i] ? text : "");
    const headSize = fit.size - 1;
    // The retirements under the table, in full when they fit across the drawing.
    const retireRoom = width - 2 * g.pad - 16;
    const retirementText = (r: Schedule["retirements"][number]) => {
      const longer = `Retired ${shortDate(r.date)}: ${money(r.face)} of face carried at ${money(r.retiredCarrying)}, for ${money(r.price)}: ${gainWords(r.gain)}`;
      return widest([longer], fit.size) <= retireRoom ? longer : `${monthYear(r.date)}: ${money(r.face)} retired, ${gainWords(r.gain)}`;
    };
    const height = heightOf(g, s.rows.length, s.retirements.length);
    const flagged = findings.filter((f) => (f.code === "bond-mismatch" || f.code === "bond-straight-line") && f.message.includes(bond.name));
    const [firstRetire, lastRetire] = retireRange(bond);
    const retiredFace = (bond.retire ?? []).reduce((sum, r) => sum + r.face, 0);
    const canAdd = can("retire") && retiredFace < bond.face && firstRetire <= lastRetire;

    return (
      <g>
        <rect width={width} height={height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="bond-title">
          <rect width={width} height={44} fill="none" />
          {frames ? <TitleBlock name={bond.name} width={width} theme={theme} /> : titleBlock({ name: bond.name, width, theme })}
        </g>
        {/* Each wrapped to the drawing's width, so none is cut off on a phone; always HEAD_LINES lines, the unused ones empty. */}
        {head.map((h) => (
          <g id={h.id} transform={translate(width / 2, h.y)}>
            {h.lines.map((text, k) => (
              <text transform={translate(0, k * captionLeading(g.narrow))} textAnchor="middle" fontSize={captionSize(g.narrow)} fill={h.muted ? theme.muted : theme.ink} style={FIGURES}>
                {text}
              </text>
            ))}
          </g>
        ))}
        {flagged.length > 0 && (
          <path
            id="dx-bond"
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

        <g id="bond-grid">
          {yTicks.map((v, i) => (
            <g id={`bond-y-${i}`} transform={translate(0, yAt(v))}>
              <line x1={g.plotLeft} x2={g.plotRight} y1={0} y2={0} stroke={i === 0 ? theme.ink : theme.border} strokeWidth={i === 0 ? 1 : 0.75} />
              <text transform={translate(g.plotLeft - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={FIGURES}>
                {formatCents(v, 0)}
              </text>
            </g>
          ))}
          {ticks.map((m, i) => {
            const label = i % labelEvery ? "" : String(Math.floor((firstMonth + m) / 12));
            return (
              <g id={`bond-x-${i}`} transform={translate(xAt(m), base)}>
                <line x1={0} x2={0} y1={0} y2={4} stroke={theme.ink} strokeWidth={1} />
                <text transform={translate(0, 30)} textAnchor="middle" fontSize={11} fill={theme.muted}>
                  {label}
                </text>
              </g>
            );
          })}
        </g>

        <path id="bond-face" dragologyZIndex={1} d={faceLine} stroke={theme.muted} strokeWidth={1} strokeDasharray="4 3" fill="none">
          <title>{`Face outstanding, ${money(bond.face)} at issue`}</title>
        </path>
        <text id="bond-face-label" dragologyZIndex={1} transform={translate(faceX, faceY)} fontSize={11} fill={theme.muted} style={FIGURES}>
          {faceText}
        </text>
        <path id="bond-line" dragologyZIndex={2} d={line} stroke={theme.accent} strokeWidth={2} fill="none" strokeLinejoin="round">
          <title>{`Carrying amount, from ${money(s.carrying)} at issue to ${money(s.rows[s.rows.length - 1]!.closing)}`}</title>
        </path>
        {s.retirements.map((r, i) => (
          <text
            id={`bond-retire-label-${i}`}
            dragologyZIndex={3}
            transform={translate(xAt(monthsTo(bond, r.date)), Math.max(g.plotTop - 4, yAt(r.carrying) - 10))}
            textAnchor="middle"
            fontSize={11}
            fontWeight={600}
            fill={r.gain < 0 ? theme.error : theme.ink}
            style={FIGURES}
          >
            {gainWords(r.gain, true)}
          </text>
        ))}

        {showNow && (
          <g id="bond-now" dragologyZIndex={3} transform={translate(xAt(now!), 0)}>
            <line x1={0} x2={0} y1={g.plotTop - 6} y2={base} stroke={theme.ink} strokeWidth={0.75} strokeDasharray="1 2" />
          </g>
        )}

        {bond.yield !== undefined ? (
          <g
            id="bond-handle-yield"
            transform={translate(g.plotRight - 54, g.plotTop - 14)}
            dragologyZIndex={z("bond-handle-yield")}
            {...handleAttrs("yield", HANDLE_NAMES.yield, bond.yield / 10_000, 0, MAX_RATE / 10_000, formatPercent(bond.yield))}
          >
            <title>{`Yield, ${formatPercent(bond.yield)} a year${can("yield") ? hint("yield", "up or down") : ""}`}</title>
            {/* At least 24 tall to point at (WCAG 2.5.8). */}
            {hitArea(-54, -hs / 2, 108, hs)}
            <rect transform={translate(-54, -11)} width={108} height={22} rx={11} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
            <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {`Yield ${formatPercent(bond.yield)}`}
            </text>
          </g>
        ) : (
          <g
            id="bond-handle-price"
            transform={translate(xAt(points[0]![0]), yAt(s.carrying))}
            dragologyZIndex={z("bond-handle-price")}
            {...handleAttrs("price", HANDLE_NAMES.price, s.price / 100, 0, axis.hi / 100, money(s.price))}
          >
            <title>{`Issue price, ${money(s.price)}${can("price") ? hint("price", "up or down") : ""}`}</title>
            {hitArea(-hs / 2, -hs / 2, hs, hs)}
            <circle r={6} fill={theme.surface} stroke={theme.accent} strokeWidth={2} />
            <text transform={translate(12, -8)} fontSize={12} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {priceText}
            </text>
          </g>
        )}
        <g
          id="bond-handle-coupon"
          transform={translate(g.plotRight - (g.narrow ? 170 : 176), g.plotTop - 14)}
          dragologyZIndex={z("bond-handle-coupon")}
          {...handleAttrs("coupon", HANDLE_NAMES.coupon, bond.coupon / 10_000, 0, MAX_RATE / 10_000, formatPercent(bond.coupon))}
        >
          <title>{`Coupon rate, ${formatPercent(bond.coupon)} a year${can("coupon") ? hint("coupon rate", "up or down") : ""}`}</title>
          {hitArea(-58, -hs / 2, 116, hs)}
          <rect transform={translate(-58, -11)} width={116} height={22} rx={11} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink} style={FIGURES}>
            {`Coupon ${formatPercent(bond.coupon)}`}
          </text>
        </g>
        <g
          id="bond-handle-term"
          transform={translate(xAt(bond.term), base)}
          dragologyZIndex={z("bond-handle-term")}
          {...handleAttrs("term", HANDLE_NAMES.term, bond.term, minTerm(bond), MAX_TERM, formatTerm(bond.term))}
        >
          <title>{`Term, ${formatTerm(bond.term)}, maturing ${shortDate(s.maturity)}${hint("term", "left or right")}`}</title>
          {hitArea(-40, -hs / 2, 80, hs)}
          <rect transform={translate(-40, -10)} width={80} height={20} rx={10} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
            {formatTerm(bond.term)}
          </text>
        </g>

        <g id="bond-track">
          <line x1={g.plotLeft} x2={g.plotRight} y1={g.trackY} y2={g.trackY} stroke={theme.border} strokeWidth={1} />
          <text transform={translate(g.plotLeft - 8, g.trackY + 4)} textAnchor="end" fontSize={11} fill={theme.muted}>
            Retire
          </text>
        </g>
        {(bond.retire ?? []).map((r, i) => {
          const m = monthIndex(r.on) - firstMonth;
          const shownR = s.retirements.find((x) => x.index === i);
          return (
            <g
              id={`bond-retire-${i}`}
              transform={translate(xAt(m), g.trackY)}
              dragologyZIndex={z(`bond-retire-${i}`)}
              {...handleAttrs("retire", `Retirement ${i + 1}`, m, firstRetire, bond.term, shortDate(r.on), i)}
            >
              <title>{`Retirement ${i + 1}: ${money(r.face)} of face on ${shortDate(r.on)} for ${money(r.price)}${shownR ? `, ${gainWords(shownR.gain)}` : ""}${can("retire") ? ". Drag it, press the left or right arrow keys, or click it for arrow buttons, to move it a month at a time; to maturity removes it." : ""}`}</title>
              {hitArea(-hs / 2, -hs / 2, hs, hs)}
              <path d="M0 -7 L7 0 L0 7 L-7 0 Z" fill={theme.accent} stroke={theme.surface} strokeWidth={1.5} />
              <text transform={translate(0, 22)} textAnchor="middle" fontSize={10.5} fill={theme.ink}>
                {trackLabels[i]}
              </text>
            </g>
          );
        })}
        {canAdd && (
          <g
            id="bond-retire-new"
            transform={translate(xAt(bond.term), g.trackY)}
            dragologyZIndex={z("bond-retire-new")}
            {...handleAttrs("retire", "Add a retirement", bond.term, firstRetire, bond.term, `At maturity, ${shortDate(s.maturity)}`, "new")}
          >
            <title>Add a retirement: drag it left, press the left arrow key, or click it for arrow buttons, to retire what is left of the face before maturity, at its carrying amount.</title>
            {hitArea(-hs / 2, -hs / 2, hs, hs)}
            <path d="M0 -7 L7 0 L0 7 L-7 0 Z" fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          </g>
        )}

        <g id="bond-bars-axis">
          <line x1={g.plotLeft} x2={g.plotRight} y1={barsBase} y2={barsBase} stroke={theme.ink} strokeWidth={1} />
          <rect transform={translate(g.plotLeft, g.barsTop - 17)} width={9} height={9} fill={theme.border} />
          <text transform={translate(g.plotLeft + 13, g.barsTop - 8)} fontSize={11} fill={theme.muted}>
            Coupon
          </text>
          <rect transform={translate(g.plotLeft + 66, g.barsTop - 17)} width={9} height={9} fill={theme.accent} opacity={0.85} />
          <text transform={translate(g.plotLeft + 79, g.barsTop - 8)} fontSize={11} fill={theme.muted}>
            {state.method === "straight-line" ? key.straightLine : "Interest expense"}
          </text>
          {/* Always drawn, and hidden by opacity, so the group has the same parts in either method for Dragology to blend. */}
          <g opacity={state.method === "straight-line" ? 1 : 0}>
            <rect transform={translate(g.plotLeft + key.effectiveAt, g.barsTop - 17)} width={9} height={9} fill="none" stroke={theme.ink} strokeWidth={1} strokeDasharray="2 2" />
            <text transform={translate(g.plotLeft + key.effectiveAt + 13, g.barsTop - 8)} fontSize={11} fill={theme.muted}>
              {key.effective}
            </text>
          </g>
        </g>
        <text id="bond-bars-gap" transform={translate(g.plotRight, g.barsTop + (g.narrow ? 4 : 8))} textAnchor="end" fontSize={10.5} fill={theme.muted} style={FIGURES}>
          {`Gap in period 1, amortization: ${money(s.rows[0]!.amortization)}`}
        </text>
        {s.rows.map((r) => {
          const mid = xAt((r.number - 0.5) * s.monthsPerPeriod);
          const ei = effective?.rows[r.number - 1];
          return (
            <g id={`bond-bars-${r.number}`}>
              <title>{`Period ${r.number}, to ${shortDate(r.date)}: coupon ${money(r.coupon)}, interest expense ${money(r.interest)}, amortization ${money(r.amortization)}${ei ? `; effective interest ${money(ei.interest)}` : ""}`}</title>
              <rect transform={translate(mid - barW - 0.5, barY(r.coupon))} width={barW} height={Math.max(0, barsBase - barY(r.coupon))} fill={theme.border} />
              <rect transform={translate(mid + 0.5, barY(r.interest))} width={barW} height={Math.max(0, barsBase - barY(r.interest))} fill={theme.accent} opacity={0.85} />
              {/* The effective interest figure as an outline over the straight-line bar, so it shows whichever is taller; drawn but unseen with effective interest, so each period has the same parts in either method. */}
              <rect
                transform={translate(mid + 0.5, barY(ei?.interest ?? r.interest))}
                width={barW}
                height={Math.max(0, barsBase - barY(ei?.interest ?? r.interest))}
                fill="none"
                stroke={theme.ink}
                strokeOpacity={ei ? 1 : 0}
                strokeWidth={1}
                strokeDasharray="2 2"
              />
            </g>
          );
        })}

        <g id="bond-head" transform={translate(0, g.tableTop)}>
          <line x1={g.pad + 4} x2={width - g.pad - 4} y1={HEADER_H - 6} y2={HEADER_H - 6} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, HEADER_H - 12)} fontSize={headSize} fontWeight={600} fill={theme.muted}>
            Coupon date
          </text>
          {heads.map(([a, b], i) => (
            <g id={`bond-head-${i}`} transform={translate(fit.right[i]!, 0)}>
              <text transform={translate(0, HEADER_H - 26)} textAnchor="end" fontSize={headSize} fontWeight={600} fill={theme.muted}>
                {shownText(i, a)}
              </text>
              <text transform={translate(0, HEADER_H - 12)} textAnchor="end" fontSize={headSize} fontWeight={600} fill={theme.muted}>
                {shownText(i, b)}
              </text>
            </g>
          ))}
        </g>
        {s.rows.map((r) => (
          <g id={`bond-row-${r.number}`} transform={translate(0, rowsTop + (r.number - 1) * ROW_H)}>
            <title>{`Period ${r.number}, to ${shortDate(r.date)}: opening carrying amount ${money(r.opening)}, interest expense ${money(r.interest)}, coupon ${money(r.coupon)}, amortization ${money(r.amortization)}${r.retired ? `, carrying amount retired ${money(r.retired)}` : ""}, closing carrying amount ${money(r.closing)}`}</title>
            <rect
              transform={translate(g.pad + 2, 0)}
              width={width - 2 * g.pad - 4}
              height={ROW_H}
              rx={3}
              fill={date !== undefined && date > r.start && date <= r.date ? theme.accentSoft : "transparent"}
            />
            <text transform={translate(g.pad + 8, 14)} fontSize={fit.size} fill={theme.ink}>
              {rowLabel(r.date)}
            </text>
            {values(r).map((v, i) => (
              <text id={`bond-row-${r.number}-${i}`} transform={translate(fit.right[i]!, 14)} textAnchor="end" fontSize={fit.size} fill={theme.ink} style={FIGURES}>
                {shownText(i, money(v))}
              </text>
            ))}
          </g>
        ))}
        <g id="bond-total" transform={translate(0, rowsTop + s.rows.length * ROW_H)}>
          <line x1={fit.left[1]! + 16} x2={fit.shown[3] ? fit.right[3]! : fit.right[2]!} y1={1} y2={1} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, 15)} fontSize={fit.size} fontWeight={600} fill={theme.ink}>
            Total
          </text>
          {[1, 2, 3].map((c, i) => (
            <text id={`bond-total-${i}`} transform={translate(fit.right[c]!, 15)} textAnchor="end" fontSize={fit.size} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {shownText(c, money(totals[c]!))}
            </text>
          ))}
        </g>
        {s.retirements.map((r, i) => (
          <text
            id={`bond-retirement-${i}`}
            transform={translate(g.pad + 8, rowsTop + (s.rows.length + 1) * ROW_H + 14 + i * 18)}
            fontSize={fit.size}
            fill={theme.ink}
            style={FIGURES}
          >
            {retirementText(r)}
          </text>
        ))}
      </g>
    );
  };
}

/** The schedule as a table for screen readers, beside the drawing. */
function ScreenReaderTable({ s }: { s: Schedule }) {
  return (
    // Hidden on a wrapper: a table ignores a 1px width and would widen the page.
    <div style={SR_ONLY}>
      <table>
        <caption>{`${s.bond.name}: bond schedule. ${bondCaptions(s).price}. ${bondCaptions(s).rate}.`}</caption>
        <thead>
          <tr>
            <th scope="col">Coupon date</th>
            <th scope="col">Opening carrying amount</th>
            <th scope="col">Interest expense</th>
            <th scope="col">Coupon</th>
            <th scope="col">Amortization</th>
            <th scope="col">Carrying amount retired</th>
            <th scope="col">Closing carrying amount</th>
          </tr>
        </thead>
        <tbody>
          {s.rows.map((r) => (
            <tr key={r.number}>
              <th scope="row">{shortDate(r.date)}</th>
              <td>{money(r.opening)}</td>
              <td>{money(r.interest)}</td>
              <td>{money(r.coupon)}</td>
              <td>{money(r.amortization)}</td>
              <td>{money(r.retired)}</td>
              <td>{money(r.closing)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A bond issue's schedule: the carrying amount from the issue price to face
 * at maturity, with face as a dashed line and each retirement as a step
 * down with its gain or loss; the coupon against interest expense in each
 * period; and the schedule as a table. Drag the yield (or the price), the
 * coupon rate, the term or a retirement marker, or focus one and use the
 * arrow keys; the schedule follows, and the change goes to the bond's line
 * in the book. Figures always show cents.
 */
export function BondSchedule(props: BondScheduleProps) {
  const { book, onBookChange, showDiagnostics = false, at, maxWidth = 1200, controls = true, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? defaultSettings();
  const { amortization, dayCount, rateStep } = bondSettings(settings);
  const bonds = bondsOf(book);
  const [chosen, setChosen] = useState<string | undefined>(props.bond);
  useEffect(() => setChosen(props.bond), [props.bond]);
  const bond = bonds.find((b) => b.id === chosen || b.name === chosen) ?? bonds[0];
  const [method, setMethod] = useState<BondMethod>(amortization);
  useEffect(() => setMethod(amortization), [amortization]);
  const findings = useFindings(book, props.diagnostics, showDiagnostics);
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onBookChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(wrapper);
  // Read on each draw; a ref, so a new callback doesn't make the drawing new.
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;

  const schedule = useMemo(() => (bond ? bondSchedule(bond, { method, dayCount }) : undefined), [bond, method, dayCount]);
  const axis = useMemo(() => (bond ? axisFor(bond, schedule, method) : { months: 24, lo: 0, hi: 100, barTop: 100 }), [bond, schedule, method]);
  // The lines the text under the title takes as the drawing settles, kept in its state like the scales.
  const asOf = bookDate(book, at);
  const headLines = bond && schedule ? headCounts(headTexts(schedule, standing(bond, schedule, asOf, axis.months).position), maxWidth) : [];
  const headKey = headLines.join(",");
  const head = useMemo(() => headLines, [headKey]);
  const g = geometry(maxWidth, head);

  const handlers = {
    ...(editable && {
      onKeyDown: (e: KeyboardEvent) => {
        const el = closestWith(e.target, "entrypad-handle");
        const handle = el?.getAttribute("data-entrypad-handle") as BondHandle | undefined;
        if (!handle || !bond) return;
        const up = e.key === "ArrowUp" || e.key === "ArrowRight";
        const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
        if (!up && !down) return;
        e.preventDefault();
        e.stopPropagation();
        const steps = (up ? 1 : -1) * (e.shiftKey ? (handle === "retire" ? 12 : 10) : 1);
        const which = el?.getAttribute("data-entrypad-retire");
        const retirement = which === null || which === undefined ? undefined : which === "new" ? "new" : Number(which);
        const next = nudgeBond(bond, handle, steps, rateStep, retirement);
        if (next === bond || JSON.stringify(next) === JSON.stringify(bond) || !bondSchedule(next, { method, dayCount })) return;
        if (handle === "retire") {
          const count = next.retire?.length ?? 0;
          // A new retirement takes the next place; one moved to maturity is gone, so focus goes to the add marker.
          const target = retirement === "new" ? count - 1 : count < (bond.retire?.length ?? 0) ? "new" : retirement;
          focus(`[data-entrypad-retire="${target}"]`);
        } else focus(`[data-entrypad-handle="${handle}"]`);
        onBookChange?.(withBond(book, next));
      },
    }),
  };

  const draggable = useMemo(
    () => makeDraggable(maxWidth, at, findings, theme, staticPartsAsComponents, editable, settings, onRender, props.targetSize),
    [maxWidth, at, findings, theme, staticPartsAsComponents, editable, settings, props.targetSize],
  );
  const state = useMemo<BState | undefined>(() => (bond ? { book, bondId: bond.id, method, axis, head } : undefined), [book, bond, method, axis, head]);
  // The same functions on every render, or Dragology would redraw the whole visual each time the editor redraws the page (see useLatest).
  const onDropState = useLatest((s: BState) => {
    if (s.book !== book) onBookChange?.(s.book);
  });
  const onRendererStatus = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  // Called before the early return, as every hook must be, so removing the last line of its kind draws the note instead of failing.
  const redraw = useRedrawKey([book, at], animateChanges);

  if (!bond || !state || !schedule) {
    return (
      <div role="note" style={{ font: `13px/1.5 ${theme.font}`, color: theme.muted, padding: "12px 0" }}>
        No bonds in this book. Add a bond line to draw a bond schedule.
      </div>
    );
  }

  const height = heightOf(g, schedule.rows.length, schedule.retirements.length);
  const label = `Bond schedule, ${bond.name}`;
  const button = (pressed?: boolean): CSSProperties => ({
    font: `13px/1.3 ${theme.font}`,
    padding: "4px 11px",
    border: `1px solid ${pressed ? theme.accent : theme.border}`,
    background: pressed ? theme.accentSoft : theme.surface,
    color: theme.ink,
    borderRadius: 6,
    cursor: "pointer",
  });

  if (props.staticRender) {
    const svg: ReactElement = staticSvg(draggable, state, g.width, height, theme, label);
    return (
      <div style={{ position: "relative", display: "inline-block", maxWidth: "100%" }}>
        {svg}
        <ScreenReaderTable s={schedule} />
      </div>
    );
  }

  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} fingerDrags={props.fingerDrags} stepSize={props.targetSize} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ position: "relative", width: g.width, maxWidth: "100%" }}>
          {controls && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", margin: "0 0 8px" }}>
              {bonds.length > 1 && (
                <label style={{ font: `13px/1.3 ${theme.font}`, color: theme.ink }}>
                  Bond{" "}
                  <select value={bond.id} onChange={(e) => setChosen(e.target.value)} style={{ font: "inherit" }}>
                    {bonds.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div role="group" aria-label="Amortization method" style={{ display: "inline-flex", gap: 4 }}>
                {(["effective-interest", "straight-line"] as const).map((v) => (
                  <button key={v} type="button" data-entrypad-method={v} aria-pressed={method === v} style={button(method === v)} onClick={() => setMethod(v)}>
                    {v === "effective-interest" ? "Effective interest" : "Straight-line"}
                  </button>
                ))}
              </div>
            </div>
          )}
          <DraggableRenderer<BState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={height}
            onDropState={onDropState}
            onDragStatus={onRendererStatus}
          />
          <ScreenReaderTable s={schedule} />
        </div>
      )}
    </VisualShell>
  );
}
