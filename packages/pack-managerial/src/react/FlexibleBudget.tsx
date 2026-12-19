import { defaultSettings } from "@entrypad/core";
import type { Diagnostic, EntrypadSettings, Model } from "@entrypad/core";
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
import type { KeyboardEvent } from "react";
import { withActualUnits } from "../budget/edit.js";
import { flexibleBudget, operatingIncomeAt } from "../budget/flexible.js";
import type { FlexibleBudget as Flexible, FlexibleColumn, FlexibleRow, ShownVariance } from "../budget/flexible.js";
import type { FlexibleInputs } from "../budget/flexible-read.js";
import { budgetSettings } from "../budget/settings.js";
import type { BudgetSettings } from "../budget/settings.js";
import { formatMoney } from "../quantity.js";
import { niceCeil } from "./scale.js";
import { fitTitle, widest } from "./fit.js";

export interface FlexibleBudgetProps extends InteractionProps, StaticProps {
  /** The `flexible-budget` block to draw, as the parser reads it. */
  model: Model<FlexibleInputs>;
  /**
   * Called with the block's new inputs when a drag or key press moves the
   * actual activity. Without it the visual is read-only. Pass them to
   * `flexibleBudgetChanges` to write them back into the text.
   */
  onChange?: (inputs: FlexibleInputs) => void;
  /** The file's settings: `budget.decimals` and `budget.unitStep`. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Draw the block's findings as a squiggle under its title. */
  showDiagnostics?: boolean;
  /** The findings to draw. A flexible budget has no checks of its own, so only findings passed here are drawn. */
  diagnostics?: readonly Diagnostic[];
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

interface FState {
  inputs: FlexibleInputs;
  /** Units at the right end of the chart, fixed for the length of a drag. */
  span: number;
}

const MAX_W = 900;
const FIGURES = { fontVariantNumeric: "tabular-nums" } as const;
const units = (n: number) => `${n.toLocaleString("en-US")} units`;

interface Table {
  id: string;
  title: string;
  /** Column headings, a line each for wide and narrow layouts. */
  heads: { wide: string[]; narrow: string[] }[];
  /** The levels split a mixed cost between variable and fixed costs; the report keeps each cost on one row. */
  rows: FlexibleRow[];
  cells: (rowId: string) => string[];
}

/**
 * The tables' columns: beside the row labels, each as wide as the widest
 * heading or figure, when they all fit across. Failing that, still beside
 * the labels, under the shorter headings of three lines, each column as
 * wide as its widest figure or heading line (`short`). Only when even those
 * don't fit (`narrow`) do the labels go on a line of their own above the
 * figures, which share the width.
 */
function columnsFor(width: number, tables: readonly Table[]): { narrow: boolean; short: boolean; colW: number } {
  const cols = Math.max(1, ...tables.map((t) => t.heads.length));
  const inner = width - 2 * 24 - 8;
  const cellsOf = (t: Table) => t.rows.flatMap((r) => t.cells(r.id));
  const labelW = 18 + widest(tables.flatMap((t) => t.rows.map((r) => r.label)), 12, true) + 10;
  const need = (heads: "wide" | "narrow", gap: number) =>
    Math.max(...tables.flatMap((t) => t.heads.map((h, c) => Math.max(widest(h[heads], 10.5, true), widest(cellsOf(t).filter((_, k) => k % t.heads.length === c), 12, true)))), 40) + gap;
  const wide = need("wide", 10);
  if (labelW + cols * wide <= inner) return { narrow: false, short: false, colW: Math.max(wide, Math.min(124, (inner - labelW) / cols)) };
  const close = need("narrow", 8);
  if (labelW + cols * close <= inner) return { narrow: false, short: true, colW: Math.min(124, (inner - labelW) / cols) };
  return { narrow: true, short: true, colW: (width - 2 * 16 - 8) / cols };
}

function geometry(maxWidth: number, budget: Flexible) {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const { narrow, short, colW } = columnsFor(width, tablesOf(budget));
  const pad = narrow ? 16 : 24;
  const rowH = narrow ? 31 : 20;
  // Room for three heading lines under the shorter headings.
  const headH = short ? 54 : 46;
  const heights = [...(budget.levels.length ? [budget.rows.length] : []), ...(budget.report ? [budget.report.rows.length] : [])].map((rows) => headH + rows * rowH + 16);
  /** Where each table starts: the levels, then the report. */
  const tableTops = heights.map((_, i) => 84 + heights.slice(0, i).reduce((a, b) => a + b, 0));
  const chartTop = 84 + heights.reduce((a, b) => a + b, 0) + 34;
  const chartH = narrow ? 130 : 160;
  return { width, narrow, short, colW, pad, rowH, headH, tableTops, chartTop, chartH, height: chartTop + chartH + 70 + pad };
}

interface TitleProps {
  name: string;
  caption: string;
  width: number;
  theme: Theme;
}

/** The heading, which never changes during a drag: a memoised static part, so Dragology doesn't walk it on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, caption, width, theme }: TitleProps): Svgx {
  // The heading's serif runs wider than the measure, which is made for the figures' type.
  const title = fitTitle([`${name}: flexible budget`, name], (width - 48) / 1.12, 16, 12);
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={title.size} fontWeight={600} fill={theme.ink}>
        {title.text}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {caption}
      </text>
    </g>
  );
}

/** A variance as shown: its size and F or U, or blank when there is none to show. */
const shownVariance = (v: ShownVariance | undefined, decimals: 0 | 2) => (v ? `${formatMoney(v.amount, decimals)}${v.label ? ` ${v.label}` : ""}` : "");

/** The tables a flexible budget draws: one column per activity level, and the performance report. */
function tablesOf(budget: Flexible): Table[] {
  const money = (c: number | undefined) => (c === undefined ? "" : formatMoney(c, budget.decimals));
  const tables: Table[] = [];
  if (budget.levels.length) {
    tables.push({
      id: "levels",
      title: "Flexible budget at each level of activity",
      heads: budget.levels.map((c) => ({ wide: ["Activity", units(c.units)], narrow: ["Activity", units(c.units)] })),
      rows: budget.rows,
      cells: (row) => budget.levels.map((c) => money(c.figures[row])),
    });
  }
  const r = budget.report;
  if (r) {
    const column = (c: FlexibleColumn) => (row: string) => money(c.figures[row]);
    tables.push({
      id: "report",
      title: "Flexible budget performance report",
      heads: [
        { wide: ["Planning budget", units(r.planning.units)], narrow: ["Planning", "budget", units(r.planning.units)] },
        { wide: ["Activity", "variances"], narrow: ["Activity", "variances"] },
        { wide: ["Flexible budget", units(r.flexible.units)], narrow: ["Flexible", "budget", units(r.flexible.units)] },
        { wide: ["Revenue and", "spending variances"], narrow: ["Revenue and", "spending", "variances"] },
        { wide: ["Actual results", units(r.actual.units)], narrow: ["Actual", "results", units(r.actual.units)] },
      ],
      rows: r.rows,
      cells: (row) => [column(r.planning)(row), shownVariance(r.activity[row], budget.decimals), column(r.flexible)(row), shownVariance(r.spending[row], budget.decimals), column(r.actual)(row)],
    });
  }
  return tables;
}

/** Dragging the actual activity marker along the chart, in steps of `budget.unitStep`. */
function dragActual(d: DragSpecBuilder<FState>, state: FState, perUnit: number, step: number): DragSpec<FState> {
  const start = state.inputs.actual!.units;
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let originX: number | undefined;
    return (frame) => {
      const x = frame.pointer.x;
      originX ??= x;
      const raw = start + (x - originX) / perUnit;
      const value = Math.max(0, Math.min(state.span, start + Math.round((raw - start) / step) * step));
      const dropState = value === start ? state : { ...state, inputs: withActualUnits(state.inputs, value) };
      const preview = () => {
        let p = previews.get(value);
        if (!p) previews.set(value, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

function makeDraggable(
  maxWidth: number,
  name: string,
  settings: BudgetSettings,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRender: { current: (() => void) | undefined },
  targetSize: number | undefined,
): Draggable<FState> {
  // The touch area of each handle (WCAG 2.5.8, `touch.handleSize`).
  const hs = handleArea(targetSize);
  return ({ state, d, draggedId }) => {
    onRender.current?.();
    const { inputs, span } = state;
    const budget = flexibleBudget(inputs, settings, name);
    const g = geometry(maxWidth, budget);
    const width = g.width;
    const tables = tablesOf(budget);
    const colW = g.colW;
    const right = width - g.pad - 12;
    const colRight = (c: number, n: number) => right - (n - 1 - c) * colW;
    const caption = budget.report ? `Performance report at ${units(budget.report.actual.units)}` : "Contribution format";

    // The chart: operating income against activity, a straight line from the fixed costs' loss at zero.
    const plotLeft = g.pad + 4 + (g.narrow ? 50 : 66);
    const plotRight = width - g.pad - 20;
    const perUnit = (plotRight - plotLeft) / span;
    const xOf = (n: number) => plotLeft + Math.max(0, Math.min(span, n)) * perUnit;
    /** Pixels only: floating point never decides a figure that is shown. */
    const income = (n: number) => {
      const f = operatingIncomeAt(budget, n);
      return Number(f.num) / Number(f.den);
    };
    const atSpan = income(span);
    const atZero = income(0);
    const top = niceCeil(Math.max(atSpan, 0, 100) * 1.1);
    const bottom = atZero < 0 || atSpan < 0 ? niceCeil(-Math.min(atZero, atSpan) * 1.1) : 0;
    const yOf = (c: number) => g.chartTop + ((top - Math.max(-bottom, Math.min(top, c))) / (top + bottom)) * g.chartH;
    const actual = inputs.actual;
    const planned = inputs.planned;
    const money = (c: number) => formatMoney(c, budget.decimals);
    const markerOI = actual ? (budget.report?.flexible.figures.operatingIncome ?? 0) : 0;
    const z = (id: string) => (draggedId === id ? "/1" : 4);

    return (
      <g>
        <rect width={width} height={g.height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={g.height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="fb-title">
          <rect width={width} height={60} fill="none" />
          {frames ? <TitleBlock name={name} caption={caption} width={width} theme={theme} /> : titleBlock({ name, caption, width, theme })}
        </g>
        {findings.length > 0 && (
          <path id="dx-flexible" data-entrypad-layer="diagnostics" transform={translate(width / 2 - 80, 40)} d={squiggle(160)} fill="none" stroke={theme[findings[0]!.severity]} strokeWidth={1.25}>
            <title>{findings.map((f) => f.message).join(" ")}</title>
          </path>
        )}

        {tables.map((t, ti) => {
          const top0 = g.tableTops[ti]!;
          return (
            <g id={`fb-${t.id}-head`} transform={translate(0, top0)}>
              <text transform={translate(g.pad + 8, 0)} fontSize={12} fontWeight={600} fill={theme.ink}>
                {t.title}
              </text>
              {t.heads.map((h, c) => (
                <g transform={translate(colRight(c, t.heads.length), 0)}>
                  {/* Always three lines, the unused ones empty, so each heading has the same children whatever the width. */}
                  {[0, 1, 2].map((i) => (
                    <text transform={translate(0, 18 + i * 12.5)} textAnchor="end" fontSize={g.narrow ? 9.5 : 10.5} fontWeight={600} fill={theme.muted}>
                      {(g.short ? h.narrow : h.wide)[i] ?? ""}
                    </text>
                  ))}
                </g>
              ))}
              <line x1={g.pad + 4} x2={width - g.pad - 4} y1={g.headH - 8} y2={g.headH - 8} stroke={theme.ink} strokeWidth={0.75} />
            </g>
          );
        })}
        {tables.flatMap((t, ti) =>
          t.rows.map((row, i) => {
            const y = g.tableTops[ti]! + g.headH + i * g.rowH;
            const cells = t.cells(row.id);
            const valueY = g.narrow ? 25 : 13;
            return (
              <g id={`fb-${t.id}-${row.id.replace(/\./g, "-")}`} transform={translate(0, y)}>
                <line x1={colRight(0, cells.length) - colW + 12} x2={colRight(cells.length - 1, cells.length)} y1={valueY - (g.narrow ? 10 : 12)} y2={valueY - (g.narrow ? 10 : 12)} stroke={theme.border} strokeWidth={0.75} strokeOpacity={row.total ? 1 : 0} />
                <text transform={translate(g.pad + (row.total ? 8 : 18), g.narrow ? 11 : 13)} fontSize={g.narrow ? 11.5 : 12} fontWeight={row.total ? 600 : 400} fill={g.narrow ? theme.muted : theme.ink}>
                  {row.label}
                </text>
                {cells.map((v, c) => (
                  <text transform={translate(colRight(c, cells.length), valueY)} textAnchor="end" fontSize={g.narrow ? 11 : 12} fontWeight={row.total ? 600 : 400} fill={theme.ink} style={FIGURES}>
                    {v}
                  </text>
                ))}
              </g>
            );
          }),
        )}

        <g id="fb-chart-head" transform={translate(g.pad + 8, g.chartTop - 14)}>
          <text fontSize={12} fontWeight={600} fill={theme.ink}>
            Operating income at each level of activity
          </text>
          <text transform={translate(width - 2 * g.pad - 28, 0)} textAnchor="end" fontSize={11} fill={theme.muted}>
            {g.narrow ? "" : `${budget.levels.length ? "\u25CB levels  " : ""}${budget.report ? "\u25A1 planned  \u25CF actual" : ""}`}
          </text>
        </g>
        <g id="fb-chart-grid">
          {[top, 0, -bottom].map((v, i) => (
            <g id={`fb-y-${i}`} transform={translate(0, yOf(v))}>
              <line x1={plotLeft} x2={plotRight} y1={0} y2={0} stroke={v === 0 ? theme.ink : theme.border} strokeWidth={v === 0 ? 1 : 0.75} strokeOpacity={i === 2 && bottom === 0 ? 0 : 1} />
              <text transform={translate(plotLeft - 6, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={FIGURES}>
                {i === 2 && bottom === 0 ? "" : formatMoney(v, 0)}
              </text>
            </g>
          ))}
          {[0, span / 2, span].map((n, i) => (
            <text id={`fb-x-${i}`} transform={translate(xOf(n), g.chartTop + g.chartH + 16)} textAnchor="middle" fontSize={11} fill={theme.muted} style={FIGURES}>
              {n.toLocaleString("en-US")}
            </text>
          ))}
        </g>
        <path id="fb-line" dragologyZIndex={2} d={`M${xOf(0).toFixed(1)} ${yOf(income(0)).toFixed(1)}L${xOf(span).toFixed(1)} ${yOf(income(span)).toFixed(1)}`} stroke={theme.accent} strokeWidth={2} fill="none" />
        {budget.levels.map((c, i) => (
          <g id={`fb-level-${i}`} dragologyZIndex={3} transform={translate(xOf(c.units), yOf(c.figures.operatingIncome ?? 0))}>
            <title>{`At ${units(c.units)}, operating income is ${money(c.figures.operatingIncome ?? 0)}`}</title>
            <circle r={4} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          </g>
        ))}
        {planned !== undefined && budget.report && (
          <g id="fb-planned" dragologyZIndex={3} transform={translate(xOf(planned), yOf(budget.report.planning.figures.operatingIncome ?? 0))}>
            <title>{`Planned: ${units(planned)}, operating income ${money(budget.report.planning.figures.operatingIncome ?? 0)}`}</title>
            <rect transform={translate(-4.5, -4.5)} width={9} height={9} fill={theme.surface} stroke={theme.ink} strokeWidth={1.5} />
          </g>
        )}
        {actual && budget.report && (
          <g
            id="fb-actual"
            transform={translate(xOf(actual.units), 0)}
            dragologyZIndex={z("fb-actual")}
            {...(editable && {
              ...DRAG_HANDLE,
              ...KEEP_CLICKS,
              ...STEPS,
              "data-entrypad-handle": "actual",
              tabIndex: 0,
              role: "slider",
              "aria-label": "Actual activity",
              "aria-valuenow": actual.units,
              "aria-valuemin": 0,
              "aria-valuemax": span,
              ...mirroredAria("valuetext", units(actual.units)),
              dragologyOnDrag: () => dragActual(d, state, perUnit, settings.unitStep),
            })}
          >
            <title>{`Actual activity, ${units(actual.units)}: the flexible budget's operating income is ${money(markerOI)}${editable ? ". Drag it, press the left or right arrow keys, or click it for minus and plus buttons, to change the actual activity." : ""}`}</title>
            <rect transform={translate(-hs / 2, g.chartTop)} width={hs} height={g.chartH} fill="transparent" />
            <line x1={0} x2={0} y1={g.chartTop} y2={g.chartTop + g.chartH} stroke={theme.ink} strokeWidth={1} strokeDasharray="3 3" />
            <circle transform={translate(0, yOf(markerOI))} r={4.5} fill={theme.accent} />
            {/* The pill is 20 high; its touch area is at least 24 (WCAG 2.5.8). */}
            {hitArea(-44, g.chartTop + g.chartH + 36 - hs / 2, 88, hs)}
            <rect transform={translate(-44, g.chartTop + g.chartH + 26)} width={88} height={20} rx={10} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
            <text transform={translate(0, g.chartTop + g.chartH + 40)} textAnchor="middle" fontSize={11} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {`Actual ${actual.units.toLocaleString("en-US")}`}
            </text>
          </g>
        )}
      </g>
    );
  };
}

const DEFAULTS = defaultSettings();

/**
 * A flexible budget in contribution format: a column for each level of
 * activity, and with planned and actual lines the performance report,
 * with activity variances and revenue and spending variances labelled F or
 * U. Below, operating income against activity, with the levels, the plan
 * and the actual activity marked. Drag the actual marker left or right
 * (or focus it and use the arrow keys) to see the flexible budget and the
 * variances follow; `onChange` gets the new inputs for
 * `flexibleBudgetChanges` to write back.
 */
export function FlexibleBudget(props: FlexibleBudgetProps) {
  const { model, onChange, showDiagnostics = false, maxWidth = 1200, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const s = useMemo(() => budgetSettings(settings), [settings]);
  const inputs = model.data;
  const name = model.name ?? "Flexible budget";
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onChange !== undefined && !props.staticRender && inputs.actual !== undefined && inputs.planned !== undefined;
  const wrapper = useRef<HTMLDivElement>(null);
  const keepFocus = useFocusKeeper(wrapper);

  const findings = useMemo(() => {
    if (!showDiagnostics || !props.diagnostics) return [];
    return props.diagnostics.filter((f) => f.target.source && f.target.source.from >= model.source.from && f.target.source.to <= model.source.to);
  }, [showDiagnostics, props.diagnostics, model]);
  const budget = useMemo(() => flexibleBudget(inputs, s, name), [inputs, s, name]);
  const span = useMemo(() => niceCeil(Math.max(...inputs.levels, inputs.planned ?? 0, inputs.actual?.units ?? 0, 10) * 1.25), [inputs]);
  const g = geometry(maxWidth, budget);

  const handlers = {
    ...(editable && {
      onKeyDown: (e: KeyboardEvent) => {
        if (closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle") !== "actual" || !inputs.actual) return;
        const up = e.key === "ArrowUp" || e.key === "ArrowRight";
        const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
        if (!up && !down && e.key !== "Home" && e.key !== "End") return;
        e.preventDefault();
        e.stopPropagation();
        const was = inputs.actual.units;
        const value = e.key === "Home" ? 0 : e.key === "End" ? span : Math.max(0, was + (up ? 1 : -1) * (e.shiftKey ? 10 : 1) * s.unitStep);
        if (value === was) return;
        keepFocus('[data-entrypad-handle="actual"]');
        onChange?.(withActualUnits(inputs, value));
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
  const dropped = useLatest((next: FState) => {
    if (next.inputs !== inputs) onChange?.(next.inputs);
  });
  const dragStatus = useLatest((st: { type: "idle" | "dragging" }) => report(st.type));
  const state = useMemo<FState>(() => ({ inputs, span }), [inputs, span]);
  const label = `Flexible budget, ${name}`;

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  const redraw = useRedrawKey([model], animateChanges);
  if (props.staticRender) return staticSvg(draggable, state, g.width, g.height, theme, label);

  const tables = tablesOf(budget);
  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} fingerDrags={props.fingerDrags} stepSize={props.targetSize} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%", position: "relative" }}>
          <DraggableRenderer<FState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={g.height}
            onDropState={dropped}
            onDragStatus={dragStatus}
          />
          <div style={SR_ONLY}>
            {tables.map((t) => (
              <table key={t.id}>
                <caption>{t.title}</caption>
                <thead>
                  <tr>
                    <th scope="col">Line</th>
                    {t.heads.map((h) => (
                      <th key={h.wide.join(" ")} scope="col">
                        {h.wide.join(" ")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((row) => (
                    <tr key={row.id}>
                      <th scope="row">{row.label}</th>
                      {t.cells(row.id).map((v, i) => (
                        <td key={i}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        </div>
      )}
    </VisualShell>
  );
}
