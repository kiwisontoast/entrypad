import { defaultSettings, diagnoseModels, formatCents } from "@entrypad/core";
import type { Book, Diagnostic, EntrypadSettings, Model } from "@entrypad/core";
import { useHighlight } from "@entrypad/react";
import type { InteractionProps, StaticProps, Theme } from "@entrypad/react";
import {
  closestWith,
  DRAG_HANDLE,
  DraggableRenderer,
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
  translate,
  useDragReporter,
  useFocusKeeper,
  useLatest,
  useRedrawKey,
  VisualShell,
} from "@entrypad/react/pack-kit";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "@entrypad/react/pack-kit";
import { memo, useMemo, useRef } from "react";
import type { CSSProperties, KeyboardEvent, ReactElement } from "react";
import { contractFigures } from "../revenue/balances.js";
import type { ContractFigures } from "../revenue/balances.js";
import { residualSsp } from "../revenue/allocate.js";
import { transactionPrice } from "../revenue/price.js";
import type { ContractInputs, Obligation, Satisfaction } from "../revenue/read.js";
import { satisfiedShare } from "../revenue/recognize.js";
import { revenueSettings } from "../revenue/settings.js";
import type { RevenueOptions } from "../revenue/settings.js";
import { fitColumns, widest } from "./fit.js";

export interface ContractRevenueProps extends InteractionProps, StaticProps {
  /** The `contract` block to draw, as the parser reads it. */
  model: Model<ContractInputs>;
  /**
   * Called with the contract's new inputs when a drag or key press changes
   * a value. Without it the visual is read-only. Pass them to
   * `contractChanges` to write them back into the text.
   */
  onChange?: (inputs: ContractInputs) => void;
  /** Settings the visual follows: `revenue.variableMethod` and `revenue.overTimeBasis`. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Also show the contract's position at this ISO date, such as the end of a book's period. */
  asOf?: string;
  /** Draw the contract's findings as a squiggle under its title. */
  showDiagnostics?: boolean;
  /** The findings to draw. Defaults to the contract's own checks. */
  diagnostics?: readonly Diagnostic[];
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

/** The scales, fixed for the length of a drag so a handle stays under the pointer. */
interface Axis {
  /** The day (days since 1970-01-01) at the timeline's left edge, and how many days it spans. */
  day0: number;
  days: number;
  /** Cumulative revenue and billing chart, cents. */
  revenueMax: number;
  /** The contract asset and liability band, cents either side of zero. */
  bandMax: number;
  /** The transaction price waterfall, cents. */
  priceMax: number;
  /** The selling price and allocation bars, cents. */
  sspMax: number;
  /** Cents per step of an amount drag or arrow key. */
  step: number;
  /** Year ends the timeline crosses, for the table of positions. */
  yearEnds: string[];
}

interface CState {
  inputs: ContractInputs;
  axis: Axis;
}

const MAX_W = 1240;
const SAMPLES = 180;
const ROW = 52;
const HEAD = 34;
const POS_ROW = 18;
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Dash patterns that tell the obligations' revenue lines apart, the same in the legend. */
const DASHES = ["", "6 3", "2 3", "8 3 2 3", "1 2"];
const STEP_TITLES = ["1. The contract", "2. Performance obligations", "3. Transaction price", "4. Allocation", "5. Recognition"];

/**
 * A handle's id carries its obligation's name as well as its place, so a
 * renamed obligation gets new elements rather than an `aria-label` that
 * changes on the same one (Dragology can't blend two different strings).
 */
const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";

const dayOf = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;
const isoOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const shortDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
/** Contract figures always show cents: an allocation is made to the cent. */
const money = (cents: number) => formatCents(cents, 2);
const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 ? 2 : 0).replace(/(\.\d)0$/, "$1")}%`;

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

/** Every date the contract names, inception included. */
function datesOf(inputs: ContractInputs): string[] {
  return [
    inputs.inception,
    ...inputs.obligations.flatMap((o) => {
      const s = o.satisfied;
      return s.kind === "at" ? [s.date] : s.kind === "over" ? [s.start, s.end] : s.points.map((p) => p.date);
    }),
    ...inputs.bills.map((b) => b.date),
    ...inputs.collections.map((c) => c.date),
  ];
}

/** The largest power of ten no more than 1% of the largest amount, at least a dollar (a cent when the contract has cents). */
function stepFor(inputs: ContractInputs): number {
  const amounts = [inputs.price, ...inputs.obligations.map((o) => (o.ssp === "residual" ? 0 : o.ssp)), ...inputs.bills.map((b) => b.amount)];
  const cents = amounts.some((a) => a % 100 !== 0);
  const largest = Math.max(...amounts, 100);
  let step = cents ? 1 : 100;
  while (step * 10 * 100 <= largest) step *= 10;
  return step;
}

/** The share of an obligation satisfied by a day, as a number for drawing (figures shown come from the exact arithmetic). */
const shareAt = (o: Pick<Obligation, "satisfied">, day: number, basis: RevenueOptions["overTimeBasis"]) => {
  const f = satisfiedShare(o, isoOf(day), basis);
  return Number(f.num) / Number(f.den);
};

/** Scales with room to drag: dates some way either side, amounts some way above the largest. */
function axisFor(inputs: ContractInputs, options: RevenueOptions): Axis {
  const figures = contractFigures(inputs, options);
  const days = datesOf(inputs).map(dayOf);
  const first = Math.min(...days);
  const last = Math.max(...days);
  const pad = Math.max(10, Math.round((last - first) * 0.08));
  const day0 = first - pad;
  const span = last + pad - day0;
  const billed = Math.max(
    inputs.bills.reduce((t, b) => t + b.amount, 0),
    inputs.collections.reduce((t, c) => t + c.amount, 0),
  );
  const tp = figures.tp;
  let net = 0;
  for (let k = 0; k <= SAMPLES; k++) {
    const day = day0 + Math.round((k * span) / SAMPLES);
    const revenue = inputs.obligations.reduce((t, o, i) => t + figures.allocation[i]!.allocated * shareAt(o, day, options.overTimeBasis), 0);
    const bills = inputs.bills.reduce((t, b) => (dayOf(b.date) <= day ? t + b.amount : t), 0);
    const paid = inputs.collections.reduce((t, c) => (dayOf(c.date) <= day ? t + c.amount : t), 0);
    net = Math.max(net, Math.abs(revenue - Math.max(bills, paid)));
  }
  const estimates = tp.variables.reduce((t, v) => t + Math.max(v.estimate, v.included), 0);
  const yearEnds: string[] = [];
  for (let y = +isoOf(day0).slice(0, 4); `${y}-12-31` <= isoOf(day0 + span); y++) if (`${y}-12-31` >= isoOf(day0)) yearEnds.push(`${y}-12-31`);
  return {
    day0,
    days: span,
    revenueMax: niceCeil(Math.max(tp.total, billed, 100) * 1.2),
    bandMax: niceCeil(Math.max(net, tp.total * 0.05, 100) * 1.3),
    priceMax: niceCeil(Math.max(tp.price + estimates, tp.total, 100) * 1.3),
    sspMax: niceCeil(Math.max(...figures.allocation.map((a) => Math.max(a.ssp, a.allocated)), 100) * 1.3),
    step: stepFor(inputs),
    yearEnds,
  };
}

/** The dates the table of positions shows: each year end the contract runs past, its last date, and `asOf`. */
function positionDates(figures: ContractFigures, asOf: string | undefined): string[] {
  const ends: string[] = [];
  for (let y = +figures.first.slice(0, 4); `${y}-12-31` < figures.last; y++) if (`${y}-12-31` >= figures.first) ends.push(`${y}-12-31`);
  return [...new Set([...ends, figures.last, ...(asOf ? [asOf] : [])])].sort();
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Layout {
  width: number;
  height: number;
  narrow: boolean;
  panels: [Rect, Rect, Rect, Rect, Rect];
}

const GAP = 12;
const TOP = 64;

/** Five panels in a row on a wide screen, four over one on a medium one, stacked on a phone. */
function layout(maxWidth: number, inputs: ContractInputs, positionRows: number): Layout {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 640;
  const pad = narrow ? 16 : 24;
  const n = inputs.obligations.length;
  const heights = [
    HEAD + (narrow ? 3 : 5) * 34 + 8,
    HEAD + n * ROW + 8,
    HEAD + (inputs.variables.length + 2) * ROW + 8,
    HEAD + n * ROW + 8,
    HEAD + (narrow ? 150 : 170) + 36 + 64 + 30 + positionRows * POS_ROW + 12,
  ];
  const inner = width - 2 * pad;
  const panels: Rect[] = [];
  if (width >= 1100) {
    const fixed = [150, 196, 196, 236];
    const fifth = inner - fixed.reduce((a, b) => a + b, 0) - 4 * GAP;
    const h = Math.max(...heights);
    let x = pad;
    for (const w of [...fixed, fifth]) {
      panels.push({ x, y: TOP, w, h });
      x += w + GAP;
    }
  } else if (!narrow) {
    const shares = [0.17, 0.26, 0.26, 0.31];
    const avail = inner - 3 * GAP;
    const h = Math.max(...heights.slice(0, 4));
    let x = pad;
    for (const s of shares) {
      const w = Math.floor(avail * s);
      panels.push({ x, y: TOP, w, h });
      x += w + GAP;
    }
    panels.push({ x: pad, y: TOP + h + GAP, w: inner, h: heights[4]! });
  } else {
    let y = TOP;
    for (const h of heights) {
      panels.push({ x: pad, y, w: inner, h });
      y += h + GAP;
    }
  }
  const bottom = Math.max(...panels.map((p) => p.y + p.h));
  return { width, height: bottom + pad, narrow, panels: panels as Layout["panels"] };
}

interface FramesProps {
  panels: readonly Rect[];
  width: number;
  height: number;
  name: string;
  caption: string;
  theme: Theme;
}

/** The card, the title and each panel's box and heading, which no drag changes. As a memoised component it is opaque to Dragology, so it isn't walked or blended on every frame. */
const Frames = memo(function Frames(props: FramesProps) {
  return <g ref={outOfTabOrder}>{frames(props)}</g>;
});

function frames({ panels, width, height, name, caption, theme }: FramesProps): Svgx {
  return (
    <g>
      <rect width={width} height={height} fill={theme.canvas} />
      <rect transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {name}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {caption}
      </text>
      {/* Five panels, written out rather than mapped: no keys in a Dragology tree, and none needed. */}
      {panelFrame(panels[0]!, 0, theme)}
      {panelFrame(panels[1]!, 1, theme)}
      {panelFrame(panels[2]!, 2, theme)}
      {panelFrame(panels[3]!, 3, theme)}
      {panelFrame(panels[4]!, 4, theme)}
    </g>
  );
}

function panelFrame(p: Rect, i: number, theme: Theme): Svgx {
  return (
    <g transform={translate(p.x, p.y)}>
      <rect width={p.w} height={p.h} rx={6} fill={theme.canvas} stroke={theme.border} />
      <text transform={translate(10, 21)} fontSize={12} fontWeight={600} fill={theme.ink}>
        {STEP_TITLES[i]}
      </text>
    </g>
  );
}

/** A copy of the inputs with one obligation changed. */
const withObligation = (inputs: ContractInputs, i: number, change: (o: Obligation) => Obligation): ContractInputs => ({
  ...inputs,
  obligations: inputs.obligations.map((o, k) => (k === i ? change(o) : o)),
});

const withSatisfied = (inputs: ContractInputs, i: number, satisfied: Satisfaction) => withObligation(inputs, i, (o) => ({ ...o, satisfied }));

/** The lowest price and the highest selling price that keep a residual selling price above zero. */
function limits(inputs: ContractInputs, options: RevenueOptions, i?: number): { minPrice: number; maxSsp: number } {
  if (!inputs.obligations.some((o) => o.ssp === "residual")) return { minPrice: 0, maxSsp: Infinity };
  const residual = residualSsp(inputs, transactionPrice(inputs, options));
  const own = i === undefined ? 0 : (inputs.obligations[i]!.ssp as number);
  return { minPrice: Math.max(0, inputs.price - residual + 1), maxSsp: own + residual - 1 };
}

type Change = (inputs: ContractInputs) => ContractInputs;

/** One handle's drag: the pointer's movement from where it started, turned into a change, previewed once per distinct change. */
function dragBy(
  d: DragSpecBuilder<CState>,
  state: CState,
  change: (dx: number, dy: number) => { key: string; next: ContractInputs } | undefined,
): DragSpec<CState> {
  return d.custom((ctx) => {
    const previews = new Map<string, LayeredSvgx>();
    let origin: { x: number; y: number } | undefined;
    return (frame) => {
      origin ??= { x: frame.pointer.x, y: frame.pointer.y };
      const made = change(frame.pointer.x - origin.x, frame.pointer.y - origin.y);
      const dropState = made ? { ...state, inputs: made.next } : state;
      const key = made?.key ?? "";
      const preview = () => {
        let p = previews.get(key);
        if (!p) previews.set(key, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Dates move a day at a time, so their buttons are arrows; a bill moves both ways (its date and its amount). */
const DATE_STEPS = namedSteps({ x: ["A day earlier", "A day later"], y: false });
const BILL_STEPS = namedSteps({ x: ["A day earlier", "A day later"], y: ["Lower amount", "Higher amount"] });
const stepsFor = (key: string) => {
  const kind = key.split("-")[0];
  return kind === "bill" ? BILL_STEPS : kind === "at" || kind === "start" || kind === "end" ? DATE_STEPS : STEPS;
};

/**
 * A rectangle as path data, always the same commands, so it blends between
 * any two sizes, zero included. A bar that shrinks to nothing is drawn this
 * way: Dragology's easing can run a hair past the end of an animation, and a
 * <rect> whose height or width passes zero logs an error, while a path just
 * draws nothing.
 */
const bar = (x: number, y: number, w: number, h: number) => `M${x.toFixed(2)} ${y.toFixed(2)}h${w.toFixed(2)}v${h.toFixed(2)}h${(-w).toFixed(2)}Z`;

function makeDraggable(
  maxWidth: number,
  name: string,
  options: RevenueOptions,
  asOf: string | undefined,
  findings: readonly Diagnostic[],
  theme: Theme,
  memoised: boolean,
  editable: boolean,
  onRender: { current: (() => void) | undefined },
  targetSize: number | undefined,
): Draggable<CState> {
  // The touch area of each handle (WCAG 2.5.8, `touch.handleSize`).
  const hs = handleArea(targetSize);
  return ({ state, d, draggedId }) => {
    // Counted for the editor, which checks a keystroke that changes nothing drawn draws nothing.
    onRender.current?.();
    const { inputs, axis } = state;
    const figures = contractFigures(inputs, options);
    const rows = positionDates(figures, asOf);
    const slots = axis.yearEnds.length + 2;
    const g = layout(maxWidth, inputs, slots);
    const [p1, p2, p3, p4, p5] = g.panels;
    // The positions table, each column as wide as its figures; where they don't all fit, the amount
    // billed is left out (the position still says it), then the type gets smaller.
    const positionsAt = rows.map((date) => figures.at(date)).filter((p) => p !== undefined);
    const positionText = (net: number) => (net > 0 ? `Asset ${money(net)}` : net < 0 ? `Liability ${money(-net)}` : "Nil");
    const posFit = fitColumns(
      p5.x + 10,
      p5.x + 10 + Math.min(p5.w - 20, 460),
      ["Date", ...positionsAt.map((p) => shortDate(p.date))],
      [
        { head: ["Revenue"], cells: positionsAt.map((p) => money(p.revenue)) },
        { head: ["Billed"], cells: positionsAt.map((p) => money(p.billed)) },
        { head: ["Position"], cells: positionsAt.map((p) => positionText(p.net)) },
      ],
      [1],
      [11, 10.5, 10],
    );
    const posX = (c: number) => (c === 0 ? p5.x + 10 : posFit.right[c - 1]!);
    const posShown = (c: number, text: string) => (c === 0 || posFit.shown[c - 1] ? text : "");
    const z = (id: string) => (draggedId === id ? "/1" : 4);
    const hint = (keys: string, what: string) => (editable ? `. Drag it, press the ${keys} arrow keys, or click it for buttons, to change ${what}.` : "");
    const handle = (key: string, label: string, value: number, min: number, max: number, text: string) => ({
      ...(editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...stepsFor(key),
        "data-entrypad-handle": key,
        tabIndex: 0,
        role: "slider",
        // A fixed name per element; the value is in aria-valuenow, aria-valuetext and the <title>.
        "aria-label": label,
        "aria-valuenow": value,
        "aria-valuemin": min,
        "aria-valuemax": max,
        // The value with its unit: a changing string, so through a data attribute (see mirroredAria).
        ...mirroredAria("valuetext", text),
      }),
    });
    const tabular: CSSProperties = { fontVariantNumeric: "tabular-nums" };
    const { minPrice } = limits(inputs, options);

    // Panel 1: the contract.
    const facts: [string, string][] = [
      ["Inception", shortDate(inputs.inception)],
      ["Fixed price", money(inputs.price)],
      ["Performance obligations", String(inputs.obligations.length)],
      ["Billed", money(inputs.bills.reduce((t, b) => t + b.amount, 0))],
      ["Collected", money(inputs.collections.reduce((t, c) => t + c.amount, 0))],
    ];

    // The timeline (panel 5) and the small tracks in panel 2 share the day scale.
    const chartH = g.narrow ? 150 : 170;
    const plotLeft = p5.x + 52;
    const plotRight = p5.x + p5.w - 14;
    const plotW = plotRight - plotLeft;
    const xDay = (day: number) => plotLeft + ((clamp(day, axis.day0, axis.day0 + axis.days) - axis.day0) / axis.days) * plotW;
    const xDate = (iso: string) => xDay(dayOf(iso));
    const chartTop = p5.y + HEAD + 8;
    const chartBottom = chartTop + chartH;
    const yRev = (cents: number) => chartBottom - (clamp(cents, 0, axis.revenueMax) / axis.revenueMax) * chartH;
    // Where the progress figures are drawn, above their points, so a bill's amount can keep out of their way.
    const progressBoxes: [number, number, number, number][] = inputs.obligations.flatMap((o, i) => {
      const s = o.satisfied;
      if (s.kind !== "progress") return [];
      const allocated = figures.allocation[i]!.allocated;
      return s.points.map((p): [number, number, number, number] => {
        const x = xDate(p.date);
        const y = yRev((allocated * p.bp) / 10_000) - 10;
        const half = widest([pct(p.bp)], 10.5, true) / 2;
        return [x - half - 2, y - 11, x + half + 2, y + 3];
      });
    });
    const bandTop = chartBottom + 36;
    const bandMid = bandTop + 32;
    const yBand = (cents: number) => bandMid - (clamp(cents, -axis.bandMax, axis.bandMax) / axis.bandMax) * 30;
    const perCentY = chartH / axis.revenueMax;
    const perDay = plotW / axis.days;

    // Sampled curves, a fixed number of points so any two states blend.
    const sampleDays = Array.from({ length: SAMPLES + 1 }, (_, k) => axis.day0 + Math.round((k * axis.days) / SAMPLES));
    const lines = inputs.obligations.map((o, i) => sampleDays.map((day) => figures.allocation[i]!.allocated * shareAt(o, day, options.overTimeBasis)));
    const revenueLine = sampleDays.map((_, k) => lines.reduce((t, l) => t + l[k]!, 0));
    const billedLine = sampleDays.map((day) => inputs.bills.reduce((t, b) => (dayOf(b.date) <= day ? t + b.amount : t), 0));
    const collectedLine = sampleDays.map((day) => inputs.collections.reduce((t, c) => (dayOf(c.date) <= day ? t + c.amount : t), 0));
    const path = (values: readonly number[], y: (v: number) => number) =>
      values.map((v, k) => `${k ? "L" : "M"}${xDay(sampleDays[k]!).toFixed(1)} ${y(v).toFixed(1)}`).join("");
    // Against revenue goes the consideration paid or due, the larger of billed and collected (ASC 606-10-45-2).
    const net = revenueLine.map((r, k) => r - Math.max(billedLine[k]!, collectedLine[k]!));
    const area = (values: readonly number[]) => `${path(values, yBand)}L${xDay(sampleDays[SAMPLES]!).toFixed(1)} ${bandMid}L${xDay(sampleDays[0]!).toFixed(1)} ${bandMid}Z`;

    // Month or year ticks along the timeline.
    const months = axis.days / 30.44;
    const every = [1, 2, 3, 6, 12, 24, 60].find((m) => months / m <= (g.narrow ? 4 : 6)) ?? 120;
    const ticks: { day: number; label: string }[] = [];
    {
      const start = isoOf(axis.day0);
      // Months counted from January of year 0, so steps of 3, 6 or 12 land on quarters and years.
      let m = +start.slice(0, 4) * 12 + +start.slice(5, 7) - 1;
      while (m % every) m++;
      for (; ; m += every) {
        const y = Math.floor(m / 12);
        const mo = (m % 12) + 1;
        const day = dayOf(`${y}-${String(mo).padStart(2, "0")}-01`);
        if (day > axis.day0 + axis.days) break;
        if (day >= axis.day0) ticks.push({ day, label: every >= 12 ? String(y) : `${MONTHS[mo - 1]} ${y}` });
      }
    }

    // Panel 3: the waterfall of the transaction price.
    const p3Left = p3.x + 10;
    const p3W = p3.w - 20;
    const xPrice = (cents: number) => p3Left + (clamp(cents, 0, axis.priceMax) / axis.priceMax) * p3W;
    const perCentPrice = p3W / axis.priceMax;
    let running = inputs.price;
    const waterfall = figures.tp.variables.map((v) => {
      const from = running;
      running += v.included;
      return { v, from };
    });

    // Panel 4: selling prices beside allocations.
    const p4Left = p4.x + 10;
    const p4W = p4.w - 20;
    const xSsp = (cents: number) => p4Left + (clamp(cents, 0, axis.sspMax) / axis.sspMax) * p4W;
    const perCentSsp = p4W / axis.sspMax;

    const changeAmount = (start: number, dx: number, perCent: number, lo: number, hi: number) => {
      const snapped = start + Math.round(dx / perCent / axis.step) * axis.step;
      return clamp(snapped, lo, hi);
    };
    const changeDay = (start: string, dx: number, lo: number, hi: number) => isoOf(clamp(dayOf(start) + Math.round(dx / perDay), lo, hi));
    const lastDay = axis.day0 + axis.days;

    const dragPrice = () =>
      dragBy(d, state, (dx) => {
        const price = changeAmount(inputs.price, dx, perCentPrice, minPrice, axis.priceMax);
        return { key: String(price), next: { ...inputs, price } };
      });
    const dragSsp = (i: number) =>
      dragBy(d, state, (dx) => {
        const o = inputs.obligations[i]!;
        const ssp = changeAmount(o.ssp as number, dx, perCentSsp, 1, Math.min(axis.sspMax, limits(inputs, options, i).maxSsp));
        return { key: String(ssp), next: withObligation(inputs, i, (x) => ({ ...x, ssp })) };
      });
    const dragAt = (i: number, date: string) =>
      dragBy(d, state, (dx) => {
        const next = changeDay(date, dx, axis.day0, lastDay);
        return { key: next, next: withSatisfied(inputs, i, { kind: "at", date: next }) };
      });
    const dragEnd = (i: number, which: "start" | "end") =>
      dragBy(d, state, (dx) => {
        const s = inputs.obligations[i]!.satisfied as Extract<Satisfaction, { kind: "over" }>;
        const start = which === "start" ? changeDay(s.start, dx, axis.day0, dayOf(s.end)) : s.start;
        const end = which === "end" ? changeDay(s.end, dx, dayOf(s.start), lastDay) : s.end;
        return { key: `${start} ${end}`, next: withSatisfied(inputs, i, { kind: "over", start, end }) };
      });
    const dragProgress = (i: number, k: number) =>
      dragBy(d, state, (_dx, dy) => {
        const s = inputs.obligations[i]!.satisfied as Extract<Satisfaction, { kind: "progress" }>;
        const allocated = figures.allocation[i]!.allocated;
        if (allocated <= 0) return undefined;
        const perBp = (allocated / 10_000) * perCentY;
        const lo = s.points[k - 1]?.bp ?? 0;
        const hi = s.points[k + 1]?.bp ?? 10_000;
        const bp = clamp(s.points[k]!.bp + Math.round(-dy / perBp / 100) * 100, lo, hi);
        const points = s.points.map((p, j) => (j === k ? { ...p, bp } : p));
        return { key: String(bp), next: withSatisfied(inputs, i, { kind: "progress", points }) };
      });
    const dragBill = (k: number) =>
      dragBy(d, state, (dx, dy) => {
        const bill = inputs.bills[k]!;
        const date = changeDay(bill.date, dx, axis.day0, lastDay);
        const amount = changeAmount(bill.amount, -dy, perCentY, 1, axis.revenueMax);
        return { key: `${date} ${amount}`, next: { ...inputs, bills: inputs.bills.map((b, j) => (j === k ? { ...b, date, amount } : b)) } };
      });

    const describe = (o: Obligation) => {
      const s = o.satisfied;
      return s.kind === "at" ? "Point in time" : s.kind === "over" ? `Over time, by ${options.overTimeBasis}` : `By progress, ${s.points.length} measured`;
    };
    const constrainedAny = figures.tp.variables.some((v) => v.estimate > v.included);

    return (
      <g>
        <g id="contract-frames">
          <rect width={g.width} height={g.height} fill="none" />
          {memoised ? (
            <Frames panels={g.panels} width={g.width} height={g.height} name={name} caption="Revenue from a contract with a customer (ASC 606)" theme={theme} />
          ) : (
            frames({ panels: g.panels, width: g.width, height: g.height, name, caption: "Revenue from a contract with a customer (ASC 606)", theme })
          )}
        </g>
        {findings.length > 0 && (
          <path
            id="dx-contract"
            data-entrypad-layer="diagnostics"
            transform={translate(g.width / 2 - 70, 40)}
            d={squiggle(140)}
            fill="none"
            stroke={theme[findings[0]!.severity]}
            strokeWidth={1.25}
          >
            <title>{findings.map((f) => f.message).join(". ")}</title>
          </path>
        )}

        {/* 1. The contract. */}
        {facts.map(([label, value], k) => (
          <g
            id={`contract-fact-${k}`}
            transform={g.narrow ? translate(p1.x + 10 + (k % 2) * (p1.w / 2), p1.y + HEAD + 14 + Math.floor(k / 2) * 34) : translate(p1.x + 10, p1.y + HEAD + 14 + k * 34)}
          >
            <title>{`${label}: ${value}`}</title>
            <text fontSize={10.5} fill={theme.muted}>
              {label}
            </text>
            <text transform={translate(0, 16)} fontSize={13} fontWeight={600} fill={theme.ink} style={tabular}>
              {value}
            </text>
          </g>
        ))}

        {/* 2. Performance obligations, each with a track across the contract's span. */}
        {inputs.obligations.map((o, i) => {
          const s = o.satisfied;
          const trackLeft = p2.x + 10;
          const trackW = p2.w - 20;
          const xt = (iso: string) => trackLeft + ((clamp(dayOf(iso), axis.day0, lastDay) - axis.day0) / axis.days) * trackW;
          const barFrom = s.kind === "at" ? xt(s.date) : s.kind === "over" ? xt(s.start) : xt(s.points[0]!.date);
          const barTo = s.kind === "at" ? xt(s.date) : s.kind === "over" ? xt(s.end) : xt(s.points[s.points.length - 1]!.date);
          return (
            <g
              id={`contract-obligation-${i}`}
              transform={translate(0, p2.y + HEAD + i * ROW)}
              data-entrypad-obligation={i}
              {...(editable && { tabIndex: 0, role: "button" })}
            >
              {/* Which key to press only where a keyboard is likely: touch layouts ask for touch-sized targets. */}
              <title>{`${o.name}: ${describe(o)}${editable && targetSize === undefined ? ". Press Enter to move to its handles." : ""}`}</title>
              <rect transform={translate(p2.x + 4, 0)} width={p2.w - 8} height={ROW - 4} fill="transparent" />
              <line x1={p2.x + 10} x2={p2.x + 26} y1={9} y2={9} stroke={theme.ink} strokeWidth={1.5} strokeDasharray={DASHES[i % DASHES.length]} />
              <text transform={translate(p2.x + 32, 13)} fontSize={12} fontWeight={600} fill={theme.ink}>
                {o.name}
              </text>
              <text transform={translate(p2.x + 10, 29)} fontSize={10.5} fill={theme.muted}>
                {describe(o)}
              </text>
              <line x1={trackLeft} x2={trackLeft + trackW} y1={40} y2={40} stroke={theme.border} strokeWidth={1} />
              {/* A line with round ends rather than a rounded <rect>, so the bar can shrink to nothing as it animates (see `bar`). */}
              <line x1={barFrom + 3} x2={Math.max(barFrom + 3, barTo - 3)} y1={40} y2={40} stroke={theme.accent} strokeWidth={6} strokeLinecap="round" opacity={s.kind === "at" ? 0 : 1} />
              <circle transform={translate(barFrom, 40)} r={4} fill={theme.accent} opacity={s.kind === "at" ? 1 : 0} />
            </g>
          );
        })}

        {/* 3. Transaction price: the fixed price, then each variable line's estimate, its constrained part cut off. */}
        <g id="contract-price-row" transform={translate(0, p3.y + HEAD)}>
          <text transform={translate(p3Left, 13)} fontSize={11.5} fontWeight={600} fill={theme.ink}>
            Fixed price
          </text>
          <text id="contract-price-value" transform={translate(p3Left + p3W, 13)} textAnchor="end" fontSize={11.5} fill={theme.ink} style={tabular}>
            {money(inputs.price)}
          </text>
          <rect transform={translate(p3Left, 20)} width={Math.max(1, xPrice(inputs.price) - p3Left)} height={12} fill={theme.accent} />
        </g>
        <g
          id="contract-handle-price"
          transform={translate(xPrice(inputs.price), p3.y + HEAD + 26)}
          dragologyZIndex={z("contract-handle-price")}
          {...handle("price", "Fixed price", inputs.price / 100, minPrice / 100, axis.priceMax / 100, money(inputs.price))}
          {...(editable && { dragologyOnDrag: dragPrice })}
        >
          <title>{`Fixed price, ${money(inputs.price)}${hint("left or right", "the price")}`}</title>
          {hitArea(-hs / 2, -hs / 2, hs, hs)}
          <rect transform={translate(-3, -9)} width={6} height={18} rx={2} fill={theme.surface} stroke={theme.ink} strokeWidth={1.25} />
        </g>
        {waterfall.map(({ v, from }, k) => {
          const y = p3.y + HEAD + (k + 1) * ROW;
          const cut = v.estimate - v.included;
          return (
            <g id={`contract-variable-${k}`} transform={translate(0, y)}>
              <title>{`${v.name}: ${v.method === "expected-value" ? "expected value" : "most likely amount"} ${money(v.estimate)}, included ${money(v.included)}${cut > 0 ? `, constrained ${money(cut)}` : ""}`}</title>
              <text transform={translate(p3Left, 13)} fontSize={11.5} fontWeight={600} fill={theme.ink}>
                {v.name}
              </text>
              <text transform={translate(p3Left + p3W, 13)} textAnchor="end" fontSize={11.5} fill={theme.ink} style={tabular}>
                {`+${money(v.included)}`}
              </text>
              <path d={bar(xPrice(from), 20, Math.max(0, xPrice(from + v.included) - xPrice(from)), 12)} fill={theme.accentSoft} stroke={theme.accent} strokeWidth={1} />
              <path
                d={bar(xPrice(from + v.included), 20, Math.max(0, xPrice(from + v.estimate) - xPrice(from + v.included)), 12)}
                fill="none"
                stroke={theme.muted}
                strokeWidth={1}
                strokeDasharray="3 2"
              />
              <text transform={translate(p3Left, 45)} fontSize={10.5} fill={theme.muted}>
                {`${v.method === "expected-value" ? "Expected value" : "Most likely"} ${money(v.estimate)}${cut > 0 ? `, constrained ${money(cut)}` : ""}${v.to ? `, to ${v.to.join(", ")}` : ""}`}
              </text>
            </g>
          );
        })}
        <g id="contract-tp-row" transform={translate(0, p3.y + HEAD + (figures.tp.variables.length + 1) * ROW)}>
          <line x1={p3Left} x2={p3Left + p3W} y1={0} y2={0} stroke={theme.border} />
          <text transform={translate(p3Left, 16)} fontSize={11.5} fontWeight={600} fill={theme.ink}>
            Transaction price
          </text>
          <text id="contract-tp-value" transform={translate(p3Left + p3W, 16)} textAnchor="end" fontSize={11.5} fontWeight={600} fill={theme.ink} style={tabular}>
            {money(figures.tp.total)}
          </text>
          <rect transform={translate(p3Left, 23)} width={Math.max(1, xPrice(inputs.price) - p3Left)} height={12} fill={theme.accent} />
          <path d={bar(xPrice(inputs.price), 23, Math.max(0, xPrice(figures.tp.total) - xPrice(inputs.price)), 12)} fill={theme.accentSoft} stroke={theme.accent} strokeWidth={1} />
          <text transform={translate(p3Left, 48)} fontSize={10.5} fill={theme.muted}>
            {constrainedAny ? "Dashed: estimate left out by the constraint" : figures.tp.variables.length ? "Price plus variable consideration" : "No variable consideration"}
          </text>
        </g>

        {/* 4. Allocation: each selling price beside the amount allocated, to the same scale. */}
        {inputs.obligations.map((o, i) => {
          const a = figures.allocation[i]!;
          const y = p4.y + HEAD + i * ROW;
          return (
            <g id={`contract-allocation-${i}`} transform={translate(0, y)}>
              <title>{`${o.name}: standalone selling price ${money(a.ssp)}${a.residual ? " (residual)" : ""}, allocated ${money(a.allocated)}`}</title>
              <text transform={translate(p4Left, 12)} fontSize={11.5} fontWeight={600} fill={theme.ink}>
                {o.name}
              </text>
              <text id={`contract-allocated-${i}`} transform={translate(p4Left + p4W, 12)} textAnchor="end" fontSize={11.5} fontWeight={600} fill={theme.ink} style={tabular}>
                {money(a.allocated)}
              </text>
              <rect transform={translate(p4Left, 18)} width={Math.max(1, xSsp(a.ssp) - p4Left)} height={9} fill={theme.surface} stroke={theme.muted} strokeWidth={1} />
              <rect transform={translate(p4Left, 30)} width={Math.max(1, xSsp(a.allocated) - p4Left)} height={9} fill={theme.accent} />
              <text transform={translate(p4Left, 49)} fontSize={10.5} fill={theme.muted} style={tabular}>
                {`SSP ${money(a.ssp)}${a.residual ? ", residual" : ""}`}
              </text>
            </g>
          );
        })}
        {inputs.obligations.flatMap((o, i) => {
          if (o.ssp === "residual") return [];
          const id = `contract-handle-ssp-${i}-${nameKey(o.name)}`;
          const a = figures.allocation[i]!;
          return (
            <g
              id={id}
              transform={translate(xSsp(a.ssp), p4.y + HEAD + i * ROW + 22.5)}
              dragologyZIndex={z(id)}
              {...handle(`ssp-${i}`, `Standalone selling price, ${o.name}`, a.ssp / 100, 0.01, axis.sspMax / 100, money(a.ssp))}
              {...(editable && { dragologyOnDrag: () => dragSsp(i) })}
            >
              <title>{`${o.name}: standalone selling price ${money(a.ssp)}${hint("left or right", "it")}`}</title>
              {hitArea(-hs / 2, -hs / 2, hs, hs)}
              <rect transform={translate(-3, -8)} width={6} height={16} rx={2} fill={theme.surface} stroke={theme.ink} strokeWidth={1.25} />
            </g>
          );
        })}

        {/* 5. Recognition: cumulative revenue per obligation, billing, and the contract asset or liability. */}
        <g id="contract-timeline-grid">
          <rect transform={translate(p5.x, chartTop)} width={p5.w} height={bandMid + 34 - chartTop} fill="none" />
          {[axis.revenueMax, 0].map((v, k) => (
            <g transform={translate(0, yRev(v))}>
              <line x1={plotLeft} x2={plotRight} y1={0} y2={0} stroke={v === 0 ? theme.ink : theme.border} strokeWidth={v === 0 ? 1 : 0.75} />
              <text transform={translate(plotLeft - 6, 4)} textAnchor="end" fontSize={10.5} fill={theme.muted} style={tabular}>
                {formatCents(v, 0)}
              </text>
            </g>
          ))}
          <line x1={plotLeft} x2={plotRight} y1={bandMid} y2={bandMid} stroke={theme.ink} strokeWidth={1} />
          <text transform={translate(plotLeft - 6, bandMid - 16)} textAnchor="end" fontSize={10} fill={theme.muted}>
            Asset
          </text>
          <text transform={translate(plotLeft - 6, bandMid + 22)} textAnchor="end" fontSize={10} fill={theme.muted}>
            Liability
          </text>
        </g>
        {ticks.map((t, k) => (
          <g id={`contract-tick-${k}`} transform={translate(xDay(t.day), chartBottom)}>
            <line x1={0} x2={0} y1={0} y2={4} stroke={theme.ink} strokeWidth={1} />
            <text transform={translate(0, 17)} textAnchor="middle" fontSize={10.5} fill={theme.muted}>
              {t.label}
            </text>
          </g>
        ))}
        <path id="contract-band-asset" d={area(net.map((v) => Math.max(0, v)))} fill={theme.accent} fillOpacity={0.22} stroke="none" />
        <path id="contract-band-liability" d={area(net.map((v) => Math.min(0, v)))} fill={theme.warning} fillOpacity={0.2} stroke="none" />
        {lines.map((l, i) => (
          <path id={`contract-line-${i}`} dragologyZIndex={2} d={path(l, yRev)} fill="none" stroke={theme.ink} strokeWidth={1.25} strokeDasharray={DASHES[i % DASHES.length]} strokeLinejoin="round" />
        ))}
        <path id="contract-line-billed" dragologyZIndex={2} d={path(billedLine, yRev)} fill="none" stroke={theme.muted} strokeWidth={1.5} strokeDasharray="5 3" />
        <path id="contract-line-collected" dragologyZIndex={2} d={path(collectedLine, yRev)} fill="none" stroke={theme.muted} strokeWidth={1.25} strokeDasharray="1.5 2.5" />
        <path id="contract-line-revenue" dragologyZIndex={2} d={path(revenueLine, yRev)} fill="none" stroke={theme.accent} strokeWidth={2.25} strokeLinejoin="round" />
        <g id="contract-legend" transform={translate(plotRight - 196, chartTop - 10)}>
          <line x1={0} x2={14} y1={0} y2={0} stroke={theme.accent} strokeWidth={2.25} />
          <text transform={translate(18, 4)} fontSize={10.5} fill={theme.muted}>
            Revenue
          </text>
          <line x1={74} x2={88} y1={0} y2={0} stroke={theme.muted} strokeWidth={1.5} strokeDasharray="5 3" />
          <text transform={translate(92, 4)} fontSize={10.5} fill={theme.muted}>
            Billed
          </text>
          <line x1={134} x2={148} y1={0} y2={0} stroke={theme.muted} strokeWidth={1.25} strokeDasharray="1.5 2.5" />
          <text transform={translate(152, 4)} fontSize={10.5} fill={theme.muted}>
            Collected
          </text>
        </g>
        {asOf && (
          <line id="contract-as-of" x1={xDate(asOf)} x2={xDate(asOf)} y1={chartTop} y2={bandMid + 30} stroke={theme.ink} strokeWidth={0.75} strokeDasharray="2 3" />
        )}

        {inputs.obligations.flatMap((o, i) => {
          const allocated = figures.allocation[i]!.allocated;
          const s = o.satisfied;
          if (s.kind === "at") {
            const id = `contract-handle-at-${i}-${nameKey(o.name)}`;
            return [
              <g
                id={id}
                transform={translate(xDate(s.date), yRev(allocated))}
                dragologyZIndex={z(id)}
                {...handle(`at-${i}`, `Date satisfied, ${o.name}`, dayOf(s.date) - axis.day0, 0, axis.days, shortDate(s.date))}
                {...(editable && { dragologyOnDrag: () => dragAt(i, s.date) })}
              >
                <title>{`${o.name}: satisfied on ${shortDate(s.date)}, ${money(allocated)}${hint("left or right", "the date")}`}</title>
                {hitArea(-hs / 2, -hs / 2, hs, hs)}
                <circle r={5} fill={theme.surface} stroke={theme.ink} strokeWidth={1.5} />
              </g>,
            ];
          }
          if (s.kind === "over") {
            return (["start", "end"] as const).map((which) => {
              const id = `contract-handle-${which}-${i}-${nameKey(o.name)}`;
              const date = s[which];
              return (
                <g
                  id={id}
                  transform={translate(xDate(date), yRev(which === "start" ? 0 : allocated))}
                  dragologyZIndex={z(id)}
                  {...handle(`${which}-${i}`, `${which === "start" ? "Start" : "End"} of the range, ${o.name}`, dayOf(date) - axis.day0, 0, axis.days, shortDate(date))}
                  {...(editable && { dragologyOnDrag: () => dragEnd(i, which) })}
                >
                  <title>{`${o.name}: ${which === "start" ? "starts" : "ends"} ${shortDate(date)}${hint("left or right", "the date")}`}</title>
                  {hitArea(-hs / 2, -hs / 2, hs, hs)}
                  <rect transform={translate(-4.5, -4.5)} width={9} height={9} fill={theme.surface} stroke={theme.ink} strokeWidth={1.5} />
                </g>
              );
            });
          }
          return s.points.map((p, k) => {
            const id = `contract-handle-progress-${i}-${k}-${nameKey(o.name)}`;
            return (
              <g
                id={id}
                transform={translate(xDate(p.date), yRev((allocated * p.bp) / 10_000))}
                dragologyZIndex={z(id)}
                {...handle(`progress-${i}-${k}`, `Progress ${k + 1}, ${o.name}`, p.bp / 100, 0, 100, `${pct(p.bp)} complete`)}
                {...(editable && { dragologyOnDrag: () => dragProgress(i, k) })}
              >
                <title>{`${o.name}: ${pct(p.bp)} complete at ${shortDate(p.date)}${hint("up or down", "the progress")}`}</title>
                {hitArea(-hs / 2, -hs / 2, hs, hs)}
                <path d="M0 -6L6 0L0 6L-6 0Z" fill={theme.surface} stroke={theme.ink} strokeWidth={1.5} />
                <text transform={translate(0, -10)} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={theme.ink}>
                  {pct(p.bp)}
                </text>
              </g>
            );
          });
        })}
        {inputs.bills.map((b, k) => {
          const id = `contract-handle-bill-${k}`;
          const upTo = inputs.bills.reduce((t, x, j) => (x.date < b.date || (x.date === b.date && j <= k) ? t + x.amount : t), 0);
          // The amount sits to the left of the point, when no earlier bill is drawn there and no
          // progress figure is in the way.
          const label = formatCents(b.amount, 0);
          const right = xDate(b.date) - 7;
          const top = yRev(upTo) - 8 - 10;
          const left = right - widest([label], 10);
          const blocked = progressBoxes.some(([l, t, r, bt]) => l < right && left < r && t < top + 13 && top < bt);
          const crowded = blocked || inputs.bills.some((x, j) => j !== k && (x.date < b.date || (x.date === b.date && j < k)) && xDate(b.date) - xDate(x.date) < 56);
          return (
            <g
              id={id}
              transform={translate(xDate(b.date), yRev(upTo))}
              dragologyZIndex={z(id)}
              {...handle(`bill-${k}`, `Bill ${k + 1}`, b.amount / 100, 0.01, axis.revenueMax / 100, `${money(b.amount)} on ${shortDate(b.date)}`)}
              {...(editable && { dragologyOnDrag: () => dragBill(k) })}
            >
              <title>{`Billed ${money(b.amount)} on ${shortDate(b.date)}${editable ? ". Drag it, or press the left or right arrow keys, to change the date, and up or down to change the amount; or click it for buttons that do either." : ""}`}</title>
              {hitArea(-hs / 2, -hs / 2, hs, hs)}
              <circle r={4.5} fill={theme.muted} stroke={theme.surface} strokeWidth={1.5} />
              <text transform={translate(-7, -8)} textAnchor="end" fontSize={10} fill={theme.muted} style={tabular}>
                {crowded ? "" : label}
              </text>
            </g>
          );
        })}

        <g id="contract-positions-head" transform={translate(0, bandMid + 50)}>
          <line x1={p5.x + 10} x2={posX(3)} y1={4} y2={4} stroke={theme.ink} strokeWidth={0.75} />
          {(["Date", "Revenue", "Billed", "Position"] as const).map((h, c) => (
            <text transform={translate(posX(c), 0)} textAnchor={c === 0 ? "start" : "end"} fontSize={posFit.size - 0.5} fontWeight={600} fill={theme.muted}>
              {posShown(c, h)}
            </text>
          ))}
        </g>
        {Array.from({ length: slots }, (_, r) => {
          const date = rows[r];
          const p = date ? figures.at(date) : undefined;
          const position = !p ? "" : positionText(p.net);
          const cells = p ? [shortDate(p.date), money(p.revenue), money(p.billed), position] : ["", "", "", ""];
          return (
            <g id={`contract-position-${r}`} transform={translate(0, bandMid + 68 + r * POS_ROW)}>
              <title>{p ? `${shortDate(p.date)}: revenue ${money(p.revenue)}, billed ${money(p.billed)}, ${position.toLowerCase()}` : ""}</title>
              {cells.map((v, c) => (
                <text transform={translate(posX(c), 0)} textAnchor={c === 0 ? "start" : "end"} fontSize={posFit.size} fill={theme.ink} style={tabular}>
                  {posShown(c, v)}
                </text>
              ))}
            </g>
          );
        })}
      </g>
    );
  };
}

/** The figures as tables, for screen readers: the allocation, and the position at each date the contract names, each year end it runs past and `asOf`. */
function Tables({ name, inputs, figures, asOf }: { name: string; inputs: ContractInputs; figures: ContractFigures; asOf: string | undefined }): ReactElement {
  const dates = [...new Set([...figures.dates, ...positionDates(figures, asOf)])].sort();
  return (
    <div style={SR_ONLY}>
      <table>
        <caption>{`${name}: transaction price ${money(figures.tp.total)}, allocated by standalone selling price`}</caption>
        <thead>
          <tr>
            <th scope="col">Obligation</th>
            <th scope="col">Satisfied</th>
            <th scope="col">Standalone selling price</th>
            <th scope="col">Allocated</th>
          </tr>
        </thead>
        <tbody>
          {inputs.obligations.map((o, i) => {
            const s = o.satisfied;
            const when =
              s.kind === "at"
                ? `At ${shortDate(s.date)}`
                : s.kind === "over"
                  ? `Over ${shortDate(s.start)} to ${shortDate(s.end)}`
                  : `By progress: ${s.points.map((p) => `${pct(p.bp)} at ${shortDate(p.date)}`).join(", ")}`;
            const a = figures.allocation[i]!;
            return (
              <tr key={i}>
                <th scope="row">{o.name}</th>
                <td>{when}</td>
                <td>{`${money(a.ssp)}${a.residual ? " (residual)" : ""}`}</td>
                <td>{money(a.allocated)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <table>
        <caption>{`${name}: revenue, billing and the contract balance at each date`}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Revenue to date</th>
            <th scope="col">Billed to date</th>
            <th scope="col">Collected to date</th>
            <th scope="col">Contract asset</th>
            <th scope="col">Contract liability</th>
          </tr>
        </thead>
        <tbody>
          {dates.map((date) => {
            const p = figures.at(date);
            return (
              <tr key={date}>
                <th scope="row">{shortDate(date)}</th>
                <td>{money(p.revenue)}</td>
                <td>{money(p.billed)}</td>
                <td>{money(p.collected)}</td>
                <td>{money(p.contractAsset)}</td>
                <td>{money(p.contractLiability)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const DEFAULTS = defaultSettings();
const shiftDay = (iso: string, by: number) => isoOf(dayOf(iso) + by);

/** The inputs after an arrow key on a handle, or undefined when the key changes nothing. */
function nudge(inputs: ContractInputs, key: string, up: boolean, horizontal: boolean, steps: number, axis: Axis, options: RevenueOptions): ContractInputs | undefined {
  const [kind, a, b] = key.split("-");
  const i = Number(a);
  const sign = up ? 1 : -1;
  const lastDay = axis.day0 + axis.days;
  const day = (iso: string, lo: number, hi: number) => isoOf(clamp(dayOf(shiftDay(iso, sign * steps)), lo, hi));
  switch (kind) {
    case "price":
      return { ...inputs, price: clamp(inputs.price + sign * steps * axis.step, limits(inputs, options).minPrice, Number.MAX_SAFE_INTEGER) };
    case "ssp": {
      const o = inputs.obligations[i];
      if (!o || o.ssp === "residual") return undefined;
      const ssp = clamp(o.ssp + sign * steps * axis.step, 1, limits(inputs, options, i).maxSsp);
      return withObligation(inputs, i, (x) => ({ ...x, ssp }));
    }
    case "at": {
      const s = inputs.obligations[i]?.satisfied;
      if (s?.kind !== "at") return undefined;
      return withSatisfied(inputs, i, { kind: "at", date: day(s.date, axis.day0, lastDay) });
    }
    case "start":
    case "end": {
      const s = inputs.obligations[i]?.satisfied;
      if (s?.kind !== "over") return undefined;
      return kind === "start"
        ? withSatisfied(inputs, i, { ...s, start: day(s.start, axis.day0, dayOf(s.end)) })
        : withSatisfied(inputs, i, { ...s, end: day(s.end, dayOf(s.start), lastDay) });
    }
    case "progress": {
      const s = inputs.obligations[i]?.satisfied;
      const k = Number(b);
      if (s?.kind !== "progress" || !s.points[k]) return undefined;
      const bp = clamp(s.points[k]!.bp + sign * steps * 100, s.points[k - 1]?.bp ?? 0, s.points[k + 1]?.bp ?? 10_000);
      return withSatisfied(inputs, i, { kind: "progress", points: s.points.map((p, j) => (j === k ? { ...p, bp } : p)) });
    }
    case "bill": {
      const bill = inputs.bills[i];
      if (!bill) return undefined;
      const next = horizontal
        ? { ...bill, date: day(bill.date, axis.day0, lastDay) }
        : { ...bill, amount: Math.max(1, bill.amount + sign * steps * axis.step) };
      return { ...inputs, bills: inputs.bills.map((x, j) => (j === i ? next : x)) };
    }
  }
  return undefined;
}

/** The first handle of an obligation, which Enter on its row moves to. */
function firstHandle(o: Obligation, i: number): string {
  if (o.ssp !== "residual") return `ssp-${i}`;
  return o.satisfied.kind === "at" ? `at-${i}` : o.satisfied.kind === "over" ? `start-${i}` : `progress-${i}-0`;
}

/** Whether two findings draw the same squiggle: the same code, severity and message on the same part. */
const drawnAlike = (a: Diagnostic, b: Diagnostic) =>
  a.code === b.code && a.severity === b.severity && a.message === b.message && a.target.account === b.target.account && a.target.entry === b.target.entry && a.target.line === b.target.line;

/** The findings given, or the list the last render returned when it would draw the same squiggles. */
function useSameFindings(next: readonly Diagnostic[]): readonly Diagnostic[] {
  const kept = useRef(next);
  const was = kept.current;
  if (was.length !== next.length || was.some((f, i) => !drawnAlike(f, next[i]!))) kept.current = next;
  return kept.current;
}

/**
 * A contract with a customer as the five steps of ASC 606, side by side
 * (stacked on a phone): the contract; its performance obligations and how
 * each is satisfied; the transaction price, with any constrained variable
 * consideration cut off; the allocation, each standalone selling price
 * beside the amount allocated; and recognition over time, with billing and
 * the contract asset or liability as a band either side of the axis. Drag
 * a selling price, the price, a date, a range's end, a progress measurement
 * or a bill (or focus it and use the arrow keys); `onChange` gets the new
 * inputs, for `contractChanges` to write back.
 */
export function ContractRevenue(props: ContractRevenueProps) {
  const { model, onChange, showDiagnostics = false, maxWidth = 1200, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus, asOf } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const options = useMemo(() => revenueSettings(settings), [settings]);
  const inputs = model.data;
  const name = model.name ?? "Contract";
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(wrapper);
  // Read on each draw; a ref, so a new callback doesn't make the drawing new.
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;

  const found = useMemo(() => {
    if (!showDiagnostics) return [];
    if (props.diagnostics) return props.diagnostics.filter((f) => f.target.source && f.target.source.from >= model.source.from && f.target.source.to <= model.source.to);
    return diagnoseModels([model], { chart: [], entries: [], settings: { standard: "us-gaap", currency: "USD", decimals: 0 } } satisfies Book, settings);
  }, [showDiagnostics, props.diagnostics, model, settings]);
  // The same list while it draws the same squiggle, so a change to the file's other findings doesn't redraw the contract.
  const findings = useSameFindings(found);
  const axis = useMemo(() => axisFor(inputs, options), [inputs, options]);
  const figures = useMemo(() => contractFigures(inputs, options), [inputs, options]);
  const g = layout(maxWidth, inputs, axis.yearEnds.length + 2);

  const handlers = {
    ...(editable && {
      onKeyDown: (e: KeyboardEvent) => {
        const row = closestWith(e.target, "entrypad-obligation")?.getAttribute("data-entrypad-obligation");
        if (row !== null && row !== undefined && (e.key === "Enter" || e.key === " ")) {
          const o = inputs.obligations[Number(row)];
          if (!o) return;
          e.preventDefault();
          wrapper.current?.querySelector<SVGElement>(`[data-entrypad-handle="${firstHandle(o, Number(row))}"]`)?.focus();
          return;
        }
        const key = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle");
        if (!key) return;
        const horizontal = e.key === "ArrowLeft" || e.key === "ArrowRight";
        const up = e.key === "ArrowUp" || e.key === "ArrowRight";
        const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
        if (!up && !down) return;
        e.preventDefault();
        e.stopPropagation();
        const next = nudge(inputs, key, up, horizontal, e.shiftKey ? 10 : 1, axis, options);
        if (!next) return;
        // Dragology may draw the handle anew while it animates the change; the focus follows it.
        focus(`[data-entrypad-handle="${key}"]`);
        onChange?.(next);
      },
    }),
  };

  const draggable = useMemo(
    () => makeDraggable(maxWidth, name, options, asOf, findings, theme, staticPartsAsComponents, editable, onRender, props.targetSize),
    [maxWidth, name, options, asOf, findings, theme, staticPartsAsComponents, editable, props.targetSize],
  );
  const state = useMemo<CState>(() => ({ inputs, axis }), [inputs, axis]);
  // The same functions on every render, or Dragology would redraw the whole visual each time the editor redraws the page (see useLatest).
  const onDropState = useLatest((s: CState) => {
    if (s.inputs !== inputs) onChange?.(s.inputs);
  });
  const onRendererStatus = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));
  const label = `Revenue from the contract, ${name}`;
  const tables = <Tables name={name} inputs={inputs} figures={figures} asOf={asOf} />;

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  const redraw = useRedrawKey([model, asOf], animateChanges);
  if (props.staticRender) {
    return (
      <div style={{ display: "inline-block", maxWidth: "100%", position: "relative" }}>
        {staticSvg(draggable, state, g.width, g.height, theme, label)}
        {tables}
      </div>
    );
  }

  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} fingerDrags={props.fingerDrags} stepSize={props.targetSize} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%", position: "relative" }}>
          <DraggableRenderer<CState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={g.height}
            onDropState={onDropState}
            onDragStatus={onRendererStatus}
          />
          {tables}
        </div>
      )}
    </VisualShell>
  );
}
