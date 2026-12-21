import { cashFlow, defaultSettings, formatCents, runRules } from "@entrypad/core";
import type { Book, Diagnostic, EntrypadSettings, Model } from "@entrypad/core";
import { useHighlight } from "@entrypad/react";
import type { InteractionProps, StaticProps, Theme } from "@entrypad/react";
import {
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
  staticSvg,
  STEPS,
  translate,
  useDragReporter,
  useLatest,
  useRedrawKey,
  VisualShell,
} from "@entrypad/react/pack-kit";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "@entrypad/react/pack-kit";
import { Children, cloneElement, isValidElement, memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactElement, ReactNode } from "react";
import { dcfRules } from "../dcf/checks.js";
import { bookBase, dcfGrid, project, valueProjection } from "../dcf/dcf.js";
import type { DcfBase, DcfGrid, DcfValuation, DcfYear, Projection, TerminalMethod } from "../dcf/dcf.js";
import { withYearRate } from "../dcf/edit.js";
import { formatMultiple, yearValue } from "../dcf/read.js";
import type { DcfInputs } from "../dcf/read.js";
import { dcfSettings, multipleDragStep } from "../dcf/settings.js";
import { cents, mul, RATE_SCALE, roundHalfUp, toRate } from "@entrypad/core/exact";
import type { Fraction, Rate } from "@entrypad/core/exact";
import { formatPercent } from "@entrypad/core/exact";

export interface DcfProps extends InteractionProps, StaticProps {
  /** The `model` block, as `parse` read it (with the finance pack registered). */
  model: Model<DcfInputs>;
  /** The book in the same file, which a model with `base-year from book` takes its base year from. */
  book?: Book;
  /** Called with the model's new assumptions when a drag, a key press or a grid cell changes them. Without it the visual is read-only. Write them back with `modelChanges`. */
  onChange?: (inputs: DcfInputs) => void;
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

/**
 * One step of a rate handle (a press of an arrow key, Shift moves ten) is
 * `dcf.dragStep`, 0.1% by default; the exit multiple moves by the same
 * share in times (0.1x, see `multipleDragStep`).
 */
const DEFAULT_STEP = toRate(1_000);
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

/** A chip's value in the inputs: a `Rate` (millionths), or hundredths of a times for the multiple. */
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
  return { ...inputs, [field]: key === "multiple" ? value : toRate(value) };
}

/** What a chip's value can be: the reader's own limits, and a ceiling so a slip of the pointer can't run away. Rates in millionths, the multiple in hundredths. */
function chipLimits(key: ChipKey): [number, number] {
  switch (key) {
    case "terminal-growth":
      return [-500_000, 500_000];
    case "multiple":
      return [1, 10_000];
    case "wacc":
      return [0, 500_000];
    // Below zero for a business that collects from its customers before it pays its suppliers.
    case "working-capital":
      return [-RATE_SCALE, RATE_SCALE];
    default:
      return [0, RATE_SCALE];
  }
}

/** A chip's step: the drag step, which for the exit multiple is the same share in times. */
const chipStep = (key: ChipKey, step: Rate) => (key === "multiple" ? multipleDragStep(step) : step);
/** A chip's value as its slider reports it: a percentage, or the multiple in times. */
const chipNow = (key: HandleKey, value: number) => (key === "multiple" ? value / 100 : value / 10_000);

const showChip = (key: ChipKey, value: number) => (key === "multiple" ? formatMultiple(value) : formatPercent(toRate(value)));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Moves from `now` to `to` within the limits, never pulling a value written beyond them back to the limit in one go. */
const within = (now: number, to: number, lo: number, hi: number) => clamp(to, Math.min(lo, now), Math.max(hi, now));

/**
 * The inputs with one handle moved by a number of steps (the arrow keys),
 * within its limits. `step` is `dcf.dragStep`; the exit multiple moves by
 * the same share in times.
 */
export function nudgeModel(inputs: DcfInputs, handle: HandleKey, steps: number, step: Rate = DEFAULT_STEP): DcfInputs {
  if (handle.includes(".")) {
    const [series, at] = handle.split(".") as ["growth" | "margin", string];
    const year = Number(at);
    const now = yearValue(inputs[series], year);
    // Growth stays above -100%; a margin can be a loss as large as revenue.
    const lo = series === "growth" ? -990_000 : -RATE_SCALE;
    return withYearRate(inputs, series, year, toRate(within(now, now + steps * step, lo, RATE_SCALE)));
  }
  const key = handle as ChipKey;
  const now = chipValue(inputs, key);
  if (now === undefined) return inputs;
  const [lo, hi] = chipLimits(key);
  return withChip(inputs, key, within(now, now + steps * chipStep(key, step), lo, hi));
}

// ---------------------------------------------------------------------------
// Layout.

const MAX_W = 760;
const CHIP_H = 46;
const ROW_H = 19;
const CELL_H = 26;

/** The scales of the charts, fixed for the length of a drag so a handle stays under the pointer. */
interface Frame {
  /** The rates chart, in millionths. */
  rates: { lo: number; hi: number };
  /** The free cash flow bars, in cents. */
  fcf: { lo: number; hi: number };
  /** The terminal value bars, in cents. */
  tv: { lo: number; hi: number };
  /** The value bridge, in cents. */
  bridge: { lo: number; hi: number };
  /** The assumptions the sensitivity grid is centered on: the model's own, not a drag's. */
  centre: { wacc: Rate; growth?: Rate; multiple?: number };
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
  /**
   * The assumptions a drag started from, set on the states a drag makes.
   * While the drag lasts, the charts keep the scales of these assumptions,
   * so a handle stays under the pointer, and the sensitivity grid stays
   * centred on them; at rest, everything follows `inputs`.
   */
  from?: DcfInputs;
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
  statement?: { y: number; rows: number };
  bridge: { y: number; top: number; bottom: number; left: number; right: number };
  grid: { y: number; top: number; label: number; cell: number };
  height: number;
}

const TITLE_H = 84;

/**
 * Rows in an open year's statement: ten, and room for an eleventh beside a
 * linked book, where the projected year and the base year can each need
 * their own working capital line (one an increase, the other a decrease).
 */
const statementRows = (expanded: boolean, linked: boolean) => (!expanded ? 0 : linked ? 11 : 10);

const geometries = new Map<string, Geometry>();

/** The layout, kept by its inputs so a drag draws every frame against the same object. */
function geometry(maxWidth: number, years: number, rows: number, linked: boolean, gridSize: number): Geometry {
  const key = `${maxWidth}|${years}|${rows}|${linked}|${gridSize}`;
  let g = geometries.get(key);
  if (!g) {
    if (geometries.size > 50) geometries.clear();
    geometries.set(key, (g = layout(maxWidth, years, rows, linked, gridSize)));
  }
  return g;
}

function layout(maxWidth: number, _years: number, rows: number, linked: boolean, gridSize: number): Geometry {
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
  if (rows) {
    statement = { y, rows };
    y += 30 + (linked ? 18 : 0) + rows * ROW_H + 12;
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

/**
 * A chart's scale for figures from `min` to `max`, with room beyond them for
 * the labels: `headroom` more above and below, and below a negative figure at
 * least an eighth of the chart's height, so the label under its bar stays
 * clear of the names along the bottom however small the bar is.
 */
function scale(min: number, max: number, headroom: number): { lo: number; hi: number } {
  const s = span(Math.min(0, min) * headroom, Math.max(0, max) * headroom);
  if (min >= 0) return s;
  // Below the lowest bar: (-lo - -min) / (hi - lo) >= 1/8.
  const share = 1 / 8;
  const need = (-min + share * s.hi) / (1 - share);
  return -s.lo >= need ? s : { lo: -niceCeil(need), hi: s.hi };
}

const interned = new Map<string, unknown>();

/** The same object for the same value, so a part drawn from a scale that didn't change isn't drawn again. */
function intern<T>(value: T): T {
  const key = JSON.stringify(value);
  let kept = interned.get(key) as T | undefined;
  if (kept === undefined) {
    if (interned.size > 200) interned.clear();
    interned.set(key, (kept = value));
  }
  return kept;
}

/** The chart scales for a valuation, with room above the figures so handles can be dragged up. */
function frameFor(inputs: DcfInputs, v: DcfValuation): Frame {
  const n = inputs.lastYear - inputs.firstYear + 1;
  const rates = Array.from({ length: n }, (_, i) => [yearValue(inputs.growth, i), yearValue(inputs.margin, i)]).flat();
  // To the nearest 5% below and above, with room to drag, and at least 10% tall.
  const lo = Math.min(0, Math.floor((Math.min(...rates) - 25_000) / 50_000) * 50_000);
  const hi = Math.max(lo + 100_000, Math.ceil((Math.max(...rates) + 50_000) / 50_000) * 50_000);
  const flows = v.years.flatMap((y) => [y.fcf, y.pv]);
  const fcf = scale(Math.min(...flows), Math.max(...flows), 1.25);
  const bridgeValues = [v.pvCashFlows, v.enterpriseValue ?? 0, v.equityValue ?? 0];
  const bridge = scale(Math.min(...bridgeValues), Math.max(...bridgeValues), 1.15);
  // The terminal value and its present value share a sign, and the value is the larger.
  const tv = scale(v.terminal.value ?? 0, v.terminal.value ?? 0, 1.2);
  return {
    rates: intern({ lo, hi }),
    fcf: intern(fcf),
    tv: intern(tv),
    bridge: intern(bridge),
    centre: {
      wacc: inputs.wacc,
      ...(inputs.terminalGrowth !== undefined && { growth: inputs.terminalGrowth }),
      ...(inputs.multiple !== undefined && { multiple: inputs.multiple }),
    },
  };
}

// ---------------------------------------------------------------------------
// Figures.

const money = (amount: number) => formatCents(amount, 2);

/**
 * A discount written the way it is worked out: divided by one plus the
 * WACC to the power of the years, "÷ 1.09⁵". Every shown present value is
 * the exact amount divided by exactly this, rounded once, so it reads true;
 * a discount factor rounded to a few places (0.6499) multiplied back would
 * miss by dollars.
 */
interface Power {
  /** One plus the rate, written exactly: 9% is 1.09, 11.25% is 1.1125. */
  base: string;
  /** The years: the year's number, less a half for mid-year discounting. */
  exp: string;
}

function power(r: Rate, years: number, midYear: boolean): Power {
  const digits = String(RATE_SCALE + r).padStart(7, "0");
  const frac = digits.slice(-6).replace(/0+$/, "");
  return { base: `${digits.slice(0, -6)}${frac ? `.${frac}` : ""}`, exp: midYear ? `${years - 1}.5` : String(years) };
}

/** Text with exponents in it, as the segments of a <text>: an exponent is raised and smaller, and the text after it comes back down. */
type Seg = string | { sup: string };

function segments(list: readonly Seg[], fontSize: number): ReactNode[] {
  const out: ReactNode[] = [];
  let raised = false;
  for (const seg of list) {
    if (typeof seg === "string") {
      out.push(raised ? <tspan dy={fontSize * 0.38}>{seg}</tspan> : seg);
      raised = false;
    } else {
      out.push(
        <tspan dy={-fontSize * 0.38} fontSize={fontSize * 0.72}>
          {seg.sup}
        </tspan>,
      );
      raised = true;
    }
  }
  return out;
}

/** The same text in words, for a <title> and screen readers. */
const inWords = (list: readonly Seg[]) => list.map((seg) => (typeof seg === "string" ? seg : ` to the power ${seg.sup}`)).join("");

/**
 * A note for a present value that isn't the shown amount divided as shown,
 * rounded: each figure is rounded once from its exact value, and the
 * present values are footed to the bridge, so the two can be a cent apart.
 */
function centNote(shownAmount: number, factor: Fraction, shownPv: number): string {
  return roundHalfUp(mul(cents(shownAmount), factor)) === shownPv ? "" : " (a cent apart from the division, as each figure is rounded on its own)";
}

/** The model's figures for one state, worked out by the pack's exact functions and kept while they are asked for again. */
interface Figures {
  projection: Projection;
  valuation: DcfValuation;
  /** Worked out when first read: a drag that changes the projection leaves it for the drop. */
  readonly grid: DcfGrid;
  findings: readonly Diagnostic[];
}

/** Everything that changes the projection: every assumption but the WACC and the terminal ones. */
const projectionKey = ({ sources: _s, wacc: _w, terminalGrowth: _g, multiple: _m, ...rest }: DcfInputs) => JSON.stringify(rest);

function makeFigures(modelOf: () => Model<DcfInputs>, book: Book | undefined, settings: EntrypadSettings, linkedBase: DcfBase | undefined, findingsOn: boolean) {
  const LIMIT = 400;
  const projections = new Map<string, Projection>();
  const valuations = new Map<string, DcfValuation>();
  const grids = new Map<string, DcfGrid>();
  const all = new Map<string, Figures>();
  const keep = <T,>(map: Map<string, T>, key: string, make: () => T): T => {
    let value = map.get(key);
    if (value === undefined) {
      if (map.size > LIMIT) map.clear();
      map.set(key, (value = make()));
    }
    return value;
  };
  // Each figure is kept under only what it depends on, so a drag of the WACC
  // reuses one projection and one grid (the grid is centred on the model's
  // own assumptions, not the drag's), and the parts drawn from them aren't
  // drawn again.
  const figures = (inputs: DcfInputs, method: TerminalMethod, centre: Frame["centre"]): Figures => {
    const pkey = projectionKey(inputs);
    const vkey = `${pkey}|${inputs.wacc}|${inputs.terminalGrowth}|${inputs.multiple}|${method}`;
    const gkey = `${pkey}|${method}|${centre.wacc}|${centre.growth}|${centre.multiple}`;
    return keep(all, `${vkey}|${gkey}`, () => {
      const projection = keep(projections, pkey, () => project(inputs, book, settings, linkedBase));
      const valuation = keep(valuations, vkey, () =>
        valueProjection(projection, settings, {
          method,
          wacc: inputs.wacc,
          ...(inputs.terminalGrowth !== undefined && { terminalGrowth: inputs.terminalGrowth }),
          ...(inputs.multiple !== undefined && { multiple: inputs.multiple }),
        }),
      );
      const findings: readonly Diagnostic[] = findingsOn ? runRules({ model: { ...modelOf(), data: inputs }, book: book ?? EMPTY_BOOK, models: [] }, dcfRules, settings) : [];
      return {
        projection,
        valuation,
        findings,
        get grid() {
          return keep(grids, gkey, () =>
            dcfGrid(projection, settings, {
              method,
              wacc: centre.wacc,
              ...(centre.growth !== undefined && { terminalGrowth: centre.growth }),
              ...(centre.multiple !== undefined && { multiple: centre.multiple }),
            }),
          );
        },
      };
    });
  };
  /**
   * Whether every figure of these assumptions can be shown: a figure beyond
   * the largest whole number of cents can't (terminal growth a hair below the
   * WACC, say, or a large business growing fast for many years), and the
   * valuation reports it in `tooLarge`. Drags, keys and grid cells never go there.
   */
  const showable = (inputs: DcfInputs, method: TerminalMethod): boolean => !figures(inputs, method, { wacc: inputs.wacc }).valuation.tooLarge;
  return Object.assign(figures, { showable });
}

const EMPTY_BOOK: Book = { chart: [], entries: [], settings: { decimals: 2 } } as unknown as Book;

/** The cash flow statement rows each base-year line stands for, by element id, for the linked highlight. */
function linkRows(book: Book, settings: EntrypadSettings): Record<LinkKey, string[]> {
  const cf = cashFlow(book, "indirect", undefined, settings);
  const op = cf.operating;
  return {
    // A row's id is made from the line's key, its colon as two hyphens, or its account's id (see CashFlow).
    da: op.adjustments.filter((l) => l.depreciation).map((l) => `cf-adj-${(l.key ?? l.account.id).replace(/:/g, "--")}`),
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

/** The heading, which only changes when the model's name or years do: a memoised static part, so Dragology doesn't walk it on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return titleBlock(props);
});

function titleBlock({ name, caption, detail, width, theme }: TitleProps): Svgx {
  return (
    <g ref={outOfTabOrder}>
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
  name: string;
  book: Book | undefined;
  base: DcfBase | undefined;
  links: Record<LinkKey, string[]> | undefined;
  settings: EntrypadSettings;
  figures: ReturnType<typeof makeFigures>;
  maxWidth: number;
  theme: Theme;
  /** The chart scales and grid centre for a model's own assumptions. */
  frameOf: (inputs: DcfInputs, method: TerminalMethod) => Frame;
  frames: boolean;
  editable: boolean;
  /** Drawn for the screen, not as a static image: bars open and focus. */
  interactive: boolean;
  /** The touch area of a growth or margin point, in pixels: at least 24 (`touch.handleSize`). */
  pointArea: number;
  /** Whether a keyboard is likely (no touch-sized targets), so names may say which key to press. */
  keys: boolean;
  showDiagnostics: boolean;
  onRender: () => void;
}

/**
 * Dragging a value up or down: one step for every few pixels on a chip, or
 * following the pointer on a chart's fixed scale. Each value's preview is
 * drawn once and kept.
 */
function valueDrag(
  d: DragSpecBuilder<DState>,
  state: DState,
  start: number,
  pxPerStep: number,
  step: number,
  lo: number,
  hi: number,
  apply: (value: number) => DcfInputs,
  showable: (inputs: DcfInputs) => boolean,
): DragSpec<DState> {
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let originY: number | undefined;
    return (frame) => {
      const { y } = frame.pointer;
      originY ??= y;
      let value = within(start, start + Math.round((originY - y) / pxPerStep) * step, lo, hi);
      // Past a value whose figures are too large to show, the drag holds at the last one that can be shown.
      let next = value === start ? undefined : apply(value);
      while (next && !showable(next)) {
        value += value > start ? -step : step;
        next = value === start ? undefined : apply(value);
      }
      const dropState = next ? { ...state, inputs: next, from: state.inputs } : state;
      const preview = () => {
        let p = previews.get(value);
        if (!p) previews.set(value, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

const sameDeps = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

/** Gives every child in a drawn tree a key, as Dragology does for the elements it walks. */
function keyed(node: ReactNode): ReactNode {
  if (!isValidElement<{ children?: ReactNode }>(node) || typeof node.type !== "string") return node;
  const children = node.props.children;
  if (children === undefined || children === null || typeof children === "string" || typeof children === "number") return node;
  return cloneElement(node, undefined, ...Children.toArray(children).map(keyed));
}

/**
 * A part of the drawing that Dragology needn't walk: a memoised component,
 * which Dragology neither walks nor blends, drawn again only when one of
 * `deps` changes. Every
 * value its drawing reads must be among them. While a value is dragged,
 * Dragology then walks only the handles, the two rate lines, the grid's
 * marker and the squiggles, rather than the whole drawing.
 */
const Part = memo(
  function Part({ draw }: { deps: readonly unknown[]; draw: () => ReactNode }) {
    return keyed(<g ref={outOfTabOrder}>{draw()}</g>) as ReactElement;
  },
  (a, b) => sameDeps(a.deps, b.deps),
);

function makeDraggable(o: DrawOptions): Draggable<DState> {
  const { theme, settings } = o;
  const common = [theme, o.interactive, o.editable, o.base];
  /** A part, inside a group with an id, which Dragology lifts into its own top-level layer, so nothing in it inherits from a wrapper. */
  const part = (id: string, deps: readonly unknown[], draw: () => ReactNode): Svgx => (
    <g id={id}>{o.frames ? <Part deps={[...common, ...deps]} draw={draw} /> : draw()}</g>
  );
  /** A part inside a handle, which has no id of its own. */
  const inner = (deps: readonly unknown[], draw: () => ReactNode) => (o.frames ? <Part deps={[...common, ...deps]} draw={draw} /> : draw());

  return ({ state, d, draggedId }) => {
    o.onRender();
    const inputs = state.inputs;
    const n = inputs.lastYear - inputs.firstYear + 1;
    const linked = o.base?.book !== undefined;
    const ds = dcfSettings(settings);
    const step = ds.dragStep;
    const g = geometry(o.maxWidth, n, statementRows(state.expanded !== null, linked), linked, ds.gridSize);
    const { width, narrow } = g;
    const anchor = draggedId !== null && state.from ? state.from : inputs;
    const frame = o.frameOf(anchor, state.method);
    const figures = o.figures(inputs, state.method, frame.centre);
    const { valuation: v, findings } = figures;
    const ok = (next: DcfInputs) => o.figures.showable(next, state.method);
    // A drag that changes the projection (a growth, margin or other operating
    // assumption) would work out the 25 grid cells again for every value it
    // passes; the grid keeps the figures the drag started from, dimmed, and
    // is worked out again on the drop. A WACC or terminal drag leaves the
    // projection alone, so its grid is the current one throughout.
    const stale = anchor !== inputs && projectionKey(inputs) !== projectionKey(anchor);
    const grid = stale ? o.figures(anchor, state.method, frame.centre).grid : figures.grid;
    // A handle lifts above everything only while it's dragged; otherwise the
    // layers keep the drawing's order, which is the reading and Tab order:
    // the assumptions, the growth points, the margin points, then the bars.
    const z = (id: string) => (draggedId === id ? "/1" : 0);
    const hint = o.editable ? ". Drag it up or down, press the up or down arrow keys, or click it for minus and plus buttons, to change it." : "";

    const handleAttrs = (key: HandleKey, valueNow: number, spec: () => DragSpec<DState>) => ({
      ...(o.editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...STEPS,
        "data-entrypad-handle": key,
        tabIndex: 0,
        role: "slider",
        // The name of a year's point changes with the model's years, and
        // Dragology throws when it blends one attribute between two strings
        // ("Cannot lerp prop aria-label"). It never blends data- attributes,
        // so the name goes there and the visual's shell copies it across.
        ...mirroredAria("label", key.includes(".") ? `${key.startsWith("growth") ? "Revenue growth" : "Operating margin"}, ${inputs.firstYear + Number(key.split(".")[1])}` : CHIP_NAMES[key as ChipKey]),
        "aria-valuenow": chipNow(key, valueNow),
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
    parts.push(part("dcf-assumptions-head", [g], () => heading(g.left, g.chips.y, "Assumptions", theme)));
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
          {...handleAttrs(key, value, () => valueDrag(d, state, value, PX_PER_STEP, chipStep(key, step), lo, hi, (next) => withChip(inputs, key, next), ok))}
        >
          <title>{`${CHIP_TITLES[key]}, ${showChip(key, value)}${hint}`}</title>
          <rect width={g.chips.w} height={CHIP_H} rx={6} fill={dragging ? theme.accentSoft : theme.canvas} stroke={o.editable ? theme.accent : theme.border} strokeWidth={1} />
          {inner([key, value], () => [
            <text transform={translate(10, 17)} fontSize={11} fill={theme.muted}>
              {CHIP_NAMES[key]}
            </text>,
            <text transform={translate(10, 37)} fontSize={15} fontWeight={600} fill={theme.ink} style={TABULAR}>
              {showChip(key, value)}
            </text>,
          ])}
        </g>,
      );
      if (key === "terminal-growth") flag("terminal-growth", ["terminal-growth-at-wacc", "terminal-growth-cap"], x + 10, y + CHIP_H - 5, g.chips.w - 20);
    });

    // Growth and margin, a point per year.
    {
      const r = g.rates;
      const slot = (r.right - r.left) / n;
      const xAt = (i: number) => r.left + (i + 0.5) * slot;
      const pxPerUnit = (r.bottom - r.top) / (frame.rates.hi - frame.rates.lo);
      const yAt = (v: number) => r.bottom - (clamp(v, frame.rates.lo, frame.rates.hi) - frame.rates.lo) * pxPerUnit;
      parts.push(
        part("dcf-rates-chart", [g, frame.rates, n, inputs.firstYear], () => {
          const every = frame.rates.hi - frame.rates.lo > 400_000 ? 100_000 : 50_000;
          const ticks: number[] = [];
          // From a multiple of the step, so one tick is always at zero.
          for (let t = Math.ceil(frame.rates.lo / every) * every; t <= frame.rates.hi; t += every) ticks.push(t);
          return [
            heading(g.left, r.y, "Revenue growth and operating margin", theme),
            <line x1={g.right - (narrow ? 118 : 150)} x2={g.right - (narrow ? 102 : 134)} y1={r.y + 12} y2={r.y + 12} stroke={theme.accent} strokeWidth={2} />,
            <text transform={translate(g.right - (narrow ? 98 : 130), r.y + 16)} fontSize={11.5} fill={theme.ink}>
              Growth
            </text>,
            <line x1={g.right - (narrow ? 52 : 66)} x2={g.right - (narrow ? 36 : 50)} y1={r.y + 12} y2={r.y + 12} stroke={theme.ink} strokeWidth={1.5} strokeDasharray="4 3" />,
            <text transform={translate(g.right - (narrow ? 32 : 46), r.y + 16)} fontSize={11.5} fill={theme.ink}>
              Margin
            </text>,
            ...ticks.map((t) => (
              <g transform={translate(0, yAt(t))}>
                <line x1={r.left} x2={r.right} y1={0} y2={0} stroke={t === 0 ? theme.ink : theme.border} strokeWidth={t === 0 ? 1 : 0.75} />
                <text transform={translate(r.left - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={TABULAR}>
                  {formatPercent(toRate(t))}
                </text>
              </g>
            )),
            ...Array.from({ length: n }, (_, i) => (
              <text transform={translate(xAt(i), r.bottom + 17)} textAnchor="middle" fontSize={11} fill={theme.muted}>
                {n > 12 && i % Math.ceil(n / 10) ? "" : String(inputs.firstYear + i)}
              </text>
            )),
          ];
        }),
      );
      const labelsFit = slot >= 34;
      // Both lines before any point, so the points draw on top of them.
      for (const series of ["margin", "growth"] as const) {
        const values = Array.from({ length: n }, (_, i) => yearValue(inputs[series], i));
        const line = values.map((bp, i) => `${i ? "L" : "M"}${xAt(i).toFixed(1)} ${yAt(bp).toFixed(1)}`).join("");
        parts.push(
          <path
            id={`dcf-line-${series}`}
            d={line}
            fill="none"
            stroke={series === "growth" ? theme.accent : theme.ink}
            strokeWidth={series === "growth" ? 2 : 1.5}
            strokeDasharray={series === "growth" ? "none" : "4 3"}
          />,
        );
      }
      for (const series of ["growth", "margin"] as const) {
        const list = inputs[series];
        const values = Array.from({ length: n }, (_, i) => yearValue(list, i));
        const color = series === "growth" ? theme.accent : theme.ink;
        values.forEach((bp, i) => {
          const key: PointKey = `${series}.${i}`;
          const id = `dcf-point-${series}-${i}`;
          const lo = Math.max(series === "growth" ? -990_000 : -RATE_SCALE, frame.rates.lo);
          const written = i < list.length;
          const year = inputs.firstYear + i;
          parts.push(
            <g
              id={id}
              transform={translate(xAt(i), yAt(bp))}
              dragologyZIndex={z(id)}
              data-entrypad-point={key}
              {...handleAttrs(key, bp, () => valueDrag(d, state, bp, step * pxPerUnit, step, lo, frame.rates.hi, (next) => withYearRate(inputs, series, i, toRate(next)), ok))}
            >
              <title>{`${series === "growth" ? "Revenue growth" : "Operating margin"} in ${year}, ${formatPercent(bp)}${written ? "" : " (the last rate written, repeated)"}${hint}`}</title>
              {hitArea(-o.pointArea / 2, -o.pointArea / 2, o.pointArea, o.pointArea)}
              {inner([series, bp, written, labelsFit], () => [
                series === "growth" ? (
                  <circle r={5.5} fill={written ? theme.accent : theme.surface} stroke={theme.accent} strokeWidth={2} />
                ) : (
                  <rect transform={translate(-5, -5)} width={10} height={10} fill={written ? theme.ink : theme.surface} stroke={theme.ink} strokeWidth={1.5} />
                ),
                <text transform={translate(0, series === "growth" ? -10 : 19)} textAnchor="middle" fontSize={11} fill={color} style={TABULAR}>
                  {labelsFit ? formatPercent(bp) : ""}
                </text>,
              ])}
            </g>,
          );
        });
      }
    }

    // Free cash flow, each bar shrinking to its present value.
    parts.push(
      part("dcf-fcf", [g, frame.fcf, v, state.expanded, n], () => {
        const f = g.fcf;
        const slot = (f.right - f.left) / n;
        const barW = Math.min(46, slot * 0.62);
        const xAt = (i: number) => f.left + (i + 0.5) * slot;
        const perCent = (f.bottom - f.top) / (frame.fcf.hi - frame.fcf.lo);
        const yAt = (c: number) => f.bottom - (clamp(c, frame.fcf.lo, frame.fcf.hi) - frame.fcf.lo) * perCent;
        const base = yAt(0);
        const ticks = [frame.fcf.lo, ...(frame.fcf.lo < 0 ? [0] : []), frame.fcf.hi / 2, frame.fcf.hi];
        return [
          <g id="dcf-fcf-head">
            {heading(g.left, f.y, "Free cash flow and its present value", theme)}
            <text transform={translate(g.left, f.y + 33)} fontSize={11.5} fill={theme.muted}>
              {narrow ? "Light bars: free cash flow. Dark: present value." : `Each bar shrinks to its present value at ${formatPercent(v.wacc)}${v.midYear ? ", mid-year" : ""}.${o.interactive ? " Click a bar for its build-up." : ""}`}
            </text>
          </g>,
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
          ...v.years.map((y, i) => {
            const open = state.expanded === i;
            const fTop = Math.min(base, yAt(y.fcf));
            const pTop = Math.min(base, yAt(y.pv));
            const by = power(v.wacc, i + 1, v.midYear);
            return (
              <g
                id={`dcf-bar-${i}`}
                transform={translate(xAt(i), 0)}
                data-entrypad-year={String(i)}
                {...(o.interactive && { tabIndex: 0, role: "button" })}
                {...(open && o.interactive && { "aria-expanded": "true" })}
              >
                <title>{`${y.year}: free cash flow ${money(y.fcf)}, divided by ${by.base} to the power ${by.exp}, is a present value of ${money(y.pv)}${centNote(y.fcf, y.factor, y.pv)}.${o.interactive && o.keys ? (open ? " Press Enter to close its build-up." : " Press Enter to see its build-up.") : ""}`}</title>
                {/* Below the heading, down to the figures under the bar. */}
                <rect transform={translate(-slot / 2 + 2, f.top - 14)} width={slot - 4} height={f.bottom - f.top + 64} fill={open ? theme.accentSoft : "transparent"} rx={4} />
                <rect transform={translate(-barW / 2, fTop)} width={barW} height={Math.abs(yAt(y.fcf) - base)} fill={mix(theme.surface, theme.accent, 0.18)} stroke={theme.accent} strokeWidth={1} />
                <rect transform={translate(-barW / 2 + 4, pTop)} width={Math.max(0, barW - 8)} height={Math.abs(yAt(y.pv) - base)} fill={theme.accent} />
                {/* Above a bar that rises, below one that falls. */}
                <text transform={translate(0, y.fcf < 0 ? yAt(y.fcf) + 14 : fTop - 6)} textAnchor="middle" fontSize={10.5} fill={theme.ink} style={TABULAR}>
                  {slot >= 74 ? money(y.fcf) : ""}
                </text>
                <text transform={translate(0, f.bottom + 15)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
                  {n > 12 && i % Math.ceil(n / 10) ? "" : String(y.year)}
                </text>
                <text transform={translate(0, f.bottom + 29)} textAnchor="middle" fontSize={10.5} fill={theme.muted} style={TABULAR}>
                  {slot >= 48 ? segments([`÷ ${by.base}`, { sup: by.exp }], 10.5) : ""}
                </text>
                <text transform={translate(0, f.bottom + 43)} textAnchor="middle" fontSize={10.5} fill={theme.accent} style={TABULAR}>
                  {!narrow && slot >= 74 ? money(y.pv) : ""}
                </text>
              </g>
            );
          }),
        ];
      }),
    );

    // The terminal value: its value at the end of the last year, and what it's worth today.
    // The hints about the terminal value, under its heading.
    flag("tv-share", ["terminal-value-negative", "final-cash-flow-negative", "terminal-value-share"], g.tv.x, g.tv.y + 20, 96);
    parts.push(
      part("dcf-terminal", [g, frame.tv, v, state.method, inputs.lastYear, inputs.tax, n], () => {
        const t = g.tv;
        const tvValue = v.terminal.value;
        const tvPv = v.terminal.pv;
        const tvPer = (t.bottom - t.top) / (frame.tv.hi - frame.tv.lo);
        const tvY = (c: number) => t.bottom - (clamp(c, frame.tv.lo, frame.tv.hi) - frame.tv.lo) * tvPer;
        const zero = tvY(0);
        // A bar runs off the scale while a drag holds the scale it started from.
        const over = (c: number | undefined) => c !== undefined && c > frame.tv.hi;
        const under = (c: number | undefined) => c !== undefined && c < frame.tv.lo;
        const tvBarW = Math.min(52, t.w / 4);
        const tvX = [t.x + t.w * 0.3, t.x + t.w * 0.72];
        const by = power(v.wacc, n, v.midYear && state.method === "perpetuity");
        const pvNote = tvValue !== undefined && tvPv !== undefined ? centNote(tvValue, v.terminal.factor, tvPv) : "";
        // The perpetuity's first year: the final year's free cash flow grown, or, where losses carried
        // forward make its tax differ, the final year's cash flow before tax grown and taxed afresh.
        const nextFcf = money(v.terminal.nextFcf ?? 0);
        const nextText = v.terminal.retaxed || v.terminal.lossUsed
          ? `the ${inputs.lastYear + 1} free cash flow, ${nextFcf} (the ${inputs.lastYear} cash flow before tax, grown once more, then taxed at ${formatPercent(inputs.tax)}${v.terminal.lossUsed ? ` after ${money(v.terminal.lossUsed)} of loss carryforward` : ""})`
          : `the ${inputs.lastYear} free cash flow grown once more, ${nextFcf}`;
        const methodText = state.method === "perpetuity" ? `Perpetuity growing at ${formatPercent(v.terminal.growth ?? toRate(0))}` : `${formatMultiple(v.terminal.multiple ?? 0)} the ${inputs.lastYear} EBITDA`;
        const tvTitle =
          tvValue === undefined
            ? "No terminal value: terminal growth must be below the WACC"
            : state.method === "perpetuity"
              ? `Terminal value ${money(tvValue)}: ${nextText}, divided by the WACC less terminal growth (${formatPercent(v.wacc)} - ${formatPercent(v.terminal.growth ?? toRate(0))}). Present value ${money(tvPv ?? 0)}: the terminal value divided by ${by.base} to the power ${by.exp}${pvNote}.`
              : `Terminal value ${money(tvValue)}: ${formatMultiple(v.terminal.multiple ?? 0)} the ${inputs.lastYear} EBITDA of ${money(v.terminal.ebitda ?? 0)}. Present value ${money(tvPv ?? 0)}: the terminal value divided by ${by.base} to the power ${by.exp}${pvNote}.`;
        const tvBars: [string, number | undefined, string, Seg[]][] = [
          ["dcf-tv-value", tvValue, `In ${inputs.lastYear}`, []],
          ["dcf-tv-pv", tvPv, "Today", [`÷ ${by.base}`, { sup: by.exp }]],
        ];
        return [
          <g id="dcf-tv-head">
            {heading(t.x, t.y, "Terminal value", theme)}
            <text transform={translate(t.x, t.y + 33)} fontSize={11.5} fill={theme.muted}>
              {methodText}
            </text>
          </g>,
          <g id="dcf-tv">
            <title>{tvTitle}</title>
            <line x1={t.x} x2={t.x + t.w} y1={zero} y2={zero} stroke={theme.ink} strokeWidth={1} />
            <text transform={translate(t.x + t.w / 2, t.top + (t.bottom - t.top) / 2)} textAnchor="middle" fontSize={11.5} fill={theme.error}>
              {tvValue === undefined ? "No value" : ""}
            </text>
          </g>,
          ...tvBars.map(([id, c, label, sub], k) => {
            const value = c ?? 0;
            // Up from zero for a value, down for a negative one.
            const top = Math.min(zero, tvY(value));
            const bottom = Math.max(zero, tvY(value));
            return (
              <g id={id} transform={translate(tvX[k]!, 0)}>
                <rect transform={translate(-tvBarW / 2, top)} width={tvBarW} height={bottom - top} fill={k === 0 ? mix(theme.surface, theme.accent, 0.18) : theme.accent} stroke={theme.accent} strokeWidth={1} />
                {/* A break across the end of a bar too long for the scale. */}
                <path
                  transform={translate(-tvBarW / 2 - 3, under(c) ? t.bottom - 12 : t.top + 8)}
                  d={`M0 4L${(tvBarW + 6) / 2} 0L${tvBarW + 6} 4`}
                  stroke={theme.surface}
                  strokeWidth={3}
                  fill="none"
                  opacity={over(c) || under(c) ? 1 : 0}
                />
                {/* Above a bar that rises, below one that falls. */}
                <text transform={translate(0, value < 0 ? bottom + 14 : top - 6)} textAnchor="middle" fontSize={10.5} fill={theme.ink} style={TABULAR}>
                  {c === undefined ? "" : money(value)}
                </text>
                <text transform={translate(0, t.bottom + 15)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
                  {label}
                </text>
                <text transform={translate(0, t.bottom + 29)} textAnchor="middle" fontSize={10.5} fill={theme.muted} style={TABULAR}>
                  {segments(sub, 10.5)}
                </text>
              </g>
            );
          }),
        ];
      }),
    );

    // The build-up of the open year, as a small cash flow statement.
    const year = state.expanded !== null ? v.years[state.expanded] : undefined;
    if (g.statement && year) {
      parts.push(
        part("dcf-statement", [g, v, state.expanded, state.lit, inputs.tax], () => {
          const s = g.statement!;
          const amountRight = linked ? g.right - (narrow ? 92 : 150) : g.right - 8;
          const baseRight = g.right - 8;
          const bk = o.base?.book;
          const lines = statementLines(year, v.midYear, inputs.tax, bk, narrow, v.wacc, state.expanded! + 1);
          const top = s.y + 30 + (linked ? 18 : 0);
          return [
            <g id="dcf-statement-head">
              <rect transform={translate(g.left - 8, s.y)} width={g.right - g.left + 16} height={30 + (linked ? 18 : 0) + s.rows * ROW_H + 4} rx={6} fill={theme.canvas} />
              {heading(g.left, s.y + 2, `${year.year} free cash flow, built up`, theme)}
              <text transform={translate(amountRight, s.y + 40)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
                {linked ? (narrow ? "Projected" : `${year.year}, projected`) : ""}
              </text>
              <text transform={translate(baseRight, s.y + 40)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
                {linked ? (narrow ? `${o.base!.year} book` : `${o.base!.year}, from the book`) : ""}
              </text>
            </g>,
            ...lines.map((l, k) => {
              const lit = l.link !== undefined && state.lit === l.link;
              const shown = l.power ? segments([l.power.base, { sup: l.power.exp }], 12) : l.amount === undefined ? "" : money(l.amount);
              const titleText = `${l.label}: ${l.power ? `${l.power.base} to the power ${l.power.exp}` : shown || "none projected"}${l.base !== undefined ? `; ${o.base!.year} from the book, ${money(l.base)}` : ""}${l.link ? ", from its cash flow statement" : ""}`;
              return (
                // A line taken from the book lights up its rows in the book's cash flow statement when
                // pointed to or focused. It does nothing when pressed, so it is a graphic named by its
                // <title>, not a button.
                <g id={`dcf-st-${l.id}`} transform={translate(0, top + k * ROW_H)} {...(l.link && { "data-entrypad-dcf-link": l.link, ...(o.interactive && { tabIndex: 0, role: "img" }) })}>
                  <title>{titleText}</title>
                  <rect transform={translate(g.left - 4, 0)} width={g.right - g.left + 8} height={ROW_H} rx={3} fill={lit ? theme.accentSoft : "transparent"} />
                  {l.rule && <line x1={amountRight - 96} x2={amountRight} y1={0.5} y2={0.5} stroke={theme.ink} strokeWidth={0.75} />}
                  <text transform={translate(g.left + 4, 14)} fontSize={12} fontWeight={l.strong ? 600 : 400} fill={theme.ink}>
                    {l.label}
                  </text>
                  <text transform={translate(amountRight, 14)} textAnchor="end" fontSize={12} fontWeight={l.strong ? 600 : 400} fill={theme.ink} style={TABULAR}>
                    {shown}
                  </text>
                  <text transform={translate(baseRight, 14)} textAnchor="end" fontSize={12} fill={theme.muted} style={TABULAR}>
                    {linked && l.base !== undefined ? money(l.base) : ""}
                  </text>
                </g>
              );
            }),
          ];
        }),
      );
    }

    // The value bridge.
    parts.push(
      part("dcf-bridge", [g, frame.bridge, v, state.hover, inputs.shares, state.method, n], () => {
        const b = g.bridge;
        const ev = v.enterpriseValue;
        const equity = v.equityValue;
        const slot = (b.right - b.left) / 5;
        const barW = Math.min(64, slot * 0.6);
        const xAt = (i: number) => b.left + (i + 0.5) * slot;
        const per = (b.bottom - b.top) / (frame.bridge.hi - frame.bridge.lo);
        const yAt = (c: number) => b.bottom - (clamp(c, frame.bridge.lo, frame.bridge.hi) - frame.bridge.lo) * per;
        const netCash = v.netDebt < 0;
        const by = power(v.wacc, n, v.midYear && state.method === "perpetuity");
        const steps: { key: BridgeKey; label: [string, string]; from: number; to: number; total?: boolean; formula: Seg[] }[] = [
          {
            key: "pv",
            label: narrow ? ["PV of", "FCF"] : ["PV of", "cash flows"],
            from: 0,
            to: v.pvCashFlows,
            formula: [`PV of cash flows = ${v.years.length <= 6 ? v.years.map((y) => money(y.pv)).join(" + ") : `the sum of ${v.years.length} years' present values`} = ${money(v.pvCashFlows)}`],
          },
          {
            key: "tv",
            label: narrow ? ["PV of", "TV"] : ["PV of", "terminal value"],
            from: v.pvCashFlows,
            to: v.pvCashFlows + (v.terminal.pv ?? 0),
            formula:
              v.terminal.value === undefined
                ? ["No terminal value: terminal growth must be below the WACC"]
                : [`PV of terminal value = ${money(v.terminal.value)} ÷ ${by.base}`, { sup: by.exp }, ` = ${money(v.terminal.pv ?? 0)}${centNote(v.terminal.value, v.terminal.factor, v.terminal.pv ?? 0)}`],
          },
          {
            key: "ev",
            label: ["Enterprise", "value"],
            from: 0,
            to: ev ?? 0,
            total: true,
            formula: [ev === undefined ? "No enterprise value without a terminal value" : `Enterprise value = ${money(v.pvCashFlows)} + ${money(v.terminal.pv ?? 0)} = ${money(ev)}`],
          },
          {
            key: "debt",
            label: netCash ? ["Net", "cash"] : ["Net", "debt"],
            from: ev ?? 0,
            to: (ev ?? 0) - v.netDebt,
            formula: [netCash ? `Net cash of ${money(-v.netDebt)} adds to enterprise value` : `Net debt of ${money(v.netDebt)}: debt less cash, from the model`],
          },
          {
            key: "equity",
            label: ["Equity", "value"],
            from: 0,
            to: equity ?? 0,
            total: true,
            formula: [
              equity === undefined
                ? "No equity value without a terminal value"
                : `Equity value = ${money(ev ?? 0)} ${netCash ? "+" : "-"} ${money(Math.abs(v.netDebt))} = ${money(equity)}${v.perShare !== undefined && inputs.shares ? `; per share, ${money(equity)} / ${inputs.shares.toLocaleString("en-US")} = ${money(v.perShare)}` : ""}`,
            ],
          },
        ];
        const hovered = steps.find((s) => s.key === state.hover);
        const perShare =
          v.perShare !== undefined && inputs.shares
            ? `Value per share: ${money(v.perShare)} on ${inputs.shares.toLocaleString("en-US")} shares`
            : equity !== undefined
              ? `Equity value: ${money(equity)}`
              : "No value: terminal growth must be below the WACC";
        return [
          <g id="dcf-bridge-head">{heading(g.left, b.y, "Value bridge", theme)}</g>,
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
          ...steps.map((s, i) => {
            const top = Math.min(yAt(s.from), yAt(s.to));
            const h = Math.abs(yAt(s.to) - yAt(s.from));
            const value = s.key === "debt" ? -v.netDebt : s.to - s.from;
            const missing = (s.key === "tv" && v.terminal.value === undefined) || ((s.key === "ev" || s.key === "equity") && ev === undefined);
            const lit = state.hover === s.key;
            return (
              // Read only: pointing to a bar or focusing it shows its working under the bridge. It does
              // nothing when pressed, so it is a graphic named by its <title>, not a button.
              <g id={`dcf-bridge-${s.key}`} transform={translate(xAt(i), 0)} data-entrypad-bridge={s.key} {...(o.interactive && { tabIndex: 0, role: "img" })}>
                <title>{inWords(s.formula)}</title>
                <rect transform={translate(-slot / 2 + 2, b.top - 24)} width={slot - 4} height={b.bottom - b.top + 60} rx={4} fill={lit ? theme.accentSoft : "transparent"} />
                <rect transform={translate(-barW / 2, top)} width={barW} height={h} fill={s.total ? theme.accent : s.key === "debt" ? mix(theme.surface, theme.ink, 0.35) : mix(theme.surface, theme.accent, 0.45)} />
                {i < 4 && <line x1={barW / 2} x2={slot - barW / 2} y1={yAt(s.to)} y2={yAt(s.to)} stroke={theme.muted} strokeWidth={0.75} strokeDasharray="2 2" />}
                {/* Above a step up, below a step down. */}
                <text transform={translate(0, value < 0 ? top + h + 14 : top - 6)} textAnchor="middle" fontSize={10.5} fill={theme.ink} style={TABULAR}>
                  {missing ? "" : narrow ? formatCents(value) : money(value)}
                </text>
                <text transform={translate(0, b.bottom + 15)} textAnchor="middle" fontSize={11} fill={theme.ink}>
                  {s.label[0]}
                </text>
                <text transform={translate(0, b.bottom + 29)} textAnchor="middle" fontSize={11} fill={theme.ink}>
                  {s.label[1]}
                </text>
              </g>
            );
          }),
          <g id="dcf-bridge-foot">
            <text transform={translate(g.left, b.bottom + 54)} fontSize={13} fontWeight={600} fill={equity === undefined ? theme.error : theme.ink} style={TABULAR}>
              {perShare}
            </text>
            <text transform={translate(g.left, b.bottom + 72)} fontSize={11.5} fill={theme.muted} style={TABULAR}>
              {hovered ? segments(hovered.formula, 11.5) : !o.interactive ? "" : narrow ? "Tap a bar to see how it's worked out." : "Point to a bar to see how it's worked out."}
            </text>
          </g>,
        ];
      }),
    );

    // The sensitivity grid. Its cells are the same for every value of a WACC
    // or terminal drag (the grid stays centred on the model's own assumptions),
    // so only the marker of the current assumptions moves.
    const gr = g.grid;
    const size = grid.waccs.length;
    const gx = g.left + gr.label;
    parts.push(
      part("dcf-grid", [g, grid, stale], () => {
        const values = grid.cells.flat().filter((c): c is number => c !== undefined);
        const lo = Math.min(...values);
        const hi = Math.max(...values);
        const what = grid.measure === "per-share" ? "Value per share" : "Equity value";
        const across = grid.axis === "growth" ? "terminal growth" : "exit multiple";
        const showCol = (c: number) => (grid.axis === "growth" ? formatPercent(toRate(c)) : formatMultiple(c));
        // On two lines when it is wider than the drawing, as on a phone; the second sits above the grid's column heads.
        const hint = fixedLines(stale ? "Recalculated when you let go" : `WACC down the side, ${across} across${o.editable ? ". Click a cell to use it." : ""}`, g.right - g.left, 11.5, 2);
        return [
          <g id="dcf-grid-head">
            {heading(g.left, gr.y, `Sensitivity: ${what.toLowerCase()}`, theme)}
            {hint.map((line, k) => (
              <text transform={translate(g.left, gr.y + 33 + k * 14)} fontSize={11.5} fill={theme.muted}>
                {line}
              </text>
            ))}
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
          ...grid.cells.flatMap((row, r) =>
            row.map((cell, c) => {
              const t = cell === undefined || hi === lo ? 0 : (cell - lo) / (hi - lo);
              const text = cell === undefined ? "n/a" : money(cell);
              const fontSize = Math.min(12, (gr.cell - 6) / (text.length * 0.56));
              return (
                <g
                  id={`dcf-cell-${r}-${c}`}
                  transform={translate(gx + c * gr.cell, gr.top + (r + 1) * CELL_H)}
                  opacity={stale ? 0.35 : 1}
                  data-entrypad-cell={`${r},${c}`}
                  {...(o.editable && cell !== undefined && { tabIndex: 0, role: "button" })}
                >
                  <title>
                    {`WACC ${formatPercent(grid.waccs[r]!)}, ${across} ${showCol(grid.columns[c]!)}: ${cell === undefined ? "no value" : `${what.toLowerCase()} ${money(cell)}`}${o.editable && o.keys && cell !== undefined ? ". Press Enter to use these assumptions." : ""}`}
                  </title>
                  <rect width={gr.cell - 2} height={CELL_H - 2} fill={cell === undefined ? theme.canvas : mix(theme.surface, theme.accent, 0.06 + 0.4 * t)} rx={2} />
                  <text transform={translate((gr.cell - 2) / 2, 17)} textAnchor="middle" fontSize={fontSize} fill={cell === undefined ? theme.muted : theme.ink} style={TABULAR}>
                    {text}
                  </text>
                </g>
              );
            }),
          ),
        ];
      }),
    );
    {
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
          opacity={inside && !stale ? 1 : 0}
        >
          <title>The model's own assumptions</title>
        </rect>,
      );
    }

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
            <TitleBlock name={o.name} caption={caption} detail={detail} width={width} theme={theme} />
          ) : (
            titleBlock({ name: o.name, caption, detail, width, theme })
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

export interface StatementLine {
  id: string;
  label: string;
  /** The projected year's figure; absent on a line only the base year has. */
  amount?: number;
  /** The discount line: what the free cash flow is divided by. */
  power?: Power;
  base?: number;
  link?: LinkKey;
  strong?: boolean;
  rule?: boolean;
}

/** The working capital line's label, by the way it moved: cash used when it rose, cash freed when it fell. */
function workingCapitalLabel(delta: number, narrow: boolean): string {
  const what = narrow ? "working cap." : "working capital";
  return delta > 0 ? `Increase in ${what}` : delta < 0 ? `Decrease in ${what}` : `Change in ${what}`;
}

/**
 * The operating line's label, by its sign: income, or a loss. When the
 * projected year and the book's base year beside it differ in sign, the line
 * reads "Operating income (loss)", as a statement with both would.
 */
function operatingLabel(projected: number, based: number | undefined, narrow: boolean): string {
  if (based !== undefined && based !== 0 && projected !== 0 && Math.sign(based) !== Math.sign(projected)) return "Operating income (loss)";
  const what = projected < 0 ? "Operating loss" : "Operating income";
  return narrow ? what : `${what} (EBIT)`;
}

/**
 * The tax line's label: no tax in a year whose loss is carried forward, the
 * loss carried forward that reduced it, or a benefit where a loss is taxed
 * at the rate (`dcf.losses` set to `benefit`).
 */
function taxLabel(year: DcfYear, tax: Rate, narrow: boolean): string {
  if (year.lossAdded > 0) return "No taxes: loss carried forward";
  if (year.lossUsed > 0) return narrow ? "Taxes, after loss carryforward" : `Taxes at ${formatPercent(tax)}, after ${money(year.lossUsed)} of loss carryforward`;
  return `${year.tax < 0 ? "Tax benefit" : "Taxes"} at ${formatPercent(tax)}`;
}

/**
 * The lines of an open year's statement. The operating income, tax and
 * NOPAT lines are named by their signs (an operating loss, no tax on it, a
 * loss carried forward used).
 * The working capital line is
 * labelled by its sign: "Increase in working capital" with the
 * figure taken away, or "Decrease in working capital" with it added back as
 * a source of cash. When the projected year and the book's base year moved
 * in opposite directions, each gets its own line, so every figure sits under
 * the label that describes it.
 */
export function statementLines(year: DcfYear, midYear: boolean, tax: Rate, bk: DcfBase["book"] | undefined, narrow: boolean, wacc: Rate, t: number): StatementLine[] {
  const projected = year.deltaNwc;
  const based = bk?.deltaNwc;
  const together = based === undefined || projected === 0 || based === 0 || Math.sign(projected) === Math.sign(based);
  const nwc: StatementLine[] = together
    ? [{ id: "nwc", label: workingCapitalLabel(projected || (based ?? 0), narrow), amount: -projected, ...(bk && { base: -bk.deltaNwc, link: "nwc" as const }) }]
    : [
        { id: "nwc", label: workingCapitalLabel(projected, narrow), amount: -projected },
        { id: "nwc-base", label: workingCapitalLabel(based, narrow), base: -based, link: "nwc" },
      ];
  return [
    { id: "revenue", label: "Revenue", amount: year.revenue, ...(bk && { base: bk.revenue }) },
    { id: "ebit", label: operatingLabel(year.ebit, bk?.operatingIncome, narrow), amount: year.ebit, ...(bk && { base: bk.operatingIncome }) },
    { id: "tax", label: taxLabel(year, tax, narrow), amount: -year.tax || 0 },
    { id: "nopat", label: narrow ? "NOPAT" : `Net operating ${year.nopat < 0 ? "loss" : "profit"} after tax`, amount: year.nopat, strong: true, rule: true },
    { id: "da", label: narrow ? "Depreciation, amortization" : "Depreciation and amortization", amount: year.da, ...(bk && { base: bk.da, link: "da" as const }) },
    { id: "capex", label: "Capital spending", amount: -year.capex, ...(bk && { base: -bk.capex, link: "capex" as const }) },
    ...nwc,
    { id: "fcf", label: "Free cash flow", amount: year.fcf, strong: true, rule: true },
    { id: "factor", label: `Divided by (1 + WACC)${midYear ? ", mid-year" : ""}`, power: power(wacc, t, midYear) },
    { id: "pv", label: centNote(year.fcf, year.factor, year.pv) ? "Present value (a cent of rounding)" : "Present value", amount: year.pv, strong: true },
  ];
}

// ---------------------------------------------------------------------------
// The component.

/** A value's content, without where it was written in the text. */
const contentOf = (value: unknown) => JSON.stringify(value, (k, v: unknown) => (k === "source" || k === "sources" ? undefined : v));

/** The value given, or the one given before when its content is the same. */
function useStable<T>(value: T): T {
  const kept = useRef<{ value: T; key: string } | null>(null);
  const key = useMemo(() => contentOf(value), [value]);
  if (!kept.current || kept.current.key !== key) kept.current = { value, key };
  return kept.current.value;
}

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
 * model's text through `onChange`. A free cash flow bar opens into a
 * small cash flow statement; for a model linked to its book, the base year's
 * lines light up the matching rows of the book's `CashFlow` inside the same
 * `HighlightProvider`. Every figure comes from the pack's exact arithmetic,
 * rounded to the cent once.
 */
export function Dcf(props: DcfProps): ReactElement {
  const { model, onChange, showDiagnostics = false, maxWidth = 1200, controls = true, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus, onRenderState } = props;
  const theme = resolveTheme(props.theme);
  // A host reads its text again after every change, so the book and the
  // settings arrive as new objects even when only the model changed. Kept
  // while their content is the same, the base year, the figures already
  // worked out and the drawing all carry over to the next render. A model
  // not linked to the book draws nothing from it, so it takes no book, and a
  // change to the book doesn't redraw it.
  const inputs = model.data;
  const book = useStable(inputs.baseYearBook !== undefined ? props.book : undefined);
  const settings = useStable(props.settings ?? DEFAULTS);
  const modelRef = useRef(model);
  modelRef.current = model;
  const renderRef = useRef(onRenderState);
  renderRef.current = onRenderState;
  const editable = onChange !== undefined && !props.staticRender;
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
  const figures = useMemo(() => makeFigures(() => modelRef.current, book, settings, base, showDiagnostics), [book, settings, base, showDiagnostics]);

  // The model's own method: the one it gives, or `dcf.terminalMethod` when it gives both.
  const ownMethod: TerminalMethod =
    (inputs.terminalGrowth !== undefined) !== (inputs.multiple !== undefined) ? (inputs.terminalGrowth !== undefined ? "perpetuity" : "multiple") : dcfSettings(settings).terminalMethod;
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

  const frameOf = useMemo(() => {
    const frames = new Map<string, Frame>();
    return (at: DcfInputs, m: TerminalMethod): Frame => {
      const key = `${meaning(at)}|${m}`;
      let f = frames.get(key);
      if (!f) {
        if (frames.size > 400) frames.clear();
        frames.set(key, (f = frameFor(at, figures(at, m, { wacc: at.wacc }).valuation)));
      }
      return f;
    };
  }, [figures]);
  // The state Dragology last dropped. When the host writes the change into
  // its text and hands the same assumptions back, this very object is the
  // state again, so Dragology sees nothing new and doesn't animate a second
  // time from the state before the drop.
  const dropped = useRef<DState | null>(null);
  const state = useMemo<DState>(() => {
    const was = dropped.current;
    if (was && was.method === method && was.expanded === shownExpanded && was.lit === lit && was.hover === hover && meaning(was.inputs) === meaning(inputs)) return was;
    return { inputs, method, expanded: shownExpanded, lit, hover };
  }, [inputs, method, shownExpanded, lit, hover]);
  const draggable = useMemo(
    () =>
      makeDraggable({
        name: model.name ?? "DCF",
        book,
        base,
        links,
        settings,
        figures,
        frameOf,
        maxWidth,
        theme,
        frames: staticPartsAsComponents,
        editable,
        interactive: !props.staticRender,
        pointArea: handleArea(props.targetSize),
        keys: props.targetSize === undefined,
        showDiagnostics,
        onRender: () => renderRef.current?.(),
      }),
    [model.name, book, base, links, settings, figures, frameOf, maxWidth, theme, staticPartsAsComponents, editable, props.staticRender, props.targetSize, showDiagnostics],
  );
  const g = geometry(maxWidth, n, statementRows(shownExpanded !== null, base?.book !== undefined), base?.book !== undefined, dcfSettings(settings).gridSize);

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
    onChange?.(next);
  };
  const toggleYear = (i: number) => {
    focusNext.current = `[data-entrypad-year="${i}"]`;
    setExpanded((e) => (e === i ? null : i));
  };
  const applyCell = (at: string) => {
    const [r, c] = at.split(",").map(Number) as [number, number];
    const grid = figures(inputs, method, frameOf(inputs, method).centre).grid;
    if (grid.cells[r]?.[c] === undefined) return;
    const column = grid.columns[c]!;
    const next: DcfInputs = { ...inputs, wacc: grid.waccs[r]!, ...(grid.axis === "growth" ? { terminalGrowth: toRate(column) } : { multiple: column }) };
    if (figures.showable(next, method)) change(next);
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
      // Steps over values whose figures are too large to show, to the next one that can be shown.
      const steps = (up ? 1 : -1) * (e.shiftKey ? 10 : 1);
      const dragStep = dcfSettings(settings).dragStep;
      let next = nudgeModel(inputs, handle, steps, dragStep);
      for (let k = 2; !figures.showable(next, method) && k <= 2_000; k++) {
        const further = nudgeModel(inputs, handle, steps * k, dragStep);
        if (meaning(further) === meaning(next)) break;
        next = further;
      }
      if (figures.showable(next, method)) change(next, `[data-entrypad-handle="${handle}"]`);
    },
  };

  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const onDropState = useLatest((s: DState) => {
    dropped.current = s;
    if (meaning(s.inputs) !== meaning(inputs)) onChange?.(s.inputs);
  });
  const onRendererStatus = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  // Called before any early return, as every hook must be, so a model that becomes too large to show can still draw its note.
  // Keyed by what the model says, not by the object: a host reads its text again after every keystroke, so the model
  // arrives as a new object even when a keystroke elsewhere left it as it was.
  const redraw = useRedrawKey([meaning(inputs), book, settings], animateChanges);
  const label = `Discounted cash flow, ${model.name ?? "model"}`;
  if (!figures.showable(inputs, method)) {
    return (
      <div role="note" aria-label={label} style={{ font: `13px/1.5 ${theme.font}`, color: theme.muted, padding: "12px 0", maxWidth: g.width }}>
        This model&apos;s figures are too large to show. Lower the revenue or the growth rates, or keep terminal growth further below the WACC.
      </div>
    );
  }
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
    <VisualShell
      label={label}
      theme={theme}
      singlePointerDrags={singlePointerDrags}
      touchScroll={touchScroll}
      fingerDrags={props.fingerDrags}
      stepSize={props.targetSize}
      onAbort={() => report("idle")}
      handlers={handlers}
    >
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
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={g.height}
            onDropState={onDropState}
            onDragStatus={onRendererStatus}
          />
        </div>
      )}
    </VisualShell>
  );
}
