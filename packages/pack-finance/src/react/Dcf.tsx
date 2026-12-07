import { cashFlow, defaultSettings, formatCents, runRules } from "@entrypad/core";
import type { Book, Diagnostic, EntrypadSettings, Model } from "@entrypad/core";
import { closestWith, DRAG_HANDLE, KEEP_CLICKS, resolveTheme, squiggle, staticSvg, useDragReporter, useHighlight, VisualShell } from "@entrypad/react";
import type { InteractionProps, StaticProps, Theme } from "@entrypad/react";
import { DraggableRenderer, renderStateReadOnly, translate } from "dragology";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "dragology";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactElement } from "react";
import { dcfRules } from "../dcf/checks.js";
import { bookBase, dcfGrid, project, valueProjection } from "../dcf/dcf.js";
import type { DcfBase, DcfGrid, DcfValuation, Projection, TerminalMethod } from "../dcf/dcf.js";
import { withYearRate } from "../dcf/edit.js";
import { formatMultiple, yearValue } from "../dcf/read.js";
import type { DcfInputs } from "../dcf/read.js";
import { dcfSettings } from "../dcf/settings.js";
import { formatDecimal, formatPercent } from "../rates.js";

export interface DcfProps extends InteractionProps, StaticProps {
  /** The `model` block, as `parse` read it (with the finance pack registered). */
  model: Model<DcfInputs>;
  /** The book in the same file, which a model with `base-year from book` takes its base year from. */
  book?: Book;
  /** Called with the model's new assumptions when a drag, a key press or a grid cell changes them. Without it the visual is read-only. Write them back with `modelChanges`. */
  onModelChange?: (inputs: DcfInputs) => void;
  /** The settings the model was read with (`ParseResult.resolved`), for the `dcf.*` settings. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Draw the model's findings as squiggles. */
  showDiagnostics?: boolean;
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
  /** Show the terminal value method switch above the drawing. On by default; exports leave it out. */
  controls?: boolean;
  /** The terminal value method to show. Defaults to the model's own (see `dcf.terminalMethod`); the switch changes it. */
  method?: TerminalMethod;
  /** A projected year whose free cash flow opens as a small cash flow statement, e.g. 2028. A click on a bar opens another. */
  expanded?: number;
}

// ---------------------------------------------------------------------------
// Steps and limits for the handles.

/** One step of a rate handle (a press of an arrow key): 0.1%. Shift moves ten. */
const RATE_STEP = 10;
/** One step of the exit multiple: 0.1x. */
const MULTIPLE_STEP = 10;
/** Pixels of pointer travel per step on an assumption chip. */
const PX_PER_STEP = 4;

type ChipKey = "tax" | "da" | "capex" | "working-capital" | "wacc" | "terminal-growth" | "multiple";
type PointKey = `${"growth" | "margin"}.${number}`;
type HandleKey = ChipKey | PointKey;

const CHIP_NAMES: Record<ChipKey, string> = {
  tax: "Tax rate",
  da: "D&A",
  capex: "Capex",
  "working-capital": "Working capital",
  wacc: "WACC",
  "terminal-growth": "Terminal growth",
  multiple: "Exit multiple",
};
const CHIP_TITLES: Record<ChipKey, string> = {
  tax: "Tax rate on operating income",
  da: "Depreciation and amortization, as a share of revenue",
  capex: "Capital spending, as a share of revenue",
  "working-capital": "Net working capital, as a share of revenue",
  wacc: "WACC, the discount rate",
  "terminal-growth": "Terminal growth, the growth of the perpetuity after the last year",
  multiple: "Exit multiple of the last year's EBITDA",
};

/** A chip's value in the inputs: basis points, or hundredths of a times for the multiple. */
function chipValue(inputs: DcfInputs, key: ChipKey): number | undefined {
  switch (key) {
    case "tax":
      return inputs.tax;
    case "da":
      return inputs.da;
    case "capex":
      return inputs.capex;
    case "working-capital":
      return inputs.workingCapital;
    case "wacc":
      return inputs.wacc;
    case "terminal-growth":
      return inputs.terminalGrowth;
    case "multiple":
      return inputs.multiple;
  }
}

function withChip(inputs: DcfInputs, key: ChipKey, value: number): DcfInputs {
  const field = key === "working-capital" ? "workingCapital" : key === "terminal-growth" ? "terminalGrowth" : key;
  return { ...inputs, [field]: value };
}

/** What a chip's value can be: the reader's own limits, and a ceiling so a slip of the pointer can't run away. */
function chipLimits(key: ChipKey): [number, number] {
  switch (key) {
    case "terminal-growth":
      return [-5_000, 5_000];
    case "multiple":
      return [MULTIPLE_STEP, 10_000];
    case "wacc":
      return [0, 5_000];
    default:
      return [0, 10_000];
  }
}

const chipStep = (key: ChipKey) => (key === "multiple" ? MULTIPLE_STEP : RATE_STEP);
const showChip = (key: ChipKey, value: number) => (key === "multiple" ? formatMultiple(value) : formatPercent(value));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The inputs with one handle moved by a number of steps (the arrow keys), within its limits. */
export function nudgeModel(inputs: DcfInputs, handle: HandleKey, steps: number): DcfInputs {
  if (handle.includes(".")) {
    const [series, at] = handle.split(".") as ["growth" | "margin", string];
    const year = Number(at);
    const now = yearValue(inputs[series], year);
    const lo = series === "growth" ? -9_900 : 0;
    return withYearRate(inputs, series, year, clamp(now + steps * RATE_STEP, lo, 10_000));
  }
  const key = handle as ChipKey;
  const now = chipValue(inputs, key);
  if (now === undefined) return inputs;
  const [lo, hi] = chipLimits(key);
  return withChip(inputs, key, clamp(now + steps * chipStep(key), lo, hi));
}

// ---------------------------------------------------------------------------
// Layout.

const MAX_W = 760;
const CHIP_H = 46;
const ROW_H = 19;
const CELL_H = 26;

/** The scales of the charts, fixed for the length of a drag so a handle stays under the pointer. */
interface Frame {
  /** The rates chart, in basis points. */
  rates: { lo: number; hi: number };
  /** The free cash flow bars, in cents. */
  fcf: { lo: number; hi: number };
  /** The terminal value bars, in cents. */
  tv: number;
  /** The value bridge, in cents. */
  bridge: { lo: number; hi: number };
  /** The assumptions the sensitivity grid is centered on: the model's own, not a drag's. */
  centre: { wacc: number; growth?: number; multiple?: number };
}

interface DState {
  inputs: DcfInputs;
  method: TerminalMethod;
  /** The index of the projected year whose statement is open. */
  expanded: number | null;
  /** The statement line lit by the shared highlight. */
  lit: LinkKey | null;
  /** The bridge bar whose formula is shown. */
  hover: BridgeKey | null;
  frame: Frame;
}

type LinkKey = "da" | "capex" | "nwc";
type BridgeKey = "pv" | "tv" | "ev" | "debt" | "equity";

interface Geometry {
  width: number;
  narrow: boolean;
  pad: number;
  left: number;
  right: number;
  chips: { y: number; cols: number; w: number };
  rates: { y: number; top: number; bottom: number; left: number; right: number };
  fcf: { y: number; top: number; bottom: number; left: number; right: number };
  tv: { x: number; y: number; w: number; top: number; bottom: number };
  statement?: { y: number };
  bridge: { y: number; top: number; bottom: number; left: number; right: number };
  grid: { y: number; top: number; label: number; cell: number };
  height: number;
}

const TITLE_H = 84;
const STATEMENT_ROWS = 10;

function geometry(maxWidth: number, years: number, expanded: boolean, linked: boolean, gridSize: number): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 540;
  const pad = narrow ? 18 : 26;
  const left = pad;
  const right = width - pad;
  let y = TITLE_H;

  const cols = narrow ? 3 : 6;
  const chips = { y, cols, w: (right - left - (cols - 1) * 8) / cols };
  y += 26 + (narrow ? 2 : 1) * (CHIP_H + 8) + 8;

  const ratesH = narrow ? 110 : 130;
  const rates = { y, top: y + 34, bottom: y + 34 + ratesH, left: left + 40, right: right - 8 };
  y = rates.bottom + 30;

  const tvW = narrow ? right - left : 176;
  const fcfH = narrow ? 120 : 150;
  const fcf = { y, top: y + 46, bottom: y + 46 + fcfH, left: left + 58, right: narrow ? right - 4 : right - tvW - 20 };
  y = fcf.bottom + (narrow ? 38 : 52);
  let tv: Geometry["tv"];
  if (narrow) {
    tv = { x: left, y, w: tvW, top: y + 46, bottom: y + 46 + 110 };
    y = tv.bottom + 40;
  } else {
    tv = { x: right - tvW, y: fcf.y, w: tvW, top: fcf.top, bottom: fcf.bottom };
  }

  let statement: Geometry["statement"];
  if (expanded) {
    statement = { y };
    y += 30 + (linked ? 18 : 0) + STATEMENT_ROWS * ROW_H + 12;
  }

  const bridgeH = narrow ? 130 : 160;
  const bridge = { y, top: y + 46, bottom: y + 46 + bridgeH, left: left + 58, right: right - 4 };
  y = bridge.bottom + 84;

  const label = narrow ? 52 : 76;
  const cell = Math.min(104, (right - left - label) / gridSize);
  const grid = { y, top: y + 48, label, cell };
  y = grid.top + (gridSize + 1) * CELL_H + 6;

  return { width, narrow, pad, left, right, chips, rates, fcf, tv, ...(statement && { statement }), bridge, grid, height: y + pad };
}

/** The smallest round figure (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten) that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 0;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

const span = (lo: number, hi: number) => ({ lo: lo < 0 ? -niceCeil(-lo) : 0, hi: Math.max(niceCeil(hi), 100) });

/** The chart scales for a valuation, with room above the figures so handles can be dragged up. */
function frameFor(inputs: DcfInputs, v: DcfValuation): Frame {
  const n = inputs.lastYear - inputs.firstYear + 1;
  const rates = Array.from({ length: n }, (_, i) => [yearValue(inputs.growth, i), yearValue(inputs.margin, i)]).flat();
  const lo = Math.min(0, Math.floor((Math.min(...rates) - 250) / 500) * 500);
  const hi = Math.max(lo + 1_000, Math.ceil((Math.max(...rates) + 500) / 500) * 500);
  const flows = v.years.flatMap((y) => [y.fcf, y.pv]);
  const fcf = span(Math.min(0, ...flows) * 1.2, Math.max(0, ...flows) * 1.25);
  const bridgeValues = [v.pvCashFlows, v.enterpriseValue ?? 0, v.equityValue ?? 0];
  const bridge = span(Math.min(0, ...bridgeValues) * 1.15, Math.max(0, ...bridgeValues) * 1.15);
  return {
    rates: { lo, hi },
    fcf,
    tv: Math.max(100, niceCeil((v.terminal.value ?? 0) * 1.2)),
    bridge,
    centre: {
      wacc: inputs.wacc,
      ...(inputs.terminalGrowth !== undefined && { growth: inputs.terminalGrowth }),
      ...(inputs.multiple !== undefined && { multiple: inputs.multiple }),
    },
  };
}

// ---------------------------------------------------------------------------
// Figures.

const money = (cents: number) => formatCents(cents, 2);

/** The model's figures for one state, worked out by the pack's exact functions and kept while they are asked for again. */
interface Figures {
  projection: Projection;
  valuation: DcfValuation;
  grid: DcfGrid;
  findings: readonly Diagnostic[];
}

/** Everything that changes the projection: every assumption but the WACC and the terminal ones. */
const projectionKey = ({ sources: _s, wacc: _w, terminalGrowth: _g, multiple: _m, ...rest }: DcfInputs) => JSON.stringify(rest);

function makeFigures(model: Model<DcfInputs>, book: Book | undefined, settings: EntrypadSettings, linkedBase: DcfBase | undefined, findingsOn: boolean) {
  const projections = new Map<string, Projection>();
  const figures = new Map<string, Figures>();
  const LIMIT = 400;
  return (inputs: DcfInputs, method: TerminalMethod, centre: Frame["centre"]): Figures => {
    const pkey = projectionKey(inputs);
    const key = `${pkey}|${inputs.wacc}|${inputs.terminalGrowth}|${inputs.multiple}|${method}|${JSON.stringify(centre)}`;
    let out = figures.get(key);
    if (out) return out;
    let projection = projections.get(pkey);
    if (!projection) {
      if (projections.size > LIMIT) projections.clear();
      projections.set(pkey, (projection = project(inputs, book, settings, linkedBase)));
    }
    const overrides = {
      method,
      wacc: inputs.wacc,
      ...(inputs.terminalGrowth !== undefined && { terminalGrowth: inputs.terminalGrowth }),
      ...(inputs.multiple !== undefined && { multiple: inputs.multiple }),
    };
    const valuation = valueProjection(projection, settings, overrides);
    const grid = dcfGrid(projection, settings, {
      method,
      wacc: centre.wacc,
      ...(centre.growth !== undefined && { terminalGrowth: centre.growth }),
      ...(centre.multiple !== undefined && { multiple: centre.multiple }),
    });
    const findings = findingsOn ? runRules({ model: { ...model, data: inputs }, book: book ?? EMPTY_BOOK, models: [] }, dcfRules, settings) : [];
    if (figures.size > LIMIT) figures.clear();
    figures.set(key, (out = { projection, valuation, grid, findings }));
    return out;
  };
}

const EMPTY_BOOK: Book = { chart: [], entries: [], settings: { decimals: 2 } } as unknown as Book;

/** The cash flow statement rows each base-year line stands for, by element id, for the linked highlight. */
function linkRows(book: Book, settings: EntrypadSettings): Record<LinkKey, string[]> {
  const cf = cashFlow(book, "indirect", undefined, settings);
  const op = cf.operating;
  return {
    da: op.adjustments.map((l) => `cf-adj-${l.account.id}`),
    capex: [...cf.investing.items.map((i) => `cf-item-${i.entryId}`), "cf-total-investing"],
    nwc: [...op.currentAssets.map((l) => `cf-ca-${l.account.id}`), ...op.currentLiabilities.map((l) => `cf-cl-${l.account.id}`)],
  };
}

/** Mixes two #rrggbb colors; `t` of 0 is `a`. */
function mix(a: string, b: string, t: number): string {
  const pa = /^#([0-9a-f]{6})$/i.exec(a);
  const pb = /^#([0-9a-f]{6})$/i.exec(b);
  if (!pa || !pb) return t < 0.5 ? a : b;
  const ca = parseInt(pa[1]!, 16);
  const cb = parseInt(pb[1]!, 16);
  const ch = (shift: number) => Math.round(((ca >> shift) & 255) * (1 - t) + ((cb >> shift) & 255) * t);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`;
}

// ---------------------------------------------------------------------------
// Drawing.

interface TitleProps {
  name: string;
  caption: string;
  detail: string;
  width: number;
  theme: Theme;
}

/** The heading, which only changes when the model's name or years do (Phase 0 rule 2). */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return titleBlock(props);
});

function titleBlock({ name, caption, detail, width, theme }: TitleProps): Svgx {
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {name}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12.5} fontWeight={600} fill={theme.ink}>
        {caption}
      </text>
      <text transform={translate(width / 2, 70)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {detail}
      </text>
    </g>
  );
}

const heading = (x: number, y: number, text: string, theme: Theme, anchor: "start" | "end" = "start") => (
  <text transform={translate(x, y + 16)} textAnchor={anchor} fontSize={13} fontWeight={600} fill={theme.ink}>
    {text}
  </text>
);

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

interface DrawOptions {
  model: Model<DcfInputs>;
  book: Book | undefined;
  base: DcfBase | undefined;
  links: Record<LinkKey, string[]> | undefined;
  settings: EntrypadSettings;
  figures: ReturnType<typeof makeFigures>;
  maxWidth: number;
  theme: Theme;
  frames: boolean;
  editable: boolean;
  /** Drawn for the screen, not as a static image: bars open and focus. */
  interactive: boolean;
  showDiagnostics: boolean;
  onRender: (() => void) | undefined;
}

/**
 * Dragging a value up or down: one step for every few pixels on a chip, or
 * following the pointer on a chart's fixed scale. Each value's preview is
 * drawn once and kept.
 */
function valueDrag(d: DragSpecBuilder<DState>, state: DState, start: number, pxPerStep: number, step: number, lo: number, hi: number, apply: (value: number) => DcfInputs): DragSpec<DState> {
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let originY: number | undefined;
    return (frame) => {
      const { y } = frame.pointer;
      originY ??= y;
      const value = clamp(start + Math.round((originY - y) / pxPerStep) * step, lo, hi);
      const dropState = value === start ? state : { ...state, inputs: apply(value) };
      const preview = () => {
        let p = previews.get(value);
        if (!p) previews.set(value, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

function makeDraggable(o: DrawOptions): Draggable<DState> {
  const { theme, settings } = o;
  return ({ state, d, draggedId }) => {
    o.onRender?.();
    const inputs = state.inputs;
    const n = inputs.lastYear - inputs.firstYear + 1;
    const linked = o.base?.book !== undefined;
    const ds = dcfSettings(settings);
    const g = geometry(o.maxWidth, n, state.expanded !== null, linked, ds.gridSize);
    const { width, narrow } = g;
    const { valuation: v, grid, findings } = o.figures(inputs, state.method, state.frame.centre);
    const frame = state.frame;
    const z = (id: string) => (draggedId === id ? "/1" : 4);
    const hint = (what: string, keys: string) => (o.editable ? `. Drag it up or down, or press the ${keys} arrow keys, to change ${what}.` : "");

    const handleAttrs = (key: HandleKey, valueNow: number, spec: () => DragSpec<DState>) => ({
      ...(o.editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        "data-entrypad-handle": key,
        tabIndex: 0,
        role: "slider",
        // A fixed name per handle (never two different strings); the value is in aria-valuenow and the <title>.
        "aria-label": key.includes(".") ? `${key.startsWith("growth") ? "Revenue growth" : "Operating margin"}, ${inputs.firstYear + Number(key.split(".")[1])}` : CHIP_NAMES[key as ChipKey],
        "aria-valuenow": valueNow / 100,
        dragologyOnDrag: spec,
      }),
    });

    const parts: Svgx[] = [];
    const squiggles: Svgx[] = [];
    const flag = (id: string, code: readonly string[], x: number, y: number, w: number) => {
      const found = findings.filter((f) => code.includes(f.code));
      if (!found.length) return;
      squiggles.push(
        <path id={`dx-dcf-${id}`} data-entrypad-layer="diagnostics" data-code={found[0]!.code} transform={translate(x, y)} d={squiggle(w)} fill="none" stroke={theme[found[0]!.severity]} strokeWidth={1.25} dragologyZIndex={5}>
          <title>{found.map((f) => f.message).join(". ")}</title>
        </path>,
      );
    };

    // The assumptions.
    const chipKeys: ChipKey[] = ["tax", "da", "capex", "working-capital", "wacc", state.method === "perpetuity" ? "terminal-growth" : "multiple"];
    parts.push(<g id="dcf-assumptions-head">{heading(g.left, g.chips.y, "Assumptions", theme)}</g>);
    chipKeys.forEach((key, i) => {
      const value = chipValue(inputs, key) ?? 0;
      const col = i % g.chips.cols;
      const row = Math.floor(i / g.chips.cols);
      const x = g.left + col * (g.chips.w + 8);
      const y = g.chips.y + 26 + row * (CHIP_H + 8);
      const [lo, hi] = chipLimits(key);
      const id = `dcf-chip-${key}`;
      const dragging = draggedId === id;
      parts.push(
        <g
          id={id}
          transform={translate(x, y)}
          dragologyZIndex={z(id)}
          {...handleAttrs(key, value, () => valueDrag(d, state, value, PX_PER_STEP, chipStep(key), lo, hi, (next) => withChip(inputs, key, next)))}
        >
          <title>{`${CHIP_TITLES[key]}, ${showChip(key, value)}${hint("it", "up or down")}`}</title>
          <rect width={g.chips.w} height={CHIP_H} rx={6} fill={dragging ? theme.accentSoft : theme.canvas} stroke={o.editable ? theme.accent : theme.border} strokeWidth={1} />
          <text transform={translate(10, 17)} fontSize={11} fill={theme.muted}>
            {CHIP_NAMES[key]}
          </text>
          <text transform={translate(10, 37)} fontSize={15} fontWeight={600} fill={theme.ink} style={TABULAR}>
            {showChip(key, value)}
          </text>
        </g>,
      );
      if (key === "terminal-growth") flag("terminal-growth", ["terminal-growth-at-wacc", "terminal-growth-cap"], x + 10, y + CHIP_H - 5, g.chips.w - 20);
    });

    // Growth and margin, a point per year.
    {
      const r = g.rates;
      const slot = (r.right - r.left) / n;
      const xAt = (i: number) => r.left + (i + 0.5) * slot;
      const pxPerBp = (r.bottom - r.top) / (frame.rates.hi - frame.rates.lo);
      const yAt = (bp: number) => r.bottom - (clamp(bp, frame.rates.lo, frame.rates.hi) - frame.rates.lo) * pxPerBp;
      const every = frame.rates.hi - frame.rates.lo > 4_000 ? 1_000 : 500;
      const ticks: number[] = [];
      for (let t = frame.rates.lo; t <= frame.rates.hi; t += every) ticks.push(t);
      parts.push(
        <g id="dcf-rates-head">
          {heading(g.left, r.y, "Revenue growth and operating margin", theme)}
          <line x1={g.right - (narrow ? 118 : 150)} x2={g.right - (narrow ? 102 : 134)} y1={r.y + 12} y2={r.y + 12} stroke={theme.accent} strokeWidth={2} />
          <text transform={translate(g.right - (narrow ? 98 : 130), r.y + 16)} fontSize={11.5} fill={theme.ink}>
            Growth
          </text>
          <line x1={g.right - (narrow ? 52 : 66)} x2={g.right - (narrow ? 36 : 50)} y1={r.y + 12} y2={r.y + 12} stroke={theme.ink} strokeWidth={1.5} strokeDasharray="4 3" />
          <text transform={translate(g.right - (narrow ? 32 : 46), r.y + 16)} fontSize={11.5} fill={theme.ink}>
            Margin
          </text>
        </g>,
      );
      parts.push(
        <g id="dcf-rates-grid">
          {ticks.map((t) => (
            <g transform={translate(0, yAt(t))}>
              <line x1={r.left} x2={r.right} y1={0} y2={0} stroke={t === 0 ? theme.ink : theme.border} strokeWidth={t === 0 ? 1 : 0.75} />
              <text transform={translate(r.left - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={TABULAR}>
                {formatPercent(t)}
              </text>
            </g>
          ))}
          {Array.from({ length: n }, (_, i) => (
            <text transform={translate(xAt(i), r.bottom + 17)} textAnchor="middle" fontSize={11} fill={theme.muted}>
              {n > 12 && i % Math.ceil(n / 10) ? "" : String(inputs.firstYear + i)}
            </text>
          ))}
        </g>,
      );
      const labelsFit = slot >= 34;
      for (const series of ["margin", "growth"] as const) {
        const list = inputs[series];
        const values = Array.from({ length: n }, (_, i) => yearValue(list, i));
        const line = values.map((bp, i) => `${i ? "L" : "M"}${xAt(i).toFixed(1)} ${yAt(bp).toFixed(1)}`).join("");
        const color = series === "growth" ? theme.accent : theme.ink;
        parts.push(
          <path id={`dcf-line-${series}`} dragologyZIndex={2} d={line} fill="none" stroke={color} strokeWidth={series === "growth" ? 2 : 1.5} strokeDasharray={series === "growth" ? "none" : "4 3"} />,
        );
        values.forEach((bp, i) => {
          const key: PointKey = `${series}.${i}`;
          const id = `dcf-point-${series}-${i}`;
          const lo = series === "growth" ? Math.max(-9_900, frame.rates.lo) : Math.max(0, frame.rates.lo);
          const written = i < list.length;
          const year = inputs.firstYear + i;
          parts.push(
            <g
              id={id}
              transform={translate(xAt(i), yAt(bp))}
              dragologyZIndex={z(id)}
              data-entrypad-point={key}
              {...handleAttrs(key, bp, () => valueDrag(d, state, bp, RATE_STEP * pxPerBp, RATE_STEP, lo, frame.rates.hi, (next) => withYearRate(inputs, series, i, next)))}
            >
              <title>{`${series === "growth" ? "Revenue growth" : "Operating margin"} in ${year}, ${formatPercent(bp)}${written ? "" : " (the last rate written, repeated)"}${hint("it", "up or down")}`}</title>
              <rect transform={translate(-12, -12)} width={24} height={24} fill="transparent" />
              {series === "growth" ? (
                <circle r={5.5} fill={written ? theme.accent : theme.surface} stroke={theme.accent} strokeWidth={2} />
              ) : (
                <rect transform={translate(-5, -5)} width={10} height={10} fill={written ? theme.ink : theme.surface} stroke={theme.ink} strokeWidth={1.5} />
              )}
              <text transform={translate(0, series === "growth" ? -10 : 19)} textAnchor="middle" fontSize={11} fill={color} style={TABULAR}>
                {labelsFit ? formatPercent(bp) : ""}
              </text>
            </g>,
          );
        });
      }
    }

    // Free cash flow, each bar shrinking to its present value.
    {
      const f = g.fcf;
      const slot = (f.right - f.left) / n;
      const barW = Math.min(46, slot * 0.62);
      const xAt = (i: number) => f.left + (i + 0.5) * slot;
      const perCent = (f.bottom - f.top) / (frame.fcf.hi - frame.fcf.lo);
      const yAt = (c: number) => f.bottom - (clamp(c, frame.fcf.lo, frame.fcf.hi) - frame.fcf.lo) * perCent;
      const base = yAt(0);
      const ticks = [frame.fcf.lo, ...(frame.fcf.lo < 0 ? [0] : []), frame.fcf.hi / 2, frame.fcf.hi];
      parts.push(
        <g id="dcf-fcf-head">
          {heading(g.left, f.y, "Free cash flow and its present value", theme)}
          <text transform={translate(g.left, f.y + 33)} fontSize={11.5} fill={theme.muted}>
            {narrow ? "Light bars: free cash flow. Dark: present value." : `Each bar shrinks to its present value at ${formatPercent(inputs.wacc)}${v.midYear ? ", mid-year" : ""}.${o.interactive ? " Click a bar for its build-up." : ""}`}
          </text>
        </g>,
      );
      parts.push(
        <g id="dcf-fcf-grid">
          {ticks.map((t) => (
            <g transform={translate(0, yAt(t))}>
              <line x1={f.left} x2={f.right} y1={0} y2={0} stroke={t === 0 ? theme.ink : theme.border} strokeWidth={t === 0 ? 1 : 0.75} />
              <text transform={translate(f.left - 8, 4)} textAnchor="end" fontSize={10.5} fill={theme.muted} style={TABULAR}>
                {formatCents(t)}
              </text>
            </g>
          ))}
        </g>,
      );
      v.years.forEach((y, i) => {
        const id = `dcf-bar-${i}`;
        const open = state.expanded === i;
        const fTop = Math.min(base, yAt(y.fcf));
        const pTop = Math.min(base, yAt(y.pv));
        const factor = formatDecimal(y.factor, 4);
        parts.push(
          <g
            id={id}
            transform={translate(xAt(i), 0)}
            data-entrypad-year={String(i)}
            {...(o.interactive && { tabIndex: 0, role: "button" })}
            {...(open && o.interactive && { "aria-expanded": "true" })}
          >
            <title>{`${y.year}: free cash flow ${money(y.fcf)}, times the discount factor ${factor}, is a present value of ${money(y.pv)}.${o.interactive ? (open ? " Press Enter to close its build-up." : " Press Enter to see its build-up.") : ""}`}</title>
            {/* Below the heading, down to the figures under the bar. */}
            <rect transform={translate(-slot / 2 + 2, f.top - 14)} width={slot - 4} height={f.bottom - f.top + 64} fill={open ? theme.accentSoft : "transparent"} rx={4} />
            <rect transform={translate(-barW / 2, fTop)} width={barW} height={Math.abs(yAt(y.fcf) - base)} fill={mix(theme.surface, theme.accent, 0.18)} stroke={theme.accent} strokeWidth={1} />
            <rect transform={translate(-barW / 2 + 4, pTop)} width={Math.max(0, barW - 8)} height={Math.abs(yAt(y.pv) - base)} fill={theme.accent} />
            <text transform={translate(0, fTop - 6)} textAnchor="middle" fontSize={10.5} fill={theme.ink} style={TABULAR}>
              {slot >= 74 ? money(y.fcf) : ""}
            </text>
            <text transform={translate(0, f.bottom + 15)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
              {n > 12 && i % Math.ceil(n / 10) ? "" : String(y.year)}
            </text>
            <text transform={translate(0, f.bottom + 29)} textAnchor="middle" fontSize={10.5} fill={theme.muted} style={TABULAR}>
              {slot >= 40 ? `× ${factor}` : ""}
            </text>
            <text transform={translate(0, f.bottom + 43)} textAnchor="middle" fontSize={10.5} fill={theme.accent} style={TABULAR}>
              {!narrow && slot >= 74 ? money(y.pv) : ""}
            </text>
          </g>,
        );
      });

      // The terminal value: its value at the end of the last year, and what it's worth today.
      const t = g.tv;
      const tvValue = v.terminal.value;
      const tvPv = v.terminal.pv;
      const tvPer = (t.bottom - t.top) / frame.tv;
      const tvY = (c: number) => t.bottom - clamp(c, 0, frame.tv) * tvPer;
      const over = (c: number | undefined) => c !== undefined && c > frame.tv;
      const tvBarW = Math.min(52, t.w / 4);
      const tvX = [t.x + t.w * 0.3, t.x + t.w * 0.72];
      const methodText =
        state.method === "perpetuity"
          ? `Perpetuity growing at ${formatPercent(v.terminal.growth ?? 0)}`
          : `${formatMultiple(v.terminal.multiple ?? 0)} the ${inputs.lastYear} EBITDA`;
      parts.push(
        <g id="dcf-tv-head">
          {heading(t.x, t.y, "Terminal value", theme)}
          <text transform={translate(t.x, t.y + 33)} fontSize={11.5} fill={theme.muted}>
            {methodText}
          </text>
        </g>,
      );
      flag("tv-share", ["terminal-value-share"], t.x, t.y + 20, 96);
      const tvTitle =
        tvValue === undefined
          ? "No terminal value: terminal growth must be below the WACC"
          : state.method === "perpetuity"
            ? `Terminal value ${money(tvValue)}: the ${inputs.lastYear} free cash flow grown once more, ${money(v.terminal.nextFcf ?? 0)}, divided by the WACC less terminal growth (${formatPercent(inputs.wacc)} - ${formatPercent(v.terminal.growth ?? 0)}). Present value ${money(tvPv ?? 0)}, at the discount factor ${formatDecimal(v.terminal.factor, 4)}.`
            : `Terminal value ${money(tvValue)}: ${formatMultiple(v.terminal.multiple ?? 0)} the ${inputs.lastYear} EBITDA of ${money(v.terminal.ebitda ?? 0)}. Present value ${money(tvPv ?? 0)}, at the discount factor ${formatDecimal(v.terminal.factor, 4)}.`;
      parts.push(
        <g id="dcf-tv">
          <title>{tvTitle}</title>
          <line x1={t.x} x2={t.x + t.w} y1={t.bottom} y2={t.bottom} stroke={theme.ink} strokeWidth={1} />
          <text transform={translate(t.x + t.w / 2, t.top + (t.bottom - t.top) / 2)} textAnchor="middle" fontSize={11.5} fill={theme.error}>
            {tvValue === undefined ? "No value" : ""}
          </text>
        </g>,
      );
      const tvBars: [string, number | undefined, string, string][] = [
        ["dcf-tv-value", tvValue, `In ${inputs.lastYear}`, ""],
        ["dcf-tv-pv", tvPv, "Today", `× ${formatDecimal(v.terminal.factor, 4)}`],
      ];
      tvBars.forEach(([id, c, label, sub], k) => {
        const value = c ?? 0;
        const top = tvY(value);
        parts.push(
          <g id={id} transform={translate(tvX[k]!, 0)}>
            <rect
              transform={translate(-tvBarW / 2, top)}
              width={tvBarW}
              height={t.bottom - top}
              fill={k === 0 ? mix(theme.surface, theme.accent, 0.18) : theme.accent}
              stroke={theme.accent}
              strokeWidth={1}
            />
            {/* A break across the top of a bar too tall for the scale. */}
            <path
              transform={translate(-tvBarW / 2 - 3, t.top + 8)}
              d={`M0 4L${(tvBarW + 6) / 2} 0L${tvBarW + 6} 4`}
              stroke={theme.surface}
              strokeWidth={3}
              fill="none"
              opacity={over(c) ? 1 : 0}
            />
            <text transform={translate(0, top - 6)} textAnchor="middle" fontSize={10.5} fill={theme.ink} style={TABULAR}>
              {c === undefined ? "" : money(value)}
            </text>
            <text transform={translate(0, t.bottom + 15)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
              {label}
            </text>
            <text transform={translate(0, t.bottom + 29)} textAnchor="middle" fontSize={10.5} fill={theme.muted} style={TABULAR}>
              {sub}
            </text>
          </g>,
        );
      });
    }

    // The build-up of the open year, as a small cash flow statement.
    if (g.statement && state.expanded !== null) {
      const year = v.years[state.expanded];
      if (year) {
        const s = g.statement;
        const amountRight = linked ? g.right - (narrow ? 92 : 150) : g.right - 8;
        const baseRight = g.right - 8;
        const bk = o.base?.book;
        type Line = { id: string; label: string; amount?: number; text?: string; base?: number; link?: LinkKey; strong?: boolean; rule?: boolean };
        const lines: Line[] = [
          { id: "revenue", label: "Revenue", amount: year.revenue, ...(bk && { base: bk.revenue }) },
          { id: "ebit", label: narrow ? "Operating income" : "Operating income (EBIT)", amount: year.ebit, ...(bk && { base: bk.operatingIncome }) },
          { id: "tax", label: `Taxes at ${formatPercent(inputs.tax)}`, amount: -year.tax },
          { id: "nopat", label: narrow ? "NOPAT" : "Net operating profit after tax", amount: year.nopat, strong: true, rule: true },
          { id: "da", label: narrow ? "Depreciation, amortization" : "Depreciation and amortization", amount: year.da, ...(bk && { base: bk.da, link: "da" as const }) },
          { id: "capex", label: "Capital spending", amount: -year.capex, ...(bk && { base: -bk.capex, link: "capex" as const }) },
          { id: "nwc", label: narrow ? "Change in working cap." : "Increase in working capital", amount: -year.deltaNwc, ...(bk && { base: -bk.deltaNwc, link: "nwc" as const }) },
          { id: "fcf", label: "Free cash flow", amount: year.fcf, strong: true, rule: true },
          { id: "factor", label: v.midYear ? "Discount factor, mid-year" : "Discount factor", text: formatDecimal(year.factor, 4) },
          { id: "pv", label: "Present value", amount: year.pv, strong: true },
        ];
        const top = s.y + 30 + (linked ? 18 : 0);
        parts.push(
          <g id="dcf-statement-head">
            <rect transform={translate(g.left - 8, s.y)} width={g.right - g.left + 16} height={30 + (linked ? 18 : 0) + STATEMENT_ROWS * ROW_H + 4} rx={6} fill={theme.canvas} />
            {heading(g.left, s.y + 2, `${year.year} free cash flow, built up`, theme)}
            <text transform={translate(amountRight, s.y + 40)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
              {linked ? (narrow ? "Projected" : `${year.year}, projected`) : ""}
            </text>
            <text transform={translate(baseRight, s.y + 40)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
              {linked ? (narrow ? `${o.base!.year} book` : `${o.base!.year}, from the book`) : ""}
            </text>
          </g>,
        );
        lines.forEach((l, k) => {
          const lit = l.link !== undefined && state.lit === l.link;
          const titleText = `${l.label}: ${l.text ?? money(l.amount ?? 0)}${l.base !== undefined ? `; ${o.base!.year} from the book, ${money(l.base)}` : ""}${l.link ? ", from its cash flow statement" : ""}`;
          parts.push(
            <g id={`dcf-st-${l.id}`} transform={translate(0, top + k * ROW_H)} {...(l.link && { "data-entrypad-dcf-link": l.link, ...(o.interactive && { tabIndex: 0 }) })}>
              <title>{titleText}</title>
              <rect transform={translate(g.left - 4, 0)} width={g.right - g.left + 8} height={ROW_H} rx={3} fill={lit ? theme.accentSoft : "transparent"} />
              {l.rule && <line x1={amountRight - 96} x2={amountRight} y1={0.5} y2={0.5} stroke={theme.ink} strokeWidth={0.75} />}
              <text transform={translate(g.left + 4, 14)} fontSize={12} fontWeight={l.strong ? 600 : 400} fill={theme.ink}>
                {l.label}
              </text>
              <text transform={translate(amountRight, 14)} textAnchor="end" fontSize={12} fontWeight={l.strong ? 600 : 400} fill={theme.ink} style={TABULAR}>
                {l.text ?? money(l.amount ?? 0)}
              </text>
              <text transform={translate(baseRight, 14)} textAnchor="end" fontSize={12} fill={theme.muted} style={TABULAR}>
                {linked && l.base !== undefined ? money(l.base) : ""}
              </text>
            </g>,
          );
        });
      }
    }

    // The value bridge.
    {
      const b = g.bridge;
      const ev = v.enterpriseValue;
      const equity = v.equityValue;
      const slot = (b.right - b.left) / 5;
      const barW = Math.min(64, slot * 0.6);
      const xAt = (i: number) => b.left + (i + 0.5) * slot;
      const per = (b.bottom - b.top) / (frame.bridge.hi - frame.bridge.lo);
      const yAt = (c: number) => b.bottom - (clamp(c, frame.bridge.lo, frame.bridge.hi) - frame.bridge.lo) * per;
      const netCash = v.netDebt < 0;
      const steps: { key: BridgeKey; label: [string, string]; from: number; to: number; total?: boolean; formula: string }[] = [
        {
          key: "pv",
          label: narrow ? ["PV of", "FCF"] : ["PV of", "cash flows"],
          from: 0,
          to: v.pvCashFlows,
          formula: `PV of cash flows = ${v.years.length <= 6 ? v.years.map((y) => money(y.pv)).join(" + ") : `the sum of ${v.years.length} years' present values`} = ${money(v.pvCashFlows)}`,
        },
        {
          key: "tv",
          label: narrow ? ["PV of", "TV"] : ["PV of", "terminal value"],
          from: v.pvCashFlows,
          to: v.pvCashFlows + (v.terminal.pv ?? 0),
          formula:
            v.terminal.value === undefined
              ? "No terminal value: terminal growth must be below the WACC"
              : `PV of terminal value = ${money(v.terminal.value)} × ${formatDecimal(v.terminal.factor, 4)} = ${money(v.terminal.pv ?? 0)}`,
        },
        {
          key: "ev",
          label: ["Enterprise", "value"],
          from: 0,
          to: ev ?? 0,
          total: true,
          formula: ev === undefined ? "No enterprise value without a terminal value" : `Enterprise value = ${money(v.pvCashFlows)} + ${money(v.terminal.pv ?? 0)} = ${money(ev)}`,
        },
        {
          key: "debt",
          label: netCash ? ["Net", "cash"] : ["Net", "debt"],
          from: ev ?? 0,
          to: (ev ?? 0) - v.netDebt,
          formula: netCash ? `Net cash of ${money(-v.netDebt)} adds to enterprise value` : `Net debt of ${money(v.netDebt)}: debt less cash, from the model`,
        },
        {
          key: "equity",
          label: ["Equity", "value"],
          from: 0,
          to: equity ?? 0,
          total: true,
          formula:
            equity === undefined
              ? "No equity value without a terminal value"
              : `Equity value = ${money(ev ?? 0)} ${netCash ? "+" : "-"} ${money(Math.abs(v.netDebt))} = ${money(equity)}${v.perShare !== undefined && inputs.shares ? `; per share, ${money(equity)} / ${inputs.shares.toLocaleString("en-US")} = ${money(v.perShare)}` : ""}`,
        },
      ];
      parts.push(<g id="dcf-bridge-head">{heading(g.left, b.y, "Value bridge", theme)}</g>);
      parts.push(
        <g id="dcf-bridge-grid">
          {[frame.bridge.lo, ...(frame.bridge.lo < 0 ? [0] : []), frame.bridge.hi / 2, frame.bridge.hi].map((t) => (
            <g transform={translate(0, yAt(t))}>
              <line x1={b.left} x2={b.right} y1={0} y2={0} stroke={t === 0 ? theme.ink : theme.border} strokeWidth={t === 0 ? 1 : 0.75} />
              <text transform={translate(b.left - 8, 4)} textAnchor="end" fontSize={10.5} fill={theme.muted} style={TABULAR}>
                {formatCents(t)}
              </text>
            </g>
          ))}
        </g>,
      );
      steps.forEach((s, i) => {
        const top = Math.min(yAt(s.from), yAt(s.to));
        const h = Math.abs(yAt(s.to) - yAt(s.from));
        const value = s.key === "debt" ? -v.netDebt : s.to - s.from;
        const missing = (s.key === "tv" && v.terminal.value === undefined) || ((s.key === "ev" || s.key === "equity") && ev === undefined);
        const lit = state.hover === s.key;
        parts.push(
          <g id={`dcf-bridge-${s.key}`} transform={translate(xAt(i), 0)} data-entrypad-bridge={s.key} {...(o.interactive && { tabIndex: 0 })}>
            <title>{s.formula}</title>
            <rect transform={translate(-slot / 2 + 2, b.top - 24)} width={slot - 4} height={b.bottom - b.top + 60} rx={4} fill={lit ? theme.accentSoft : "transparent"} />
            <rect transform={translate(-barW / 2, top)} width={barW} height={h} fill={s.total ? theme.accent : s.key === "debt" ? mix(theme.surface, theme.ink, 0.35) : mix(theme.surface, theme.accent, 0.45)} />
            {i < 4 && <line x1={barW / 2} x2={slot - barW / 2} y1={yAt(s.to)} y2={yAt(s.to)} stroke={theme.muted} strokeWidth={0.75} strokeDasharray="2 2" />}
            <text transform={translate(0, top - 6)} textAnchor="middle" fontSize={10.5} fill={theme.ink} style={TABULAR}>
              {missing ? "" : narrow ? formatCents(value) : money(value)}
            </text>
            <text transform={translate(0, b.bottom + 15)} textAnchor="middle" fontSize={11} fill={theme.ink}>
              {s.label[0]}
            </text>
            <text transform={translate(0, b.bottom + 29)} textAnchor="middle" fontSize={11} fill={theme.ink}>
              {s.label[1]}
            </text>
          </g>,
        );
      });
      const hovered = steps.find((s) => s.key === state.hover);
      const perShare =
        v.perShare !== undefined && inputs.shares
          ? `Value per share: ${money(v.perShare)} on ${inputs.shares.toLocaleString("en-US")} shares`
          : equity !== undefined
            ? `Equity value: ${money(equity)}`
            : "No value: terminal growth must be below the WACC";
      parts.push(
        <g id="dcf-bridge-foot">
          <text transform={translate(g.left, b.bottom + 54)} fontSize={13} fontWeight={600} fill={equity === undefined ? theme.error : theme.ink} style={TABULAR}>
            {perShare}
          </text>
          <text transform={translate(g.left, b.bottom + 72)} fontSize={11.5} fill={theme.muted} style={TABULAR}>
            {hovered ? hovered.formula : !o.interactive ? "" : narrow ? "Tap a bar to see how it's worked out." : "Point to a bar to see how it's worked out."}
          </text>
        </g>,
      );
    }

    // The sensitivity grid.
    {
      const gr = g.grid;
      const size = grid.waccs.length;
      const gx = g.left + gr.label;
      const values = grid.cells.flat().filter((c): c is number => c !== undefined);
      const lo = Math.min(...values);
      const hi = Math.max(...values);
      const what = grid.measure === "per-share" ? "Value per share" : "Equity value";
      const across = grid.axis === "growth" ? "terminal growth" : "exit multiple";
      const showCol = (c: number) => (grid.axis === "growth" ? formatPercent(c) : formatMultiple(c));
      parts.push(
        <g id="dcf-grid-head">
          {heading(g.left, gr.y, `Sensitivity: ${what.toLowerCase()}`, theme)}
          <text transform={translate(g.left, gr.y + 33)} fontSize={11.5} fill={theme.muted}>
            {`WACC down the side, ${across} across${o.editable ? ". Click a cell to use it." : ""}`}
          </text>
          {grid.columns.map((c, k) => (
            <text transform={translate(gx + (k + 0.5) * gr.cell, gr.top + 17)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.muted} style={TABULAR}>
              {showCol(c)}
            </text>
          ))}
          {grid.waccs.map((w, r) => (
            <text transform={translate(gx - 10, gr.top + (r + 1) * CELL_H + 17)} textAnchor="end" fontSize={11.5} fontWeight={600} fill={theme.muted} style={TABULAR}>
              {formatPercent(w)}
            </text>
          ))}
        </g>,
      );
      grid.cells.forEach((row, r) =>
        row.forEach((cell, c) => {
          const t = cell === undefined || hi === lo ? 0 : (cell - lo) / (hi - lo);
          const text = cell === undefined ? "n/a" : money(cell);
          const fontSize = Math.min(12, (gr.cell - 6) / (text.length * 0.56));
          const columnValue = grid.columns[c]!;
          parts.push(
            <g
              id={`dcf-cell-${r}-${c}`}
              transform={translate(gx + c * gr.cell, gr.top + (r + 1) * CELL_H)}
              data-entrypad-cell={`${r},${c}`}
              {...(o.editable && cell !== undefined && { tabIndex: 0, role: "button" })}
            >
              <title>
                {`WACC ${formatPercent(grid.waccs[r]!)}, ${across} ${showCol(columnValue)}: ${cell === undefined ? "no value" : `${what.toLowerCase()} ${money(cell)}`}${o.editable && cell !== undefined ? ". Press Enter to use these assumptions." : ""}`}
              </title>
              <rect width={gr.cell - 2} height={CELL_H - 2} fill={cell === undefined ? theme.canvas : mix(theme.surface, theme.accent, 0.06 + 0.4 * t)} rx={2} />
              <text transform={translate((gr.cell - 2) / 2, 17)} textAnchor="middle" fontSize={fontSize} fill={cell === undefined ? theme.muted : theme.ink} style={TABULAR}>
                {text}
              </text>
            </g>,
          );
        }),
      );
      // The current assumptions, between cells while a drag moves them off the grid's steps.
      const colNow = grid.axis === "growth" ? inputs.terminalGrowth : inputs.multiple;
      const colStep = grid.axis === "growth" ? ds.growthStep : ds.multipleStep;
      const rowAt = (inputs.wacc - grid.waccs[0]!) / ds.waccStep;
      const colAt = colNow === undefined ? -9 : (colNow - grid.columns[0]!) / colStep;
      const inside = rowAt >= -0.5 && rowAt <= size - 0.5 && colAt >= -0.5 && colAt <= size - 0.5;
      parts.push(
        <rect
          id="dcf-grid-current"
          dragologyZIndex={3}
          transform={translate(gx + clamp(colAt, -0.5, size - 0.5) * gr.cell - 1, gr.top + (clamp(rowAt, -0.5, size - 0.5) + 1) * CELL_H - 1)}
          width={gr.cell}
          height={CELL_H}
          rx={3}
          fill="none"
          stroke={theme.ink}
          strokeWidth={2}
          opacity={inside ? 1 : 0}
        >
          <title>The model's own assumptions</title>
        </rect>,
      );
    }

    // The heading, last of the static parts so findings on the base year sit on it.
    const caption = `Discounted cash flow, ${inputs.firstYear} to ${inputs.lastYear}`;
    const detail = linked
      ? `Base year ${o.base!.year} from the ${o.base!.book!.name ? `${o.base!.book!.name} ` : ""}book${v.midYear ? ", mid-year discounting" : ""}`
      : `Base year ${inputs.firstYear - 1} revenue ${money(inputs.revenue ?? 0)}${v.midYear ? ", mid-year discounting" : ""}`;
    flag("base-year", ["short-base-year", "base-year-gap"], width / 2 - 90, 75, 180);

    return (
      <g>
        <rect width={width} height={g.height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={g.height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="dcf-title">
          <rect width={width} height={TITLE_H - 6} fill="none" />
          {o.frames ? (
            <TitleBlock name={o.model.name ?? "DCF"} caption={caption} detail={detail} width={width} theme={theme} />
          ) : (
            titleBlock({ name: o.model.name ?? "DCF", caption, detail, width, theme })
          )}
        </g>
        {parts}
        <g id="dcf-diagnostics" data-entrypad-layer="diagnostics" dragologyZIndex={5}>
          {squiggles}
        </g>
      </g>
    );
  };
}

// ---------------------------------------------------------------------------
// The component.

const DEFAULTS = defaultSettings();
const isActivation = (e: KeyboardEvent) => e.key === "Enter" || e.key === " ";
/** A model's assumptions without where they're written, to tell whether a drag changed anything. */
const meaning = ({ sources: _s, ...rest }: DcfInputs) => JSON.stringify(rest);

/**
 * A discounted cash flow model, drawn left to right as the valuation runs:
 * the assumptions, revenue growth and operating margin by year, free cash
 * flow with each bar shrinking to its present value, the terminal value,
 * the value bridge to equity value and value per share, and a sensitivity
 * grid. Drag an assumption or a year's growth or margin point (or focus it
 * and use the arrow keys) and everything follows; the change goes to the
 * model's text through `onModelChange`. A free cash flow bar opens into a
 * small cash flow statement; for a model linked to its book, the base year's
 * lines light up the matching rows of the book's `CashFlow` inside the same
 * `HighlightProvider`. Every figure comes from the pack's exact arithmetic,
 * rounded to the cent once.
 */
export function Dcf(props: DcfProps): ReactElement {
  const { model, book, onModelChange, showDiagnostics = false, maxWidth = 1200, controls = true, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, onDragStatus, onRenderState } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const inputs = model.data;
  const editable = onModelChange !== undefined && !props.staticRender;
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const wrapper = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);

  const base = useMemo(
    () => (inputs.baseYearBook !== undefined && book ? bookBase(book, inputs.firstYear - 1, settings) : undefined),
    [book, inputs.baseYearBook, inputs.firstYear, settings],
  );
  const links = useMemo(() => (base && book ? linkRows(book, settings) : undefined), [base, book, settings]);
  const investing = useMemo(() => new Set((links?.capex ?? []).map((id) => id.replace(/^cf-item-/, ""))), [links]);
  const figures = useMemo(() => makeFigures(model, book, settings, base, showDiagnostics), [model, book, settings, base, showDiagnostics]);

  // The model's own method: the one it gives, or `dcf.terminalMethod` when it gives both.
  const ownMethod = useMemo(() => valueProjection(project(inputs, book, settings, base), settings).terminal.method, [inputs, book, settings, base]);
  const [chosenMethod, setMethod] = useState<TerminalMethod | undefined>(props.method);
  useEffect(() => setMethod(props.method), [props.method]);
  const available = (m: TerminalMethod) => (m === "perpetuity" ? inputs.terminalGrowth !== undefined : inputs.multiple !== undefined);
  const method = chosenMethod && available(chosenMethod) ? chosenMethod : ownMethod;

  const n = inputs.lastYear - inputs.firstYear + 1;
  const startExpanded = props.expanded !== undefined && props.expanded >= inputs.firstYear && props.expanded <= inputs.lastYear ? props.expanded - inputs.firstYear : null;
  const [expanded, setExpanded] = useState<number | null>(startExpanded);
  useEffect(() => setExpanded(startExpanded), [startExpanded]);
  const shownExpanded = expanded !== null && expanded < n ? expanded : null;
  const [hover, setHover] = useState<BridgeKey | null>(null);

  // The highlight shared with the book's visuals: a base-year line lights its cash flow rows, and an investing entry lights capital spending.
  const lit = useMemo((): LinkKey | null => {
    const h = store.value;
    if (!h || !links) return null;
    if (h.rows) {
      const joined = h.rows.join();
      return (Object.keys(links) as LinkKey[]).find((k) => links[k].join() === joined) ?? null;
    }
    return h.entry !== undefined && investing.has(h.entry) ? "capex" : null;
  }, [store.value, links, investing]);

  const frame = useMemo(() => frameFor(inputs, figures(inputs, method, { wacc: inputs.wacc }).valuation), [inputs, figures, method]);
  const state = useMemo<DState>(() => ({ inputs, method, expanded: shownExpanded, lit, hover, frame }), [inputs, method, shownExpanded, lit, hover, frame]);
  const draggable = useMemo(
    () =>
      makeDraggable({
        model,
        book,
        base,
        links,
        settings,
        figures,
        maxWidth,
        theme,
        frames: staticPartsAsComponents,
        editable,
        interactive: !props.staticRender,
        showDiagnostics,
        onRender: onRenderState,
      }),
    [model, book, base, links, settings, figures, maxWidth, theme, staticPartsAsComponents, editable, props.staticRender, showDiagnostics, onRenderState],
  );
  const g = geometry(maxWidth, n, shownExpanded !== null, base?.book !== undefined, dcfSettings(settings).gridSize);

  // Puts the focus back where a key press left it, once the change has drawn.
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

  const change = (next: DcfInputs, focus?: string) => {
    if (meaning(next) === meaning(inputs)) return;
    if (focus) focusNext.current = focus;
    onModelChange?.(next);
  };
  const toggleYear = (i: number) => {
    focusNext.current = `[data-entrypad-year="${i}"]`;
    setExpanded((e) => (e === i ? null : i));
  };
  const applyCell = (at: string) => {
    const [r, c] = at.split(",").map(Number) as [number, number];
    const grid = figures(inputs, method, frame.centre).grid;
    if (grid.cells[r]?.[c] === undefined) return;
    const column = grid.columns[c]!;
    change({ ...inputs, wacc: grid.waccs[r]!, ...(grid.axis === "growth" ? { terminalGrowth: column } : { multiple: column }) });
  };
  const pointAt = (target: EventTarget | null) => {
    const link = closestWith(target, "entrypad-dcf-link")?.getAttribute("data-entrypad-dcf-link") as LinkKey | null | undefined;
    if (link && links) store.set({ rows: links[link] });
    const bar = closestWith(target, "entrypad-bridge")?.getAttribute("data-entrypad-bridge") as BridgeKey | null | undefined;
    setHover(bar ?? null);
  };

  const handlers = {
    onPointerOver: (e: { target: EventTarget | null }) => pointAt(e.target),
    onPointerLeave: () => {
      store.set(null);
      setHover(null);
    },
    onFocus: (e: { target: EventTarget | null }) => pointAt(e.target),
    onBlur: () => {
      store.set(null);
      setHover(null);
    },
    onClick: (e: { target: EventTarget | null }) => {
      const year = closestWith(e.target, "entrypad-year")?.getAttribute("data-entrypad-year");
      if (year != null) return toggleYear(Number(year));
      const cell = closestWith(e.target, "entrypad-cell")?.getAttribute("data-entrypad-cell");
      if (cell != null && editable) applyCell(cell);
    },
    onKeyDown: (e: KeyboardEvent) => {
      const year = closestWith(e.target, "entrypad-year")?.getAttribute("data-entrypad-year");
      if (year != null && isActivation(e)) {
        e.preventDefault();
        return toggleYear(Number(year));
      }
      if (!editable) return;
      const cell = closestWith(e.target, "entrypad-cell")?.getAttribute("data-entrypad-cell");
      if (cell != null && isActivation(e)) {
        e.preventDefault();
        return applyCell(cell);
      }
      const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle") as HandleKey | null | undefined;
      if (!handle) return;
      const point = handle.includes(".");
      if (point && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        // Left and right move along the line, to the year before or after.
        e.preventDefault();
        const [series, at] = handle.split(".") as [string, string];
        const to = Number(at) + (e.key === "ArrowRight" ? 1 : -1);
        if (to >= 0 && to < n) wrapper.current?.querySelector<SVGElement>(`[data-entrypad-handle="${series}.${to}"]`)?.focus();
        return;
      }
      const up = e.key === "ArrowUp" || (!point && e.key === "ArrowRight");
      const down = e.key === "ArrowDown" || (!point && e.key === "ArrowLeft");
      if (!up && !down) return;
      e.preventDefault();
      e.stopPropagation();
      change(nudgeModel(inputs, handle, (up ? 1 : -1) * (e.shiftKey ? 10 : 1)), `[data-entrypad-handle="${handle}"]`);
    },
  };

  const label = `Discounted cash flow, ${model.name ?? "model"}`;
  if (props.staticRender) return staticSvg(draggable, state, g.width, g.height, theme, label);

  const button = (pressed: boolean, disabled: boolean): CSSProperties => ({
    font: `13px/1.3 ${theme.font}`,
    padding: "4px 11px",
    border: `1px solid ${pressed ? theme.accent : theme.border}`,
    background: pressed ? theme.accentSoft : theme.surface,
    color: disabled ? theme.muted : theme.ink,
    borderRadius: 6,
    cursor: disabled ? "default" : "pointer",
  });

  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%" }}>
          {controls && (
            <div role="group" aria-label="Terminal value method" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 8px", margin: "0 0 8px", font: `13px/1.3 ${theme.font}`, color: theme.ink }}>
              <span>Terminal value</span>
              {(["perpetuity", "multiple"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  data-entrypad-method={m}
                  aria-pressed={method === m}
                  disabled={!available(m)}
                  title={available(m) ? undefined : m === "multiple" ? "Add a terminal multiple line to the model to use an exit multiple" : "Add a terminal growth line to the model to use a growing perpetuity"}
                  style={button(method === m, !available(m))}
                  onClick={() => setMethod(m)}
                >
                  {m === "perpetuity" ? "Growing perpetuity" : "Exit multiple"}
                </button>
              ))}
            </div>
          )}
          <DraggableRenderer<DState>
            key={epoch}
            draggable={draggable}
            state={state}
            width={g.width}
            height={g.height}
            onDropState={(s) => {
              if (meaning(s.inputs) !== meaning(inputs)) onModelChange?.(s.inputs);
            }}
            onDragStatus={(s) => report(s.type)}
          />
        </div>
      )}
    </VisualShell>
  );
}
