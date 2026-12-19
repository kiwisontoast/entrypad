import { defaultChart, defaultSettings, diagnoseModels, formatCents } from "@entrypad/core";
import type { Book, Diagnostic, EntrypadSettings, Model } from "@entrypad/core";
import { useHighlight } from "@entrypad/react";
import type { InteractionProps, StaticProps, Theme } from "@entrypad/react";
import {
  closestWith,
  DRAG_HANDLE,
  DraggableRenderer,
  fixedLines,
  handleArea,
  KEEP_CLICKS,
  mirroredAria,
  namedSteps,
  outOfTabOrder,
  renderStateReadOnly,
  resolveTheme,
  squiggle,
  SR_ONLY,
  staticSvg,
  translate,
  useDragReporter,
  useFocusKeeper,
  useLatest,
  useRedrawKey,
  VisualShell,
  wrapLines,
} from "@entrypad/react/pack-kit";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "@entrypad/react/pack-kit";
import { memo, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { add, compare, div, fraction, mul, roundHalfUp, ZERO } from "../exact.js";
import type { Fraction } from "../exact.js";
import { formatQuantity, formatUnitAmount } from "../quantity.js";
import { standardCostEntries, standardCostShorthand } from "../variance/entries.js";
import { actualFor } from "../variance/read.js";
import type { LaborActual, MaterialActual, StandardCostInputs } from "../variance/read.js";
import { varianceSettings } from "../variance/settings.js";
import type { VarianceSettings } from "../variance/settings.js";
import { formatVariance, variances, wholeDollars } from "../variance/variances.js";
import type { ElementTotal, LaborVariances, MaterialVariances, OverheadVariances, Variance, VarianceFigures } from "../variance/variances.js";
import { fitTitle, widest } from "./fit.js";

export interface VarianceAnalysisProps extends InteractionProps, StaticProps {
  /** The `standard-cost` block to draw, as the parser reads it. */
  model: Model<StandardCostInputs>;
  /**
   * Called with the block's new inputs when a drag or key press changes an
   * actual quantity, price or rate. Without it the visual is read-only.
   * Pass them to `standardCostChanges` to write them back into the text.
   */
  onChange?: (inputs: StandardCostInputs) => void;
  /** Settings the visual follows: the `variance.*` settings. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Draw the block's findings as squiggles. */
  showDiagnostics?: boolean;
  /** The findings to draw. Defaults to the block's own checks. */
  diagnostics?: readonly Diagnostic[];
  /** Show the button that lists the standard cost entries and copies them as shorthand. On by default. */
  controls?: boolean;
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

/** A corner handle: a material's or a labor line's actual quantity and price, by its place among the block's lines. */
export type CornerHandle = `materials-${number}` | `labor-${number}`;

/** The scales of each diagram, fixed for the length of a drag so the corner stays under the pointer. */
interface Axes {
  /** By handle: the largest quantity and price (cents) the diagram shows. */
  [handle: string]: { quantity: number; price: number };
}

interface VState {
  inputs: StandardCostInputs;
  axes: Axes;
}

const MAX_W = 760;
const LINE = 15;

/** A fraction as a float, for pixels only: never for a figure that is shown. */
const float = (f: Fraction) => Number(f.num) / Number(f.den);

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (!(n > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n - 1e-9) return m * p;
  return 10 * p;
}

/** An amount per unit (cents) as a price: to the cent, or to as many as four places when it is exact there. */
function priceText(cents: Fraction): string {
  for (const places of [2, 3, 4]) {
    const scaled = mul(cents, fraction(10n ** BigInt(places), 100n));
    if (scaled.den === 1n) return formatUnitAmount(cents, places);
  }
  return formatUnitAmount(cents, 2);
}

/** A material's corner: the quantity used and the price its price variance is on. */
function materialCorner(a: MaterialActual, basis: VarianceSettings["materialsPrice"]): { quantity: Fraction; price: Fraction } {
  const b = a.bought;
  const bought = b ? (b.price ?? div(fraction(b.amount!), b.quantity)) : undefined;
  const price = basis === "use" ? (a.usedPrice ?? bought!) : (bought ?? a.usedPrice!);
  return { quantity: a.used, price };
}

function laborCorner(a: LaborActual): { quantity: Fraction; price: Fraction } {
  return { quantity: a.hours, price: a.rate ?? div(fraction(a.amount!), a.hours) };
}

/** Each handle's actual line, its corner, and the standard it is drawn against. */
function corners(inputs: StandardCostInputs, basis: VarianceSettings["materialsPrice"]) {
  const out: { handle: CornerHandle; quantity: Fraction; price: Fraction; standardQuantity: Fraction; standardPrice: Fraction; bought?: Fraction }[] = [];
  const output = inputs.output ?? ZERO;
  inputs.materials.forEach((m, i) => {
    const a = actualFor(inputs.actual.materials, m.name);
    if (!a) return;
    out.push({ handle: `materials-${i}`, ...materialCorner(a, basis), standardQuantity: mul(output, m.quantity), standardPrice: m.price, ...(a.bought && { bought: a.bought.quantity }) });
  });
  inputs.labor.forEach((l, i) => {
    const a = actualFor(inputs.actual.labor, l.name);
    if (!a) return;
    out.push({ handle: `labor-${i}`, ...laborCorner(a), standardQuantity: mul(output, l.hours), standardPrice: l.rate });
  });
  return out;
}

/** Scales with room to drag: some way past the larger of the standard and actual quantity and price. */
function axesFor(inputs: StandardCostInputs, basis: VarianceSettings["materialsPrice"]): Axes {
  const axes: Axes = {};
  for (const c of corners(inputs, basis)) {
    const q = Math.max(float(c.quantity), float(c.standardQuantity), c.bought ? float(c.bought) : 0, 1);
    const p = Math.max(float(c.price), float(c.standardPrice), 1);
    axes[c.handle] = { quantity: niceCeil(q * 1.4), price: niceCeil(p * 1.4) };
  }
  return axes;
}

/**
 * A copy of the inputs with a corner moved: the quantity used (or hours
 * worked) and the price its price variance is on (or the rate). A price
 * written as a total is kept as a total, the amount the new price comes to,
 * rounded to the cent; hours paid as a total keep their rate.
 */
export function withCorner(inputs: StandardCostInputs, handle: CornerHandle, quantity: Fraction, price: Fraction, basis: VarianceSettings["materialsPrice"]): StandardCostInputs {
  const [kind, at] = handle.split("-") as ["materials" | "labor", string];
  const index = Number(at);
  if (kind === "materials") {
    const standard = inputs.materials[index];
    const a = standard && actualFor(inputs.actual.materials, standard.name);
    if (!a) return inputs;
    let next: MaterialActual = { ...a, used: quantity };
    const b = a.bought;
    if ((basis === "use" && a.usedPrice) || !b) next = { ...next, usedPrice: price };
    else if (b.price) next = { ...next, bought: { ...b, price } };
    else next = { ...next, bought: { ...b, amount: roundHalfUp(mul(b.quantity, price)) } };
    return { ...inputs, actual: { ...inputs.actual, materials: inputs.actual.materials.map((x) => (x === a ? next : x)) } };
  }
  const standard = inputs.labor[index];
  const a = standard && actualFor(inputs.actual.labor, standard.name);
  if (!a) return inputs;
  const next: LaborActual = a.rate ? { ...a, hours: quantity, rate: price } : { ...a, hours: quantity, amount: roundHalfUp(mul(quantity, price)) };
  return { ...inputs, actual: { ...inputs.actual, labor: inputs.actual.labor.map((x) => (x === a ? next : x)) } };
}

/** The least a corner's quantity can be: hours paid as a total need at least one step, to have a rate. */
function minQuantity(inputs: StandardCostInputs, handle: CornerHandle, step: Fraction): Fraction {
  if (!handle.startsWith("labor-")) return ZERO;
  const standard = inputs.labor[Number(handle.slice(6))];
  const a = standard && actualFor(inputs.actual.labor, standard.name);
  return a && a.amount !== undefined ? step : ZERO;
}

/**
 * Moves a corner by whole steps: `quantitySteps` of `variance.quantityStep`
 * and `priceSteps` of `variance.priceStep`, never below zero. Returns the
 * inputs unchanged when the corner can't move.
 */
export function nudgeStandardCost(inputs: StandardCostInputs, handle: CornerHandle, quantitySteps: number, priceSteps: number, settings: VarianceSettings): StandardCostInputs {
  const c = corners(inputs, settings.materialsPrice).find((x) => x.handle === handle);
  if (!c || (quantitySteps === 0 && priceSteps === 0)) return inputs;
  const atLeast = (v: Fraction, min: Fraction) => (compare(v, min) < 0 ? min : v);
  const q = atLeast(add(c.quantity, mul(fraction(quantitySteps), settings.quantityStep)), minQuantity(inputs, handle, settings.quantityStep));
  const p = atLeast(add(c.price, mul(fraction(priceSteps), settings.priceStep)), ZERO);
  if (compare(q, c.quantity) === 0 && compare(p, c.price) === 0) return inputs;
  return withCorner(inputs, handle, q, p, settings.materialsPrice);
}

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  /** Width of a price and quantity diagram, and its height. */
  diagramW: number;
  diagramH: number;
  /** Where the column layout of a line starts, and how wide it is. */
  colsX: number;
  colsW: number;
  /** Height of a line's heading. */
  headH: number;
  /** The heading's lines and their type sizes. */
  title: TitleLines;
  /** The lines the note under a purchase-basis column layout takes. */
  noteLines: number;
}

/**
 * The heading: the name and "standard cost variances" on one line, with the
 * settings in force under it, when both fit across the drawing; otherwise
 * the name on a line of its own, then "Standard cost variances", then the
 * settings, wrapped onto a second line if they need it.
 */
interface TitleLines {
  texts: [string, string, string, string];
  sizes: [number, number, number, number];
  height: number;
}

function titleLines(width: number, name: string, caption: string): TitleLines {
  const room = width - 48;
  // The heading's serif runs wider than the measure, which is made for the figures' type.
  const full = fitTitle([`${name}: standard cost variances`], room / 1.12, 16, 15);
  if (full.size >= 15 && widest([caption], 12) <= room) return { texts: [full.text, caption, "", ""], sizes: [full.size, 12, 11, 11], height: 70 };
  const own = fitTitle([name], room / 1.12, 15, 12);
  const wrapped = wrapLines(caption, room, 11);
  const lines = Math.min(2, wrapped.length);
  const rest = fixedLines(caption, room, 11, lines, 2);
  return { texts: [own.text, "Standard cost variances", rest[0]!, rest[1]!], sizes: [own.size, 12, 11, 11], height: 84 + (lines - 1) * 13 };
}

/** The settings the heading names. */
function captionOf(s: VarianceSettings): string {
  return [
    `Materials price variance at ${s.materialsPrice === "purchase" ? "purchase" : "use"}`,
    `${s.overheadAnalysis === "four" ? "four" : s.overheadAnalysis === "three" ? "three" : "two"}-way overhead analysis`,
    s.style === "signed" ? "signed by effect on income" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

/** The note under a purchase-basis column layout, with room for the largest quantities, so it doesn't move during a drag. */
const NOTE_ROOM = "Price is on the 000,000.00 bought, quantity on the 000,000.00 used: no one total.";

function geometry(maxWidth: number, name: string, caption: string): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 560;
  const pad = narrow ? 16 : 24;
  const diagramW = narrow ? width - 2 * pad - 16 : 270;
  const colsX = narrow ? pad : pad + diagramW + 28;
  const colsW = width - pad - colsX;
  const noteLines = Math.min(2, wrapLines(NOTE_ROOM, colsW - 8, (narrow ? 10.5 : 11.5) - 1).length);
  return { width, pad, narrow, diagramW, diagramH: narrow ? 150 : 170, colsX, colsW, headH: narrow ? 46 : 34, title: titleLines(width, name, caption), noteLines };
}

/** The heading's height. */
const titleH = (g: Geometry) => g.title.height;
const STATS_H = 64;

/** How tall each part is, so the whole drawing's height is known before it is drawn. */
function layout(inputs: StandardCostInputs, figures: VarianceFigures, g: Geometry) {
  const lines = [...figures.materials.map((m) => ({ kind: "materials" as const, m })), ...figures.labor.map((l) => ({ kind: "labor" as const, l }))];
  const panels = lines.map((x) => {
    const purchase = x.kind === "materials" && x.m.basis === "purchase";
    const cols = purchase ? 10 * LINE + 20 + (g.noteLines - 1) * LINE : 5 * LINE + 12;
    const h = g.narrow ? g.headH + 14 + g.diagramH + 36 + cols + 12 : g.headH + Math.max(14 + g.diagramH + 26, cols + 18) + 12;
    return { ...x, height: h };
  });
  const overheadH = figures.overhead ? (g.narrow ? 240 : 196) : inputs.variableOverhead || inputs.fixedOverhead ? 64 : 0;
  const cardH = 44 + (figures.card.lines.length + 2) * 18 + 10;
  let y = titleH(g) + STATS_H;
  const tops = panels.map((p) => {
    const top = y;
    y += p.height;
    return top;
  });
  const overheadTop = y;
  y += overheadH;
  const cardTop = y;
  y += cardH;
  return { panels, tops, overheadTop, overheadH, cardTop, cardH, height: y + 12 };
}

interface TitleProps {
  title: TitleLines;
  width: number;
  theme: Theme;
}

/** The heading, which changes only with the settings: a memoised static part, so Dragology doesn't walk it on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps & { refOut?: (el: Element | null) => void }) {
  return <g ref={props.refOut}>{titleBlock(props)}</g>;
});

function titleBlock({ title, width, theme }: TitleProps): Svgx {
  const [first, second, third, fourth] = title.texts;
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={title.sizes[0]} fontWeight={600} fill={theme.ink}>
        {first}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={title.sizes[1]} fill={theme.muted}>
        {second}
      </text>
      <text transform={translate(width / 2, 70)} textAnchor="middle" fontSize={title.sizes[2]} fill={theme.muted}>
        {third}
      </text>
      <text transform={translate(width / 2, 83)} textAnchor="middle" fontSize={title.sizes[3]} fill={theme.muted}>
        {fourth}
      </text>
    </g>
  );
}

interface CardProps {
  figures: VarianceFigures;
  width: number;
  pad: number;
  narrow: boolean;
  theme: Theme;
}

/** What the card shows, as one string, so its memoised part redraws only when that changes. */
function cardKey({ figures, width, narrow }: CardProps): string {
  const lines = figures.card.lines.map((l) => `${l.name}|${l.cents}|${formatQuantity(l.quantity)}|${priceText(l.price)}`);
  return [...lines, figures.card.cents, figures.standardCostOfOutput ?? "", wholeDollars(figures), width, narrow].join(";");
}

/** The standard cost card, which no drag changes: a memoised static part, so Dragology doesn't walk it on every frame. */
const CardBlock = memo(
  function CardBlock(props: CardProps & { refOut?: (el: Element | null) => void }) {
    return <g ref={props.refOut}>{cardBlock(props)}</g>;
  },
  (a, b) => a.theme === b.theme && a.pad === b.pad && cardKey(a) === cardKey(b),
);

function baseWord(unit: string, quantity: Fraction): string {
  const one = compare(quantity, fraction(1)) === 0;
  if (unit === "labor-hours") return one ? "labor hour" : "labor hours";
  if (unit === "machine-hours") return one ? "machine hour" : "machine hours";
  if (unit === "units") return one ? "unit" : "units";
  if (unit === "hours") return one ? "hour" : "hours";
  return unit;
}

function cardBlock({ figures, width, pad, narrow, theme }: CardProps): Svgx {
  const card = figures.card;
  const right = width - pad - 8;
  const mid = narrow ? pad + 8 : pad + 200;
  const rows = card.lines.map((l) => ({
    name: l.name,
    detail: `${formatQuantity(l.quantity)} ${baseWord(l.unit, l.quantity)} at ${priceText(l.price)}`,
    amount: formatUnitAmount(fraction(l.cents), 2),
  }));
  const output = figures.output;
  return (
    <g>
      <text transform={translate(pad + 8, 22)} fontSize={13} fontWeight={600} fill={theme.ink}>
        Standard cost card
      </text>
      <text transform={translate(right, 22)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
        Per unit
      </text>
      <line x1={pad + 4} x2={width - pad - 4} y1={30} y2={30} stroke={theme.ink} strokeWidth={0.75} />
      {rows.map((r, i) => (
        <g key={i} transform={translate(0, 46 + i * 18)}>
          <text transform={translate(pad + 8, 0)} fontSize={12} fill={theme.ink}>
            {narrow ? `${r.name}: ${r.detail}` : r.name}
          </text>
          <text transform={translate(mid, 0)} fontSize={12} fill={theme.muted}>
            {narrow ? "" : r.detail}
          </text>
          <text transform={translate(right, 0)} textAnchor="end" fontSize={12} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {r.amount}
          </text>
        </g>
      ))}
      <g transform={translate(0, 46 + rows.length * 18)}>
        <line x1={right - 70} x2={right} y1={-12} y2={-12} stroke={theme.ink} strokeWidth={0.75} />
        <text transform={translate(pad + 8, 0)} fontSize={12} fontWeight={600} fill={theme.ink}>
          Standard cost per unit
        </text>
        <text transform={translate(right, 0)} textAnchor="end" fontSize={12} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
          {formatUnitAmount(fraction(card.cents), 2)}
        </text>
      </g>
      <g transform={translate(0, 46 + (rows.length + 1) * 18)}>
        <text transform={translate(pad + 8, 0)} fontSize={12} fill={theme.ink}>
          {output ? `Standard cost of ${formatQuantity(output)} units` : "No output given, so no variances"}
        </text>
        <text transform={translate(right, 0)} textAnchor="end" fontSize={12} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
          {figures.standardCostOfOutput !== undefined ? formatCents(figures.standardCostOfOutput, wholeDollars(figures) ? 0 : 2) : ""}
        </text>
      </g>
    </g>
  );
}

/** Dragging a corner: the quantity follows the pointer across, the price up and down, each in whole steps on the diagram's fixed scale. */
function dragCorner(d: DragSpecBuilder<VState>, state: VState, handle: CornerHandle, perQuantity: number, perCent: number, s: VarianceSettings): DragSpec<VState> {
  const qStep = float(s.quantityStep);
  const pStep = float(s.priceStep);
  const axis = state.axes[handle]!;
  return d.custom((ctx) => {
    const previews = new Map<string, LayeredSvgx>();
    const states = new Map<string, VState>();
    let origin: { x: number; y: number } | undefined;
    const c = corners(state.inputs, s.materialsPrice).find((x) => x.handle === handle)!;
    // How many steps the corner can move before it leaves the diagram or goes below its least.
    const qMin = Math.ceil((float(minQuantity(state.inputs, handle, s.quantityStep)) - float(c.quantity)) / qStep - 1e-9);
    const qMax = Math.floor((axis.quantity - float(c.quantity)) / qStep + 1e-9);
    const pMin = Math.ceil(-float(c.price) / pStep - 1e-9);
    const pMax = Math.floor((axis.price - float(c.price)) / pStep + 1e-9);
    return (frame) => {
      origin ??= frame.pointer;
      const dq = Math.max(qMin, Math.min(qMax, Math.round((frame.pointer.x - origin.x) / perQuantity / qStep)));
      const dp = Math.max(pMin, Math.min(pMax, Math.round((origin.y - frame.pointer.y) / perCent / pStep)));
      const key = `${dq},${dp}`;
      let dropState = states.get(key);
      if (!dropState) {
        const inputs = nudgeStandardCost(state.inputs, handle, dq, dp, s);
        dropState = inputs === state.inputs ? state : { ...state, inputs };
        states.set(key, dropState);
      }
      const drop = dropState;
      const preview = () => {
        let p = previews.get(key);
        if (!p) previews.set(key, (p = renderStateReadOnly(ctx, drop)));
        return p;
      };
      return { preview, dropState: drop, gap: 0 };
    };
  });
}

/** F and U in the theme's colours; the letter is always in the text too. */
const shades = (theme: Theme) => ({ F: theme.accent, U: theme.warning });

function makeDraggable(
  maxWidth: number,
  name: string,
  s: VarianceSettings,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRender: { current: (() => void) | undefined },
  targetSize: number | undefined,
): Draggable<VState> {
  // The touch area of each handle (WCAG 2.5.8, `touch.handleSize`).
  const hs = handleArea(targetSize);
  const g = geometry(maxWidth, name, captionOf(s));
  const { width, pad, narrow } = g;
  const { F: fColor, U: uColor } = shades(theme);

  return ({ state, d, draggedId }) => {
    onRender.current?.();
    const { inputs, axes } = state;
    const figures = variances(inputs, s);
    const L = layout(inputs, figures, g);
    const decimals: 0 | 2 = wholeDollars(figures) ? 0 : 2;
    const money = (cents: number) => formatCents(cents, decimals);
    const vt = (v: { cents: number; letter: Variance["letter"] } | undefined) => (v ? formatVariance(v, s.style, decimals) : "None");
    const z = (id: string) => (draggedId === id ? "/1" : 6);
    const within = (source: { from: number; to: number }) => findings.filter((f) => f.target.source && f.target.source.from >= source.from && f.target.source.to <= source.to);

    // The id names the finding's code and severity, so a squiggle never blends into one of another colour.
    const squiggleAt = (id: string, x: number, y: number, w: number, found: readonly Diagnostic[]) =>
      found.length > 0 && (
        <path id={`${id}-${found[0]!.code}-${found[0]!.severity}`} data-entrypad-layer="diagnostics" transform={translate(x, y)} d={squiggle(w)} fill="none" stroke={theme[found[0]!.severity]} strokeWidth={1.25}>
          <title>{found.map((f) => f.message).join(". ")}</title>
        </path>
      );

    const stats: [string, string, string][] = [
      ["per-unit", "Standard cost per unit", formatUnitAmount(fraction(figures.card.cents), 2)],
      ["output", "Standard cost of output", figures.standardCostOfOutput !== undefined ? money(figures.standardCostOfOutput) : "No output"],
      ["net", "Net variance", figures.all.length ? vt(figures.net) : "None"],
    ];
    const statW = (width - 2 * pad - 8 - 2 * 8) / 3;

    /** A line's panel: heading, price and quantity diagram, and the column layout. */
    const panel = (p: (typeof L.panels)[number], top: number) => {
      const isMaterial = p.kind === "materials";
      const m = isMaterial ? p.m : undefined;
      const l = !isMaterial ? p.l : undefined;
      const standardIndex = isMaterial ? inputs.materials.indexOf(m!.standard) : inputs.labor.indexOf(l!.standard);
      const handle: CornerHandle = isMaterial ? `materials-${standardIndex}` : `labor-${standardIndex}`;
      const id = `var-${handle}`;
      const axis = axes[handle] ?? { quantity: 1, price: 1 };
      const unit = isMaterial ? m!.standard.unit : "hours";
      const stdName = isMaterial ? m!.standard.name : l!.standard.name;
      const SQ = isMaterial ? m!.allowed : l!.allowed;
      const SP = isMaterial ? m!.standard.price : l!.standard.rate;
      const AQ = isMaterial ? m!.actual.used : l!.actual.hours;
      const AP = isMaterial ? m!.actualPrice : l!.actualRate;
      const priceVar = isMaterial ? m!.price : l!.rate;
      const qtyVar = isMaterial ? m!.quantity : l!.efficiency;
      const priceName = isMaterial ? "Price" : "Rate";
      const qtyName = isMaterial ? "Quantity" : "Efficiency";
      const stripWidthQ = isMaterial && m!.basis === "purchase" ? m!.actual.bought?.quantity : AQ;
      const standardLine = isMaterial ? m!.standard : l!.standard;
      const actualLine = isMaterial ? m!.actual : l!.actual;
      const found = [...within(standardLine.sources.line), ...within(actualLine.sources.line)];

      // The diagram.
      const dx = pad + 8;
      const dy = top + g.headH + 14;
      const perQuantity = g.diagramW / axis.quantity;
      const perCent = g.diagramH / axis.price;
      const xQ = (q: Fraction) => Math.max(0, Math.min(g.diagramW, float(q) * perQuantity));
      const yP = (c: Fraction) => g.diagramH - Math.max(0, Math.min(g.diagramH, float(c) * perCent));
      const sqX = xQ(SQ);
      const spY = yP(SP);
      const aqX = xQ(AQ);
      const apY = yP(AP);
      const stripW = stripWidthQ ? xQ(stripWidthQ) : 0;
      const priceTop = Math.min(spY, apY);
      const priceH = Math.abs(spY - apY);
      const qLeft = Math.min(sqX, aqX);
      const qW = Math.abs(sqX - aqX);
      const letterOpacity = (v: Variance | undefined, letter: "F" | "U") => (v?.letter === letter ? 0.32 : 0);
      const hint = editable
        ? `. Drag it, use the arrow keys (Left and Right change the ${isMaterial ? "quantity used" : "hours"}, Up and Down the ${isMaterial ? "price" : "rate"}), or click it for buttons that do the same.`
        : "";
      const valueText = `${formatQuantity(AQ)} ${unit} at ${priceText(AP)}`;
      const slider = editable
        ? {
            ...DRAG_HANDLE,
            ...KEEP_CLICKS,
            // The corner moves two ways, so its buttons are named for each.
            ...namedSteps(
              isMaterial
                ? { x: ["Less quantity used", "More quantity used"], y: ["Lower price", "Higher price"] }
                : { x: ["Fewer hours", "More hours"], y: ["Lower rate", "Higher rate"] },
            ),
            "data-entrypad-handle": handle,
            // Dragology blends every attribute but data ones, so the changing value text rides here and the shell copies it across.
            ...mirroredAria("valuetext", valueText),
            tabIndex: 0,
            role: "slider",
            // The name carries the line's name, which differs between blocks, so it is mirrored too.
            ...mirroredAria("label", `${stdName}: actual ${isMaterial ? "quantity used and price" : "hours and rate"}`),
            "aria-valuenow": float(AQ),
            "aria-valuemin": 0,
            "aria-valuemax": axis.quantity,
            dragologyOnDrag: () => dragCorner(d, state, handle, perQuantity, perCent, s),
          }
        : {};

      // The column layout.
      const purchase = isMaterial && m!.basis === "purchase";
      const cx = (i: number) => g.colsX + (g.colsW * (2 * i + 1)) / 6;
      const colsTop = narrow ? dy + g.diagramH + 36 : top + g.headH + 18;
      const fs = narrow ? 10.5 : 11.5;
      const q = (f: Fraction) => formatQuantity(f);
      const pr = (f: Fraction) => priceText(f);
      const sym = isMaterial ? ["AQ", "AP", "SQ", "SP"] : ["AH", "AR", "SH", "SR"];
      const column = (key: string, i: number, y: number, label: string, formula: string, amount: string) => (
        <g id={`${id}-col-${key}`} transform={translate(cx(i), y)}>
          <text transform={translate(0, 0)} textAnchor="middle" fontSize={fs} fontWeight={600} fill={theme.muted}>
            {label}
          </text>
          <text transform={translate(0, LINE)} textAnchor="middle" fontSize={fs} fill={theme.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
            {formula}
          </text>
          <text transform={translate(0, 2 * LINE + 1)} textAnchor="middle" fontSize={fs + 0.5} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {amount}
          </text>
        </g>
      );
      const gap = (key: string, from: number, to: number, y: number, label: string, v: Variance | ElementTotal | undefined) => (
        <g id={`${id}-gap-${key}`} transform={translate(0, y)}>
          <path d={`M${cx(from) + 6} -9 v4 H${cx(to) - 6} v-4`} fill="none" stroke={theme.border} strokeWidth={1} />
          <text transform={translate((cx(from) + cx(to)) / 2, 8)} textAnchor="middle" fontSize={fs} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {`${label} ${vt(v)}`}
          </text>
        </g>
      );
      const columns = purchase ? (
        <g id={`${id}-columns`}>
          <text transform={translate(g.colsX, colsTop)} fontSize={fs} fontWeight={600} fill={theme.ink}>
            Bought
          </text>
          {m!.columns.purchase
            ? column("bought-actual", 0, colsTop + LINE, `${sym[0]} × ${sym[1]}`, `${q(m!.actual.bought!.quantity)} × ${pr(m!.actualPrice)}`, money(m!.columns.purchase.actual))
            : null}
          {m!.columns.purchase
            ? column("bought-standard", 1, colsTop + LINE, `${sym[0]} × ${sym[3]}`, `${q(m!.actual.bought!.quantity)} × ${pr(SP)}`, money(m!.columns.purchase.standard))
            : null}
          {m!.columns.purchase ? (
            gap("price", 0, 1, colsTop + 4 * LINE + 2, priceName, m!.price)
          ) : (
            <text transform={translate(cx(0) - g.colsW / 6, colsTop + 2 * LINE)} fontSize={fs} fill={theme.muted}>
              Nothing bought this period, so no price variance
            </text>
          )}
          <text transform={translate(g.colsX, colsTop + 5 * LINE + 8)} fontSize={fs} fontWeight={600} fill={theme.ink}>
            Used
          </text>
          {column("used-standard", 1, colsTop + 6 * LINE + 8, `${sym[0]} × ${sym[3]}`, `${q(AQ)} × ${pr(SP)}`, money(m!.columns.usedStandard))}
          {column("allowed", 2, colsTop + 6 * LINE + 8, `${sym[2]} × ${sym[3]}`, `${q(SQ)} × ${pr(SP)}`, money(m!.columns.allowedStandard))}
          {gap("quantity", 1, 2, colsTop + 9 * LINE + 10, qtyName, qtyVar)}
          {/* Always two lines, the second empty when the note fits on one. */}
          {fixedLines(m!.columns.purchase ? `Price is on the ${q(m!.actual.bought!.quantity)} bought, quantity on the ${q(AQ)} used: no one total.` : "", g.colsW - 8, fs - 1, g.noteLines, 2).map((line, k) => (
            <text transform={translate(g.colsX, colsTop + (10 + k) * LINE + 16)} fontSize={fs - 1} fill={theme.muted}>
              {line}
            </text>
          ))}
        </g>
      ) : (
        <g id={`${id}-columns`}>
          {column(
            "actual",
            0,
            colsTop,
            `${sym[0]} × ${sym[1]}`,
            `${q(AQ)} × ${pr(AP)}`,
            money(isMaterial ? m!.columns.usedActual! : l!.columns.actual),
          )}
          {column("actual-standard", 1, colsTop, `${sym[0]} × ${sym[3]}`, `${q(AQ)} × ${pr(SP)}`, money(isMaterial ? m!.columns.usedStandard : l!.columns.actualHours))}
          {column("allowed", 2, colsTop, `${sym[2]} × ${sym[3]}`, `${q(SQ)} × ${pr(SP)}`, money(isMaterial ? m!.columns.allowedStandard : l!.columns.allowed))}
          {gap("price", 0, 1, colsTop + 3 * LINE + 2, priceName, priceVar)}
          {gap("quantity", 1, 2, colsTop + 3 * LINE + 2, qtyName, qtyVar)}
          {gap("total", 0, 2, colsTop + 4 * LINE + 12, "Total", isMaterial ? m!.total : l!.total)}
        </g>
      );

      return (
        <g id={`${id}-panel`}>
          <line x1={pad + 4} x2={width - pad - 4} y1={top + 4} y2={top + 4} stroke={theme.border} strokeWidth={0.75} />
          <text transform={translate(pad + 8, top + 22)} fontSize={13} fontWeight={600} fill={theme.ink}>
            {`${stdName}, direct ${isMaterial ? "materials" : "labor"}`}
          </text>
          <text transform={translate(narrow ? pad + 8 : width - pad - 8, top + (narrow ? 38 : 22))} textAnchor={narrow ? "start" : "end"} fontSize={11.5} fill={theme.muted}>
            {`Standard ${isMaterial ? `${formatQuantity(m!.standard.quantity)} ${unit}` : `${formatQuantity(l!.standard.hours)} hours`} a unit at ${priceText(SP)}`}
          </text>
          {squiggleAt(`dx-var-${handle}`, pad + 8, top + 27, 120, found)}

          <g id={`${id}-axes`} transform={translate(dx, dy)}>
            <line x1={0} x2={g.diagramW} y1={g.diagramH} y2={g.diagramH} stroke={theme.ink} strokeWidth={1} />
            <line x1={0} x2={0} y1={0} y2={g.diagramH} stroke={theme.ink} strokeWidth={1} />
            <text transform={translate(g.diagramW, g.diagramH + 16)} textAnchor="end" fontSize={10.5} fill={theme.muted}>
              {isMaterial ? `Quantity (${unit})` : "Hours"}
            </text>
            <text transform={translate(4, -6)} fontSize={10.5} fill={theme.muted}>
              {isMaterial ? "Price" : "Rate"}
            </text>
          </g>
          <g id={`${id}-standard`} transform={translate(dx, dy + spY)}>
            <title>{`Standard cost allowed: ${q(SQ)} ${unit} at ${pr(SP)}`}</title>
            <rect width={sqX} height={g.diagramH - spY} fill={theme.canvas} stroke={theme.muted} strokeWidth={1} />
            <text transform={translate(6, 14)} fontSize={10.5} fill={theme.muted}>
              {`Standard ${q(SQ)} at ${pr(SP)}`}
            </text>
          </g>
          <g id={`${id}-price-strip`} transform={translate(dx, dy + priceTop)}>
            <title>{`${priceName} variance ${vt(priceVar)}${stripWidthQ ? `: ${q(stripWidthQ)} ${unit} at ${pr(AP)} against ${pr(SP)}` : ""}`}</title>
            <rect width={stripW} height={priceH} fill={fColor} opacity={letterOpacity(priceVar, "F")} />
            <rect width={stripW} height={priceH} fill={uColor} opacity={letterOpacity(priceVar, "U")} />
          </g>
          <text id={`${id}-price-label`} transform={translate(dx + 4, dy + priceTop - 5)} fontSize={11} fontWeight={600} fill={theme.ink}>
            {`${priceName} ${vt(priceVar)}`}
          </text>
          <g id={`${id}-quantity-strip`} transform={translate(dx + qLeft, dy + spY)}>
            <title>{`${qtyName} variance ${vt(qtyVar)}: ${q(AQ)} ${unit} against ${q(SQ)} allowed, at ${pr(SP)}`}</title>
            <rect width={qW} height={g.diagramH - spY} fill={fColor} opacity={letterOpacity(qtyVar, "F")} />
            <rect width={qW} height={g.diagramH - spY} fill={uColor} opacity={letterOpacity(qtyVar, "U")} />
          </g>
          <text id={`${id}-quantity-label`} transform={translate(dx + qLeft - 6, dy + (spY + g.diagramH) / 2 + 4)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.ink}>
            {`${qtyName} ${vt(qtyVar)}`}
          </text>
          <rect id={`${id}-actual`} transform={translate(dx, dy + apY)} width={aqX} height={g.diagramH - apY} fill="none" stroke={theme.ink} strokeWidth={1.25} strokeDasharray="5 3" dragologyZIndex={4} />
          <text id={`${id}-corner-label`} transform={translate(dx + aqX + 10, dy + apY - 8)} fontSize={10.5} fill={theme.ink} dragologyZIndex={5}>
            {`${q(AQ)} at ${pr(AP)}`}
          </text>
          <g id={`${id}-corner`} transform={translate(dx + aqX, dy + apY)} dragologyZIndex={z(`${id}-corner`)} {...slider}>
            <title>{`Actual ${isMaterial ? "quantity used and price" : "hours and rate"}: ${valueText}${hint}`}</title>
            <rect transform={translate(-Math.max(30, hs) / 2, -Math.max(30, hs) / 2)} width={Math.max(30, hs)} height={Math.max(30, hs)} fill="transparent" />
            <circle r={6.5} fill={theme.surface} stroke={theme.ink} strokeWidth={1.75} />
          </g>
          {columns}
        </g>
      );
    };

    /** Overhead in columns: actual, the flexible budget at the actual and the standard base, and applied, with the variances between. */
    const overheadPanel = (o: OverheadVariances | undefined, top: number) => {
      const found = [inputs.variableOverhead, inputs.fixedOverhead, inputs.actual.variableOverhead, inputs.actual.fixedOverhead, inputs.machine, inputs.actual.machine].flatMap((x) =>
        x ? within(x.sources.line) : [],
      );
      if (!o) {
        return (
          <g id="var-overhead">
            <line x1={pad + 4} x2={width - pad - 4} y1={top + 4} y2={top + 4} stroke={theme.border} strokeWidth={0.75} />
            <text transform={translate(pad + 8, top + 22)} fontSize={13} fontWeight={600} fill={theme.ink}>
              Overhead
            </text>
            <text transform={translate(pad + 8, top + 42)} fontSize={11.5} fill={theme.muted}>
              {inputs.output ? "Overhead variances need every overhead line's actual figures." : "Give the output to see the overhead variances."}
            </text>
            {squiggleAt("dx-var-overhead", pad + 8, top + 27, 70, found)}
          </g>
        );
      }
      const two = o.analysis === "two";
      // On a narrow screen each column is about 70 pixels wide, too narrow for "Flexible budget" in one line, so the two budget columns say "Budget at" over their base.
      const cols: [string, string, string, number][] = [
        ["actual", "Actual", "overhead", o.columns.actual],
        ...(two ? [] : ([["flexible-actual", narrow ? "Budget at" : "Flexible budget", narrow ? "actual base" : "at actual base", o.columns.flexibleActual!]] as [string, string, string, number][])),
        ["flexible-allowed", narrow ? "Budget at" : "Flexible budget", narrow ? "std. base" : "at standard base", o.columns.flexibleAllowed],
        ["applied", "Applied", "overhead", o.columns.applied],
      ];
      const n = cols.length;
      const x0 = pad + 8;
      const colW = (width - 2 * pad - 16) / n;
      const cx = (i: number) => x0 + colW * (i + 0.5);
      const fs = narrow ? 10 : 11.5;
      const y = top + 46;
      const v = o.variable;
      const f = o.fixed;
      const byKind = (kind: string) => o.shown.find((x) => x.kind === kind);
      // The variances between each pair of columns, as the analysis groups them.
      const gaps: [string, Variance | undefined][][] =
        o.analysis === "four"
          ? [
              [
                ["Variable spending", v?.spending],
                ["Fixed budget", f?.budget],
              ],
              [["Variable efficiency", v?.efficiency]],
              [["Volume", f?.volume]],
            ]
          : o.analysis === "three"
            ? [[["Spending", byKind("overhead-spending")]], [["Efficiency", byKind("overhead-efficiency")]], [["Volume", byKind("overhead-volume")]]]
            : [[["Controllable", byKind("overhead-controllable")]], [["Volume", byKind("overhead-volume")]]];
      const total = o.total;
      const totalText = total.cents > 0 ? `Underapplied overhead ${vt(total)}` : total.cents < 0 ? `Overapplied overhead ${vt(total)}` : "Overhead fully applied";
      return (
        <g id="var-overhead">
          <line x1={pad + 4} x2={width - pad - 4} y1={top + 4} y2={top + 4} stroke={theme.border} strokeWidth={0.75} />
          <text transform={translate(pad + 8, top + 22)} fontSize={13} fontWeight={600} fill={theme.ink}>
            {`Overhead, ${o.analysis}-way analysis`}
          </text>
          <text transform={translate(width - pad - 8, top + 22)} textAnchor="end" fontSize={11.5} fill={theme.muted}>
            {narrow ? "" : `Base allowed ${formatQuantity((v ?? f)!.allowedBase)}${v && v.standard.base !== "units" ? `, used ${formatQuantity(v.actualBase)}` : ""}`}
          </text>
          {squiggleAt("dx-var-overhead", pad + 8, top + 27, 70, found)}
          {cols.map(([key, a, b, cents], i) => (
            <g id={`var-overhead-col-${key}`} transform={translate(cx(i), y)}>
              <text textAnchor="middle" fontSize={fs} fontWeight={600} fill={theme.muted}>
                {a}
              </text>
              <text transform={translate(0, 13)} textAnchor="middle" fontSize={fs} fontWeight={600} fill={theme.muted}>
                {b}
              </text>
              <text transform={translate(0, 33)} textAnchor="middle" fontSize={fs + 1} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
                {money(cents)}
              </text>
            </g>
          ))}
          {gaps.map((parts, i) => (
            <g id={`var-overhead-gap-${i}`} transform={translate(0, y + 50)}>
              <path d={`M${cx(i) + 8} -6 v4 H${cx(i + 1) - 8} v-4`} fill="none" stroke={theme.border} strokeWidth={1} />
              {parts.map(([label, x], k) => (
                // On a phone the four-way labels are too wide to sit side by side, so the middle one goes below the first pair.
                <g transform={translate((cx(i) + cx(i + 1)) / 2, 12 + (narrow && o.analysis === "four" && i === 1 ? 2 : k) * 28)}>
                  <text textAnchor="middle" fontSize={fs} fill={theme.muted}>
                    {label}
                  </text>
                  <text transform={translate(0, 13)} textAnchor="middle" fontSize={fs} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
                    {x ? vt(x) : "None"}
                  </text>
                </g>
              ))}
            </g>
          ))}
          <text id="var-overhead-total" transform={translate(width / 2, top + (narrow ? 222 : 180))} textAnchor="middle" fontSize={12} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {totalText}
          </text>
        </g>
      );
    };

    const headerFound = findings.filter((f) => f.target.source && f.target.source.from >= inputs.sources.header.from && f.target.source.to <= inputs.sources.header.to);
    const cardProps = { figures, width, pad, narrow, theme };
    return (
      <g>
        <rect width={width} height={L.height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={L.height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="var-title">
          <rect width={width} height={titleH(g) - 10} fill="none" />
          {frames ? (
            <TitleBlock title={g.title} width={width} theme={theme} refOut={outOfTabOrder} />
          ) : (
            titleBlock({ title: g.title, width, theme })
          )}
        </g>
        {squiggleAt("dx-var-header", width / 2 - 70, 40, 140, headerFound)}
        {stats.map(([key, label, value], i) => (
          <g id={`var-stat-${key}`} transform={translate(pad + 4 + i * (statW + 8), titleH(g))}>
            <title>{`${label}: ${value}`}</title>
            <rect width={statW} height={46} rx={6} fill={theme.canvas} stroke={theme.border} />
            <text transform={translate(10, 17)} fontSize={narrow ? 10 : 11} fontWeight={600} fill={theme.muted}>
              {narrow ? label.replace("Standard cost", "Std. cost") : label}
            </text>
            <text id={`var-value-${key}`} transform={translate(10, 37)} fontSize={narrow ? 13 : 15} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
              {value}
            </text>
          </g>
        ))}
        {L.panels.map((p, i) => panel(p, L.tops[i]!))}
        {L.overheadH > 0 && overheadPanel(figures.overhead, L.overheadTop)}
        <g id="var-card" transform={translate(0, L.cardTop)}>
          <rect width={width} height={L.cardH} fill="none" />
          {frames ? <CardBlock {...cardProps} refOut={outOfTabOrder} /> : cardBlock(cardProps)}
        </g>
      </g>
    );
  };
}

const DEFAULTS = defaultSettings();

/** The variances as a table for screen readers. */
function ScreenReaderTable({ name, figures }: { name: string; figures: VarianceFigures }) {
  const decimals: 0 | 2 = wholeDollars(figures) ? 0 : 2;
  const style = figures.settings.style;
  const rows: [string, string, string][] = [
    ...figures.materials.flatMap((m: MaterialVariances) => [
      ...(m.price ? [[`${m.standard.name}`, "Materials price variance", formatVariance(m.price, style, decimals)] as [string, string, string]] : []),
      [m.standard.name, "Materials quantity variance", formatVariance(m.quantity, style, decimals)] as [string, string, string],
    ]),
    ...figures.labor.flatMap((l: LaborVariances) => [
      [l.standard.name, "Labor rate variance", formatVariance(l.rate, style, decimals)] as [string, string, string],
      [l.standard.name, "Labor efficiency variance", formatVariance(l.efficiency, style, decimals)] as [string, string, string],
    ]),
    ...(figures.overhead?.shown.map((v) => ["Overhead", OVERHEAD_NAMES[v.kind] ?? v.kind, formatVariance(v, style, decimals)] as [string, string, string]) ?? []),
  ];
  return (
    <div style={SR_ONLY}>
      <table>
        <caption>{`${name}: variances from standard${style === "signed" ? ", by effect on operating income" : ""}`}</caption>
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col">Variance</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([line, what, amount], i) => (
            <tr key={i}>
              <td>{line}</td>
              <td>{what}</td>
              <td>{amount}</td>
            </tr>
          ))}
          {rows.length > 0 && (
            <tr>
              <td>All lines</td>
              <td>Net variance</td>
              <td>{formatVariance(figures.net, style, decimals)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <table>
        <caption>{`${name}: standard cost card, per unit`}</caption>
        <tbody>
          {figures.card.lines.map((l, i) => (
            <tr key={i}>
              <th scope="row">{l.name}</th>
              <td>{formatUnitAmount(fraction(l.cents), 2)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">Standard cost per unit</th>
            <td>{formatUnitAmount(fraction(figures.card.cents), 2)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const OVERHEAD_NAMES: Record<string, string> = {
  "variable-overhead-spending": "Variable overhead spending variance",
  "variable-overhead-efficiency": "Variable overhead efficiency variance",
  "fixed-overhead-budget": "Fixed overhead budget variance",
  "fixed-overhead-volume": "Fixed overhead volume variance",
  "overhead-spending": "Overhead spending variance",
  "overhead-efficiency": "Overhead efficiency variance",
  "overhead-controllable": "Controllable overhead variance",
  "overhead-volume": "Overhead volume variance",
};

/** The standard cost entries as a journal, with a button that copies them as shorthand. */
function EntriesList({ figures, settings, theme, id }: { figures: VarianceFigures; settings: EntrypadSettings; theme: Theme; id: string }) {
  const entries = standardCostEntries(figures);
  const [copied, setCopied] = useState("");
  const names = new Map(defaultChart().map((a) => [a.id, a.name]));
  const money = (cents: number) => formatCents(cents, wholeDollars(figures) ? 0 : 2);
  const cell: CSSProperties = { padding: "2px 10px", textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(standardCostShorthand(entries, settings));
      setCopied("Copied the entries as shorthand.");
    } catch {
      setCopied("Couldn't copy: the browser didn't allow it.");
    }
  };
  if (!entries.length) {
    return (
      <p id={id} style={{ font: `13px/1.5 ${theme.font}`, color: theme.muted, margin: "8px 0" }}>
        There are no standard cost entries until the block has an output and its actual lines.
      </p>
    );
  }
  return (
    <div id={id} style={{ font: `13px/1.45 ${theme.font}`, color: theme.ink, margin: "8px 0" }}>
      <table style={{ borderCollapse: "collapse", width: "100%", maxWidth: 640 }}>
        <caption style={{ textAlign: "left", fontWeight: 600, padding: "4px 0" }}>Standard cost entries</caption>
        <thead>
          <tr style={{ color: theme.muted }}>
            <th scope="col" style={{ textAlign: "left", padding: "2px 0" }}>
              Account
            </th>
            <th scope="col" style={cell}>
              Debit
            </th>
            <th scope="col" style={cell}>
              Credit
            </th>
          </tr>
        </thead>
        {entries.map((e) => (
          <tbody key={e.id}>
            <tr>
              <th scope="rowgroup" colSpan={3} style={{ textAlign: "left", fontWeight: 600, paddingTop: 8 }}>
                {e.memo}
              </th>
            </tr>
            {e.lines.map((l, i) => (
              <tr key={i}>
                <td style={{ paddingLeft: l.side === "cr" ? 28 : 8 }}>{names.get(l.account) ?? l.account}</td>
                <td style={cell}>{l.side === "dr" ? money(l.amount) : ""}</td>
                <td style={cell}>{l.side === "cr" ? money(l.amount) : ""}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p style={{ margin: "8px 0 0", display: "flex", gap: 12, alignItems: "center" }}>
        <button type="button" onClick={copy} style={buttonStyle(theme)}>
          Copy as shorthand
        </button>
        <span role="status" style={{ color: theme.muted }}>
          {copied}
        </span>
      </p>
    </div>
  );
}

const buttonStyle = (theme: Theme): CSSProperties => ({
  font: `13px/1.3 ${theme.font}`,
  padding: "4px 11px",
  border: `1px solid ${theme.border}`,
  background: theme.surface,
  color: theme.ink,
  borderRadius: 6,
  cursor: "pointer",
});

/**
 * A standard cost card and its variances: for each material and labor
 * line, the price and quantity diagram (the standard cost inside the
 * actual one, with the price and quantity variances as the strips between
 * them) and the classic column layout; overhead in columns with the
 * variances between them, grouped as `variance.overheadAnalysis` says; the
 * standard cost card; and, on request, the standard cost entries. Drag a
 * diagram's corner to change the actual quantity and price (or focus it
 * and use the arrow keys); `onChange` gets the new inputs, for
 * `standardCostChanges` to write back.
 */
export function VarianceAnalysis(props: VarianceAnalysisProps) {
  const { model, onChange, showDiagnostics = false, maxWidth = 1200, controls = true, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const s = useMemo(() => varianceSettings(settings), [settings]);
  const inputs = model.data;
  const name = model.name ?? "Standard costs";
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const keepFocus = useFocusKeeper(wrapper);
  const [showEntries, setShowEntries] = useState(false);

  const findings = useMemo(() => {
    if (!showDiagnostics) return [];
    if (props.diagnostics) return props.diagnostics.filter((f) => f.target.source && f.target.source.from >= model.source.from && f.target.source.to <= model.source.to);
    return diagnoseModels([model], { chart: [], entries: [], settings: { standard: "us-gaap", currency: "USD", decimals: 0 } } satisfies Book, settings);
  }, [showDiagnostics, props.diagnostics, model, settings]);
  const axes = useMemo(() => axesFor(inputs, s.materialsPrice), [inputs, s.materialsPrice]);
  const figures = useMemo(() => variances(inputs, s), [inputs, s]);
  const g = geometry(maxWidth, name, captionOf(s));
  const height = layout(inputs, figures, g).height;

  const handlers = {
    ...(editable && {
      onKeyDown: (e: KeyboardEvent) => {
        const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle") as CornerHandle | null | undefined;
        if (!handle) return;
        const steps = e.shiftKey ? 10 : 1;
        const move: Record<string, [number, number]> = { ArrowLeft: [-steps, 0], ArrowRight: [steps, 0], ArrowUp: [0, steps], ArrowDown: [0, -steps] };
        const by = move[e.key];
        if (!by) return;
        e.preventDefault();
        e.stopPropagation();
        const next = nudgeStandardCost(inputs, handle, by[0], by[1], s);
        if (next === inputs) return;
        keepFocus(`[data-entrypad-handle="${handle}"]`);
        onChange?.(next);
      },
    }),
  };

  // Drawings are counted through a ref, so a new counting function never redraws the visual.
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const draggable = useMemo(
    () => makeDraggable(maxWidth, name, s, findings, theme, staticPartsAsComponents, editable, onRender, props.targetSize),
    [maxWidth, name, s, findings, theme, staticPartsAsComponents, editable, props.targetSize],
  );
  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const dropped = useLatest((next: VState) => {
    if (next.inputs !== inputs) onChange?.(next.inputs);
  });
  const dragStatus = useLatest((st: { type: "idle" | "dragging" }) => report(st.type));
  const state = useMemo<VState>(() => ({ inputs, axes }), [inputs, axes]);
  const label = `Standard cost variances, ${name}`;
  const table = <ScreenReaderTable name={name} figures={figures} />;

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  const redraw = useRedrawKey([model], animateChanges);
  if (props.staticRender) {
    return (
      <div style={{ display: "inline-block", position: "relative", maxWidth: "100%" }}>
        {staticSvg(draggable, state, g.width, height, theme, label)}
        {table}
      </div>
    );
  }

  // A change of settings or of which lines the block has redraws from scratch rather than blending two layouts.
  // Another block, or lines with other names, redraw from scratch too: animating one block into another means nothing.
  const lines = [...figures.materials.map((m) => m.standard.name), ...figures.labor.map((l) => l.standard.name)].join("|");
  const shape = `${name}|${lines}|${s.materialsPrice}-${s.overheadAnalysis}-${figures.materials.length}-${figures.labor.length}-${figures.overhead ? 1 : 0}-${g.narrow ? 1 : 0}`;
  const entriesId = `var-entries-${(model.name ?? "block").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} fingerDrags={props.fingerDrags} stepSize={props.targetSize} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%", position: "relative" }}>
          <DraggableRenderer<VState>
            key={`${epoch}-${shape}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={height}
            onDropState={dropped}
            onDragStatus={dragStatus}
          />
          {table}
          {controls && (
            <div style={{ margin: "6px 0 0" }}>
              <button type="button" aria-expanded={showEntries} aria-controls={showEntries ? entriesId : undefined} onClick={() => setShowEntries((v) => !v)} style={buttonStyle(theme)}>
                {showEntries ? "Hide standard cost entries" : "Show standard cost entries"}
              </button>
              {showEntries && <EntriesList figures={figures} settings={settings} theme={theme} id={entriesId} />}
            </div>
          )}
        </div>
      )}
    </VisualShell>
  );
}
