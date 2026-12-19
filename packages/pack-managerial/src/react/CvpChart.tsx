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
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { add, compare, fraction, mul, ZERO } from "../exact.js";
import type { Fraction } from "../exact.js";
import { formatPercentOf, formatQuantity, formatRatio, formatUnitAmount } from "../quantity.js";
import { approx, cvpFigures, unitPlaces } from "../cvp/cvp.js";
import type { CvpFigures, CvpPart } from "../cvp/cvp.js";
import type { CvpInputs } from "../cvp/read.js";
import { cvpSettings } from "../cvp/settings.js";
import type { CvpChartKind, CvpSettings } from "../cvp/settings.js";
import { fitColumns } from "./fit.js";

export interface CvpChartProps extends InteractionProps, StaticProps {
  /** The `cvp` block to draw, as the parser reads it. */
  model: Model<CvpInputs>;
  /**
   * Called with the block's new inputs when a drag or key press changes the
   * price, variable cost, fixed costs, sales level or mix. Without it the
   * visual is read-only. Pass them to `cvpChanges` to write them back.
   */
  onChange?: (inputs: CvpInputs) => void;
  /** Settings the visual follows: the `cvp.*` settings. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Which chart to draw first; defaults to `cvp.chart`. P, or the switch above the chart, changes it. */
  chart?: CvpChartKind;
  /** Draw the block's findings as a squiggle under its title. */
  showDiagnostics?: boolean;
  /** The findings to draw. Defaults to the block's own checks. */
  diagnostics?: readonly Diagnostic[];
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

/** The chart's scales, fixed for the length of a drag so a handle stays under the pointer. */
interface Axis {
  /** Units along the bottom, from zero. */
  units: number;
  /** Cost-volume-profit chart: cents up the side, from zero; and the gap between gridlines. */
  top: number;
  topStep: number;
  /** Profit-volume chart: cents above and below zero; and the gap between gridlines. */
  pvTop: number;
  pvBottom: number;
  pvStep: number;
}

interface CState {
  inputs: CvpInputs;
  axis: Axis;
  mode: CvpChartKind;
}

type Handle = "price" | "variable-cost" | "fixed" | "sales" | `mix-${number}`;

const MAX_W = 820;
const ROW_H = 18;
const FIGURES: CSSProperties = { fontVariantNumeric: "tabular-nums" };

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten that is at least `n`. For gridlines only. */
function niceStep(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n * (1 - 1e-9)) return m * p;
  return 10 * p;
}

/** Scales with a little room above the highest line: four gridlines up the cost-volume-profit chart, and the profit-volume chart's from its loss to its profit. */
function axisFor(inputs: CvpInputs, f: CvpFigures): Axis {
  const units = f.chartUnits;
  const price = approx(f.perUnit.price);
  const variable = approx(f.perUnit.variableCost);
  const fixed = inputs.fixedCosts;
  const highest = Math.max(units * price, fixed + units * variable, fixed, 100);
  const topStep = niceStep((highest * 1.05) / 4);
  const income = units * (price - variable) - fixed;
  const pvStep = niceStep((Math.max(Math.abs(income), fixed, 100) * 1.05) / 2);
  return {
    units,
    top: topStep * Math.max(1, Math.ceil((highest * 1.02) / topStep)),
    topStep,
    pvTop: pvStep * Math.max(1, Math.ceil((Math.max(income, 0) * 1.02) / pvStep)),
    pvBottom: pvStep * Math.max(1, Math.ceil((Math.max(fixed, -income, 0) * 1.02) / pvStep)),
    pvStep,
  };
}

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  /** The statement sits beside the chart (true) or below it. */
  side: boolean;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  chartEnd: number;
  mixTop: number;
  mixEnd: number;
  panelX: number;
  panelW: number;
  panelTop: number;
  tableTop: number;
}

function geometry(maxWidth: number, several: boolean): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 480;
  const side = width >= 680;
  const pad = narrow ? 14 : 22;
  const panelW = side ? 248 : width - 2 * pad - 16;
  const plotLeft = pad + (narrow ? 46 : 64);
  const plotRight = side ? width - pad - panelW - 40 : width - pad - 18;
  const plotTop = 118;
  const plotBottom = plotTop + (narrow ? 200 : 250);
  const chartEnd = plotBottom + 70;
  const mixTop = chartEnd + 6;
  const mixEnd = several ? mixTop + 62 : chartEnd;
  return {
    width,
    pad,
    narrow,
    side,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    chartEnd,
    mixTop,
    mixEnd,
    panelX: side ? width - pad - 8 - panelW : pad + 8,
    panelW,
    panelTop: side ? 80 : mixEnd + 14,
    tableTop: mixEnd + 10,
  };
}

/** A line on the panel: a label, a value, and an optional second value (per unit), with a rule above it when it is a total. */
interface PanelRow {
  key: string;
  label: string;
  value: string;
  value2: string;
  kind: "head" | "caption" | "row" | "total" | "sub" | "gap";
  /** Where the value sits: the statement's total column, or the panel's right edge. */
  column: "total" | "right";
}

const money = (cents: number, decimals: 0 | 2) => formatCents(cents, decimals);
/** Integer cents to the cent, as sales dollars at a point are shown. */
const dollars = (cents: number) => formatCents(cents, 2);
const perUnit = (cents: Fraction) => formatUnitAmount(cents, unitPlaces(cents));
/**
 * A figure with a sign written as the visual writes money: a negative one in
 * parentheses, (11.11%) and (580) as (20,000.00) is, so the figures beside
 * one another never mix two styles.
 */
const bracketed = (text: string) => (text.startsWith("-") ? `(${text.slice(1)})` : text);
/** A figure as a screen reader should say it: a negative one, in parentheses or with a minus, as "negative 9,200". */
const spoken = (text: string) => text.replace(/^\((.+)\)$/, "negative $1").replace(/^-(?=\d)/, "negative ");
/** A mix weight as the block writes it: whole units, a percentage, or a plain weight. From the value, so it follows a drag. */
const mixText = (inputs: CvpInputs, mix: Fraction) => (inputs.mixPercent ? formatPercentOf(mix) : formatQuantity(mix));

/** The panel beside the chart: the contribution format statement at the sales level, then the figures. */
function panelRows(inputs: CvpInputs, f: CvpFigures, opts: CvpSettings): PanelRow[] {
  const rows: PanelRow[] = [];
  let column: PanelRow["column"] = "total";
  const row = (key: string, label: string, value = "", value2 = "", kind: PanelRow["kind"] = "row") => rows.push({ key, label, value, value2, kind, column });
  const single = f.basis === "single";
  const level = f.level;
  if (level) {
    const s = level.statement;
    const decimals: 0 | 2 = [s.sales, s.variableCosts, s.margin, s.fixedCosts, s.income].some((c) => c % 100 !== 0) ? 2 : 0;
    row("statement", "Contribution format statement", "", "", "head");
    const at =
      inputs.sales!.kind === "units" ? `At ${formatQuantity(level.units)} units` : `At sales of ${money(inputs.sales!.cents, inputs.sales!.cents % 100 ? 2 : 0)}, ${formatQuantity(level.units)} units`;
    row("statement-at", at, single ? "Total" : "", single ? "Per unit" : "", "caption");
    const p = f.products[0]!;
    row("sales", "Sales", money(s.sales, decimals), single ? perUnit(p.price) : "");
    row("variable-costs", "Variable costs", money(s.variableCosts, decimals), single ? perUnit(p.variableCost) : "");
    row("margin", "Contribution margin", money(s.margin, decimals), single ? perUnit(p.margin) : "", "total");
    row("fixed-costs", "Fixed costs", money(s.fixedCosts, decimals));
    row("income", "Operating income", money(s.income, decimals), "", "total");
    row("gap-1", "", "", "", "gap");
  } else if (f.tooLarge.includes("statement")) {
    row("statement", "Contribution format statement", "", "", "head");
    row("statement-too-large", "At the sales level", "Too large");
    row("gap-1", "", "", "", "gap");
  } else if (single) {
    const p = f.products[0]!;
    row("per-unit", "Per unit", "", "", "head");
    row("sales", "Price", perUnit(p.price));
    row("variable-costs", "Variable cost", perUnit(p.variableCost));
    row("margin", "Contribution margin", perUnit(p.margin), "", "total");
    row("gap-1", "", "", "", "gap");
  }
  column = "right";
  if (f.composite) {
    row("composite", `Composite unit (${formatQuantity(f.composite.units)} units)`, "", "", "head");
    row("composite-price", "Price", perUnit(f.composite.price));
    row("composite-margin", "Contribution margin", perUnit(f.composite.margin));
    row("gap-2", "", "", "", "gap");
  }
  row("figures", "Break-even and margin of safety", "", "", "head");
  row("ratio", f.basis === "single" ? "Contribution margin ratio" : "Weighted contribution margin ratio", formatPercentOf(f.marginRatio));
  const be = f.breakEven;
  // What a missing figure says: too large to show, or none at all (no break-even).
  const missing = (part: CvpPart) => (f.tooLarge.includes(part) ? "Too large" : "None");
  row("break-even-units", "Break-even units", be ? formatQuantity(be.units) : missing("break-even"));
  row("break-even-sales", "Break-even sales", be ? dollars(be.sales) : missing("break-even"));
  if (inputs.target) {
    const t = f.target;
    const amount = inputs.target.cents;
    row("target", inputs.target.afterTax ? "Target profit after tax" : "Target profit", money(amount, amount % 100 ? 2 : 0));
    if (inputs.target.afterTax) row("target-before-tax", "Before tax", t ? money(t.beforeTaxShown, t.beforeTaxShown % 100 ? 2 : 0) : missing("target"), "", "sub");
    row("target-units", "Units", t ? formatQuantity(t.units) : missing("target"), "", "sub");
    row("target-sales", "Sales", t ? dollars(t.sales) : missing("target"), "", "sub");
  }
  if (level) {
    const m = f.marginOfSafety;
    const none = missing("break-even");
    row("safety", "Margin of safety", m ? bracketed(formatPercentOf(m.ratio)) : none);
    row("safety-units", "In units", m ? bracketed(formatQuantity(m.units)) : none, "", "sub");
    row("safety-dollars", "In sales dollars", m ? dollars(m.dollars) : none, "", "sub");
    row("leverage", "Operating leverage", f.leverage ? bracketed(formatRatio(f.leverage, opts.ratioDecimals)) : "N/A");
  }
  return rows;
}

const PANEL_H: Record<PanelRow["kind"], number> = { head: 22, caption: 18, row: ROW_H, total: ROW_H + 2, sub: ROW_H, gap: 10 };
const panelHeight = (rows: readonly PanelRow[]) => rows.reduce((h, r) => h + PANEL_H[r.kind], 0);

interface TitleProps {
  name: string;
  caption: string;
  width: number;
  theme: Theme;
}

/** The heading, which only changes when the block's name or products do: a memoised static part, so Dragology doesn't walk it on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, caption, width, theme }: TitleProps): Svgx {
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {`${name}: cost-volume-profit`}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {caption}
      </text>
    </g>
  );
}

/** A copy of the inputs with one product's price or variable cost changed. */
const withProduct = (inputs: CvpInputs, index: number, key: "price" | "variableCost" | "mix", value: Fraction): CvpInputs => ({
  ...inputs,
  products: inputs.products.map((p, i) => (i === index ? { ...p, [key]: value } : p)),
});

/** How far a mix divider moves weight per step: one unit, one percentage point, or a hundredth of a weight written with decimals. */
function mixStep(inputs: CvpInputs): Fraction {
  if (inputs.mixBasis === "units") return fraction(1);
  if (inputs.mixPercent) return fraction(1, 100);
  return inputs.products.every((p) => p.mix!.den === 1n) ? fraction(1) : fraction(1, 100);
}

/** Moves `steps` steps of weight from product `index + 1` to product `index`, keeping each at least one step. Undefined when it can't move. */
function moveMix(inputs: CvpInputs, index: number, steps: number): CvpInputs | undefined {
  const step = mixStep(inputs);
  const a = inputs.products[index]!.mix!;
  const b = inputs.products[index + 1]!.mix!;
  let k = steps;
  // The most each can give: down to one step.
  const room = (w: Fraction) => Math.floor(approx(w) / approx(step) + 1e-9) - 1;
  if (k > 0) k = Math.min(k, room(b));
  if (k < 0) k = Math.max(k, -room(a));
  if (k === 0) return undefined;
  const delta = mul(step, fraction(k));
  return withProduct(withProduct(inputs, index, "mix", add(a, delta)), index + 1, "mix", add(b, mul(delta, fraction(-1))));
}

/**
 * The furthest of `steps` steps a handle can take: `steps` itself when
 * `stateFor` gives a state for it, otherwise the largest number of steps in
 * the same direction that it does, found by halving. A handle can take every
 * step from none up to the end of its range and none past it, so this
 * depends only on `steps`, never on the steps a drag passed on the way.
 */
export function furthestStep(steps: number, valid: (steps: number) => boolean): number {
  if (steps === 0 || valid(steps)) return steps;
  const sign = Math.sign(steps);
  let lo = 0;
  let hi = Math.abs(steps);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (valid(sign * mid)) lo = mid;
    else hi = mid;
  }
  return sign * lo;
}

/**
 * A drag that turns pointer movement along one axis into whole steps of a
 * value, previewing each value once. The value is a function of where the
 * pointer is: past the end of a handle's range it holds at the end, however
 * many pointer events the drag took to get there.
 */
function stepDrag(d: DragSpecBuilder<CState>, axis: "x" | "y", perStep: number, stateFor: (steps: number) => CState | undefined, fallback: CState): DragSpec<CState> {
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    const states = new Map<number, CState | undefined>();
    const stateAt = (steps: number) => {
      if (!states.has(steps)) states.set(steps, stateFor(steps));
      return states.get(steps);
    };
    let origin: number | undefined;
    return (frame) => {
      const at = axis === "x" ? frame.pointer.x : frame.pointer.y;
      origin ??= at;
      // Up and right raise the value.
      const moved = axis === "x" ? at - origin : origin - at;
      const steps = furthestStep(Math.round(moved / perStep), (k) => stateAt(k) !== undefined);
      const s = stateAt(steps) ?? fallback;
      const preview = () => {
        let p = previews.get(steps);
        if (!p) previews.set(steps, (p = renderStateReadOnly(ctx, s)));
        return p;
      };
      return { preview, dropState: s, gap: 0 };
    };
  });
}

/** The value a key press or drag of `steps` steps gives a handle, or undefined when it can't move there. */
function stepped(state: CState, handle: Handle, steps: number, opts: CvpSettings, f: CvpFigures, clampToAxis: boolean): CvpInputs | undefined {
  const { inputs, axis, mode } = state;
  const X = axis.units;
  if (handle === "price" || handle === "variable-cost") {
    const p = inputs.products[0]!;
    const key = handle === "price" ? "price" : "variableCost";
    const was = p[key];
    let next = add(was, fraction(steps * opts.priceStep));
    const low = handle === "price" ? fraction(opts.priceStep) : ZERO;
    if (compare(next, low) < 0) next = compare(was, low) < 0 ? was : low;
    if (clampToAxis) {
      // Keep the line's right end on the chart: revenue, total cost or operating income at the chart's width.
      const fixedNow = inputs.fixedCosts;
      const end = (v: Fraction) => {
        const priceNow = handle === "price" ? v : p.price;
        const costNow = handle === "price" ? p.variableCost : v;
        if (mode === "profit-volume") return X * (approx(priceNow) - approx(costNow)) - fixedNow;
        return handle === "price" ? X * approx(v) : fixedNow + X * approx(v);
      };
      const top = mode === "profit-volume" ? axis.pvTop : axis.top;
      if (end(next) > top && steps > 0) return undefined;
    }
    if (compare(next, was) === 0) return undefined;
    return withProduct(inputs, 0, key, next);
  }
  if (handle === "fixed") {
    let next = inputs.fixedCosts + steps * opts.fixedStep;
    if (next < 0) next = inputs.fixedCosts > 0 ? 0 : inputs.fixedCosts;
    if (clampToAxis && next > (mode === "profit-volume" ? axis.pvBottom : axis.top)) return undefined;
    return next === inputs.fixedCosts ? undefined : { ...inputs, fixedCosts: next };
  }
  if (handle === "sales") {
    const sales = inputs.sales;
    if (!sales) return undefined;
    if (sales.kind === "units") {
      let next = sales.units + steps * opts.unitStep;
      next = Math.max(Math.min(next, Math.max(X, sales.units)), Math.min(sales.units, opts.unitStep));
      return next === sales.units || next <= 0 ? undefined : { ...inputs, sales: { kind: "units", units: next } };
    }
    let next = sales.cents + steps * opts.fixedStep;
    const most = Math.max(sales.cents, Math.floor(X * approx(f.perUnit.price)));
    next = Math.max(Math.min(next, most), Math.min(sales.cents, opts.fixedStep));
    return next === sales.cents || next <= 0 ? undefined : { ...inputs, sales: { kind: "dollars", cents: next } };
  }
  const index = Number(handle.slice("mix-".length));
  return moveMix(inputs, index, steps);
}

/** The ends of a handle's range, for Home and End, where it has them. */
function rangeEnd(state: CState, handle: Handle, end: "home" | "end", opts: CvpSettings, f: CvpFigures): CvpInputs | undefined {
  const { inputs } = state;
  if (handle === "variable-cost" && end === "home") return compare(inputs.products[0]!.variableCost, ZERO) === 0 ? undefined : withProduct(inputs, 0, "variableCost", ZERO);
  if (handle === "fixed" && end === "home") return inputs.fixedCosts === 0 ? undefined : { ...inputs, fixedCosts: 0 };
  if (handle === "sales" && inputs.sales?.kind === "units") {
    const units = end === "home" ? opts.unitStep : Math.max(state.axis.units, opts.unitStep);
    return units === inputs.sales.units ? undefined : { ...inputs, sales: { kind: "units", units } };
  }
  if (handle.startsWith("mix-")) return stepped(state, handle, end === "end" ? 1e9 : -1e9, opts, f, false);
  return undefined;
}

/** A mix divider moves along the bar, so its buttons are arrows. */
const MIX_STEPS = namedSteps({ x: ["Move left", "Move right"], y: false });

function makeDraggable(
  maxWidth: number,
  name: string,
  opts: CvpSettings,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRender: { current: (() => void) | undefined },
  targetSize: number | undefined,
): Draggable<CState> {
  // The touch area of each handle (WCAG 2.5.8, `touch.handleSize`).
  const hs = handleArea(targetSize);
  return ({ state, d, draggedId }) => {
    onRender.current?.();
    const { inputs, axis, mode } = state;
    const several = !inputs.single;
    const g = geometry(maxWidth, several);
    const width = g.width;
    const f = cvpFigures(inputs, opts);
    const pv = mode === "profit-volume";
    const X = axis.units;
    const plotW = g.plotRight - g.plotLeft;
    const plotH = g.plotBottom - g.plotTop;
    const perUnitX = plotW / X;
    const xAt = (units: number) => g.plotLeft + Math.max(0, Math.min(X, units)) * perUnitX;
    const perCent = pv ? plotH / (axis.pvTop + axis.pvBottom) : plotH / axis.top;
    const zeroY = pv ? g.plotTop + axis.pvTop * perCent : g.plotBottom;
    const low = pv ? -axis.pvBottom : 0;
    const high = pv ? axis.pvTop : axis.top;
    const yAt = (cents: number) => zeroY - Math.max(low, Math.min(high, cents)) * perCent;
    const z = (id: string) => (draggedId === id ? "/1" : 6);

    const price = approx(f.perUnit.price);
    const variable = approx(f.perUnit.variableCost);
    const margin = price - variable;
    const fixed = inputs.fixedCosts;
    /** A straight line from (0, a) to (X, b) in cents, cut where it leaves the chart. */
    const segment = (a: number, b: number): [number, number, number, number] => {
      let x2 = X;
      let y2 = b;
      if (b > high && b !== a) [x2, y2] = [(X * (high - a)) / (b - a), high];
      if (b < low && b !== a) [x2, y2] = [(X * (low - a)) / (b - a), low];
      return [xAt(0), yAt(a), xAt(x2), yAt(y2)];
    };
    const path = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${xAt(x).toFixed(1)} ${yAt(y).toFixed(1)}`).join("L")}Z`;

    // Break-even along the bottom, where it is on the chart.
    const be = f.breakEven;
    const beUnits = be ? approx(be.exactUnits) : Infinity;
    const beOn = beUnits <= X;
    const crossAt = Math.min(beUnits, X);
    const lineAt = (units: number) => (pv ? units * margin - fixed : units * price);
    const costAt = (units: number) => fixed + units * variable;
    // Loss before break-even, profit after: four points each, so the shapes blend between any two states.
    const lossArea = pv
      ? path([[0, 0], [0, -fixed], [crossAt, lineAt(crossAt)], [crossAt, 0]])
      : path([[0, 0], [0, fixed], [crossAt, costAt(crossAt)], [crossAt, lineAt(crossAt)]]);
    const profitArea = pv
      ? path([[crossAt, 0], [crossAt, lineAt(crossAt)], [X, Math.max(0, lineAt(X))], [X, 0]])
      : path([[crossAt, lineAt(crossAt)], [X, Math.max(lineAt(X), costAt(X))], [X, costAt(X)], [crossAt, costAt(crossAt)]]);
    // Each area's label sits inside it, part way along and midway between its edges, where the fixed costs line doesn't run; it is left out where the area is too small to hold it.
    const lossX = (pv ? 0.4 : 0.6) * crossAt;
    const profitX = crossAt + 0.6 * (X - crossAt);
    const between = (x: number): [number, number] => (pv ? [lineAt(x), 0] : [lineAt(x), costAt(x)]);
    const lossLabel: [number, number] = [lossX, (between(lossX)[0] + between(lossX)[1]) / 2];
    const profitLabel: [number, number] = [profitX, (between(profitX)[0] + between(profitX)[1]) / 2];
    const roomy = (x: number, span: number) => Math.abs(yAt(between(x)[0]) - yAt(between(x)[1])) >= 14 && span * perUnitX >= 44;
    const hasProfit = beOn && roomy(profitX, X - crossAt);
    const hasLoss = roomy(lossX, crossAt);
    /** A background-coloured outline, so text over a line or an area stays readable. */
    const halo = { stroke: theme.surface, strokeWidth: 3, strokeLinejoin: "round", paintOrder: "stroke" } as const;

    const levelUnits = f.level ? approx(f.level.units) : undefined;
    const targetUnits = f.target ? approx(f.target.exactUnits) : undefined;

    // Gridlines: money up the side, units along the bottom.
    const ySteps: number[] = [];
    const yStep = pv ? axis.pvStep : axis.topStep;
    for (let v = low; v <= high + 1e-6; v += yStep) ySteps.push(Math.round(v));
    const xStep = niceStep(X / (g.narrow ? 3 : 5));
    const xTicks: number[] = [];
    for (let u = 0; u <= X + 1e-9; u += xStep) xTicks.push(Math.round(u));
    const compact = (cents: number) => {
      if (!g.narrow) return formatCents(cents, 0);
      const a = Math.abs(cents) / 100;
      const text = a >= 1e6 ? `${+(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}k` : String(Math.round(a));
      return cents < 0 ? `(${text})` : text;
    };

    const hint = (keys: string, what: string) => (editable ? `. Drag it, press the ${keys} arrow keys, or click it for buttons, to change ${what}.` : "");
    const slider = (handle: Handle, label: string, value: number, min: number, max: number, text: string) => ({
      ...(editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...(handle.startsWith("mix-") ? MIX_STEPS : STEPS),
        "data-entrypad-handle": handle,
        // Dragology blends every attribute but data ones, and the value text changes between strings, so the shell copies it across.
        ...mirroredAria("valuetext", text),
        tabIndex: 0,
        role: "slider",
        // A fixed name per handle (never two different strings); the value is in aria-valuenow and the value text.
        "aria-label": label,
        "aria-valuenow": value,
        "aria-valuemin": min,
        "aria-valuemax": max,
      }),
    });
    const dragOn = (handle: Handle, along: "x" | "y", perStep: number) =>
      editable && {
        dragologyOnDrag: () =>
          stepDrag(
            d,
            along,
            Math.max(0.5, perStep),
            (steps) => {
              if (steps === 0) return state;
              const next = stepped(state, handle, steps, opts, f, true);
              return next && { ...state, inputs: next };
            },
            state,
          ),
      };

    const rows = panelRows(inputs, f, opts);
    const caption = inputs.single ? "One product" : `${inputs.products.length} products in ${inputs.mixBasis === "units" ? "a units mix" : "a sales-dollar mix"}`;
    const showPrice = inputs.single;
    const showVariable = inputs.single && !pv;
    const priceEnd = segment(pv ? -fixed : 0, lineAt(X));
    const costEnd = segment(fixed, costAt(X));

    // Pixels per step for each drag, from the chart's fixed scale.
    const pricePerStep = X * opts.priceStep * perCent;
    const fixedPerStep = opts.fixedStep * perCent;
    const salesPerStep = inputs.sales?.kind === "dollars" ? (opts.fixedStep / Math.max(price, 1e-9)) * perUnitX : opts.unitStep * perUnitX;

    // The mix bar, across the content width.
    const mixLeft = g.side ? g.plotLeft : g.pad + 8;
    const mixW = (g.side ? g.plotRight : width - g.pad - 8) - mixLeft;
    const mixBarTop = g.mixTop + 18;
    const mixBarH = 28;
    const shares = f.products.map((p) => approx(p.share));
    const starts = shares.map((_, i) => shares.slice(0, i).reduce((a, b) => a + b, 0));
    const mixPerStep = approx(mixStep(inputs)) / approx(inputs.products.reduce((t, p) => add(t, p.mix ?? ZERO), ZERO)) * mixW;

    // The product table.
    const level = f.level;
    const cols: [string, string, (i: number) => string][] = [
      ["Mix", "", (i) => mixText(inputs, inputs.products[i]!.mix!)],
      ["Price", "", (i) => perUnit(f.products[i]!.price)],
      ["Variable", "cost", (i) => perUnit(f.products[i]!.variableCost)],
      ["Break-even", "units", (i) => (be ? formatQuantity(be.products[i]!.units) : "None")],
      ["Break-even", "sales", (i) => (be ? dollars(be.products[i]!.sales) : "None")],
      ...(level
        ? ([
            ["Units", "sold", (i: number) => formatQuantity(level.productUnits[i]!)],
            ["Contribution", "margin", (i: number) => formatCents(level.products[i]!.margin, 2)],
          ] as [string, string, (i: number) => string][])
        : []),
    ];
    const tableRight = width - g.pad - 12;
    const productName = (name: string) => (name.length > (g.narrow ? 13 : 18) ? `${name.slice(0, g.narrow ? 12 : 17)}...` : name);
    // Every column, each as wide as its figures, while they fit; then without the mix, the price, the
    // variable cost and the units sold and margin, leaving the break-even point, before the type gets
    // smaller. A column left out keeps its place, empty, so every row draws the same texts.
    const tableFit = fitColumns(
      g.pad + 12,
      tableRight,
      ["Product", ...inputs.products.map((p) => productName(p.name))],
      // Only a mix of several products has the table, and only then the figures it lists.
      cols.map(([a, b, value]) => ({ head: [a, b], cells: several ? inputs.products.map((_, i) => value(i)) : [] })),
      [0, 1, 2, 5, 6].filter((c) => c < cols.length),
      [12, 11, 10.5],
    );
    const tableText = (c: number, text: string) => (tableFit.shown[c] ? text : "");

    const { height, tableTop } = layoutOf(g, rows, inputs.products.length, several);

    let panelY = g.panelTop;
    const panelRight = g.panelX + g.panelW;
    const totalRight = inputs.single && level ? panelRight - 70 : panelRight;

    return (
      <g>
        <rect width={width} height={height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="cvp-title">
          <rect width={width} height={60} fill="none" />
          {frames ? <TitleBlock name={name} caption={caption} width={width} theme={theme} /> : titleBlock({ name, caption, width, theme })}
        </g>
        {findings.length > 0 && (
          <path
            id="cvp-dx"
            data-entrypad-layer="diagnostics"
            transform={translate(width / 2 - 90, 40)}
            d={squiggle(180)}
            fill="none"
            stroke={theme[findings[0]!.severity]}
            strokeWidth={1.25}
          >
            <title>{findings.map((x) => x.message).join(". ")}</title>
          </path>
        )}

        <text id="cvp-chart-head" transform={translate(g.pad + 8, g.plotTop - 36)} fontSize={12} fontWeight={600} fill={theme.ink}>
          {pv ? "Operating income by units sold" : "Revenue and costs by units sold"}
        </text>
        {!pv && (
          <g id="cvp-legend" transform={translate(g.pad + 8, g.plotTop - 14)}>
            <line x1={0} x2={18} y1={-4} y2={-4} stroke={theme.accent} strokeWidth={2.25} />
            <text transform={translate(23, 0)} fontSize={11} fill={theme.muted}>
              Total revenue
            </text>
            <line x1={106} x2={124} y1={-4} y2={-4} stroke={theme.ink} strokeWidth={2} />
            <text transform={translate(129, 0)} fontSize={11} fill={theme.muted}>
              Total cost
            </text>
            <line x1={196} x2={214} y1={-4} y2={-4} stroke={theme.muted} strokeWidth={1.25} strokeDasharray="5 4" />
            <text transform={translate(219, 0)} fontSize={11} fill={theme.muted}>
              Fixed costs
            </text>
          </g>
        )}
        {pv && (
          <g id="cvp-legend-pv" transform={translate(g.pad + 8, g.plotTop - 14)}>
            <line x1={0} x2={18} y1={-4} y2={-4} stroke={theme.accent} strokeWidth={2.25} />
            <text transform={translate(23, 0)} fontSize={11} fill={theme.muted}>
              Operating income
            </text>
          </g>
        )}
        {ySteps.map((v, i) => (
          <g id={`cvp-y-${i}`} transform={translate(0, yAt(v))}>
            <line x1={g.plotLeft} x2={g.plotRight} y1={0} y2={0} stroke={theme.border} strokeWidth={0.75} />
            <text transform={translate(g.plotLeft - 12, 4)} textAnchor="end" fontSize={g.narrow ? 10 : 11} fill={theme.muted} style={FIGURES}>
              {compact(v)}
            </text>
          </g>
        ))}
        {xTicks.map((u, i) => (
          <g id={`cvp-x-${i}`} transform={translate(xAt(u), g.plotBottom)}>
            <line x1={0} x2={0} y1={0} y2={4} stroke={theme.ink} strokeWidth={1} />
            <text transform={translate(0, 16)} textAnchor="middle" fontSize={g.narrow ? 10 : 11} fill={theme.muted} style={FIGURES}>
              {formatQuantity(fraction(u))}
            </text>
          </g>
        ))}
        <line id="cvp-zero" dragologyZIndex={3} x1={g.plotLeft} x2={g.plotRight} y1={yAt(0)} y2={yAt(0)} stroke={theme.ink} strokeWidth={1} />
        <line id="cvp-side" x1={g.plotLeft} x2={g.plotLeft} y1={g.plotTop} y2={g.plotBottom} stroke={theme.ink} strokeWidth={1} />
        <text id="cvp-x-title" transform={translate((g.plotLeft + g.plotRight) / 2, g.plotBottom + 62)} textAnchor="middle" fontSize={11} fill={theme.muted}>
          {several ? "Units sold, all products at the mix" : "Units sold"}
        </text>

        <path id="cvp-loss-area" dragologyZIndex={1} d={lossArea} fill={theme.error} fillOpacity={0.08} stroke="none" />
        <path id="cvp-profit-area" dragologyZIndex={1} d={profitArea} fill={theme.accent} fillOpacity={0.1} stroke="none" />
        <text id="cvp-loss-label" dragologyZIndex={5} transform={translate(xAt(lossLabel[0]), yAt(lossLabel[1]) + 4)} textAnchor="middle" fontSize={11} fontWeight={600} fill={theme.error} {...halo}>
          {hasLoss ? "Loss" : ""}
        </text>
        <text id="cvp-profit-label" dragologyZIndex={5} transform={translate(xAt(profitLabel[0]), yAt(profitLabel[1]) + 4)} textAnchor="middle" fontSize={11} fontWeight={600} fill={theme.accent} {...halo}>
          {hasProfit ? "Profit" : ""}
        </text>

        {!pv && (
          <line id="cvp-fixed-line" dragologyZIndex={3} x1={xAt(0)} y1={yAt(fixed)} x2={xAt(X)} y2={yAt(fixed)} stroke={theme.muted} strokeWidth={1.25} strokeDasharray="5 4" />
        )}
        {!pv && <line id="cvp-cost-line" dragologyZIndex={4} x1={costEnd[0]} y1={costEnd[1]} x2={costEnd[2]} y2={costEnd[3]} stroke={theme.ink} strokeWidth={2} />}
        {!pv && <line id="cvp-revenue-line" dragologyZIndex={4} x1={priceEnd[0]} y1={priceEnd[1]} x2={priceEnd[2]} y2={priceEnd[3]} stroke={theme.accent} strokeWidth={2.25} />}
        {pv && <line id="cvp-income-line" dragologyZIndex={4} x1={priceEnd[0]} y1={priceEnd[1]} x2={priceEnd[2]} y2={priceEnd[3]} stroke={theme.accent} strokeWidth={2.25} />}
        {be && beOn && (
          <g id="cvp-break-even" dragologyZIndex={7} transform={translate(xAt(beUnits), yAt(pv ? 0 : approx(be.exactSales)))}>
            <title>{`Break-even: ${formatQuantity(be.units)} units, sales of ${dollars(be.sales)}`}</title>
            <circle r={5} fill={theme.surface} stroke={theme.ink} strokeWidth={1.75} />
            <text transform={translate(-8, pv ? -10 : -24)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.ink} {...halo}>
              {`Break-even ${formatQuantity(be.units)} units`}
            </text>
            <text transform={translate(-8, pv ? 18 : -10)} textAnchor="end" fontSize={11} fill={theme.ink} style={FIGURES} {...halo}>
              {`${dollars(be.sales)} of sales`}
            </text>
          </g>
        )}
        {targetUnits !== undefined && targetUnits <= X && f.target && (
          <g id="cvp-target" dragologyZIndex={3} transform={translate(xAt(targetUnits), 0)}>
            <title>{`Target: ${formatQuantity(f.target.units)} units, sales of ${dollars(f.target.sales)}`}</title>
            <line x1={0} x2={0} y1={g.plotTop + 30} y2={g.plotBottom} stroke={theme.muted} strokeWidth={1} strokeDasharray="1 3" />
            <text transform={translate(0, g.plotTop + 27)} textAnchor="middle" fontSize={10.5} fill={theme.muted} {...halo}>
              {`Target ${formatQuantity(f.target.units)}`}
            </text>
          </g>
        )}
        {levelUnits !== undefined && (
          <g id="cvp-sales-marker" dragologyZIndex={3} transform={translate(xAt(levelUnits), 0)}>
            <line x1={0} x2={0} y1={g.plotTop} y2={g.plotBottom} stroke={theme.ink} strokeWidth={1} strokeDasharray="4 3" />
          </g>
        )}
        {levelUnits !== undefined && be && f.marginOfSafety && (beOn || levelUnits <= X) && (
          <g id="cvp-safety" dragologyZIndex={3}>
            <title>{`Margin of safety: ${spoken(formatQuantity(f.marginOfSafety.units))} units, ${spoken(dollars(f.marginOfSafety.dollars))}, ${spoken(formatPercentOf(f.marginOfSafety.ratio))} of sales`}</title>
            <line x1={xAt(beUnits)} x2={xAt(levelUnits)} y1={g.plotTop + 11} y2={g.plotTop + 11} stroke={theme.ink} strokeWidth={1} />
            <line x1={xAt(beUnits)} x2={xAt(beUnits)} y1={g.plotTop + 7} y2={g.plotTop + 15} stroke={theme.ink} strokeWidth={1} />
            <line x1={xAt(levelUnits)} x2={xAt(levelUnits)} y1={g.plotTop + 7} y2={g.plotTop + 15} stroke={theme.ink} strokeWidth={1} />
            <text transform={translate((xAt(beUnits) + xAt(levelUnits)) / 2, g.plotTop + 4)} textAnchor="middle" fontSize={10.5} fill={theme.ink} {...halo}>
              {`Margin of safety ${bracketed(formatQuantity(f.marginOfSafety.units))}`}
            </text>
          </g>
        )}

        {showPrice && (
          <g
            id="cvp-handle-price"
            dragologyZIndex={z("cvp-handle-price")}
            transform={translate(priceEnd[2], priceEnd[3])}
            {...slider("price", "Price per unit", approx(inputs.products[0]!.price) / 100, opts.priceStep / 100, (approx(inputs.products[0]!.price) / 100) * 2, `${perUnit(inputs.products[0]!.price)} dollars a unit`)}
            {...dragOn("price", "y", pricePerStep)}
          >
            <title>{`Price, ${perUnit(inputs.products[0]!.price)} a unit${hint("up or down", "the price")}`}</title>
            <circle r={hs / 2} fill="transparent" />
            <circle r={6.5} fill={theme.surface} stroke={theme.accent} strokeWidth={2} />
          </g>
        )}
        {showVariable && (
          <g
            id="cvp-handle-variable-cost"
            dragologyZIndex={z("cvp-handle-variable-cost")}
            transform={translate(costEnd[2], costEnd[3])}
            {...slider("variable-cost", "Variable cost per unit", approx(inputs.products[0]!.variableCost) / 100, 0, (approx(inputs.products[0]!.price) / 100) * 2, `${perUnit(inputs.products[0]!.variableCost)} dollars a unit`)}
            {...dragOn("variable-cost", "y", pricePerStep)}
          >
            <title>{`Variable cost, ${perUnit(inputs.products[0]!.variableCost)} a unit${hint("up or down", "the variable cost")}`}</title>
            <circle r={hs / 2} fill="transparent" />
            <rect transform={translate(-6, -6)} width={12} height={12} fill={theme.surface} stroke={theme.ink} strokeWidth={2} />
          </g>
        )}
        <g
          id="cvp-handle-fixed"
          dragologyZIndex={z("cvp-handle-fixed")}
          transform={translate(xAt(0), yAt(pv ? -fixed : fixed))}
          {...slider("fixed", "Fixed costs", fixed / 100, 0, (pv ? axis.pvBottom : axis.top) / 100, `${formatCents(fixed, fixed % 100 ? 2 : 0)} dollars`)}
          {...(editable && {
            dragologyOnDrag: () =>
              stepDrag(
                d,
                "y",
                Math.max(0.5, fixedPerStep),
                (steps) => {
                  if (steps === 0) return state;
                  // In the profit-volume chart the handle is at minus fixed costs, so up lowers them.
                  const next = stepped(state, "fixed", pv ? -steps : steps, opts, f, true);
                  return next && { ...state, inputs: next };
                },
                state,
              ),
          })}
        >
          <title>{`Fixed costs, ${formatCents(fixed, fixed % 100 ? 2 : 0)}${hint("up or down", "fixed costs")}`}</title>
          <circle r={hs / 2} fill="transparent" />
          <rect transform={translate(-7, -5)} width={14} height={10} rx={2} fill={theme.surface} stroke={theme.muted} strokeWidth={2} />
        </g>
        {inputs.sales && levelUnits !== undefined && (
          <g
            id="cvp-handle-sales"
            dragologyZIndex={z("cvp-handle-sales")}
            transform={translate(xAt(levelUnits), g.plotBottom + 38)}
            {...slider(
              "sales",
              "Sales level",
              inputs.sales.kind === "units" ? inputs.sales.units : inputs.sales.cents / 100,
              inputs.sales.kind === "units" ? opts.unitStep : opts.fixedStep / 100,
              inputs.sales.kind === "units" ? Math.max(X, inputs.sales.units) : Math.max((X * price) / 100, inputs.sales.cents / 100),
              inputs.sales.kind === "units" ? `${formatQuantity(fraction(inputs.sales.units))} units` : `${formatCents(inputs.sales.cents, inputs.sales.cents % 100 ? 2 : 0)} dollars of sales`,
            )}
            {...dragOn("sales", "x", salesPerStep)}
          >
            <title>{`Sales level, ${inputs.sales.kind === "units" ? `${formatQuantity(fraction(inputs.sales.units))} units` : formatCents(inputs.sales.cents, inputs.sales.cents % 100 ? 2 : 0)}${hint("left or right", "the sales level")}`}</title>
            {hitArea(-40, -hs / 2, 80, hs)}
            <rect transform={translate(-40, -11)} width={80} height={22} rx={11} fill={theme.surface} stroke={theme.ink} strokeWidth={1.5} />
            <text transform={translate(0, 4)} textAnchor="middle" fontSize={11} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {inputs.sales.kind === "units" ? formatQuantity(fraction(inputs.sales.units)) : `$${formatCents(inputs.sales.cents, 0)}`}
            </text>
          </g>
        )}

        {several && (
          <text id="cvp-mix-head" transform={translate(mixLeft, g.mixTop + 10)} fontSize={12} fontWeight={600} fill={theme.ink}>
            {inputs.mixBasis === "units" ? "Sales mix, in units" : "Sales mix, as shares of sales dollars"}
          </text>
        )}
        {several &&
          inputs.products.map((p, i) => (
            <g id={`cvp-mix-${i}`} transform={translate(mixLeft + starts[i]! * mixW, mixBarTop)}>
              <title>{`${p.name}: mix ${mixText(inputs, p.mix!)}, ${formatPercentOf(f.products[i]!.share)} of the ${inputs.mixBasis === "units" ? "units" : "sales dollars"}`}</title>
              <rect width={Math.max(1, shares[i]! * mixW)} height={mixBarH} fill={i % 2 ? theme.surface : theme.accentSoft} stroke={theme.accent} strokeWidth={1} />
              <text transform={translate(8, 18)} fontSize={11} fill={theme.ink}>
                {segmentLabel(p.name, mixText(inputs, p.mix!), shares[i]! * mixW)}
              </text>
            </g>
          ))}
        {several &&
          editable &&
          inputs.products.slice(0, -1).map((p, i) => {
            const id = `cvp-divider-${i}`;
            const next = inputs.products[i + 1]!;
            const total = inputs.products.reduce((t, x) => add(t, x.mix!), ZERO);
            return (
              <g
                id={id}
                dragologyZIndex={z(id)}
                transform={translate(mixLeft + (starts[i]! + shares[i]!) * mixW, mixBarTop + mixBarH / 2)}
                {...slider(`mix-${i}`, `Mix between ${p.name} and ${next.name}`, approx(p.mix!), approx(mixStep(inputs)), approx(total), `${p.name} ${mixText(inputs, p.mix!)}, ${next.name} ${mixText(inputs, next.mix!)}`)}
                {...dragOn(`mix-${i}`, "x", mixPerStep)}
              >
                <title>{`Mix between ${p.name} (${mixText(inputs, p.mix!)}) and ${next.name} (${mixText(inputs, next.mix!)})${hint("left or right", "the mix")}`}</title>
                <rect transform={translate(-hs / 2, -mixBarH / 2 - 6)} width={hs} height={mixBarH + 12} fill="transparent" />
                <rect transform={translate(-3.5, -mixBarH / 2 - 4)} width={7} height={mixBarH + 8} rx={3} fill={theme.surface} stroke={theme.ink} strokeWidth={1.5} />
              </g>
            );
          })}

        {rows.map((r) => {
          const y = panelY;
          panelY += PANEL_H[r.kind];
          const head = r.kind === "head";
          const caption = r.kind === "caption";
          const indent = r.kind === "sub" ? 12 : 0;
          return (
            <g id={`cvp-row-${r.key}`} transform={translate(g.panelX, y)}>
              <line x1={0} x2={g.panelW} y1={1} y2={1} stroke={theme.ink} strokeWidth={0.75} strokeOpacity={r.kind === "total" ? 1 : 0} />
              <text transform={translate(indent, head ? 16 : 13)} fontSize={head ? 12 : caption ? 11 : 12} fontWeight={head || r.kind === "total" ? 600 : 400} fill={caption ? theme.muted : theme.ink}>
                {r.label}
              </text>
              <text
                id={`cvp-value-${r.key}`}
                transform={translate((r.column === "total" ? totalRight : panelRight) - g.panelX, head ? 16 : 13)}
                textAnchor="end"
                fontSize={caption ? 11 : 12}
                fontWeight={r.kind === "total" ? 600 : 400}
                fill={caption ? theme.muted : theme.ink}
                style={FIGURES}
              >
                {r.value}
              </text>
              <text transform={translate(g.panelW, head ? 16 : 13)} textAnchor="end" fontSize={caption ? 11 : 12} fill={caption ? theme.muted : theme.ink} style={FIGURES}>
                {r.value2}
              </text>
            </g>
          );
        })}

        {several && (
          <g id="cvp-table-head" transform={translate(0, tableTop)}>
            <line x1={g.pad + 8} x2={tableRight + 4} y1={30} y2={30} stroke={theme.ink} strokeWidth={0.75} />
            <text transform={translate(g.pad + 12, 24)} fontSize={tableFit.size - 1} fontWeight={600} fill={theme.muted}>
              Product
            </text>
          </g>
        )}
        {several &&
          cols.map(([a, b], c) => (
            <g id={`cvp-table-col-${c}`} transform={translate(tableFit.right[c]!, tableTop)}>
              <text transform={translate(0, 10)} textAnchor="end" fontSize={tableFit.size - 1} fontWeight={600} fill={theme.muted}>
                {tableText(c, a)}
              </text>
              <text transform={translate(0, 24)} textAnchor="end" fontSize={tableFit.size - 1} fontWeight={600} fill={theme.muted}>
                {tableText(c, b)}
              </text>
            </g>
          ))}
        {several &&
          inputs.products.map((p, i) => (
            <g id={`cvp-product-${i}`} transform={translate(0, tableTop + 34 + i * 20)}>
              <title>{productSummary(i, inputs, f)}</title>
              <text transform={translate(g.pad + 12, 14)} fontSize={tableFit.size} fill={theme.ink}>
                {productName(p.name)}
              </text>
              {cols.map(([, , value], c) => (
                <text transform={translate(tableFit.right[c]!, 14)} textAnchor="end" fontSize={tableFit.size} fill={theme.ink} style={FIGURES}>
                  {tableText(c, value(i))}
                </text>
              ))}
            </g>
          ))}
      </g>
    );
  };
}

/** A mix segment's label: the name and weight when they fit, the weight alone when only that fits, else nothing (its title has both). */
function segmentLabel(name: string, weight: string, width: number): string {
  const fits = (text: string) => 16 + text.length * 6 <= width;
  if (fits(`${name} ${weight}`)) return `${name} ${weight}`;
  return fits(weight) ? weight : "";
}

/** One product's figures in a sentence, for its row's title and the screen reader table. */
function productSummary(i: number, inputs: CvpInputs, f: CvpFigures): string {
  const p = inputs.products[i]!;
  const be = f.breakEven;
  const parts = [
    `${p.name}: mix ${mixText(inputs, p.mix!)}`,
    `price ${perUnit(p.price)}, variable cost ${perUnit(p.variableCost)}`,
    be ? `break-even ${formatQuantity(be.products[i]!.units)} units, ${dollars(be.products[i]!.sales)}` : "no break-even",
  ];
  if (f.level) parts.push(`at the sales level ${formatQuantity(f.level.productUnits[i]!)} units, contribution margin ${formatCents(f.level.products[i]!.margin, 2)}`);
  return parts.join("; ");
}

/** Every figure the chart shows, as tables for screen readers. */
function ScreenReaderTables({ name, inputs, f, opts }: { name: string; inputs: CvpInputs; f: CvpFigures; opts: CvpSettings }) {
  const rows = panelRows(inputs, f, opts).filter((r) => r.kind !== "gap" && r.kind !== "head" && r.kind !== "caption");
  return (
    <div style={SR_ONLY}>
      <table>
        <caption>{`${name}: cost-volume-profit figures`}</caption>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              {/* Said as "negative 9,200": a screen reader skips the parentheses the drawing puts round a loss. */}
              <td>{spoken(r.value)}</td>
              {f.basis === "single" && f.level && <td>{spoken(r.value2)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {!inputs.single && (
        <table>
          <caption>{`${name}: products`}</caption>
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col">Mix</th>
              <th scope="col">Price</th>
              <th scope="col">Variable cost</th>
              <th scope="col">Break-even units</th>
              <th scope="col">Break-even sales</th>
              {f.level && <th scope="col">Units sold</th>}
              {f.level && <th scope="col">Contribution margin</th>}
            </tr>
          </thead>
          <tbody>
            {inputs.products.map((p, i) => (
              <tr key={p.name}>
                <th scope="row">{p.name}</th>
                <td>{mixText(inputs, p.mix!)}</td>
                <td>{perUnit(p.price)}</td>
                <td>{perUnit(p.variableCost)}</td>
                <td>{f.breakEven ? formatQuantity(f.breakEven.products[i]!.units) : "None"}</td>
                <td>{f.breakEven ? dollars(f.breakEven.products[i]!.sales) : "None"}</td>
                {f.level && <td>{formatQuantity(f.level.productUnits[i]!)}</td>}
                {f.level && <td>{spoken(formatCents(f.level.products[i]!.margin, 2))}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const DEFAULTS = defaultSettings();
const EMPTY_BOOK: Book = { chart: [], entries: [], settings: { standard: "us-gaap", currency: "USD", decimals: 0 } };

/**
 * A cost-volume-profit chart for a `cvp` block: total revenue, total cost
 * and fixed costs against units sold, with break-even, the profit and loss
 * areas, the sales level and its margin of safety, and the target; or, in
 * the profit-volume view, operating income against units. Beside it, the
 * contribution format statement and the figures; with several products, a
 * mix bar and a product table. Drag the price, variable cost, fixed costs,
 * sales level or a mix divider (or focus one and use the arrow keys);
 * `onChange` gets the new inputs, for `cvpChanges` to write back.
 */
export function CvpChart(props: CvpChartProps) {
  const { model, onChange, showDiagnostics = false, maxWidth = 1200, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const inputs = model.data;
  const name = model.name ?? "Cost-volume-profit";
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  // Keyed by content: a host that parses its text again hands over new objects with the same meaning, which mustn't redraw everything.
  const optsKey = JSON.stringify(cvpSettings(settings));
  const opts = useMemo<CvpSettings>(() => JSON.parse(optsKey), [optsKey]);
  const initialMode = props.chart ?? opts.chart;
  const [mode, setMode] = useState<CvpChartKind>(initialMode);
  useEffect(() => setMode(initialMode), [initialMode]);

  const found = !showDiagnostics
    ? []
    : props.diagnostics
      ? props.diagnostics.filter((x) => x.target.source && x.target.source.from >= model.source.from && x.target.source.to <= model.source.to)
      : diagnoseModels([model], EMPTY_BOOK, settings);
  const findingsKey = JSON.stringify(found.map((x) => [x.code, x.severity, x.message]));
  // Only the severity and message are drawn, so findings with the same ones are the same findings.
  const findings = useMemo(() => found, [findingsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = meaning(inputs);
  const figures = useMemo(() => cvpFigures(inputs, opts), [key, opts]); // eslint-disable-line react-hooks/exhaustive-deps
  const axis = useMemo(() => axisFor(inputs, figures), [figures]); // eslint-disable-line react-hooks/exhaustive-deps
  const keepFocus = useFocusKeeper(wrapper);

  // The state Dragology last dropped. When the host writes the change into
  // its text and hands back a block that means the same, this very object
  // is the state again, so Dragology sees nothing new and doesn't spring a
  // second time (the workaround dcf-visual logged).
  const dropped = useRef<CState | null>(null);
  const state = useMemo<CState>(() => {
    const was = dropped.current;
    if (was && was.mode === mode && meaning(was.inputs) === key && sameAxis(was.axis, axis)) return was;
    return { inputs, axis, mode };
  }, [key, axis, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const handlers = {
    onKeyDown: (e: KeyboardEvent) => {
      if ((e.key === "p" || e.key === "P") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setMode((m) => (m === "profit-volume" ? "cost-volume-profit" : "profit-volume"));
        return;
      }
      if (!editable) return;
      const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle") as Handle | undefined;
      if (!handle) return;
      const up = e.key === "ArrowUp" || e.key === "ArrowRight";
      const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
      const ends = e.key === "Home" || e.key === "End";
      if (!up && !down && !ends) return;
      e.preventDefault();
      e.stopPropagation();
      const next = ends
        ? rangeEnd(state, handle, e.key === "Home" ? "home" : "end", opts, figures)
        : stepped(state, handle, (up ? 1 : -1) * (e.shiftKey ? 10 : 1), opts, figures, false);
      if (!next) return;
      onChange?.(next);
      keepFocus(`[data-entrypad-handle="${handle}"]`);
    },
  };

  // Drawings are counted through a ref, so a new counting function never redraws the visual.
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const draggable = useMemo(
    () => makeDraggable(maxWidth, name, opts, findings, theme, staticPartsAsComponents, editable, onRender, props.targetSize),
    [maxWidth, name, opts, findings, theme, staticPartsAsComponents, editable, props.targetSize],
  );
  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const droppedState = useLatest((s: CState) => {
    dropped.current = s;
    if (meaning(s.inputs) !== key) onChange?.(s.inputs);
  });
  const dragStatus = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));
  const g = geometry(maxWidth, !inputs.single);
  const label = `Cost-volume-profit, ${name}`;
  // The drawing's height depends on the panel and the product table; draw once to measure it the same way the draggable does.
  const height = useMemo(() => drawnHeight(maxWidth, inputs, figures, opts), [maxWidth, inputs, figures, opts]);

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  const redraw = useRedrawKey([model], animateChanges);
  if (props.staticRender) return staticSvg(draggable, state, g.width, height, theme, label);

  const button = (pressed: boolean): CSSProperties => ({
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
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%" }}>
          <div role="group" aria-label="Chart" style={{ display: "inline-flex", gap: 4, margin: "0 0 8px" }}>
            {(["cost-volume-profit", "profit-volume"] as const).map((m) => (
              <button key={m} type="button" data-entrypad-chart={m} aria-pressed={mode === m} title="P switches the chart" style={button(mode === m)} onClick={() => setMode(m)}>
                {m === "cost-volume-profit" ? "Cost-volume-profit" : "Profit-volume"}
              </button>
            ))}
          </div>
          <DraggableRenderer<CState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={height}
            onDropState={droppedState}
            onDragStatus={dragStatus}
          />
          <ScreenReaderTables name={name} inputs={inputs} f={figures} opts={opts} />
        </div>
      )}
    </VisualShell>
  );
}

/** Everything about a block that the drawing depends on, as a string: two blocks with the same meaning draw the same. Source ranges and spelling are left out. */
function meaning(inputs: CvpInputs): string {
  const f = (x: Fraction | undefined) => (x ? `${x.num}/${x.den}` : "");
  return JSON.stringify([
    inputs.single,
    inputs.mixBasis,
    inputs.mixPercent,
    inputs.products.map((p) => [p.name, f(p.price), f(p.variableCost), f(p.mix)]),
    inputs.fixedCosts,
    inputs.sales ?? null,
    inputs.target ?? null,
    inputs.tax ?? null,
    inputs.capacity ?? null,
  ]);
}

const sameAxis = (a: Axis, b: Axis) => a.units === b.units && a.top === b.top && a.pvTop === b.pvTop && a.pvBottom === b.pvBottom;

/** Where the product table starts (below the mix bar and the panel, whichever ends lower) and how tall the drawing is. */
function layoutOf(g: Geometry, rows: readonly PanelRow[], products: number, several: boolean): { tableTop: number; height: number } {
  const panelEnd = g.panelTop + panelHeight(rows);
  const tableTop = Math.max(g.side ? g.tableTop : 0, panelEnd + 12);
  const tableEnd = several ? tableTop + 34 + products * 20 : 0;
  return { tableTop, height: Math.max(panelEnd, tableEnd, g.mixEnd, g.chartEnd) + g.pad + 4 };
}

/** The drawing's height, as the draggable lays it out. */
function drawnHeight(maxWidth: number, inputs: CvpInputs, f: CvpFigures, opts: CvpSettings): number {
  const several = !inputs.single;
  return layoutOf(geometry(maxWidth, several), panelRows(inputs, f, opts), inputs.products.length, several).height;
}
