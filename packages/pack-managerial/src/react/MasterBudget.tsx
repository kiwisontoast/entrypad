import { defaultSettings, diagnoseModels } from "@entrypad/core";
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
import { memo, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { withMinimumCash, withPeriodSales } from "../budget/edit.js";
import { widest } from "./fit.js";
import { masterBudget, shownLine } from "../budget/master.js";
import type { BudgetLine, BudgetSchedule, MasterBudget as Budget } from "../budget/master.js";
import { expand, periodCount } from "../budget/read.js";
import type { BudgetInputs } from "../budget/read.js";
import { budgetSettings } from "../budget/settings.js";
import type { BudgetSettings } from "../budget/settings.js";
import type { StatementLine } from "../budget/statements.js";
import { formatMoney, formatUnitAmount } from "../quantity.js";
import { niceCeil } from "./scale.js";

export interface MasterBudgetProps extends InteractionProps, StaticProps {
  /** The `budget` block to draw, as the parser reads it. */
  model: Model<BudgetInputs>;
  /**
   * Called with the budget's new inputs when a drag or key press changes a
   * period's sales or the minimum cash balance. Without it the visual is
   * read-only. Pass them to `budgetChanges` to write them back into the text.
   */
  onChange?: (inputs: BudgetInputs) => void;
  /** The file's settings: `budget.decimals`, `budget.costing`, `budget.interest` and the handle steps. Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Draw the budget's findings as a squiggle under its title. */
  showDiagnostics?: boolean;
  /** The findings to draw. Defaults to the budget's own checks. */
  diagnostics?: readonly Diagnostic[];
  /** The schedules shown with every line at first, by id (`production`, `cash` and so on). The others show their key lines until opened. Defaults to the cash budget. */
  expanded?: readonly string[];
  /**
   * What to draw: everything (`"all"`, the default), or only the title, the
   * four figures at the top and the two charts (`"charts"`), for a small
   * space such as a gallery card. With `"charts"` the schedules and
   * statements are left out, and screen readers get the sales and cash
   * budgets behind the charts.
   */
  parts?: MasterBudgetParts;
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

export type MasterBudgetParts = "all" | "charts";

/** The scales of both charts, fixed for the length of a drag so a handle stays under the pointer. */
interface Axis {
  /** Units at the top of the sales chart. */
  salesTop: number;
  /** Integer cents at the top and bottom of the cash chart. */
  cashTop: number;
  cashBottom: number;
}

interface MBState {
  inputs: BudgetInputs;
  axis: Axis;
  expanded: readonly string[];
  /** The period shown beside the year when the layout is too narrow for every period. */
  period: number;
}

const MAX_W = 980;
/** The lines a closed schedule still shows. */
const KEY_LINES: Record<string, (id: string) => boolean> = {
  sales: (id) => id === "sales.units" || id === "sales.revenue",
  production: (id) => id === "production.units",
  material: (id) => /\.(purchases|cost)$/.test(id),
  purchases: (id) => id === "purchases.total",
  labor: (id) => id === "labor.cost",
  overhead: (id) => id === "overhead.total",
  selling: (id) => id === "selling.total",
  collections: (id) => id === "collections.total",
  payments: (id) => id === "payments.total",
  cash: (id) => id === "cash.ending",
};
const keyLine = (schedule: string, id: string) => (KEY_LINES[schedule.replace(/\.\d+$/, "")] ?? (() => true))(id);

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  /** Periods in the year. */
  m: number;
  statsTop: number;
  statsH: number;
  /** The two charts: side by side, or one above the other when narrow. */
  sales: { x: number; y: number; w: number; h: number };
  cash: { x: number; y: number; w: number; h: number };
  pickerTop: number;
  tablesTop: number;
  labelX: number;
  /** Right edge of each figure column: every period then the year, or (narrow) the chosen period then the year in the first two. */
  colRight: (c: number) => number;
  rowH: number;
  headH: number;
  font: number;
}

function geometry(maxWidth: number, m: number): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < (m > 4 ? 880 : 560);
  const pad = narrow ? 16 : 24;
  const statsTop = 72;
  const statsH = narrow ? 104 : 52;
  const chartTop = statsTop + statsH + 36;
  const inner = width - 2 * pad - 8;
  const chartH = narrow ? 120 : 150;
  const chartGap = 36;
  const sales = narrow ? { x: pad + 4, y: chartTop, w: inner, h: chartH } : { x: pad + 4, y: chartTop, w: (inner - chartGap) / 2, h: chartH };
  const cash = narrow
    ? { x: pad + 4, y: chartTop + chartH + 78, w: inner, h: chartH }
    : { x: pad + 4 + (inner - chartGap) / 2 + chartGap, y: chartTop, w: (inner - chartGap) / 2, h: chartH };
  const chartsEnd = cash.y + cash.h + 56;
  const pickerTop = chartsEnd;
  const tablesTop = narrow ? pickerTop + 44 : chartsEnd;
  const cols = narrow ? 2 : m + 1;
  const right = width - pad - 12;
  const colW = narrow ? Math.min(96, (inner - 16) / 3) : Math.max(42, Math.min(92, (inner - (m > 4 ? 230 : 290)) / cols));
  return {
    width,
    pad,
    narrow,
    m,
    statsTop,
    statsH,
    sales,
    cash,
    pickerTop,
    tablesTop,
    labelX: pad + 12,
    colRight: (c: number) => right - (cols - 1 - c) * colW,
    rowH: narrow ? 33 : 19,
    headH: narrow ? 30 : 26,
    font: m > 4 && !narrow ? 11 : 12,
  };
}

/**
 * A figure as a screen reader should say it: a negative one, drawn in
 * parentheses, as "negative 8,240", since screen readers skip the
 * parentheses or read them as punctuation. Anything else as it is drawn.
 */
const spokenFigure = (shown: string) => (shown.startsWith("(") && shown.endsWith(")") ? `negative ${shown.slice(1, -1)}` : shown);

/** What each schedule shows: its lines, all of them or its key lines. */
function shownLines(schedule: BudgetSchedule, expanded: readonly string[]): BudgetLine[] {
  return expanded.includes(schedule.id) ? schedule.lines : schedule.lines.filter((l) => keyLine(schedule.id, l.id));
}

/** The line a schedule's column headings go on under its title: the first, beside it, unless the title would run into them. */
const HEAD_LINE = 14;
function headingLine(budget: Budget, schedule: BudgetSchedule, g: Geometry): 0 | 1 {
  const title = widest([`▸ ${schedule.title}`], 12, true);
  const headings = widest([...budget.periods, "Year"], 11, true);
  return g.labelX + title + 10 > g.colRight(0) - headings ? 1 : 0;
}

/** Where everything below the charts goes, and how tall the whole drawing is. */
function layout(budget: Budget, expanded: readonly string[], g: Geometry) {
  let y = g.tablesTop;
  const sections = budget.schedules.map((s) => {
    const top = y;
    const lines = shownLines(s, expanded);
    const below = headingLine(budget, s, g);
    const headH = g.headH + below * HEAD_LINE;
    y += headH + lines.length * g.rowH + 10;
    return { schedule: s, top, lines, headH, below };
  });
  const statementsTop = y + 18;
  const st = budget.statements;
  const incomeRows = st.income.length;
  const balanceRows = st.balanceSheet.assets.length + st.balanceSheet.liabilities.length + st.balanceSheet.equity.length + 3;
  const lineH = 19;
  const unitTop = statementsTop;
  const statsBlock = statementsTop + 96;
  const height = g.narrow ? statsBlock + (incomeRows + 2) * lineH + 24 + (balanceRows + 2) * lineH + g.pad + 16 : statsBlock + Math.max(incomeRows, balanceRows) * lineH + 40 + g.pad + 16;
  return { sections, unitTop, statsBlock, lineH, height };
}

/** How tall the drawing is: down to the statements, or (`"charts"`) just past the charts. */
function drawingHeight(budget: Budget, expanded: readonly string[], g: Geometry, parts: MasterBudgetParts): number {
  return parts === "charts" ? g.pickerTop + 16 : layout(budget, expanded, g).height;
}

/** Scales with room to drag: the sales chart well past the largest period, the cash chart past every ending balance and the minimum. */
function axisFor(inputs: BudgetInputs, budget: Budget): Axis {
  const m = periodCount(inputs.grain);
  const sales = expand(inputs.sales, m, 0);
  const cash = budget.endingCash;
  const minimum = budget.minimumCash ?? 0;
  return {
    salesTop: niceCeil(Math.max(...sales, 10) * 1.5),
    cashTop: niceCeil(Math.max(...cash, minimum, 100_00) * 1.4),
    cashBottom: Math.min(...cash) < 0 ? niceCeil(-Math.min(...cash) * 1.3) : 0,
  };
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
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {`${name}: master budget`}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {caption}
      </text>
    </g>
  );
}

/** Dragging a value up or down a chart's fixed scale, in whole steps, between `min` and `max`. */
function dragVertical(
  d: DragSpecBuilder<MBState>,
  state: MBState,
  start: number,
  perUnit: number,
  step: number,
  min: number,
  max: number,
  stateFor: (value: number) => MBState,
): DragSpec<MBState> {
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let originY: number | undefined;
    return (frame) => {
      const y = frame.pointer.y;
      originY ??= y;
      const raw = start + (originY - y) / perUnit;
      const value = Math.max(min, Math.min(max, start + Math.round((raw - start) / step) * step));
      const dropState = value === start ? state : stateFor(value);
      const preview = () => {
        let p = previews.get(value);
        if (!p) previews.set(value, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

const FIGURES = { fontVariantNumeric: "tabular-nums" } as const;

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
  parts: MasterBudgetParts,
): Draggable<MBState> {
  // The touch area of each handle (WCAG 2.5.8, `touch.handleSize`).
  const hs = handleArea(targetSize);
  // The same inputs give the same budget object, so the tables (a memoised part) only redraw when a figure changes.
  const budgets = new WeakMap<BudgetInputs, Budget>();
  return ({ state, d, draggedId }) => {
    onRender.current?.();
    const { inputs, axis, expanded, period } = state;
    const m = periodCount(inputs.grain);
    const g = geometry(maxWidth, m);
    let budget = budgets.get(inputs);
    if (!budget) budgets.set(inputs, (budget = masterBudget(inputs, settings, name)));
    const height = drawingHeight(budget, expanded, g, parts);
    const tables: TablesProps = { budget, expanded, period, maxWidth, theme, costing: settings.costing, interest: settings.interest, year: inputs.year };
    const width = g.width;
    const decimals = budget.decimals;
    const money = (c: number) => formatMoney(c, decimals);
    const periods = budget.periods;
    const sales = expand(inputs.sales, m, 0);
    const z = (id: string) => (draggedId === id ? "/1" : 4);
    const hint = (keys: string, what: string) => (editable ? `. Drag it, press the ${keys} arrow keys, or click it for minus and plus buttons, to change ${what}.` : "");
    const slider = (handle: string, label: string, value: number, min: number, max: number, valueText: string) => ({
      ...(editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...STEPS,
        "data-entrypad-handle": handle,
        tabIndex: 0,
        role: "slider",
        // Dragology mustn't see an attribute change between two strings, and a period's name changes when the
        // budget shown changes between months and quarters, so the name and the value text are mirrored from data attributes.
        ...mirroredAria("label", label),
        "aria-valuenow": value,
        "aria-valuemin": min,
        "aria-valuemax": max,
        ...mirroredAria("valuetext", valueText),
      }),
    });
    const income = budget.statements.figures;
    const unitCost = settings.costing === "variable" ? budget.variableUnitCost : budget.unitCost;
    const stats: [string, string, string][] = [
      ["sales", "Sales", money(income.sales!)],
      ["net-income", "Net income", money(income.netIncome!)],
      ["ending-cash", "Ending cash", money(budget.endingCash[m - 1]!)],
      ["unit-cost", settings.costing === "variable" ? "Variable unit cost" : "Unit product cost", formatUnitAmount({ num: BigInt(unitCost.shown.total), den: 1n })],
    ];
    const statCols = g.narrow ? 2 : 4;
    const statW = (width - 2 * g.pad - 8 - (statCols - 1) * 8) / statCols;

    // The sales chart.
    const sc = g.sales;
    const plotLeft = (box: typeof sc) => box.x + 46;
    const slotOf = (box: typeof sc) => (box.w - 46) / m;
    const salesSlot = slotOf(sc);
    const salesPerUnit = sc.h / axis.salesTop;
    const ySales = (u: number) => sc.y + sc.h - Math.max(0, Math.min(axis.salesTop, u)) * salesPerUnit;
    const salesBarW = Math.max(6, Math.min(44, salesSlot * 0.6));
    const labelEvery = Math.ceil(26 / salesSlot);

    // The cash chart.
    const cc = g.cash;
    const cashSlot = slotOf(cc);
    const cashRange = axis.cashTop + axis.cashBottom;
    const cashPerCent = cc.h / cashRange;
    const zeroY = cc.y + axis.cashTop * cashPerCent;
    const yCash = (c: number) => zeroY - Math.max(-axis.cashBottom, Math.min(axis.cashTop, c)) * cashPerCent;
    const cashBarW = Math.max(6, Math.min(44, cashSlot * 0.6));
    const cashLines = new Map(budget.schedules.find((s) => s.id === "cash")!.lines.map((l) => [l.id, l] as const));
    const flow = (id: string) => {
      const line = cashLines.get(id);
      return line?.kind === "money" ? line.values : periods.map(() => 0);
    };
    const borrowing = flow("cash.borrowing");
    const repayment = flow("cash.repayment");
    const wideCash = cashSlot >= 52;
    const minimum = budget.minimumCash;

    return (
      <g>
        <rect width={width} height={height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="mb-title">
          <rect width={width} height={60} fill="none" />
          {frames ? (
            <TitleBlock name={name} caption={`${inputs.year} by ${inputs.grain}`} width={width} theme={theme} />
          ) : (
            titleBlock({ name, caption: `${inputs.year} by ${inputs.grain}`, width, theme })
          )}
        </g>
        {findings.length > 0 && (
          <path id="dx-budget" data-entrypad-layer="diagnostics" transform={translate(width / 2 - 80, 40)} d={squiggle(160)} fill="none" stroke={theme[findings[0]!.severity]} strokeWidth={1.25}>
            <title>{findings.map((f) => f.message).join(" ")}</title>
          </path>
        )}

        {stats.map(([key, label, value], i) => (
          <g id={`mb-stat-${key}`} transform={translate(g.pad + 4 + (i % statCols) * (statW + 8), g.statsTop + Math.floor(i / statCols) * 52)}>
            <title>{`${label}: ${value}`}</title>
            <rect width={statW} height={44} rx={6} fill={theme.canvas} stroke={theme.border} />
            <text transform={translate(10, 17)} fontSize={11} fontWeight={600} fill={theme.muted}>
              {label}
            </text>
            <text id={`mb-value-${key}`} transform={translate(10, 36)} fontSize={15} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {value}
            </text>
          </g>
        ))}

        <g id="mb-sales-head" transform={translate(sc.x, sc.y - 14)}>
          <text fontSize={12} fontWeight={600} fill={theme.ink}>
            Units sold
          </text>
        </g>
        <g id="mb-sales-grid">
          {[axis.salesTop, 0].map((v, i) => (
            <g id={`mb-sales-y-${i}`} transform={translate(0, ySales(v))}>
              <line x1={plotLeft(sc)} x2={sc.x + sc.w} y1={0} y2={0} stroke={v === 0 ? theme.ink : theme.border} strokeWidth={v === 0 ? 1 : 0.75} />
              <text transform={translate(plotLeft(sc) - 6, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={FIGURES}>
                {v.toLocaleString("en-US")}
              </text>
            </g>
          ))}
        </g>
        {periods.map((label, k) => {
          const id = `mb-sales-${k}`;
          const top = ySales(sales[k]!);
          const h = Math.max(1, sc.y + sc.h - top);
          const units = sales[k]!.toLocaleString("en-US");
          return (
            <g
              id={id}
              transform={translate(plotLeft(sc) + (k + 0.5) * salesSlot, 0)}
              dragologyZIndex={z(id)}
              data-entrypad-cell={`sales.units@${k}`}
              {...slider(`sales-${k}`, `Units sold, ${label}`, sales[k]!, 0, axis.salesTop, `${units} units`)}
              {...(editable && {
                dragologyOnDrag: () => dragVertical(d, state, sales[k]!, salesPerUnit, settings.unitStep, 0, axis.salesTop, (v) => ({ ...state, inputs: withPeriodSales(state.inputs, k, v) })),
              })}
            >
              <title>{`${label}: ${units} units sold${hint("up or down", "the units sold")}`}</title>
              <rect transform={translate(-salesBarW / 2 - 4, sc.y - 4)} width={salesBarW + 8} height={sc.h + 8} fill="transparent" />
              <rect transform={translate(-salesBarW / 2, top)} width={salesBarW} height={h} fill={theme.accentSoft} stroke={theme.accent} strokeWidth={1.25} />
              <text transform={translate(0, top - 5)} textAnchor="middle" fontSize={11} fontWeight={600} fill={theme.ink} style={FIGURES}>
                {salesSlot >= 34 ? units : ""}
              </text>
              <text transform={translate(0, sc.y + sc.h + 16)} textAnchor="middle" fontSize={11} fill={theme.muted}>
                {k % labelEvery ? "" : label}
              </text>
            </g>
          );
        })}

        <g id="mb-cash-head" transform={translate(cc.x, cc.y - 14)}>
          <text fontSize={12} fontWeight={600} fill={theme.ink}>
            Ending cash
          </text>
          <text transform={translate(cc.w, 0)} textAnchor="end" fontSize={11} fill={theme.muted}>
            {budget.schedules.some((s) => s.lines.some((l) => l.id === "cash.borrowing")) ? "+ borrowed, ( ) repaid" : ""}
          </text>
        </g>
        <g id="mb-cash-grid">
          {[axis.cashTop, 0, -axis.cashBottom].map((v, i) => (
            <g id={`mb-cash-y-${i}`} transform={translate(0, yCash(v))}>
              <line x1={plotLeft(cc)} x2={cc.x + cc.w} y1={0} y2={0} stroke={v === 0 ? theme.ink : theme.border} strokeWidth={v === 0 ? 1 : 0.75} strokeOpacity={i === 2 && axis.cashBottom === 0 ? 0 : 1} />
              <text transform={translate(plotLeft(cc) - 6, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={FIGURES}>
                {i === 2 && axis.cashBottom === 0 ? "" : formatMoney(v, 0)}
              </text>
            </g>
          ))}
        </g>
        {periods.map((label, k) => {
          const id = `mb-cash-${k}`;
          const c = budget.endingCash[k]!;
          const top = Math.min(zeroY, yCash(c));
          const h = Math.max(1, Math.abs(yCash(c) - zeroY));
          const notes = [borrowing[k] ? `borrowed ${money(borrowing[k]!)}` : "", repayment[k] ? `repaid ${money(repayment[k]!)}` : ""].filter(Boolean).join(", ");
          const mark = borrowing[k] ? (wideCash ? `+${money(borrowing[k]!)}` : "+") : repayment[k] ? (wideCash ? `(${money(repayment[k]!)})` : "( )") : "";
          return (
            <g id={id} transform={translate(plotLeft(cc) + (k + 0.5) * cashSlot, 0)} data-entrypad-cell={`cash.ending@${k}`}>
              <title>{`${label}: ending cash ${money(c)}${notes ? `; ${notes}` : ""}`}</title>
              <rect transform={translate(-cashBarW / 2, top)} width={cashBarW} height={h} fill={theme.accent} fillOpacity={0.85} />
              {/* Below the minimum: the same bar in the warning colour on top, shown by opacity, since Dragology can't blend one colour string into another. */}
              <rect transform={translate(-cashBarW / 2, top)} width={cashBarW} height={h} fill={theme.warning} fillOpacity={minimum !== undefined && c < minimum ? 0.9 : 0} />
              <text transform={translate(0, cc.y + cc.h + 16)} textAnchor="middle" fontSize={11} fill={theme.muted}>
                {k % labelEvery ? "" : label}
              </text>
              <text transform={translate(0, cc.y + cc.h + 31)} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={theme.ink} style={FIGURES}>
                {mark}
              </text>
            </g>
          );
        })}
        {minimum !== undefined && (
          <g
            id="mb-minimum"
            transform={translate(0, yCash(minimum))}
            dragologyZIndex={z("mb-minimum")}
            {...slider("minimum", "Minimum cash", minimum / 100, 0, axis.cashTop / 100, money(minimum))}
            {...(editable && {
              dragologyOnDrag: () =>
                dragVertical(d, state, minimum, cashPerCent, settings.cashStep, 0, axis.cashTop, (v) => ({ ...state, inputs: withMinimumCash(state.inputs, v) })),
            })}
          >
            <title>{`Minimum cash, ${money(minimum)}${hint("up or down", "the minimum cash balance")}`}</title>
            <rect transform={translate(plotLeft(cc), -6)} width={cc.x + cc.w - plotLeft(cc)} height={12} fill="transparent" />
            <line x1={plotLeft(cc)} x2={cc.x + cc.w} y1={0} y2={0} stroke={theme.ink} strokeWidth={1.25} strokeDasharray="5 4" />
            {/* The pill is 20 high; its touch area is at least 24 (WCAG 2.5.8). */}
            {hitArea(cc.x + cc.w - 92, -hs / 2, 92, hs)}
            <rect transform={translate(cc.x + cc.w - 92, -10)} width={92} height={20} rx={10} fill={theme.surface} stroke={theme.ink} strokeWidth={1.25} />
            <text transform={translate(cc.x + cc.w - 46, 4)} textAnchor="middle" fontSize={11} fontWeight={600} fill={theme.ink} style={FIGURES}>
              {`Min ${formatMoney(minimum, 0)}`}
            </text>
          </g>
        )}

        {/* The period buttons and everything below them belong to the tables, which `"charts"` leaves out. */}
        {g.narrow && parts === "all" && (
          <g id="mb-picker" transform={translate(g.pad + 4, g.pickerTop)}>
            <text transform={translate(0, 12)} fontSize={11} fontWeight={600} fill={theme.muted}>
              {`Showing ${periods[period]} beside the year`}
            </text>
          </g>
        )}
        {g.narrow &&
          parts === "all" &&
          periods.map((label, k) => {
            const per = (width - 2 * g.pad - 8) / m;
            return (
              <g
                id={`mb-period-${k}`}
                transform={translate(g.pad + 4 + k * per, g.pickerTop + 18)}
                data-entrypad-period={String(k)}
                tabIndex={0}
                role="button"
                {...(k === period && { "aria-pressed": "true" })}
              >
                <title>{`Show ${label} beside the year`}</title>
                <rect width={per - 2} height={20} rx={4} fill={theme.canvas} stroke={theme.border} />
                <rect width={per - 2} height={20} rx={4} fill={theme.accentSoft} stroke={theme.accent} opacity={k === period ? 1 : 0} />
                <text transform={translate((per - 2) / 2, 14)} textAnchor="middle" fontSize={m > 4 ? 9.5 : 11} fontWeight={k === period ? 600 : 400} fill={theme.ink}>
                  {m > 4 ? label.slice(0, 1) : label}
                </text>
              </g>
            );
          })}

        {parts === "all" && (
          <g id="mb-tables">
            {/* An invisible rect over the whole area: Dragology doesn't walk the memoised tables, so this keeps the group its full size for drop targets. */}
            <rect transform={translate(0, g.tablesTop)} width={width} height={height - g.tablesTop} fill="none" />
            {frames ? <Tables {...tables} /> : tablesDrawing(tables)}
          </g>
        )}
      </g>
    );
  };
}

interface TablesProps {
  budget: Budget;
  expanded: readonly string[];
  period: number;
  maxWidth: number;
  theme: Theme;
  costing: BudgetSettings["costing"];
  interest: BudgetSettings["interest"];
  year: number;
}

/**
 * The schedules, the unit cost and the statements: about a thousand
 * figures for a monthly budget with every schedule open. Drawn as a
 * memoised static part, Dragology neither walks nor blends
 * them, so a drag redraws only the figures that change.
 */
const Tables = memo(function Tables(props: TablesProps) {
  return <g ref={outOfTabOrder}>{tablesDrawing(props)}</g>;
});

function tablesDrawing({ budget, expanded, period, maxWidth, theme, costing, interest, year }: TablesProps): Svgx {
  const m = budget.periods.length;
  const g = geometry(maxWidth, m);
  const L = layout(budget, expanded, g);
  const width = g.width;
  const decimals = budget.decimals;
  const money = (c: number) => formatMoney(c, decimals);
  const periods = budget.periods;
  const unitCost = costing === "variable" ? budget.variableUnitCost : budget.unitCost;
  /** Which period a figure column shows, or -1 for the year: every period then the year, or (narrow) the chosen period then the year. */
  const columnOf = (c: number) => (g.narrow ? (c === 0 ? period : c === 1 ? -1 : -2) : c === m ? -1 : c);
  const cols = m + 1;
  const st = budget.statements;
  const lineH = L.lineH;
  const colW = g.narrow ? (width - 2 * g.pad - 8) : (width - 2 * g.pad - 8 - 32) / 2;
  const incomeX = g.pad + 4;
  const balanceX = g.narrow ? incomeX : incomeX + colW + 32;
  const balanceTop = g.narrow ? L.statsBlock + (st.income.length + 2) * lineH + 24 : L.statsBlock;
  // Interest payable only arises when interest is paid with each repayment; equity is one line, so it needs no heading of its own.
  const owes = (l: StatementLine) => l.id !== "interestPayable" || l.cents !== 0 || interest === "with-repayment";
  const balanceRows: (StatementLine | string)[] = ["Assets", ...st.balanceSheet.assets, "Liabilities", ...st.balanceSheet.liabilities.filter(owes), ...st.balanceSheet.equity];
  const statementRow = (line: StatementLine, x: number, y: number, w: number) => (
    <g key={line.id} id={`mb-st-${line.id.replace(/\./g, "-")}`} transform={translate(x, y)}>
      <line x1={w - 110} x2={w} y1={-13} y2={-13} stroke={theme.ink} strokeWidth={0.75} strokeOpacity={line.total ? 1 : 0} />
      <text transform={translate(line.total ? 4 : line.id.startsWith("cogs.") ? 24 : 14, 0)} fontSize={12} fontWeight={line.total ? 600 : 400} fill={theme.ink}>
        {line.label}
      </text>
      <text transform={translate(w, 0)} textAnchor="end" fontSize={12} fontWeight={line.total ? 600 : 400} fill={theme.ink} style={FIGURES} data-entrypad-cell={`statement.${line.id}`}>
        {money(line.cents)}
      </text>
    </g>
  );

  return (
    <g>
      {L.sections.map(({ schedule, top, lines, headH, below }) => {
        const open = expanded.includes(schedule.id);
        const hidden = schedule.lines.length - lines.length;
        return (
          <g
            key={schedule.id}
            id={`mb-head-${schedule.id.replace(/\./g, "-")}`}
            transform={translate(0, top)}
            data-entrypad-toggle={schedule.id}
            tabIndex={0}
            role="button"
            {...mirroredAria("expanded", open ? "true" : "false")}
          >
            <title>{`${schedule.title}: ${open ? "show the key lines only" : `show all ${schedule.lines.length} lines (${hidden} hidden)`}`}</title>
            <rect transform={translate(g.pad + 4, 0)} width={width - 2 * g.pad - 8} height={headH - 4} rx={4} fill={theme.canvas} />
            <text transform={translate(g.labelX, g.headH / 2 + 2)} fontSize={12} fontWeight={600} fill={theme.ink}>
              {`${open ? "▾" : "▸"} ${schedule.title}`}
            </text>
            {Array.from({ length: cols }, (_, c) => {
              const p = columnOf(c);
              return (
                <text key={c} transform={translate(g.colRight(c), g.headH / 2 + 2 + below * HEAD_LINE)} textAnchor="end" fontSize={11} fontWeight={600} fill={theme.muted}>
                  {g.narrow && p === -2 ? "" : p === -1 ? "Year" : (periods[p] ?? "")}
                </text>
              );
            })}
          </g>
        );
      })}
      {L.sections.flatMap(({ top, lines, headH }) =>
        lines.map((line, i) => {
          const shown = shownLine(line, decimals);
          const y = top + headH + i * g.rowH;
          const valueY = g.narrow ? 26 : 13;
          return (
            <g key={line.id} id={`mb-row-${line.id.replace(/\./g, "-")}`} transform={translate(0, y)}>
              <line x1={g.colRight(0) - 60} x2={g.colRight(g.narrow ? 1 : m)} y1={valueY - (g.narrow ? 10 : 12)} y2={valueY - (g.narrow ? 10 : 12)} stroke={theme.border} strokeWidth={0.75} strokeOpacity={line.total ? 1 : 0} />
              <text transform={translate(g.labelX + (line.total ? 0 : 8), g.narrow ? 11 : 13)} fontSize={g.narrow ? 11.5 : g.font} fontWeight={line.total ? 600 : 400} fill={g.narrow ? theme.muted : theme.ink}>
                {line.label}
              </text>
              {Array.from({ length: cols }, (_, c) => {
                const p = columnOf(c);
                const text = p === -2 ? "" : p === -1 ? shown[m]! : shown[p]!;
                return (
                  <text
                    key={c}
                    transform={translate(g.colRight(c), valueY)}
                    textAnchor="end"
                    fontSize={g.font}
                    fontWeight={line.total ? 600 : 400}
                    fill={theme.ink}
                    style={FIGURES}
                    {...(p !== -2 && { "data-entrypad-cell": `${line.id}@${p === -1 ? "year" : p}` })}
                  >
                    {text}
                  </text>
                );
              })}
            </g>
          );
        }),
      )}

      <g id="mb-unit-cost" transform={translate(g.pad + 4, L.unitTop)}>
        <rect width={width - 2 * g.pad - 8} height={56} rx={6} fill={theme.canvas} stroke={theme.border} />
        <text transform={translate(12, 20)} fontSize={12} fontWeight={600} fill={theme.ink}>
          {costing === "variable" ? "Variable manufacturing cost per unit" : "Unit product cost"}
        </text>
        <text transform={translate(12, 42)} fontSize={12} fill={theme.ink} style={FIGURES}>
          {[
            `Materials ${formatUnitAmount({ num: BigInt(unitCost.shown.materials), den: 1n })}`,
            `labor ${formatUnitAmount({ num: BigInt(unitCost.shown.labor), den: 1n })}`,
            `${costing === "variable" ? "variable overhead" : "overhead"} ${formatUnitAmount({ num: BigInt(unitCost.shown.overhead), den: 1n })}`,
            `total ${formatUnitAmount({ num: BigInt(unitCost.shown.total), den: 1n })}`,
          ].join(", ")}
        </text>
        <text transform={translate(width - 2 * g.pad - 20, 20)} textAnchor="end" fontSize={11} fill={theme.muted} style={FIGURES}>
          {budget.overheadRate && costing === "absorption" && !g.narrow
            ? `Overhead rate ${formatUnitAmount(budget.overheadRate.rate)} per ${budget.overheadRate.per === "unit" ? "unit" : "labor-hour"}`
            : ""}
        </text>
      </g>

      <g id="mb-income-head" transform={translate(incomeX, L.statsBlock - 6)}>
        <text fontFamily={theme.headingFont} fontSize={14} fontWeight={600} fill={theme.ink}>
          {`Budgeted income statement, ${year}`}
        </text>
      </g>
      {st.income.map((line, i) => statementRow(line, incomeX, L.statsBlock + 18 + i * lineH, colW))}
      <g id="mb-balance-head" transform={translate(balanceX, balanceTop - 6)}>
        <text fontFamily={theme.headingFont} fontSize={14} fontWeight={600} fill={theme.ink}>
          {`Budgeted balance sheet, December 31, ${year}`}
        </text>
      </g>
      {balanceRows.map((row, i) =>
        typeof row === "string" ? (
          <g key={`group-${i}`} id={`mb-bs-group-${i}`} transform={translate(balanceX, balanceTop + 18 + i * lineH)}>
            <text fontSize={12} fontWeight={600} fill={theme.muted}>
              {row}
            </text>
          </g>
        ) : (
          statementRow(row, balanceX, balanceTop + 18 + i * lineH, colW)
        ),
      )}
    </g>
  );
}

const DEFAULTS = defaultSettings();
const NO_BOOK: Book = { chart: [], entries: [], settings: { standard: "us-gaap", currency: "USD", decimals: 0 } };

/** Each figure's neighbours: what it is worked out from and what it feeds, for the linked highlight. */
function neighbours(links: Record<string, string[]>): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    if (!out.has(a)) out.set(a, new Set());
    out.get(a)!.add(b);
  };
  for (const [cell, from] of Object.entries(links)) {
    for (const f of from) {
      add(cell, f);
      add(f, cell);
    }
  }
  return out;
}

/**
 * A master budget for a year: sales by period as bars, ending cash against
 * the minimum balance with the line of credit's borrowing and repayments
 * marked, every schedule as a compact table (open one to see all its
 * lines), and the year's budgeted income statement and balance sheet.
 * Drag a period's sales bar, or the minimum cash line, up or down (or
 * focus either and use the arrow keys); every schedule follows, and
 * `onChange` gets the new inputs for `budgetChanges` to write back. Hover
 * a figure to light up the figures it is worked out from and the figures
 * it feeds.
 */
export function MasterBudget(props: MasterBudgetProps) {
  const { model, onChange, showDiagnostics = false, maxWidth = 1200, parts = "all", singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const s = useMemo(() => budgetSettings(settings), [settings]);
  const inputs = model.data;
  const name = model.name ?? "Budget";
  const m = periodCount(inputs.grain);
  const store = useHighlight();
  const dragging = useRef(false);
  const report = useDragReporter(store, (status) => {
    dragging.current = status === "dragging";
    onDragStatus?.(status);
  });
  const editable = onChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const keepFocus = useFocusKeeper(wrapper);
  const [expanded, setExpanded] = useState<readonly string[]>(props.expanded ?? ["cash"]);
  const [period, setPeriod] = useState(0);

  const findings = useMemo(() => {
    if (!showDiagnostics) return [];
    if (props.diagnostics) return props.diagnostics.filter((f) => f.target.source && f.target.source.from >= model.source.from && f.target.source.to <= model.source.to);
    return diagnoseModels([model], NO_BOOK, settings);
  }, [showDiagnostics, props.diagnostics, model, settings]);
  const budget = useMemo(() => masterBudget(inputs, s, name), [inputs, s, name]);
  const axis = useMemo(() => axisFor(inputs, budget), [inputs, budget]);
  const near = useMemo(() => neighbours(budget.links), [budget]);
  const g = geometry(maxWidth, m);
  const height = drawingHeight(budget, expanded, g, parts);

  /** Lights up a figure and its neighbours, straight on the drawing, so hovering never redraws it. */
  const lit = useRef<Element[]>([]);
  const light = (cell: string | null) => {
    for (const el of lit.current) el.removeAttribute("data-entrypad-lit");
    lit.current = [];
    const root = wrapper.current;
    if (!root || cell === null || dragging.current) return;
    const mark = (id: string, how: string) => {
      for (const el of root.querySelectorAll(`[data-entrypad-cell="${id}"]`)) {
        el.setAttribute("data-entrypad-lit", how);
        lit.current.push(el);
      }
    };
    for (const id of near.get(cell) ?? []) mark(id, "near");
    mark(cell, "self");
  };
  const cellAt = (target: EventTarget | null) => closestWith(target, "entrypad-cell")?.getAttribute("data-entrypad-cell") ?? null;

  const toggle = (id: string) => setExpanded((was) => (was.includes(id) ? was.filter((x) => x !== id) : [...was, id]));
  const handlers = {
    onPointerOver: (e: { target: EventTarget | null }) => light(cellAt(e.target)),
    onPointerLeave: () => light(null),
    onFocus: (e: { target: EventTarget | null }) => light(cellAt(e.target)),
    onBlur: () => light(null),
    onClick: (e: { target: EventTarget | null }) => {
      const t = closestWith(e.target, "entrypad-toggle")?.getAttribute("data-entrypad-toggle");
      if (t) return toggle(t);
      const p = closestWith(e.target, "entrypad-period")?.getAttribute("data-entrypad-period");
      if (p !== null && p !== undefined) setPeriod(Number(p));
    },
    onKeyDown: (e: KeyboardEvent) => {
      const t = closestWith(e.target, "entrypad-toggle")?.getAttribute("data-entrypad-toggle");
      const p = closestWith(e.target, "entrypad-period")?.getAttribute("data-entrypad-period");
      if ((t || p) && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        if (t) {
          toggle(t);
          keepFocus(`[data-entrypad-toggle="${t}"]`);
        } else {
          setPeriod(Number(p));
          keepFocus(`[data-entrypad-period="${p}"]`);
        }
        return;
      }
      if (!editable) return;
      const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle");
      if (!handle) return;
      const up = e.key === "ArrowUp" || e.key === "ArrowRight";
      const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
      const ends = e.key === "Home" || e.key === "End";
      if (!up && !down && !ends) return;
      e.preventDefault();
      e.stopPropagation();
      const steps = (up ? 1 : -1) * (e.shiftKey ? 10 : 1);
      let next: BudgetInputs | undefined;
      if (handle === "minimum") {
        const was = inputs.minimumCash ?? 0;
        const value = e.key === "Home" ? 0 : e.key === "End" ? axis.cashTop : Math.max(0, was + steps * s.cashStep);
        if (value !== was) next = withMinimumCash(inputs, value);
      } else {
        const k = Number(handle.slice("sales-".length));
        const was = expand(inputs.sales, m, 0)[k]!;
        const value = e.key === "Home" ? 0 : e.key === "End" ? axis.salesTop : Math.max(0, was + steps * s.unitStep);
        if (value !== was) next = withPeriodSales(inputs, k, value);
      }
      if (!next) return;
      keepFocus(`[data-entrypad-handle="${handle}"]`);
      onChange?.(next);
    },
  };

  // Drawings are counted through a ref, so a new counting function never redraws the visual.
  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const draggable = useMemo(
    // A static drawing draws its tables in line, so staticSvg can take the schedule headings' button roles out of the image too.
    () => makeDraggable(maxWidth, name, s, findings, theme, staticPartsAsComponents && !props.staticRender, editable, onRender, props.targetSize, parts),
    [maxWidth, name, s, findings, theme, staticPartsAsComponents, props.staticRender, editable, props.targetSize, parts],
  );
  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const dropped = useLatest((next: MBState) => {
    if (next.inputs !== inputs) onChange?.(next.inputs);
  });
  const dragStatus = useLatest((st: { type: "idle" | "dragging" }) => report(st.type));
  const state = useMemo<MBState>(() => ({ inputs, axis, expanded, period: Math.min(period, m - 1) }), [inputs, axis, expanded, period, m]);
  const label = `Master budget, ${name}`;

  // A change to what the visual draws animates, unless the host turns that off (out of sight, or reduced motion): then it redraws afresh.
  const redraw = useRedrawKey([model], animateChanges);
  if (props.staticRender) return staticSvg(draggable, state, g.width, height, theme, label);

  const money = (c: number) => formatMoney(c, budget.decimals);
  const css = `[data-entrypad-lit] { font-weight: 700; text-decoration: underline; } [data-entrypad-lit="self"] { fill: ${theme.accent}; }`;
  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} fingerDrags={props.fingerDrags} stepSize={props.targetSize} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%", position: "relative" }}>
          <style>{css}</style>
          <DraggableRenderer<MBState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={height}
            onDropState={dropped}
            onDragStatus={dragStatus}
          />
          <div style={SR_ONLY}>
            {budget.schedules.filter((sch) => parts === "all" || sch.id === "sales" || sch.id === "cash").map((sch) => (
              <table key={sch.id}>
                <caption>{sch.title}</caption>
                <thead>
                  <tr>
                    <th scope="col">Line</th>
                    {budget.periods.map((p) => (
                      <th key={p} scope="col">
                        {p}
                      </th>
                    ))}
                    <th scope="col">Year</th>
                  </tr>
                </thead>
                <tbody>
                  {sch.lines.map((line) => (
                    <tr key={line.id}>
                      <th scope="row">{line.label}</th>
                      {shownLine(line, budget.decimals).map((v, i) => (
                        <td key={i}>{spokenFigure(v)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
            {(parts === "all" ? [
              { caption: `Budgeted income statement, ${inputs.year}`, lines: budget.statements.income },
              { caption: `Budgeted balance sheet, December 31, ${inputs.year}`, lines: [...budget.statements.balanceSheet.assets, ...budget.statements.balanceSheet.liabilities, ...budget.statements.balanceSheet.equity] },
            ] : []).map((t) => (
              <table key={t.caption}>
                <caption>{t.caption}</caption>
                <tbody>
                  {t.lines.map((line) => (
                    <tr key={line.id}>
                      <th scope="row">{line.label}</th>
                      <td>{spokenFigure(money(line.cents))}</td>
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
