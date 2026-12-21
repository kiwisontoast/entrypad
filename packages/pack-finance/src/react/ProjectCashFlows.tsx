import { defaultSettings, diagnoseModels, formatCents } from "@entrypad/core";
import type { Book, Diagnostic, EntrypadSettings, Model } from "@entrypad/core";
import { useHighlight } from "@entrypad/react";
import type { InteractionProps, StaticProps, Theme } from "@entrypad/react";
import {
  closestWith,
  DRAG_HANDLE,
  DraggableRenderer,
  hitArea,
  KEEP_CLICKS,
  mirroredAria,
  outOfTabOrder,
  renderStateReadOnly,
  resolveTheme,
  squiggle,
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
import { memo, useMemo, useRef } from "react";
import type { KeyboardEvent } from "react";
import { formatPercent, toRate } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";
import { formatIrr, formatIrrs, formatYears, IRR_HIGH, npvProfile, projectFigures, timedFlows } from "../project/figures.js";
import type { ProjectFigures } from "../project/figures.js";
import type { ProjectInputs } from "../project/read.js";
import { projectSettings } from "../project/settings.js";

export interface ProjectCashFlowsProps extends InteractionProps, StaticProps {
  /** The `project` block to draw, as the parser reads it. */
  model: Model<ProjectInputs>;
  /**
   * Called with the project's new inputs when a drag or key press changes a
   * year's cash flow or the rate. Without it the visual is read-only. Pass
   * them to `projectChanges` to write them back into the text.
   */
  onChange?: (inputs: ProjectInputs) => void;
  /** Settings the visual follows: `project.paybackDecimals` and `project.rateStep`. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Draw the project's findings as a squiggle under its title. */
  showDiagnostics?: boolean;
  /** The findings to draw. Defaults to the project's own checks. */
  diagnostics?: readonly Diagnostic[];
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

/** The scales of both charts, fixed for the length of a drag so a handle stays under the pointer. */
interface Axis {
  /** Cash flow chart, integer cents above and below zero. */
  top: number;
  bottom: number;
  /** NPV profile: rates in millionths along the bottom, NPV in cents up the side. */
  rateMin: number;
  rateMax: number;
  npvMin: number;
  npvMax: number;
  /** Cents per step of a bar drag or arrow key. */
  step: number;
}

interface PState {
  inputs: ProjectInputs;
  axis: Axis;
}

const MAX_W = 720;
const POINTS = 60;
const ROW_H = 20;
/** The smallest a target may be in either direction (WCAG 2.5.8). */
const TARGET = 24;

/** A figure as a screen reader should say it: "negative 48,000" rather than "(48,000)", or that it is too large to show. */
const spoken = (cents: number | undefined, decimals: 0 | 2) =>
  cents === undefined ? "too large to show" : cents < 0 ? `negative ${formatCents(-cents, decimals)}` : formatCents(cents, decimals);
/** A cash flow with its currency, for a slider's value text: "$12,000", or "negative $48,000". */
const dollars = (cents: number, decimals: 0 | 2) => `${cents < 0 ? "negative " : ""}$${formatCents(Math.abs(cents), decimals)}`;
const decimalsOf = (inputs: ProjectInputs): 0 | 2 => (inputs.flows.some((f) => f.amount % 100 !== 0) ? 2 : 0);

/** A figure in cents to two places, or what stands in for one too large to show. */
const shownCents = (cents: number | undefined, tooLarge = "Too large") => (cents === undefined ? tooLarge : formatCents(cents, 2));

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

/** The largest power of ten no more than 1% of the largest flow, and at least a dollar (a cent when the project has cents). */
function stepFor(inputs: ProjectInputs): number {
  const cents = inputs.flows.some((f) => f.amount % 100 !== 0);
  const largest = Math.max(...inputs.flows.map((f) => Math.abs(f.amount)));
  let step = cents ? 1 : 100;
  while (step * 10 * 100 <= largest) step *= 10;
  return step;
}

/** Scales with room to drag: the cash flow chart some way past the largest flows, the profile past the rate and the IRR. */
function axisFor(inputs: ProjectInputs, figures: ProjectFigures): Axis {
  const ups = inputs.flows.map((f) => Math.max(0, f.amount));
  const downs = inputs.flows.map((f) => Math.max(0, -f.amount));
  const top = niceCeil(Math.max(...ups, 100) * 1.3);
  const bottom = niceCeil(Math.max(...downs, top / 4) * 1.3);
  const found = figures.irrs;
  // Rates are millionths, rounded to a nice whole percent (10,000 millionths).
  const high = Math.max(inputs.rate * 2, ...found.map((r) => r * 1.5), 200_000);
  const rateMax = Math.min(IRR_HIGH, niceCeil(high / 10_000) * 10_000);
  const low = Math.min(0, inputs.rate, ...found);
  const rateMin = low < 0 ? Math.max(-900_000, -niceCeil(-low * 1.4 / 10_000) * 10_000) : 0;
  const flows = timedFlows(inputs);
  const profile = npvProfile(flows, ratesFor(rateMin, rateMax));
  // At very negative rates NPV runs away, so the scale stops at twice the
  // flows' total size; the curve runs off the chart beyond that.
  const size = inputs.flows.reduce((t, f) => t + Math.abs(f.amount), 0);
  const values = profile.map((p) => Math.max(-2 * size, Math.min(2 * size, p.npv)));
  const npvMax = niceCeil(Math.max(...values, 100) * 1.15);
  const npvMin = -niceCeil(Math.max(...values.map((v) => -v), npvMax / 4) * 1.15);
  return { top, bottom, rateMin, rateMax, npvMin, npvMax, step: stepFor(inputs) };
}

/** A fixed number of rates across the profile, so the curve can blend between any two states. */
const ratesFor = (min: number, max: number) => Array.from({ length: POINTS + 1 }, (_, i) => toRate(Math.round(min + ((max - min) * i) / POINTS)));

/** A copy of the inputs with one year's cash flow changed. */
const withFlow = (inputs: ProjectInputs, index: number, amount: number): ProjectInputs => ({
  ...inputs,
  flows: inputs.flows.map((f, i) => (i === index ? { ...f, amount } : f)),
});

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  plotLeft: number;
  plotRight: number;
  statsTop: number;
  statsH: number;
  barsTop: number;
  barsH: number;
  profileTop: number;
  profileH: number;
  tableTop: number;
  height: number;
  /** Right edges of the table's three amount columns. */
  cols: [number, number, number];
}

function geometry(maxWidth: number, rows: number): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 480;
  const pad = narrow ? 16 : 24;
  const statsTop = 70;
  const statsH = narrow ? 104 : 52;
  const barsTop = statsTop + statsH + 40;
  const barsH = narrow ? 140 : 170;
  const profileTop = barsTop + barsH + 70;
  const profileH = narrow ? 140 : 170;
  const tableTop = profileTop + profileH + 62;
  const height = tableTop + 36 + rows * ROW_H + pad + 8;
  const right = width - pad - 8;
  const colW = narrow ? 78 : 120;
  return {
    width,
    pad,
    narrow,
    plotLeft: pad + (narrow ? 46 : 60),
    plotRight: width - pad - 16,
    statsTop,
    statsH,
    barsTop,
    barsH,
    profileTop,
    profileH,
    tableTop,
    height,
    cols: [right - 2 * colW, right - colW, right],
  };
}

interface TitleProps {
  name: string;
  caption: string;
  width: number;
  theme: Theme;
}

/** The heading, which only changes when the project's years do. As a memoised component it is opaque to Dragology, so it isn't walked or blended on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, caption, width, theme }: TitleProps): Svgx {
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {`${name}: net present value`}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {caption}
      </text>
    </g>
  );
}

/** Dragging a year's bar up or down: the amount follows the pointer on the chart's fixed scale, in whole steps. */
function dragBar(d: DragSpecBuilder<PState>, state: PState, index: number, perCent: number): DragSpec<PState> {
  const { axis } = state;
  const start = state.inputs.flows[index]!.amount;
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let originY: number | undefined;
    return (frame) => {
      const y = frame.pointer.y;
      originY ??= y;
      const raw = start + (originY - y) / perCent;
      const snapped = start + Math.round((raw - start) / axis.step) * axis.step;
      const cents = Math.max(-axis.bottom, Math.min(axis.top, snapped));
      const dropState = { ...state, inputs: withFlow(state.inputs, index, cents) };
      const preview = () => {
        let p = previews.get(cents);
        if (!p) previews.set(cents, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

/** Dragging the rate handle along the profile's rate axis, in steps of `project.rateStep`. */
function dragRate(d: DragSpecBuilder<PState>, state: PState, perUnit: number, rateStep: Rate): DragSpec<PState> {
  const { axis } = state;
  const start = state.inputs.rate;
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let originX: number | undefined;
    return (frame) => {
      const x = frame.pointer.x;
      originX ??= x;
      const raw = start + (x - originX) / perUnit;
      const snapped = Math.round(raw / rateStep) * rateStep;
      const r = toRate(Math.max(axis.rateMin, -999_900, Math.min(axis.rateMax, snapped)));
      const dropState = { ...state, inputs: { ...state.inputs, rate: r } };
      const preview = () => {
        let p = previews.get(r);
        if (!p) previews.set(r, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

function makeDraggable(
  maxWidth: number,
  name: string,
  settings: EntrypadSettings,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRender: { current: (() => void) | undefined },
): Draggable<PState> {
  const { paybackDecimals, rateStep } = projectSettings(settings);
  return ({ state, d, draggedId }) => {
    onRender.current?.();
    const { inputs, axis } = state;
    const g = geometry(maxWidth, inputs.flows.length);
    const width = g.width;
    const figures = projectFigures(inputs);
    const flows = timedFlows(inputs);
    const decimals = decimalsOf(inputs);
    const money = (cents: number) => formatCents(cents, decimals);
    const first = inputs.flows[0]!.year;
    const last = inputs.flows[inputs.flows.length - 1]!.year;
    const span = last - first + 1;
    const plotW = g.plotRight - g.plotLeft;
    const z = (id: string) => (draggedId === id ? "/1" : 4);

    // The cash flow chart: a slot per year, a bar per listed year.
    const barsRange = axis.top + axis.bottom;
    const perCent = g.barsH / barsRange;
    const zeroY = g.barsTop + axis.top * perCent;
    const yFlow = (cents: number) => zeroY - Math.max(-axis.bottom, Math.min(axis.top, cents)) * perCent;
    const slot = plotW / span;
    const barW = Math.max(10, Math.min(56, slot * 0.6));
    const xYear = (year: number) => g.plotLeft + (year - first + 0.5) * slot;
    const yearLabelEvery = Math.ceil(34 / slot);

    // The NPV profile.
    const perUnit = plotW / (axis.rateMax - axis.rateMin);
    const xRate = (r: number) => g.plotLeft + (Math.max(axis.rateMin, Math.min(axis.rateMax, r)) - axis.rateMin) * perUnit;
    const profBase = g.profileTop + g.profileH;
    const yNpv = (cents: number) =>
      profBase - ((Math.max(axis.npvMin, Math.min(axis.npvMax, cents)) - axis.npvMin) / (axis.npvMax - axis.npvMin)) * g.profileH;
    const profile = npvProfile(flows, ratesFor(axis.rateMin, axis.rateMax));
    const curve = profile.map((p, i) => `${i ? "L" : "M"}${xRate(p.rate).toFixed(1)} ${yNpv(p.npv).toFixed(1)}`).join("");
    const rateTicks: number[] = [];
    const tickEvery = niceCeil((axis.rateMax - axis.rateMin) / (g.narrow ? 4 : 6) / 10_000) * 10_000;
    for (let r = Math.ceil(axis.rateMin / tickEvery) * tickEvery; r <= axis.rateMax; r += tickEvery) rateTicks.push(r);
    const irrsShown = figures.irrs.filter((r) => r >= axis.rateMin && r <= axis.rateMax);

    // An axis label is left out where it would sit on the zero line's, as on a profile that barely leaves zero.
    const apart = (y: number, zero: number, v: number) => v === 0 || Math.abs(y - zero) >= 13;
    // A bar's figure is left out where it would run into the one before it on the same side of zero.
    const barLabels: string[] = [];
    let lastAbove = -Infinity;
    let lastBelow = -Infinity;
    inputs.flows.forEach((f, i) => {
      const x = xYear(f.year);
      const half = (textWidth(money(f.amount), 11) * 1.06) / 2;
      const last = f.amount >= 0 ? lastAbove : lastBelow;
      const fits = x - half >= last + 6;
      barLabels[i] = fits ? money(f.amount) : "";
      if (fits && f.amount >= 0) lastAbove = x + half;
      else if (fits) lastBelow = x + half;
    });
    // An IRR's figure goes under its point when above it would run into the profile's heading.
    const headRight = g.pad + 8 + textWidth("NPV at each discount rate", 12) * 1.06;
    const irrBelow = (r: Rate, i: number) => {
      if (i % 2) return true;
      const half = (textWidth(`IRR ${formatIrr(r)}`, 11) * 1.06) / 2;
      const top = yNpv(0) - 10 - 11;
      return xRate(r) - half < headRight + 6 && top < g.profileTop - 14 + 4;
    };

    const stats: [string, string, string][] = [
      // NPV is rounded to the cent once, from the exact value, so it is shown with its cents.
      ["npv", "NPV", shownCents(figures.npv, "Too large to show")],
      ["irr", figures.irrs.length > 1 ? "IRRs" : "IRR", formatIrrs(figures.irrs)],
      ["payback", "Payback", figures.payback === undefined ? "Never" : `${formatYears(figures.payback, paybackDecimals)} years`],
      [
        "discounted-payback",
        g.narrow ? "Disc. payback" : "Discounted payback",
        figures.discountedPayback === undefined ? "Never" : `${formatYears(figures.discountedPayback, paybackDecimals)} years`,
      ],
    ];
    const statCols = g.narrow ? 2 : 4;
    const statW = (width - 2 * g.pad - 8 - (statCols - 1) * 8) / statCols;

    const hint = (keys: string, what: string) => (editable ? `. Drag it, press the ${keys} arrow keys, or click it for minus and plus buttons, to change ${what}.` : "");
    const slider = (handle: string, label: string, value: number, min: number, max: number, text: string) => ({
      ...(editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...STEPS,
        "data-entrypad-handle": handle,
        tabIndex: 0,
        role: "slider",
        // A fixed name per element, since Dragology can't blend an attribute between two different strings; the value is in aria-valuenow and the <title>.
        "aria-label": label,
        "aria-valuenow": value,
        "aria-valuemin": min,
        "aria-valuemax": max,
        // The value with its unit: a changing string, so through a data attribute (see mirroredAria).
        ...mirroredAria("valuetext", text),
      }),
    });
    // The figures, the axes and the table are hidden from screen readers, which get a table and a status
    // message instead. Each lifted element (one with an id) carries the marker itself.

    // The table: each listed year with its cash flow, present value and the running total of present values.
    // Present values too large to show leave their cells saying so.
    let cumulative: number | undefined = 0;
    const rows = inputs.flows.map((f, i) => {
      const pv = figures.presentValues?.[i];
      cumulative = pv === undefined || cumulative === undefined ? undefined : cumulative + pv;
      return { year: f.year, amount: f.amount, pv, cumulative };
    });
    // NPV too large to show sits off the profile, on its side of zero.
    const npvAtRate = figures.npv ?? npvProfile(flows, [inputs.rate])[0]!.npv;
    const heads: [string, string][] = [
      ["", "Cash flow"],
      ["Present", "value"],
      ["Cumulative", "present value"],
    ];

    return (
      <g>
        <rect width={width} height={g.height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={g.height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="npv-title">
          <rect width={width} height={60} fill="none" />
          {frames ? (
            <TitleBlock name={name} caption={`Cash flows ${first} to ${last}`} width={width} theme={theme} />
          ) : (
            titleBlock({ name, caption: `Cash flows ${first} to ${last}`, width, theme })
          )}
        </g>
        {findings.length > 0 && (
          <path
            id="dx-project"
            data-entrypad-layer="diagnostics"
            transform={translate(width / 2 - 70, 40)}
            d={squiggle(140)}
            fill="none"
            stroke={theme[findings[0]!.severity]}
            strokeWidth={1.25}
          >
            <title>{findings.map((f) => f.message).join(". ")}</title>
          </path>
        )}

        {stats.map(([key, label, value], i) => (
          <g id={`npv-stat-${key}`} transform={translate(g.pad + 4 + (i % statCols) * (statW + 8), g.statsTop + Math.floor(i / statCols) * 52)} aria-hidden="true">
            <title>{`${label}: ${value}`}</title>
            <rect width={statW} height={44} rx={6} fill={theme.canvas} stroke={theme.border} />
            <text transform={translate(10, 17)} fontSize={11} fontWeight={600} fill={theme.muted}>
              {label}
            </text>
            <text id={`npv-value-${key}`} transform={translate(10, 36)} fontSize={15} fontWeight={600} fill={theme.ink} aria-hidden="true" style={{ fontVariantNumeric: "tabular-nums" }}>
              {value}
            </text>
          </g>
        ))}

        <g id="npv-bars-head" transform={translate(g.pad + 8, g.barsTop - 14)}>
          <text fontSize={12} fontWeight={600} fill={theme.ink}>
            Cash flows by year
          </text>
          <rect transform={translate(g.narrow ? 112 : 132, -9)} width={10} height={10} fill={theme.accentSoft} stroke={theme.accent} />
          <text transform={translate(g.narrow ? 126 : 146, 0)} fontSize={11} fill={theme.muted}>
            Cash flow
          </text>
          <rect transform={translate(g.narrow ? 186 : 206, -9)} width={10} height={10} fill={theme.accent} />
          <text transform={translate(g.narrow ? 200 : 220, 0)} fontSize={11} fill={theme.muted}>
            Present value
          </text>
        </g>
        <g id="npv-bars-grid" aria-hidden="true">
          {[axis.top, 0, -axis.bottom].map((v, i) => (
            <g id={`npv-bars-y-${i}`} transform={translate(0, yFlow(v))} aria-hidden="true">
              <line x1={g.plotLeft} x2={g.plotRight} y1={0} y2={0} stroke={v === 0 ? theme.ink : theme.border} strokeWidth={v === 0 ? 1 : 0.75} />
              <text transform={translate(g.plotLeft - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
                {apart(yFlow(v), zeroY, v) ? formatCents(v, 0) : ""}
              </text>
            </g>
          ))}
          {Array.from({ length: span }, (_, k) => (
            <text id={`npv-year-${k}`} transform={translate(xYear(first + k), g.barsTop + g.barsH + 18)} textAnchor="middle" fontSize={11} fill={theme.muted} aria-hidden="true">
              {k % yearLabelEvery ? "" : String(first + k)}
            </text>
          ))}
        </g>
        {inputs.flows.map((f, i) => {
          const id = `npv-bar-${f.year}`;
          const yTop = Math.min(zeroY, yFlow(f.amount));
          const h = Math.max(1, Math.abs(yFlow(f.amount) - zeroY));
          const pv = figures.presentValues?.[i];
          const pvTop = pv === undefined ? zeroY : Math.min(zeroY, yFlow(pv));
          const pvH = pv === undefined ? 0 : Math.abs(yFlow(pv) - zeroY);
          // The label sits outside the bar's end: above an inflow, below an outflow.
          const labelY = f.amount >= 0 ? yTop - 6 : yTop + h + 14;
          return (
            <g
              id={id}
              transform={translate(xYear(f.year), 0)}
              dragologyZIndex={z(id)}
              {...slider(`flow-${i}`, `Cash flow, ${f.year}`, f.amount / 100, -axis.bottom / 100, axis.top / 100, dollars(f.amount, decimals))}
              {...(editable && { dragologyOnDrag: () => dragBar(d, state, i, perCent) })}
            >
              <title>{`${f.year}: cash flow ${money(f.amount)}, present value ${shownCents(pv, "too large to show")}${hint("up or down", "the cash flow")}`}</title>
              <rect transform={translate(-barW / 2 - 4, g.barsTop - 4)} width={barW + 8} height={g.barsH + 8} fill="transparent" />
              <rect transform={translate(-barW / 2, yTop)} width={barW} height={h} fill={theme.accentSoft} stroke={theme.accent} strokeWidth={1.25} />
              <rect transform={translate(-barW / 4, pvTop)} width={barW / 2} height={pvH} fill={theme.accent} />
              <text id={`${id}-label`} transform={translate(0, labelY)} textAnchor="middle" fontSize={11} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
                {barLabels[i]}
              </text>
            </g>
          );
        })}

        <g id="npv-profile-head" transform={translate(g.pad + 8, g.profileTop - 14)}>
          <text fontSize={12} fontWeight={600} fill={theme.ink}>
            NPV at each discount rate
          </text>
        </g>
        <g id="npv-profile-grid" aria-hidden="true">
          {[axis.npvMax, 0, axis.npvMin].map((v, i) => (
            <g id={`npv-prof-y-${i}`} transform={translate(0, yNpv(v))} aria-hidden="true">
              <line x1={g.plotLeft} x2={g.plotRight} y1={0} y2={0} stroke={v === 0 ? theme.ink : theme.border} strokeWidth={v === 0 ? 1 : 0.75} />
              <text transform={translate(g.plotLeft - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
                {apart(yNpv(v), yNpv(0), v) ? formatCents(v, 0) : ""}
              </text>
            </g>
          ))}
          {rateTicks.map((r, i) => (
            <g id={`npv-prof-x-${i}`} transform={translate(xRate(r), profBase)} aria-hidden="true">
              <line x1={0} x2={0} y1={0} y2={4} stroke={theme.ink} strokeWidth={1} />
              <text transform={translate(0, 40)} textAnchor="middle" fontSize={11} fill={theme.muted}>
                {formatPercent(toRate(r))}
              </text>
            </g>
          ))}
        </g>
        <path id="npv-curve" dragologyZIndex={2} d={curve} stroke={theme.accent} strokeWidth={2} fill="none" strokeLinejoin="round" />
        {irrsShown.map((r, i) => (
          <g id={`npv-irr-${i}`} dragologyZIndex={3} transform={translate(xRate(r), yNpv(0))}>
            <title>{`IRR ${formatIrr(r)}: NPV is zero at this rate`}</title>
            <circle r={4.5} fill={theme.surface} stroke={theme.ink} strokeWidth={1.5} />
            <text transform={translate(0, irrBelow(r, i) ? 18 : -10)} textAnchor="middle" fontSize={11} fontWeight={600} fill={theme.ink}>
              {`IRR ${formatIrr(r)}`}
            </text>
          </g>
        ))}
        <g id="npv-now" dragologyZIndex={3} transform={translate(xRate(inputs.rate), 0)}>
          <title>{`At ${formatPercent(inputs.rate)}, NPV is ${shownCents(figures.npv, "too large to show")}`}</title>
          <line x1={0} x2={0} y1={g.profileTop} y2={profBase} stroke={theme.ink} strokeWidth={0.75} strokeDasharray="2 3" />
          <circle transform={translate(0, yNpv(npvAtRate))} r={4} fill={theme.accent} />
        </g>
        <g
          id="npv-handle-rate"
          transform={translate(xRate(inputs.rate), profBase + 18)}
          dragologyZIndex={z("npv-handle-rate")}
          {...slider("rate", "Discount rate", inputs.rate / 10_000, axis.rateMin / 10_000, axis.rateMax / 10_000, formatPercent(inputs.rate))}
          {...(editable && { dragologyOnDrag: () => dragRate(d, state, perUnit, rateStep) })}
        >
          <title>{`Discount rate, ${formatPercent(inputs.rate)}${hint("left or right", "the rate")}`}</title>
          {/* At least 24 tall to point at (WCAG 2.5.8). */}
          {hitArea(-34, -12, 68, TARGET)}
          <rect transform={translate(-32, -10)} width={64} height={20} rx={10} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
            {formatPercent(inputs.rate)}
          </text>
        </g>

        <g id="npv-table-head" transform={translate(0, g.tableTop)} aria-hidden="true">
          <line x1={g.pad + 4} x2={width - g.pad - 4} y1={30} y2={30} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, 24)} fontSize={11} fontWeight={600} fill={theme.muted}>
            Year
          </text>
          {heads.map(([a, b], i) => (
            <g id={`npv-table-head-${i}`} transform={translate(g.cols[i]!, 0)} aria-hidden="true">
              <text transform={translate(0, 10)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
                {a}
              </text>
              <text transform={translate(0, 24)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
                {b}
              </text>
            </g>
          ))}
        </g>
        {rows.map((r, k) => (
          <g id={`npv-row-${r.year}`} transform={translate(0, g.tableTop + 36 + k * ROW_H)} aria-hidden="true">
            <title>{`${r.year}: cash flow ${money(r.amount)}, present value ${shownCents(r.pv, "too large to show")}, cumulative present value ${shownCents(r.cumulative, "too large to show")}`}</title>
            <text transform={translate(g.pad + 8, 14)} fontSize={12} fill={theme.ink}>
              {String(r.year)}
            </text>
            {[money(r.amount), shownCents(r.pv), shownCents(r.cumulative)].map((v, i) => (
              <text
                id={`npv-row-${r.year}-${i}`}
                transform={translate(g.cols[i]!, 14)}
                textAnchor="end"
                fontSize={12}
                fill={theme.ink}
                aria-hidden="true"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {v}
              </text>
            ))}
          </g>
        ))}
      </g>
    );
  };
}

const DEFAULTS = defaultSettings();

/**
 * The project's figures and years as tables, for screen readers: Dragology
 * lifts each figure out of its group, so the drawing alone reads as loose
 * numbers.
 */
function ProjectTables({ name, inputs, paybackDecimals }: { name: string; inputs: ProjectInputs; paybackDecimals: number }) {
  const figures = projectFigures(inputs);
  const decimals = decimalsOf(inputs);
  const years = (y: ProjectFigures["payback"]) => (y === undefined ? "Never" : `${formatYears(y, paybackDecimals)} years`);
  // Present values too large to show leave their cells saying so, as in the drawing.
  let cumulative: number | undefined = 0;
  return (
    <>
      <table>
        <caption>{`${name}: net present value at ${formatPercent(inputs.rate)}`}</caption>
        <tbody>
          <tr>
            <th scope="row">NPV</th>
            <td>{spoken(figures.npv, 2)}</td>
          </tr>
          <tr>
            <th scope="row">{figures.irrs.length > 1 ? "IRRs" : "IRR"}</th>
            <td>{formatIrrs(figures.irrs)}</td>
          </tr>
          <tr>
            <th scope="row">Payback</th>
            <td>{years(figures.payback)}</td>
          </tr>
          <tr>
            <th scope="row">Discounted payback</th>
            <td>{years(figures.discountedPayback)}</td>
          </tr>
        </tbody>
      </table>
      <table>
        <caption>{`${name}: cash flows by year`}</caption>
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col">Cash flow</th>
            <th scope="col">Present value</th>
            <th scope="col">Cumulative present value</th>
          </tr>
        </thead>
        <tbody>
          {inputs.flows.map((f, i) => {
            const pv = figures.presentValues?.[i];
            cumulative = pv === undefined || cumulative === undefined ? undefined : cumulative + pv;
            return (
              <tr key={f.year}>
                <th scope="row">{f.year}</th>
                <td>{spoken(f.amount, decimals)}</td>
                <td>{spoken(pv, 2)}</td>
                <td>{spoken(cumulative, 2)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

/** The findings given, or the list the last render returned when it draws the same: the same codes, severities and messages. */
function useSameFindings(next: readonly Diagnostic[]): readonly Diagnostic[] {
  const kept = useRef(next);
  const was = kept.current;
  const same = was.length === next.length && was.every((f, i) => f.code === next[i]!.code && f.severity === next[i]!.severity && f.message === next[i]!.message);
  if (!same) kept.current = next;
  return kept.current;
}

/**
 * A single project's cash flows and what they are worth: NPV, IRR, payback
 * and discounted payback, a bar for each year (the cash flow, with its
 * present value inside), the NPV profile with an IRR marked wherever it crosses
 * zero, and a table of present values. Drag a bar up or down to change
 * that year's cash flow, or the rate handle along the profile to change
 * the rate (or focus either and use the arrow keys); `onChange` gets the
 * new inputs, for `projectChanges` to write back.
 */
export function ProjectCashFlows(props: ProjectCashFlowsProps) {
  const { model, onChange, showDiagnostics = false, maxWidth = 1200, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const inputs = model.data;
  const name = model.name ?? "Project";
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(wrapper);

  const found = useMemo(() => {
    if (!showDiagnostics) return [];
    if (props.diagnostics) return props.diagnostics.filter((f) => f.target.source && f.target.source.from >= model.source.from && f.target.source.to <= model.source.to);
    return diagnoseModels([model], { chart: [], entries: [], settings: { standard: "us-gaap", currency: "USD", decimals: 0 } } satisfies Book, settings);
  }, [showDiagnostics, props.diagnostics, model, settings]);
  // The same list while it would draw the same squiggle, so a change to the file's other findings doesn't redraw the project.
  const findings = useSameFindings(found);
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const axis = useMemo(() => axisFor(inputs, projectFigures(inputs)), [inputs]);
  const g = geometry(maxWidth, inputs.flows.length);
  const { rateStep, paybackDecimals } = projectSettings(settings);
  const figures = useMemo(() => projectFigures(inputs), [inputs]);
  // Read out when a drag or a key press changes them.
  const status = `NPV ${spoken(figures.npv, 2)}, ${figures.irrs.length > 1 ? "IRRs" : "IRR"} ${formatIrrs(figures.irrs)}`;

  const handlers = {
    ...(editable && {
      onKeyDown: (e: KeyboardEvent) => {
        const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle");
        if (!handle) return;
        const up = e.key === "ArrowUp" || e.key === "ArrowRight";
        const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
        if (!up && !down) return;
        e.preventDefault();
        e.stopPropagation();
        const steps = (up ? 1 : -1) * (e.shiftKey ? 10 : 1);
        let next: ProjectInputs;
        if (handle === "rate") {
          const rate = toRate(Math.max(-999_900, inputs.rate + steps * rateStep));
          if (rate === inputs.rate) return;
          next = { ...inputs, rate };
        } else {
          const index = Number(handle.slice("flow-".length));
          const flow = inputs.flows[index];
          if (!flow) return;
          next = withFlow(inputs, index, flow.amount + steps * axis.step);
        }
        // Dragology may draw the handle anew while it animates the change; the focus follows it.
        focus(`[data-entrypad-handle="${handle}"]`);
        onChange?.(next);
      },
    }),
  };

  const draggable = useMemo(
    () => makeDraggable(maxWidth, name, settings, findings, theme, staticPartsAsComponents, editable, onRender),
    [maxWidth, name, settings, findings, theme, staticPartsAsComponents, editable],
  );
  const state = useMemo<PState>(() => ({ inputs, axis }), [inputs, axis]);
  const label = `Net present value, ${name}`;

  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const dropped = useLatest((s: PState) => {
    if (s.inputs !== inputs) onChange?.(s.inputs);
  });
  const dragStatus = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));
  // Keyed by what the project says, not by the object: a host reads its text again after every keystroke, so the
  // model arrives as a new object even when a keystroke elsewhere left it as it was.
  const { sources: _sources, ...drawn } = inputs;
  const redraw = useRedrawKey([JSON.stringify(drawn), name], animateChanges);

  if (props.staticRender) return staticSvg(draggable, state, g.width, g.height, theme, label);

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
      screenReader={<ProjectTables name={name} inputs={inputs} paybackDecimals={paybackDecimals} />}
      announce={status}
    >
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%" }}>
          <DraggableRenderer<PState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={g.height}
            onDropState={dropped}
            onDragStatus={dragStatus}
          />
        </div>
      )}
    </VisualShell>
  );
}
