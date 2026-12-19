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
  textWidth,
  translate,
  useDragReporter,
  useFocusKeeper,
  useLatest,
  useRedrawKey,
  VisualShell,
} from "@entrypad/react/pack-kit";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "@entrypad/react/pack-kit";
import { memo, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { applyRate, bpRate, footCents, formatBp } from "../rates.js";
import { widest } from "./fit.js";
import { MAX_CENTS } from "@entrypad/core/exact";
import { deferredTax, deferredTaxIfSafe, effectiveRate, formatRatio } from "../tax/deferred.js";
import type { DeferredTaxResult, DeferredTaxYear } from "../tax/deferred.js";
import type { DeferredTaxInputs } from "../tax/read.js";
import { taxSettings } from "../tax/settings.js";

export interface DeferredTaxProps extends InteractionProps, StaticProps {
  /** The `deferred-tax` block to draw, as the parser reads it. */
  model: Model<DeferredTaxInputs>;
  /** The book in the same file, for `book` pretax income and linked assets. */
  book?: Book;
  /**
   * Called with the block's new inputs when a drag or key press changes a
   * rate, a rate change's first year, a year's pretax income or a year's
   * valuation allowance. Without it the visual is read-only. Pass them to
   * `deferredTaxChanges` to write them back into the text.
   */
  onChange?: (inputs: DeferredTaxInputs) => void;
  /** Settings the visual follows: `deferredTax.rateStep`, and `schedules.firstMonth` for linked assets. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Draw the block's findings as a squiggle under its title. */
  showDiagnostics?: boolean;
  /** The findings to draw. Defaults to the block's own checks. */
  diagnostics?: readonly Diagnostic[];
  /** The year end the reversal grid shows at first. Defaults to the first year. */
  year?: number;
  /** Show the buttons that pick the reversal grid's year end. On by default; exports leave them out. */
  controls?: boolean;
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

/** The scales of every chart, fixed for the length of a drag so a handle stays under the pointer. Amounts are cents, rates basis points. */
interface Axis {
  rateMax: number;
  depTop: number;
  diffTop: number;
  diffBottom: number;
  bridgeTop: number;
  bridgeBottom: number;
  balTop: number;
  balBottom: number;
  expTop: number;
  expBottom: number;
  /** Cents per step of a pretax income drag or arrow key. */
  pretaxStep: number;
  /** Cents per step of an allowance drag or arrow key. */
  allowanceStep: number;
}

interface TState {
  inputs: DeferredTaxInputs;
  axis: Axis;
  /** The year end the reversal grid shows, as an index from the first year. */
  selected: number;
}

const MAX_W = 760;
const ROW_H = 20;
const GRID_ROW_H = 34;
const FIGURES: CSSProperties = { fontVariantNumeric: "tabular-nums" };

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

/** The largest power of ten no more than 1% of `largest`, and at least a dollar. */
function stepFor(largest: number): number {
  let step = 100;
  while (step * 10 * 100 <= Math.abs(largest)) step *= 10;
  return step;
}

const max0 = (values: number[]) => Math.max(0, ...values);

function axisFor(result: DeferredTaxResult): Axis {
  const ys = result.years;
  const rateMax = Math.min(10_000, Math.max(1_000, niceCeil((Math.max(2_000, ...result.inputs.rates.map((r) => r.bp)) * 1.6) / 100) * 100));
  const depTop = niceCeil(Math.max(100, ...result.tracks.flatMap((t) => (t.depreciation ?? []).map((d) => Math.max(d.book, d.tax)))) * 1.2);
  const balances = ys.flatMap((y) => y.differenceYears.map((d) => d.balance));
  const diffTop = niceCeil(Math.max(100, ...balances) * 1.25);
  const diffBottom = niceCeil(Math.max(diffTop / 4, ...balances.map((b) => -b)) * 1.25);
  const runs = ys.flatMap((y) => [y.pretax, y.pretax + y.nondeductible - y.taxExempt, y.taxableIncome]);
  const bridgeTop = niceCeil(Math.max(100, ...runs) * 1.3);
  const bridgeBottom = niceCeil(Math.max(bridgeTop / 6, ...runs.map((v) => -v * 1.3)));
  const balTop = niceCeil(Math.max(100, ...ys.flatMap((y) => [y.liability, y.allowance, y.net])) * 1.3);
  const balBottom = niceCeil(Math.max(balTop / 4, ...ys.flatMap((y) => [y.asset, -y.net])) * 1.3);
  const exps = ys.flatMap((y) => [y.current, y.current + y.deferred - y.rateChange, y.current + y.deferred]);
  const expTop = niceCeil(Math.max(100, ...exps) * 1.3);
  const expBottom = niceCeil(Math.max(expTop / 6, ...exps.map((v) => -v * 1.3)));
  const pretaxes = result.inputs.pretax.values.filter((v): v is number => typeof v === "number");
  return {
    rateMax,
    depTop,
    diffTop,
    diffBottom,
    bridgeTop,
    bridgeBottom,
    balTop,
    balBottom,
    expTop,
    expBottom,
    pretaxStep: stepFor(max0(pretaxes.map(Math.abs))),
    allowanceStep: stepFor(Math.max(100_000, ...ys.flatMap((y) => [y.asset, y.liability]))),
  };
}

/** The base rate: the last rate line without `from`, which every year falls back on. */
const baseRateIndex = (inputs: DeferredTaxInputs) => inputs.rates.map((r) => r.from === undefined).lastIndexOf(true);

const withRate = (inputs: DeferredTaxInputs, index: number, change: { bp?: number; from?: number }): DeferredTaxInputs => ({
  ...inputs,
  rates: inputs.rates.map((r, i) => (i === index ? { ...r, ...change } : r)),
});

const withPretax = (inputs: DeferredTaxInputs, index: number, cents: number): DeferredTaxInputs => ({
  ...inputs,
  pretax: { ...inputs.pretax, values: inputs.pretax.values.map((v, i) => (i === index ? cents : v)) },
});

/** A copy with one year's allowance changed; a block with no allowance line gets one, which `deferredTaxChanges` writes in. */
function withAllowance(inputs: DeferredTaxInputs, index: number, cents: number): DeferredTaxInputs {
  const count = inputs.lastYear - inputs.firstYear + 1;
  const allowance = inputs.allowance ?? { amounts: { values: Array.from({ length: count }, () => 0), sources: [] }, opening: 0, sources: { line: inputs.sources.last } };
  return { ...inputs, allowance: { ...allowance, amounts: { ...allowance.amounts, values: allowance.amounts.values.map((v, i) => (i === index ? cents : v)) } } };
}

/** The years a rate change's `from` can move between: inside the block, and not before it is enacted. */
function fromRange(inputs: DeferredTaxInputs, index: number): [number, number] {
  const rate = inputs.rates[index]!;
  return [Math.max(inputs.firstYear, rate.enacted ?? inputs.firstYear), inputs.lastYear];
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface Section {
  top: number;
  h: number;
}

interface Geometry {
  width: number;
  narrow: boolean;
  pad: number;
  plotLeft: number;
  plotRight: number;
  rates: Section;
  dep?: Section;
  diff?: Section;
  bridge: Section;
  bal: Section;
  gridTop: number;
  exp: Section;
  tableTop: number;
  height: number;
}

function geometry(maxWidth: number, years: number, hasDep: boolean, hasDiffs: boolean, gridRows: number): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 520;
  const pad = narrow ? 14 : 24;
  let y = 64;
  const section = (h: number, below: number): Section => {
    const top = y + 34;
    y = top + h + below;
    return { top, h };
  };
  const rates = section(narrow ? 80 : 96, 24);
  const dep = hasDep ? section(narrow ? 96 : 112, 24) : undefined;
  const diff = hasDiffs ? section(narrow ? 96 : 112, 24) : undefined;
  const bridge = section(narrow ? 120 : 150, 40);
  const bal = section(narrow ? 110 : 130, 24);
  const gridTop = y + 34;
  y = gridTop + 26 + gridRows * GRID_ROW_H + 6;
  const exp = section(narrow ? 110 : 140, 40);
  const tableTop = y + 12;
  const height = tableTop + 36 + years * ROW_H + pad + 8;
  return { width, narrow, pad, plotLeft: pad + (narrow ? 50 : 70), plotRight: width - pad - 14, rates, ...(dep && { dep }), ...(diff && { diff }), bridge, bal, gridTop, exp, tableTop, height };
}

/** A scale from a value (cents or basis points) to a y position, clamped to the section. */
function scale(s: Section, top: number, bottom: number) {
  return (v: number) => s.top + ((top - clamp(v, -bottom, top)) / (top + bottom)) * s.h;
}

const money = (cents: number) => formatCents(cents, 2);
/** A figure as a screen reader should say it: "negative 48,000.00" rather than "(48,000.00)". */
const spoken = (cents: number) => (cents < 0 ? `negative ${money(-cents)}` : money(cents));

interface TitleProps {
  name: string;
  caption: string;
  width: number;
  theme: Theme;
}

/** The heading, which only changes when the block's name or years do. As a memoised component it is opaque to Dragology, so it isn't walked or blended on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, caption, width, theme }: TitleProps): Svgx {
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {`${name}: deferred tax`}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {caption}
      </text>
    </g>
  );
}

/**
 * Dragging a value up or down: it follows the pointer on the chart's fixed
 * scale, in whole steps (from the start for amounts, or onto the step grid
 * for rates), within its limits.
 */
function dragValue(
  d: DragSpecBuilder<TState>,
  state: TState,
  start: number,
  perUnit: number,
  step: number,
  limits: [number, number],
  onGrid: boolean,
  withValue: (v: number) => DeferredTaxInputs,
): DragSpec<TState> {
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let originY: number | undefined;
    return (frame) => {
      const y = frame.pointer.y;
      originY ??= y;
      const raw = start + (originY - y) / perUnit;
      const snapped = onGrid ? Math.round(raw / step) * step : start + Math.round((raw - start) / step) * step;
      const v = clamp(snapped, limits[0], limits[1]);
      const dropState = v === start ? state : { ...state, inputs: withValue(v) };
      const preview = () => {
        let p = previews.get(v);
        if (!p) previews.set(v, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

/** Dragging a rate change's marker: up or down for its rate, across the years for its `from`. */
function dragMarker(d: DragSpecBuilder<TState>, state: TState, index: number, perBp: number, slot: number, step: number): DragSpec<TState> {
  const rate = state.inputs.rates[index]!;
  const [lo, hi] = fromRange(state.inputs, index);
  const shown = clamp(rate.from!, state.inputs.firstYear, state.inputs.lastYear);
  return d.custom((ctx) => {
    const previews = new Map<string, LayeredSvgx>();
    let origin: { x: number; y: number } | undefined;
    return (frame) => {
      origin ??= { x: frame.pointer.x, y: frame.pointer.y };
      const bp = clamp(Math.round((rate.bp + (origin.y - frame.pointer.y) / perBp) / step) * step, 0, Math.min(10_000, state.axis.rateMax));
      const moved = Math.round((frame.pointer.x - origin.x) / slot);
      const from = moved === 0 || lo > hi ? rate.from! : clamp(shown + moved, lo, hi);
      const key = `${bp} ${from}`;
      const dropState = bp === rate.bp && from === rate.from ? state : { ...state, inputs: withRate(state.inputs, index, { bp, from }) };
      const preview = () => {
        let p = previews.get(key);
        if (!p) previews.set(key, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

/** One reversal grid: each difference's deferred tax at a year end, split by the years it reverses in. */
interface Grid {
  columns: { label: string; years: number[] }[];
  rows: { name: string; cells: ({ cents: number; amount: number; rates: number[] } | undefined)[]; total: number }[];
}

/**
 * The reversal grid for one year end. Each cell is a reversal times the
 * rate for its year, and a row's cells are footed by largest remainder so
 * they add up to the difference's deferred tax, which is rounded once.
 * Past `maxColumns` the later years share one column.
 */
function gridFor(year: DeferredTaxYear, names: string[], maxColumns: number): Grid {
  const all = [...new Set(year.differenceYears.flatMap((d) => d.reversals.map((r) => r.year)))].sort((a, b) => a - b);
  const columns =
    all.length <= maxColumns
      ? all.map((y) => ({ label: String(y), years: [y] }))
      : [...all.slice(0, maxColumns - 1).map((y) => ({ label: String(y), years: [y] })), { label: `${all[maxColumns - 1]} on`, years: all.slice(maxColumns - 1) }];
  const rows = year.differenceYears.map((d, i) => {
    const s = Math.sign(d.balance);
    const parts = d.reversals.map((r) => applyRate(r.amount * s, bpRate(r.rate)));
    const footed = footCents(parts, d.deferred).parts;
    const cells = columns.map((c) => {
      const inside = d.reversals.map((r, k) => ({ r, cents: footed[k]! })).filter(({ r }) => c.years.includes(r.year));
      if (!inside.length) return undefined;
      return { cents: inside.reduce((t, x) => t + x.cents, 0), amount: inside.reduce((t, x) => t + x.r.amount, 0), rates: [...new Set(inside.map((x) => x.r.rate))] };
    });
    return { name: names[i]!, cells, total: d.deferred };
  });
  return { columns, rows };
}

/** A rate change moves up and down (its rate) and across (its first year), so it has both pairs of buttons. */
const RATE_CHANGE_STEPS = namedSteps({ x: ["A year earlier", "A year later"], y: ["Lower rate", "Higher rate"] });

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
  book: Book | undefined,
  settings: EntrypadSettings,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRender: { current: (() => void) | undefined },
  targetSize: number | undefined,
): Draggable<TState> {
  // The touch area of each handle (WCAG 2.5.8, `touch.handleSize`).
  const hs = handleArea(targetSize);
  const { rateStep } = taxSettings(settings);
  const cache = new WeakMap<DeferredTaxInputs, DeferredTaxResult>();
  const resultOf = (inputs: DeferredTaxInputs) => {
    let r = cache.get(inputs);
    if (!r) cache.set(inputs, (r = deferredTax(inputs, book, settings)));
    return r;
  };
  return ({ state, d, draggedId }) => {
    // Counted for the editor, which checks a keystroke that changes nothing drawn draws nothing.
    onRender.current?.();
    const { inputs, axis, selected } = state;
    const result = resultOf(inputs);
    const ys = result.years;
    const n = ys.length;
    const first = inputs.firstYear;
    const depTrack = result.tracks.find((t) => t.kind === "depreciation");
    const g = geometry(maxWidth, n, !!depTrack, inputs.differences.length > 0, Math.max(1, inputs.differences.length));
    const { width } = g;
    const plotW = g.plotRight - g.plotLeft;
    const slot = plotW / n;
    const xYear = (i: number) => g.plotLeft + (i + 0.5) * slot;
    const labelEvery = Math.ceil(36 / slot);
    const z = (id: string) => (draggedId === id ? "/1" : 4);
    const hint = (keys: string, what: string) => (editable ? `. Drag it, press the ${keys} arrow keys, or click it for minus and plus buttons, to change ${what}.` : "");
    const slider = (handle: string, label: string, value: number, min: number, max: number, text: string) => ({
      ...(editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...(handle.startsWith("rate-") && handle !== "rate-base" ? RATE_CHANGE_STEPS : STEPS),
        "data-entrypad-handle": handle,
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

    /**
     * A chart's heading, with its key at the right when both fit on the line: the full heading and the
     * key if they fit, else the short heading and the key, else the full heading alone, else the
     * short one. Each key item is as wide as its words.
     */
    const heading = (id: string, y: number, [full, brief]: [string, string], legend: [string, ReactNode][] = []) => {
      const room = width - 2 * g.pad - 12;
      const items = legend.map(([label]) => 16 + widest([label], 11) + 14);
      const legendW = items.reduce((sum, w) => sum + w, 0);
      const fits = (text: string, withKey: boolean) => widest([text], 12, true) + (withKey ? 16 + legendW : 0) <= room;
      const [text, withKey] = legend.length && fits(full, true) ? [full, true] : legend.length && fits(brief, true) ? [brief, true] : fits(full, false) ? [full, false] : [brief, false];
      let x = room;
      const at = items.map((w) => w).reverse().map((w) => (x -= w)).reverse();
      return (
        <g id={id} transform={translate(g.pad + 6, y)}>
          <text fontSize={12} fontWeight={600} fill={theme.ink}>
            {text}
          </text>
          {withKey &&
            legend.map(([label, swatch], i) => (
              <g transform={translate(at[i]!, -9)}>
                {swatch}
                <text transform={translate(16, 9)} fontSize={11} fill={theme.muted}>
                  {label}
                </text>
              </g>
            ))}
        </g>
      );
    };
    /**
     * A figure under each year's label, such as its current tax. Named in
     * each label ("Tax 31,133") when every one fits its year's room; else
     * named once at the left of the row and given bare; and when even bare
     * figures would run into each other, given every few years, as the
     * years themselves are. Every figure is also in the screen reader table.
     */
    const figureRow = (figure: (i: number) => string, name = "") => {
      const room = (every: number) => every * slot - 3;
      const widest = (texts: string[]) => Math.max(0, ...texts.map((t) => textWidth(t, 10.5)));
      const bare = ys.map((_, i) => figure(i));
      const named = name ? bare.map((t) => `${name} ${t}`) : bare;
      if (widest(named) <= room(labelEvery)) return { name: "", texts: named, every: labelEvery };
      let every = labelEvery;
      while (widest(bare) > room(every) && every < n) every += labelEvery;
      return { name, texts: bare, every };
    };
    const yearLabels = (prefix: string, y: number, extra?: { figure: (i: number) => string; name?: string }) => {
      const row = extra && figureRow(extra.figure, extra.name);
      const labels = ys.map((yr, i) => (
        <g id={`${prefix}-${i}`} transform={translate(xYear(i), y)}>
          <text textAnchor="middle" fontSize={11} fill={theme.muted}>
            {i % labelEvery ? "" : String(yr.year)}
          </text>
          {row && (
            <text transform={translate(0, 14)} textAnchor="middle" fontSize={10.5} fill={theme.ink} style={FIGURES}>
              {i % row.every ? "" : row.texts[i]}
            </text>
          )}
        </g>
      ));
      if (!row) return labels;
      // The row's name, right-aligned clear of the first figure.
      const nameRight = Math.min(g.plotLeft - 8, xYear(0) - textWidth(row.texts[0] ?? "", 10.5) / 2 - 6);
      return [
        ...labels,
        <g id={`${prefix}-name`} transform={translate(nameRight, y + 14)}>
          <text textAnchor="end" fontSize={10.5} fill={theme.muted}>
            {row.name}
          </text>
        </g>,
      ];
    };
    // A label is left out where it would sit on a neighbour's, as on a scale that barely leaves zero; zero's always stays.
    const axisLines = (prefix: string, s: Section, values: number[], y: (v: number) => number, label: (v: number) => string) =>
      values.map((v, i) => {
        const crowded = v !== 0 && values.some((w, j) => j !== i && (w === 0 || j < i) && Math.abs(y(w) - y(v)) < 13);
        return (
          <g id={`${prefix}-${i}`} transform={translate(0, y(v))}>
            <line x1={g.plotLeft} x2={g.plotRight} y1={0} y2={0} stroke={v === 0 ? theme.ink : theme.border} strokeWidth={v === 0 ? 1 : 0.75} />
            <text transform={translate(g.plotLeft - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={FIGURES}>
              {crowded ? "" : label(v)}
            </text>
          </g>
        );
      });
    /** A bar between two values on a scale, as a rect's position and height. */
    const span = (y: (v: number) => number, a: number, b: number) => ({ top: Math.min(y(a), y(b)), h: Math.max(1, Math.abs(y(a) - y(b))) });

    // Rates: the rate each year's current tax uses, the base rate handle and a marker for each rate change.
    const yRate = (bp: number) => g.rates.top + g.rates.h - (clamp(bp, 0, axis.rateMax) / axis.rateMax) * g.rates.h;
    const perBp = g.rates.h / axis.rateMax;
    const ratePath = ys.map((y, i) => `${i ? "L" : "M"}${(xYear(i) - slot / 2).toFixed(1)} ${yRate(y.rate).toFixed(1)}L${(xYear(i) + slot / 2).toFixed(1)} ${yRate(y.rate).toFixed(1)}`).join("");
    const base = baseRateIndex(inputs);
    const baseRate = inputs.rates[base]!;

    // Book against tax depreciation, for the first linked asset.
    const depOf = (i: number) => depTrack?.depreciation?.find((r) => r.year === first + i);
    const yDep = g.dep ? (v: number) => g.dep!.top + g.dep!.h - (clamp(v, 0, axis.depTop) / axis.depTop) * g.dep!.h : () => 0;
    const stepPath = (value: (i: number) => number, reverse = false) => {
      const pts = ys.flatMap((_, i) => [
        [xYear(i) - slot / 2, yDep(value(i))],
        [xYear(i) + slot / 2, yDep(value(i))],
      ]);
      return (reverse ? pts.reverse() : pts).map(([x, y], k) => `${k ? "L" : "M"}${x!.toFixed(1)} ${y!.toFixed(1)}`).join("");
    };
    const bookPath = stepPath((i) => depOf(i)?.book ?? 0);
    const taxPath = stepPath((i) => depOf(i)?.tax ?? 0);
    const gapPath = `${taxPath}${stepPath((i) => depOf(i)?.book ?? 0, true).replace(/^M/, "L")}Z`;

    // Temporary differences: a bar per difference per year end.
    const yDiff = g.diff ? scale(g.diff, axis.diffTop, axis.diffBottom) : () => 0;
    const nd = inputs.differences.length;
    const diffW = Math.max(3, Math.min(18, (slot * 0.7) / Math.max(1, nd)));
    const diffOpacity = (k: number) => 0.85 - (0.55 * k) / Math.max(1, nd - 1);

    // From pretax to taxable income: pretax, permanent differences, the change in temporary differences, taxable income.
    const yBridge = scale(g.bridge, axis.bridgeTop, axis.bridgeBottom);
    const perCentBridge = g.bridge.h / (axis.bridgeTop + axis.bridgeBottom);
    const bw = Math.max(4, Math.min(16, (slot * 0.8) / 4));

    // Deferred balances: liability and allowance up, asset down, the net marked.
    const yBal = scale(g.bal, axis.balTop, axis.balBottom);
    const perCentBal = g.bal.h / (axis.balTop + axis.balBottom);
    const balW = Math.max(4, Math.min(18, (slot * 0.75) / 3));

    // Tax expense: current, then deferred stacked on it, the rate change part apart.
    const yExp = scale(g.exp, axis.expTop, axis.expBottom);
    const expW = Math.max(6, Math.min(30, slot * 0.45));

    // The grid always draws the same number of column slots, empty past the year end's own, since
    // Dragology blends each element's children by position and a cell must never meet the total.
    // As many year columns as fit beside the differences' names, each wide enough for a figure the
    // size of the balances' scale, which holds still for a drag, so the slots don't change during one.
    const names = inputs.differences.map((x) => x.name);
    const labelW = Math.min(160, Math.max(64, widest(names, 12) + 12));
    const cellNeed = widest([`(${money(Math.max(axis.balTop, axis.balBottom, 100_000))})`, "Deferred tax"], 12, true) + 12;
    const maxColumns = clamp(Math.floor((width - 2 * g.pad - 12 - labelW) / cellNeed) - 1, 1, 6);
    const grid = gridFor(ys[clamp(selected, 0, n - 1)]!, names, maxColumns);
    const colW = (width - 2 * g.pad - 12 - labelW) / (grid.columns.length + 1);
    const colX = (c: number) => g.pad + 6 + labelW + (Math.min(c, grid.columns.length) + 1) * colW;
    const slots = Array.from({ length: maxColumns }, (_, c) => c);
    // A name too long for the labels' room (at most 160 pixels) is cut short, with a full stop.
    const short = (s: string) => {
      let cut = s;
      while (cut.length > 1 && widest([cut === s ? s : `${cut}.`], 12) > labelW - 11.5) cut = cut.slice(0, -1);
      return cut === s ? s : `${cut}.`;
    };
    // Under each figure, the difference reversing and the rate, or the rate alone where both don't fit the column.
    const rateNote = (cell: { amount: number; rates: number[] }) => {
      const rates = `at ${cell.rates.map(formatBp).join(", ")}`;
      const both = `${formatCents(cell.amount, cell.amount % 100 ? 2 : 0)} ${rates}`;
      return widest([both], 10.5) <= colW - 6 ? both : rates;
    };
    const selectedYear = first + clamp(selected, 0, n - 1);

    // The table.
    const heads: [string, string][] = g.narrow
      ? [
          ["Current", "tax"],
          ["Deferred", "tax"],
          ["Total", "tax"],
        ]
      : [
          ["Taxable", "income"],
          ["Current", "tax"],
          ["Deferred", "tax"],
          ["Total", "tax"],
          ["Effective", "rate"],
        ];
    const right = width - g.pad - 8;
    const tableColW = (right - (g.pad + 60)) / heads.length;
    const cols = heads.map((_, i) => g.pad + 60 + (i + 1) * tableColW);
    const rowValues = (y: DeferredTaxYear) =>
      g.narrow ? [money(y.current), money(y.deferred), money(y.total)] : [money(y.taxableIncome), money(y.current), money(y.deferred), money(y.total), formatRatio(effectiveRate(y))];

    const codes = [...new Set(findings.map((f) => f.code))];
    const caption = `${first === inputs.lastYear ? first : `${first} to ${inputs.lastYear}`}, one tax jurisdiction`;

    return (
      <g>
        <rect width={width} height={g.height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={g.height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="tax-title">
          <rect width={width} height={60} fill="none" />
          {frames ? <TitleBlock name={name} caption={caption} width={width} theme={theme} /> : titleBlock({ name, caption, width, theme })}
        </g>
        {codes.map((code, k) => {
          const mine = findings.filter((f) => f.code === code);
          return (
            <path
              id={`dx-tax-${code}`}
              data-entrypad-layer="diagnostics"
              transform={translate(width / 2 - 80, 40 + k * 5)}
              d={squiggle(160)}
              fill="none"
              stroke={theme[mine[0]!.severity]}
              strokeWidth={1.25}
            >
              <title>{mine.map((f) => f.message).join(". ")}</title>
            </path>
          );
        })}

        {heading("tax-rates-head", g.rates.top - 16, ["Tax rates: each year's rate, the base rate and rate changes", "Tax rates"])}
        <g id="tax-rates-grid">
          {axisLines("tax-rates-y", g.rates, [axis.rateMax, axis.rateMax / 2, 0], yRate, (v) => formatBp(Math.round(v)))}
          {yearLabels("tax-rates-year", g.rates.top + g.rates.h + 16)}
        </g>
        <path id="tax-rate-path" dragologyZIndex={2} d={ratePath} stroke={theme.accent} strokeWidth={2} fill="none" strokeLinejoin="round" />
        <g
          id="tax-handle-base"
          transform={translate(g.plotLeft + 30, yRate(baseRate.bp))}
          dragologyZIndex={z("tax-handle-base")}
          {...slider("rate-base", "Base tax rate", baseRate.bp / 100, 0, axis.rateMax / 100, formatBp(baseRate.bp))}
          {...(editable && { dragologyOnDrag: () => dragValue(d, state, baseRate.bp, perBp, rateStep, [0, Math.min(10_000, axis.rateMax)], true, (v) => withRate(inputs, base, { bp: v })) })}
        >
          <title>{`Base tax rate, ${formatBp(baseRate.bp)}, for every year without a rate change${hint("up or down", "it")}`}</title>
          {/* At least 24 tall to point at (WCAG 2.5.8). */}
          {hitArea(-28, -hs / 2, 56, hs)}
          <rect transform={translate(-28, -10)} width={56} height={20} rx={10} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
            {formatBp(baseRate.bp)}
          </text>
        </g>
        {inputs.rates.map((r, i) => {
          if (r.from === undefined) return null;
          const id = `tax-handle-change-${i}`;
          const shown = clamp(r.from, first, inputs.lastYear);
          const label = `${formatBp(r.bp)} from ${r.from}${r.enacted !== undefined ? `, enacted ${r.enacted}` : ""}`;
          return (
            <g
              id={id}
              transform={translate(xYear(shown - first), yRate(r.bp))}
              dragologyZIndex={z(id)}
              {...slider(`rate-${i}`, `Rate change ${inputs.rates.slice(0, i + 1).filter((x) => x.from !== undefined).length}`, r.bp / 100, 0, axis.rateMax / 100, label)}
              {...(editable && { dragologyOnDrag: () => dragMarker(d, state, i, perBp, slot, rateStep) })}
            >
              <title>{`Rate change: ${label}${editable ? ". Drag it up or down, or press the up or down arrow keys, to change the rate; drag it across, or press the left or right arrow keys, to change the first year it applies to; or click it for buttons that do either." : ""}`}</title>
              {hitArea(-24, -hs / 2, 48, hs)}
              <rect transform={translate(-24, -10)} width={48} height={20} rx={4} fill={theme.accent} />
              <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.surface}>
                {formatBp(r.bp)}
              </text>
              <text transform={translate(0, -15)} textAnchor="middle" fontSize={10.5} fill={theme.muted}>
                {`from ${r.from}${r.enacted !== undefined && !g.narrow ? `, enacted ${r.enacted}` : ""}`}
              </text>
            </g>
          );
        })}

        {g.dep && depTrack && [
          heading("tax-dep-head", g.dep.top - 16, [`Book against tax depreciation: ${depTrack.name}`, `Depreciation: ${depTrack.name}`], [
            ["Book", <line x1={0} x2={12} y1={5} y2={5} stroke={theme.ink} strokeWidth={2} />],
            ["Tax", <line x1={0} x2={12} y1={5} y2={5} stroke={theme.accent} strokeWidth={2} strokeDasharray="5 3" />],
          ]),
          <g id="tax-dep-grid">
            {axisLines("tax-dep-y", g.dep, [axis.depTop, axis.depTop / 2, 0], yDep, (v) => formatCents(v, 0))}
            {yearLabels("tax-dep-year", g.dep.top + g.dep.h + 16)}
          </g>,
          <path id="tax-dep-gap" dragologyZIndex={1} d={gapPath} fill={theme.accentSoft} stroke="none" />,
          <path id="tax-dep-book" dragologyZIndex={2} d={bookPath} stroke={theme.ink} strokeWidth={2} fill="none" />,
          <path id="tax-dep-tax" dragologyZIndex={2} d={taxPath} stroke={theme.accent} strokeWidth={2} fill="none" strokeDasharray="5 3" />,
          ...ys.map((y, i) => {
            const r = depOf(i);
            return (
              <g id={`tax-dep-hit-${i}`} dragologyZIndex={3} transform={translate(xYear(i), 0)}>
                <title>{`${y.year}: book depreciation ${money(r?.book ?? 0)}, tax depreciation ${money(r?.tax ?? 0)}, difference at the year end ${money(y.differenceYears[inputs.differences.findIndex((x) => x.kind === "depreciation")]?.balance ?? 0)}`}</title>
                <rect transform={translate(-slot / 2, g.dep!.top)} width={slot} height={g.dep!.h} fill="transparent" />
              </g>
            );
          }),
        ]}

        {g.diff && [
          heading(
            "tax-diff-head",
            g.diff.top - 16,
            [nd > 1 && nd <= 3 ? "Temporary differences at each year end" : "Temporary differences at each year end: taxable above, deductible below", "Temporary differences"],
            nd > 1 && nd <= 3
              ? inputs.differences.map((x, k) => [x.name.length > 16 ? `${x.name.slice(0, 15)}.` : x.name, <rect width={10} height={10} fill={theme.accent} fillOpacity={diffOpacity(k)} />])
              : [],
          ),
          <g id="tax-diff-grid">
            {axisLines("tax-diff-y", g.diff, [axis.diffTop, 0, -axis.diffBottom], yDiff, (v) => formatCents(v, 0))}
            {yearLabels("tax-diff-year", g.diff.top + g.diff.h + 16)}
          </g>,
          ...ys.flatMap((y, i) =>
            y.differenceYears.map((dy, k) => {
              const { top, h } = span(yDiff, 0, dy.balance);
              const x = xYear(i) - (nd * diffW) / 2 + k * diffW;
              const name = inputs.differences[k]!.name;
              return (
                <g id={`tax-diff-${k}-${i}`} dragologyZIndex={2} transform={translate(x, top)}>
                  <title>{`${name}, end of ${y.year}: ${money(dy.balance)}${dy.balance > 0 ? ", taxable" : dy.balance < 0 ? ", deductible" : ""}`}</title>
                  <rect width={Math.max(2, diffW - 2)} height={h} fill={theme.accent} fillOpacity={diffOpacity(k)} />
                </g>
              );
            }),
          ),
        ]}

        {heading("tax-bridge-head", g.bridge.top - 16, ["From pretax to taxable income, and current tax", "Pretax to taxable income"], [
          ["Pretax", <rect width={10} height={10} fill={theme.accentSoft} stroke={theme.accent} />],
          ["Differences", <rect width={10} height={10} fill="none" stroke={theme.muted} />],
          ["Taxable", <rect width={10} height={10} fill={theme.accent} />],
        ])}
        <g id="tax-bridge-grid">
          {axisLines("tax-bridge-y", g.bridge, [axis.bridgeTop, 0, -axis.bridgeBottom], yBridge, (v) => formatCents(v, 0))}
          {yearLabels("tax-bridge-year", g.bridge.top + g.bridge.h + 16, { figure: (i) => formatCents(ys[i]!.current, 0), name: "Tax" })}
        </g>
        {ys.flatMap((y, i) => {
          const x0 = xYear(i) - 2 * bw;
          const afterPermanent = y.pretax + y.nondeductible - y.taxExempt;
          const pretaxBar = span(yBridge, 0, y.pretax);
          const permanent = span(yBridge, y.pretax, afterPermanent);
          const temporary = span(yBridge, afterPermanent, y.taxableIncome);
          const taxable = span(yBridge, 0, y.taxableIncome);
          const id = `tax-pretax-${i}`;
          const fromBook = y.fromBook;
          const value = inputs.pretax.values[i];
          const draggable = editable && typeof value === "number";
          const text = `${y.year}: pretax income ${money(y.pretax)}${fromBook ? " from the book" : ""}, permanent differences ${money(y.nondeductible - y.taxExempt)}, change in temporary differences ${money(-y.temporary)}, taxable income ${money(y.taxableIncome)}, current tax ${money(y.current)} at ${formatBp(y.rate)}${y.lossUsed ? `, loss carryforward used ${money(y.lossUsed)}` : ""}${y.lossCarryforward ? `, loss carried forward ${money(y.lossCarryforward)}` : ""}`;
          return [
            <g
              id={id}
              transform={translate(x0, 0)}
              dragologyZIndex={z(id)}
              {...(draggable && slider(`pretax-${i}`, `Pretax income, ${y.year}`, y.pretax / 100, -axis.bridgeBottom / 100, axis.bridgeTop / 100, spoken(y.pretax)))}
              {...(draggable && {
                dragologyOnDrag: () => dragValue(d, state, value, perCentBridge, axis.pretaxStep, [-axis.bridgeBottom, axis.bridgeTop], false, (v) => withPretax(inputs, i, v)),
              })}
            >
              <title>{`${text}${draggable ? hint("up or down", "the pretax income") : ""}`}</title>
              <rect transform={translate(-2, g.bridge.top)} width={bw + 4} height={g.bridge.h} fill="transparent" />
              <rect
                transform={translate(0, pretaxBar.top)}
                width={bw - 1}
                height={pretaxBar.h}
                fill={theme.accentSoft}
                stroke={theme.accent}
                strokeWidth={1.25}
                {...(fromBook && { strokeDasharray: "3 2" })}
              />
            </g>,
            <g id={`tax-bridge-${i}`} dragologyZIndex={2} transform={translate(x0 + bw, 0)}>
              <title>{text}</title>
              <rect transform={translate(0, permanent.top)} width={bw - 1} height={permanent.h} fill="none" stroke={theme.muted} strokeWidth={1} />
              <rect transform={translate(bw, temporary.top)} width={bw - 1} height={temporary.h} fill="none" stroke={theme.muted} strokeWidth={1} />
              <rect transform={translate(2 * bw, taxable.top)} width={bw - 1} height={taxable.h} fill={theme.accent} />
            </g>,
          ];
        })}

        {heading("tax-bal-head", g.bal.top - 16, ["Deferred tax balances at each year end", "Deferred tax balances"], [
          ["Liability", <rect width={10} height={10} fill={theme.accent} />],
          ["Asset", <rect width={10} height={10} fill={theme.muted} />],
          ["Allowance", <rect width={10} height={10} fill="none" stroke={theme.ink} strokeDasharray="2 2" />],
        ])}
        <g id="tax-bal-grid">
          {axisLines("tax-bal-y", g.bal, [axis.balTop, 0, -axis.balBottom], yBal, (v) => formatCents(v, 0))}
          {yearLabels("tax-bal-year", g.bal.top + g.bal.h + 16)}
        </g>
        {ys.flatMap((y, i) => {
          const x0 = xYear(i) - 1.5 * balW;
          const liability = span(yBal, 0, y.liability);
          const asset = span(yBal, 0, -y.asset);
          const allowance = span(yBal, 0, y.allowance);
          const id = `tax-allowance-${i}`;
          const text = `End of ${y.year}: deferred tax liability ${money(y.liability)}, deferred tax asset ${money(y.asset)}, valuation allowance ${money(y.allowance)}, net ${y.net >= 0 ? "liability" : "asset"} ${money(Math.abs(y.net))}`;
          return [
            <g id={`tax-bal-${i}`} dragologyZIndex={2} transform={translate(x0, 0)}>
              <title>{text}</title>
              <rect transform={translate(0, liability.top)} width={balW - 1} height={liability.h} fill={theme.accent} />
              <rect transform={translate(2 * balW, asset.top)} width={balW - 1} height={asset.h} fill={theme.muted} />
            </g>,
            <g
              id={id}
              transform={translate(x0 + balW, 0)}
              dragologyZIndex={z(id)}
              {...slider(`allowance-${i}`, `Valuation allowance, ${y.year}`, y.allowance / 100, 0, axis.balTop / 100, money(y.allowance))}
              {...(editable && {
                dragologyOnDrag: () => dragValue(d, state, y.allowance, perCentBal, axis.allowanceStep, [0, axis.balTop], false, (v) => withAllowance(inputs, i, v)),
              })}
            >
              <title>{`Valuation allowance at the end of ${y.year}, ${money(y.allowance)}${hint("up or down", "it")}`}</title>
              <rect transform={translate(-2, g.bal.top)} width={balW + 4} height={g.bal.h} fill="transparent" />
              <rect transform={translate(0, allowance.top)} width={balW - 1} height={allowance.h} fill={theme.surface} stroke={theme.ink} strokeWidth={1} strokeDasharray="2 2" />
            </g>,
            <g id={`tax-net-${i}`} dragologyZIndex={3} transform={translate(xYear(i), yBal(y.net))}>
              <title>{`Net ${y.net >= 0 ? "deferred tax liability" : "deferred tax asset"} at the end of ${y.year}, ${money(Math.abs(y.net))}`}</title>
              <line x1={-1.9 * balW} x2={1.9 * balW} y1={0} y2={0} stroke={theme.ink} strokeWidth={1.5} />
            </g>,
          ];
        })}

        <g id="tax-grid-head" transform={translate(0, g.gridTop)}>
          <rect width={width} height={1} fill="none" />
          <text transform={translate(g.pad + 6, -14)} fontSize={12} fontWeight={600} fill={theme.ink}>
            {widest([`Reversals of the balances at the end of ${selectedYear}, at the rates enacted by then`], 12, true) <= width - 2 * g.pad - 12
              ? `Reversals of the balances at the end of ${selectedYear}, at the rates enacted by then`
              : `Reversals of the ${selectedYear} balances`}
          </text>
          <line x1={g.pad + 4} x2={width - g.pad - 4} y1={20} y2={20} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, 14)} fontSize={11} fontWeight={600} fill={theme.muted}>
            Difference
          </text>
        </g>
        {slots.map((c) => (
          <g id={`tax-grid-col-${c}`} transform={translate(colX(c), g.gridTop + 14)}>
            <text textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
              {grid.columns[c]?.label ?? ""}
            </text>
          </g>
        ))}
        <g id="tax-grid-col-total" transform={translate(colX(grid.columns.length), g.gridTop + 14)}>
          <text textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
            Deferred tax
          </text>
        </g>
        {grid.rows.map((row, r) => (
          <g id={`tax-grid-row-${r}`} transform={translate(0, g.gridTop + 26 + r * GRID_ROW_H)}>
            <title>{`${row.name}: deferred tax ${money(row.total)} at the end of ${selectedYear}`}</title>
            <text transform={translate(g.pad + 8, 14)} fontSize={12} fill={theme.ink}>
              {short(row.name)}
            </text>
            <text transform={translate(colX(grid.columns.length), 14)} textAnchor="end" fontSize={12} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {money(row.total)}
            </text>
            {slots.map((c) => row.cells[c]).map((cell, c) => (
              <g transform={translate(colX(c), 0)}>
                <text transform={translate(0, 14)} textAnchor="end" fontSize={12} fill={theme.ink} style={FIGURES}>
                  {cell ? money(cell.cents) : ""}
                </text>
                <text transform={translate(0, 28)} textAnchor="end" fontSize={10.5} fill={theme.muted} style={FIGURES}>
                  {cell ? rateNote(cell) : ""}
                </text>
              </g>
            ))}
          </g>
        ))}
        {grid.rows.length === 0 && (
          <g id="tax-grid-empty" transform={translate(g.pad + 8, g.gridTop + 40)}>
            <text fontSize={12} fill={theme.muted}>
              No temporary differences
            </text>
          </g>
        )}

        {heading("tax-exp-head", g.exp.top - 16, ["Tax expense: current and deferred, with the effective rate", "Tax expense"], [
          ["Current", <rect width={10} height={10} fill={theme.accent} />],
          ["Deferred", <rect width={10} height={10} fill={theme.accentSoft} stroke={theme.accent} />],
          ["Rate change", <rect width={10} height={10} fill="none" stroke={theme.ink} strokeDasharray="2 2" />],
        ])}
        <g id="tax-exp-grid">
          {axisLines("tax-exp-y", g.exp, [axis.expTop, 0, -axis.expBottom], yExp, (v) => formatCents(v, 0))}
          {yearLabels("tax-exp-year", g.exp.top + g.exp.h + 16, { figure: (i) => formatRatio(effectiveRate(ys[i]!)) })}
        </g>
        {ys.map((y, i) => {
          const current = span(yExp, 0, y.current);
          const own = y.current + y.deferred - y.rateChange;
          const deferred = span(yExp, y.current, own);
          const change = span(yExp, own, y.current + y.deferred);
          return (
            <g id={`tax-exp-${i}`} dragologyZIndex={2} transform={translate(xYear(i) - expW / 2, 0)}>
              <title>{`${y.year}: current tax ${money(y.current)}, deferred tax ${money(y.deferred)}${y.rateChange ? ` (rate change ${money(y.rateChange)})` : ""}, total ${money(y.total)}, effective rate ${formatRatio(effectiveRate(y))}`}</title>
              <rect transform={translate(0, current.top)} width={expW} height={current.h} fill={theme.accent} />
              {/* A benefit (negative deferred tax) comes off the top of current tax: drawn hatched over it rather than filled, with its own element so no fill changes between states. */}
              <path d={bar(0, deferred.top, expW, y.deferred - y.rateChange > 0 ? deferred.h : 0)} fill={theme.accentSoft} stroke={theme.accent} strokeWidth={1} />
              <path d={bar(0, deferred.top, expW, y.deferred - y.rateChange < 0 ? deferred.h : 0)} fill={theme.surface} fillOpacity={0.7} stroke={theme.accent} strokeWidth={1} strokeDasharray="3 2" />
              <path d={bar(0, change.top, expW, y.rateChange ? change.h : 0)} fill="none" stroke={theme.ink} strokeWidth={1} strokeDasharray="2 2" />
              <line transform={translate(0, yExp(y.total))} x1={-4} x2={expW + 4} y1={0} y2={0} stroke={theme.ink} strokeWidth={1.5} />
            </g>
          );
        })}

        <g id="tax-table-head" transform={translate(0, g.tableTop)}>
          <line x1={g.pad + 4} x2={width - g.pad - 4} y1={30} y2={30} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, 24)} fontSize={11} fontWeight={600} fill={theme.muted}>
            Year
          </text>
          {heads.map(([a, b], i) => (
            <g transform={translate(cols[i]!, 0)}>
              <text transform={translate(0, 10)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
                {a}
              </text>
              <text transform={translate(0, 24)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
                {b}
              </text>
            </g>
          ))}
        </g>
        {ys.map((y, k) => (
          <g id={`tax-row-${y.year}`} transform={translate(0, g.tableTop + 36 + k * ROW_H)}>
            <title>{`${y.year}: taxable income ${money(y.taxableIncome)}, current tax ${money(y.current)}, deferred tax ${money(y.deferred)}, total ${money(y.total)}, effective rate ${formatRatio(effectiveRate(y))}`}</title>
            <text transform={translate(g.pad + 8, 14)} fontSize={12} fill={theme.ink}>
              {String(y.year)}
            </text>
            {rowValues(y).map((v, i) => (
              <text transform={translate(cols[i]!, 14)} textAnchor="end" fontSize={12} fill={theme.ink} style={FIGURES}>
                {v}
              </text>
            ))}
          </g>
        ))}
      </g>
    );
  };
}

/** The figures for people using a screen reader: every year in one table. */
function ScreenReaderTable({ result, name }: { result: DeferredTaxResult; name: string }) {
  const heads = [
    "Year",
    "Pretax income",
    "Taxable income",
    "Loss carryforward used",
    "Loss carried forward",
    "Rate",
    "Current tax",
    "Deferred tax liability",
    "Deferred tax asset",
    "Valuation allowance",
    "Net deferred tax",
    "Deferred tax expense",
    "Of which rate change",
    "Total tax expense",
    "Effective rate",
  ];
  return (
    // Hidden from sight on a wrapper: a table ignores a 1px width and would widen the page.
    <div style={SR_ONLY}>
      <table>
        <caption>{`Deferred tax, ${name}`}</caption>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.years.map((y) => (
            <tr key={y.year}>
              <th scope="row">{y.year}</th>
              <td>{spoken(y.pretax)}</td>
              <td>{spoken(y.taxableIncome)}</td>
              <td>{spoken(y.lossUsed)}</td>
              <td>{spoken(y.lossCarryforward)}</td>
              <td>{formatBp(y.rate)}</td>
              <td>{spoken(y.current)}</td>
              <td>{spoken(y.liability)}</td>
              <td>{spoken(y.asset)}</td>
              <td>{spoken(y.allowance)}</td>
              <td>{spoken(y.net)}</td>
              <td>{spoken(y.deferred)}</td>
              <td>{spoken(y.rateChange)}</td>
              <td>{spoken(y.total)}</td>
              <td>{formatRatio(effectiveRate(y))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const DEFAULTS = defaultSettings();
const EMPTY_BOOK: Book = { chart: [], entries: [], settings: { standard: "us-gaap", currency: "USD", decimals: 0 } };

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
 * A `deferred-tax` block year by year: the tax rates with the base rate and
 * each rate change; for a linked asset, book against tax depreciation with
 * the gap shaded; each temporary difference's balance; the bridge from
 * pretax to taxable income and current tax; the deferred tax liability,
 * asset, allowance and net at each year end, with a grid of how one year
 * end's balances reverse and the rate that measures each part; and tax
 * expense, current and deferred with the rate change marked, and the
 * effective rate. Drag the base rate, a rate change (up or down for its
 * rate, across for its first year), a year's pretax income or a year's
 * valuation allowance, or focus one and use the arrow keys; `onChange`
 * gets the new inputs, for `deferredTaxChanges` to write back.
 */
export function DeferredTax(props: DeferredTaxProps) {
  const settings = props.settings ?? DEFAULTS;
  const fits = useMemo(() => deferredTaxIfSafe(props.model.data, props.book, settings) !== undefined, [props.model.data, props.book, settings]);
  if (!fits) {
    const theme = resolveTheme(props.theme);
    return (
      <div role="note" style={{ font: `13px/1.5 ${theme.font}`, color: theme.muted, padding: "12px 0" }}>
        {`${props.model.name ?? "This deferred tax block"} can't be drawn: its figures come to more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show.`}
      </div>
    );
  }
  return <DeferredTaxChart {...props} />;
}

function DeferredTaxChart(props: DeferredTaxProps) {
  const { model, book, onChange, showDiagnostics = false, controls = true, maxWidth = 1200, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const inputs = model.data;
  const name = model.name ?? "Deferred tax";
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(wrapper);
  // Read on each draw; a ref, so a new callback doesn't make the drawing new.
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const count = inputs.lastYear - inputs.firstYear + 1;
  const [chosen, setChosen] = useState(() => clamp((props.year ?? inputs.firstYear) - inputs.firstYear, 0, count - 1));
  const selected = clamp(chosen, 0, count - 1);

  const found = useMemo(() => {
    if (!showDiagnostics) return [];
    if (props.diagnostics) return props.diagnostics.filter((f) => f.target.source && f.target.source.from >= model.source.from && f.target.source.to <= model.source.to);
    return diagnoseModels([model], book ?? EMPTY_BOOK, settings);
  }, [showDiagnostics, props.diagnostics, model, book, settings]);
  // The same list while it draws the same squiggle, so a change to the file's other findings doesn't redraw the block.
  const findings = useSameFindings(found);
  const result = useMemo(() => deferredTax(inputs, book, settings), [inputs, book, settings]);
  const axis = useMemo(() => axisFor(result), [result]);
  const { rateStep } = taxSettings(settings);
  const g = geometry(maxWidth, count, result.tracks.some((t) => t.kind === "depreciation"), inputs.differences.length > 0, Math.max(1, inputs.differences.length));

  /** The inputs after one arrow key press on a handle, or undefined when nothing would change. */
  const nudge = (handle: string, key: string, shift: boolean): DeferredTaxInputs | undefined => {
    const up = key === "ArrowUp" || key === "ArrowRight";
    const down = key === "ArrowDown" || key === "ArrowLeft";
    if (!up && !down) return undefined;
    const steps = (up ? 1 : -1) * (shift ? 10 : 1);
    if (handle === "rate-base") {
      const i = baseRateIndex(inputs);
      const bp = clamp(inputs.rates[i]!.bp + steps * rateStep, 0, 10_000);
      return bp === inputs.rates[i]!.bp ? undefined : withRate(inputs, i, { bp });
    }
    const [kind, at] = handle.split("-") as [string, string];
    const i = Number(at);
    if (kind === "rate") {
      const rate = inputs.rates[i];
      if (!rate || rate.from === undefined) return undefined;
      if (key === "ArrowLeft" || key === "ArrowRight") {
        const [lo, hi] = fromRange(inputs, i);
        if (lo > hi) return undefined;
        const from = clamp(clamp(rate.from, inputs.firstYear, inputs.lastYear) + (key === "ArrowRight" ? 1 : -1), lo, hi);
        return from === rate.from ? undefined : withRate(inputs, i, { from });
      }
      const bp = clamp(rate.bp + steps * rateStep, 0, 10_000);
      return bp === rate.bp ? undefined : withRate(inputs, i, { bp });
    }
    if (kind === "pretax") {
      const value = inputs.pretax.values[i];
      return typeof value === "number" ? withPretax(inputs, i, value + steps * axis.pretaxStep) : undefined;
    }
    if (kind === "allowance") {
      const was = result.years[i]?.allowance ?? 0;
      const cents = Math.max(0, was + steps * axis.allowanceStep);
      return cents === was ? undefined : withAllowance(inputs, i, cents);
    }
    return undefined;
  };

  const handlers = {
    ...(editable && {
      onKeyDown: (e: KeyboardEvent) => {
        const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle");
        if (!handle) return;
        const next = nudge(handle, e.key, e.shiftKey);
        if (!next && !e.key.startsWith("Arrow")) return;
        e.preventDefault();
        e.stopPropagation();
        if (!next) return;
        // Dragology may draw the handle anew while it animates the change; the focus follows it.
        focus(`[data-entrypad-handle="${handle}"]`);
        onChange?.(next);
      },
    }),
  };

  const draggable = useMemo(
    () => makeDraggable(maxWidth, name, book, settings, findings, theme, staticPartsAsComponents, editable, onRender, props.targetSize),
    [maxWidth, name, book, settings, findings, theme, staticPartsAsComponents, editable, props.targetSize],
  );
  const state = useMemo<TState>(() => ({ inputs, axis, selected }), [inputs, axis, selected]);
  // The same functions on every render, or Dragology would redraw the whole visual each time the editor redraws the page (see useLatest).
  const onDropState = useLatest((s: TState) => {
    if (s.inputs !== inputs) onChange?.(s.inputs);
  });
  const onRendererStatus = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));
  const label = `Deferred tax, ${name}`;
  const table = <ScreenReaderTable result={result} name={name} />;

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  const redraw = useRedrawKey([model, book], animateChanges);
  if (props.staticRender) {
    return (
      <div style={{ position: "relative", display: "inline-block", maxWidth: "100%" }}>
        {staticSvg(draggable, state, g.width, g.height, theme, label)}
        {table}
      </div>
    );
  }

  const button = (pressed: boolean): CSSProperties => ({
    font: `13px/1.3 ${theme.font}`,
    padding: "3px 9px",
    border: `1px solid ${pressed ? theme.accent : theme.border}`,
    background: pressed ? theme.accentSoft : theme.surface,
    color: theme.ink,
    borderRadius: 6,
    cursor: "pointer",
  });

  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} fingerDrags={props.fingerDrags} stepSize={props.targetSize} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ position: "relative", width: g.width, maxWidth: "100%" }}>
          {controls && count > 1 && (
            <div role="group" aria-label="Reversal grid year end" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 6px", margin: "0 0 8px", font: `13px/1.3 ${theme.font}`, color: theme.ink }}>
              <span>Reversals at the end of</span>
              {result.years.map((y, i) => (
                <button key={y.year} type="button" data-entrypad-year={y.year} aria-pressed={i === selected} style={button(i === selected)} onClick={() => setChosen(i)}>
                  {y.year}
                </button>
              ))}
            </div>
          )}
          <DraggableRenderer<TState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={g.height}
            onDropState={onDropState}
            onDragStatus={onRendererStatus}
          />
          {table}
        </div>
      )}
    </VisualShell>
  );
}
