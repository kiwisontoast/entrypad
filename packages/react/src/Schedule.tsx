import { contraAccount, defaultSettings, depreciationSchedule, footColumn, formatLife, MAX_ASSET_LIFE } from "@entrypad/core";
import type { Asset, Book, Diagnostic, EntrypadSettings, ScheduleGrain, ScheduleRow } from "@entrypad/core";
import { DraggableRenderer, renderStateReadOnly, translate } from "dragology";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "dragology";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { useHighlight } from "./highlight.js";
import type { Theme } from "./theme.js";
import {
  amountStep,
  amountText,
  closestWith,
  DRAG_HANDLE,
  hitArea,
  KEEP_CLICKS,
  mirroredAria,
  money,
  outOfTabOrder,
  resolveTheme,
  squiggle,
  staticSvg,
  useDragReporter,
  useLatest,
  useRedrawKey,
  useFindings,
  useFocusKeeper,
  viewBook,
  STEPS,
  VisualShell,
} from "./visual.js";
import type { InteractionProps, StaticProps, VisualProps } from "./visual.js";

export interface ScheduleProps extends Omit<VisualProps, "accounts">, InteractionProps, StaticProps {
  /** The asset to show, by id or name. Defaults to the book's first asset; with several, a menu picks another. */
  asset?: string;
  /** Called with the asset's id when the on-screen menu picks another, so a page can keep track of what is shown (to export it, say). */
  onAssetChange?: (asset: string) => void;
  /** A row for each fiscal year of the asset's life (the default) or each month. The on-screen switch changes it. */
  grain?: ScheduleGrain;
  /** Called when the on-screen switch changes the rows between yearly and monthly. */
  onGrainChange?: (grain: ScheduleGrain) => void;
  /** Settings the schedule follows (`schedules.firstMonth` and `schedules.fiscalYearStart`, and `display.footColumns` for rounding). Defaults to the default settings. */
  settings?: EntrypadSettings;
  /** Show the asset menu and the yearly/monthly switch above the schedule. On by default; exports leave them out. */
  controls?: boolean;
}

/** The scale of the chart, fixed for the length of a drag so a handle stays under the pointer. */
interface Axis {
  months: number;
  top: number;
}

interface SState {
  book: Book;
  assetId: string;
  grain: ScheduleGrain;
  axis: Axis;
}

type Handle = "cost" | "salvage" | "life";
const HANDLE_NAMES: Record<Handle, string> = { cost: "Cost", salvage: "Salvage value", life: "Useful life" };

const MAX_W = 720;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const METHOD_NAMES: Record<Asset["method"], string> = {
  "straight-line": "Straight-line",
  "double-declining": "Double-declining balance",
  units: "Units of production",
};
const monthIndex = (iso: string) => +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1);
const monthLabel = (i: number) => `${MONTHS[i % 12]} ${Math.floor(i / 12)}`;
const longDate = (iso: string) => `${LONG_MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;

/** The smallest of 1, 2, 2.5 or 5 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

/** Integer cents for the chart's top: a round figure some way above the cost, so the cost can be dragged up. */
function axisFor(asset: Asset, months: number): Axis {
  return { months: Math.max(12, Math.ceil((months * 1.4) / 12) * 12), top: niceCeil(Math.max(asset.cost, 100) * 1.3) };
}

/** A copy of the book with one asset replaced. */
export function withAsset(book: Book, asset: Asset): Book {
  return { ...book, assets: (book.assets ?? []).map((a) => (a.id === asset.id ? asset : a)) };
}

/** Life snaps to whole years when it is written in years, otherwise to months. */
const lifeUnit = (asset: Asset) => ((asset.life ?? 0) % 12 === 0 ? 12 : 1);

/** One step of a cost or salvage handle: `amountStep` of the value (a salvage value of 0 steps by a tenth of the cost's step). */
const handleStep = (asset: Asset, handle: "cost" | "salvage", decimals: 0 | 2) =>
  amountStep(handle === "cost" ? asset.cost : Math.max(asset.salvage, Math.floor(asset.cost / 10)), decimals);

/** The asset with one handle moved by a number of steps (the arrow keys), within its limits. */
export function nudgeAsset(asset: Asset, handle: Handle, steps: number, decimals: 0 | 2 = 2): Asset {
  if (handle === "life") {
    const unit = lifeUnit(asset);
    // No longer than an asset line can say (100 years), or the line would be flagged and the asset dropped.
    return { ...asset, life: Math.max(unit, Math.min(Math.floor(MAX_ASSET_LIFE / unit) * unit, (asset.life ?? unit) + steps * unit)) };
  }
  const step = handleStep(asset, handle, decimals);
  if (handle === "cost") return { ...asset, cost: Math.max(asset.salvage, step, asset.cost + steps * step) };
  return { ...asset, salvage: Math.max(0, Math.min(asset.cost, asset.salvage + steps * step)) };
}

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotH: number;
  /** Right edges of the four amount columns. */
  cols: [number, number, number, number];
  colW: number;
}

function geometry(maxWidth: number, titleLines: number): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 480;
  const pad = narrow ? 16 : 24;
  const right = width - pad - 8;
  const colW = narrow ? 64 : 104;
  const cols: Geometry["cols"] = [right - 3 * colW, right - 2 * colW, right - colW, right];
  const plotTop = 44 + titleLines * 17 + 28;
  return { width, pad, narrow, plotLeft: pad + (narrow ? 40 : 52), plotRight: width - pad - 16, plotTop, plotH: narrow ? 150 : 190, cols, colW };
}

const ROW_H = 20;
const HEADER_H = 36;
/** The smallest a target may be in either direction (WCAG 2.5.8). */
const TARGET = 24;

function periodLabel(row: ScheduleRow, grain: ScheduleGrain, narrow: boolean): string {
  const from = monthIndex(row.start);
  const to = monthIndex(row.end);
  if (grain === "month") return monthLabel(from);
  if (from % 12 === 0 && to === from + 11) return String(Math.floor(from / 12));
  return narrow ? `Year ${row.number}` : `${monthLabel(from)} to ${monthLabel(to)}`;
}

/** The book's date for the "now" marker: its last dated entry so far, or the end of its period. */
function bookDate(book: Book, at: number | undefined): string | undefined {
  const dates = viewBook(book, at)
    .entries.map((e) => e.date)
    .filter((d): d is string => d !== undefined)
    .sort();
  if (at === undefined && book.period) return book.period.end;
  return dates[dates.length - 1];
}

const caption = (asset: Asset) => `${METHOD_NAMES[asset.method]}, placed in service ${longDate(asset.from)}`;
const captionLines = (asset: Asset, width: number) => (caption(asset).length * 6.3 > width - 48 ? 2 : 1);

interface TitleProps {
  name: string;
  caption: string;
  lines: number;
  width: number;
  theme: Theme;
}

/** The heading, which only changes when the asset does. As a memoised component it is opaque to Dragology, so it isn't walked or blended on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, caption, lines, width, theme }: TitleProps): Svgx {
  const split = lines > 1 ? caption.indexOf(", placed") : -1;
  const parts = split > 0 ? [caption.slice(0, split + 1), caption.slice(split + 2)] : [caption];
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {`${name}: depreciation schedule`}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {parts[0]}
      </text>
      {parts[1] !== undefined && (
        <text transform={translate(width / 2, 70)} textAnchor="middle" fontSize={12} fill={theme.muted}>
          {parts[1]}
        </text>
      )}
    </g>
  );
}

/**
 * Dragging a handle. The value follows the pointer on the chart's fixed
 * scale, in whole steps: cost and salvage by `amountStep`, life by a year
 * (or a month, for a life written in months).
 */
function dragHandle(d: DragSpecBuilder<SState>, state: SState, asset: Asset, handle: Handle, g: Geometry): DragSpec<SState> {
  const { axis } = state;
  const perCent = g.plotH / axis.top;
  const perMonth = (g.plotRight - g.plotLeft) / axis.months;
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let origin: { x: number; y: number } | undefined;
    return (frame) => {
      const { x, y } = frame.pointer;
      origin ??= { x, y };
      let next: Asset;
      let key: number;
      if (handle === "life") {
        const unit = lifeUnit(asset);
        const months = (asset.life ?? unit) + (x - origin.x) / perMonth;
        const longest = Math.min(axis.months, MAX_ASSET_LIFE);
        const life = Math.max(unit, Math.min(Math.floor(longest / unit) * unit, Math.round(months / unit) * unit));
        next = { ...asset, life };
        key = life;
      } else {
        const start = handle === "cost" ? asset.cost : asset.salvage;
        const step = handleStep(asset, handle, state.book.settings.decimals);
        const raw = start + (origin.y - y) / perCent;
        const snapped = start + Math.round((raw - start) / step) * step;
        const cents =
          handle === "cost"
            ? Math.max(asset.salvage, step, Math.min(axis.top, snapped))
            : Math.max(0, Math.min(asset.cost, snapped));
        next = handle === "cost" ? { ...asset, cost: cents } : { ...asset, salvage: cents };
        key = cents;
      }
      const dropState = { ...state, book: withAsset(state.book, next) };
      const preview = () => {
        let p = previews.get(key);
        if (!p) previews.set(key, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

const POINTS = 96;

function makeDraggable(
  maxWidth: number,
  at: number | undefined,
  settings: EntrypadSettings,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRenderState: () => void,
): Draggable<SState> {
  return ({ state, d, draggedId }) => {
    onRenderState();
    const book = state.book;
    const asset = book.assets?.find((a) => a.id === state.assetId);
    if (!asset) return <g />;
    const g = geometry(maxWidth, captionLines(asset, Math.max(320, Math.min(MAX_W, maxWidth))));
    const width = g.width;
    const { axis } = state;
    const monthly = depreciationSchedule(book, asset, { grain: "month", settings })!;
    const table = state.grain === "month" ? monthly : depreciationSchedule(book, asset, { grain: "year", settings })!;
    const firstMonth = monthly.rows.length ? monthIndex(monthly.rows[0]!.start) : monthIndex(asset.from);
    const span = monthly.rows.length;
    const plotW = g.plotRight - g.plotLeft;
    const base = g.plotTop + g.plotH;
    const xAt = (months: number) => g.plotLeft + (Math.max(0, Math.min(axis.months, months)) / axis.months) * plotW;
    const yAt = (cents: number) => base - (Math.max(0, Math.min(axis.top, cents)) / axis.top) * g.plotH;
    const money$ = (cents: number) => money(cents, book);

    // Book value at the end of each month, from the cost down to the end of the schedule.
    const closing = [asset.cost, ...monthly.rows.map((r) => r.closing)];
    const valueAt = (m: number) => {
      const k = Math.max(0, Math.min(span, m));
      const lo = Math.floor(k);
      const hi = Math.min(span, lo + 1);
      return closing[lo]! + (closing[hi]! - closing[lo]!) * (k - lo);
    };
    // A fixed number of points, so the line can blend between any two states.
    const pts = Array.from({ length: POINTS + 1 }, (_, i) => (i / POINTS) * span);
    const line = pts.map((m, i) => `${i ? "L" : "M"}${xAt(m).toFixed(1)} ${yAt(valueAt(m)).toFixed(1)}`).join("");
    const area = `${line}L${xAt(span).toFixed(1)} ${base}L${g.plotLeft} ${base}Z`;

    // Axis ticks: every year on a long axis, every quarter or half on a short one.
    const every = axis.months > 36 ? 12 : axis.months > 18 ? 6 : 3;
    const ticks: number[] = [];
    for (let m = 0; m <= axis.months; m += every) ticks.push(m);
    const yearly = every === 12 && firstMonth % 12 === 0;
    const labelEvery = Math.ceil(((yearly ? 4 : 8) * 6 + 10) / ((every / axis.months) * (g.plotRight - g.plotLeft)));
    const yTicks = [0, axis.top / 2, axis.top];

    // The "now" marker, where the book stands.
    const date = bookDate(book, at);
    const now = date ? monthIndex(date) - firstMonth + 1 : undefined;
    const showNow = now !== undefined && now > 0 && now <= axis.months;

    const lifeEnd = asset.method === "units" ? span : (asset.life ?? span);
    const costY = yAt(asset.cost);
    const salvageY = yAt(asset.salvage);
    const crowded = salvageY - costY < 22;
    // Above the grid, whose lines are nested layers and so would otherwise draw on top.
    const z = (id: string) => (draggedId === id ? "/1" : 4);

    const handleAttrs = (handle: Handle, value: number, min: number, max: number, text: string) => ({
      ...(editable && {
        ...DRAG_HANDLE,
        ...KEEP_CLICKS,
        ...STEPS,
        "data-entrypad-handle": handle,
        tabIndex: 0,
        role: "slider",
        // A fixed name per handle, since Dragology can't blend an attribute between two different strings; the value is in aria-valuenow and the <title>.
        "aria-label": HANDLE_NAMES[handle],
        "aria-valuenow": value,
        "aria-valuemin": min,
        "aria-valuemax": max,
        // The value with its unit, "5 years" or "$12,000": a changing string, so through a data attribute (see mirroredAria).
        ...mirroredAria("valuetext", text),
        dragologyOnDrag: () => dragHandle(d, state, asset, handle, g),
      }),
    });
    const hint = (what: string, keys: string) => (editable ? `. Drag it, press the ${keys} arrow keys, or click it for minus and plus buttons, to change the ${what}.` : "");

    // The table.
    const tableTop = base + 58;
    const rowsTop = tableTop + HEADER_H;
    const nowMonth = date ? monthIndex(date) : undefined;
    const heads: [string, string][] = [
      ["Opening", g.narrow ? "value" : "book value"],
      ["", "Depreciation"],
      ["Accumulated", "depreciation"],
      ["Closing", g.narrow ? "value" : "book value"],
    ];
    const headSize = g.narrow ? 10.5 : 11;
    const total = table.rows.reduce((s, r) => s + r.depreciation, 0);
    // The depreciation column, as shown: footed to its total in a whole-dollar book unless the setting is off.
    const depreciation =
      settings.display?.footColumns !== false ? footColumn(table.rows.map((r) => r.depreciation), total, book.settings.decimals) : table.rows.map((r) => r.depreciation);
    const height = rowsTop + (table.rows.length + 1) * ROW_H + 4 + g.pad;

    const contra = contraAccount(book, asset);
    const flagged = findings.filter((f) => f.code === "depreciation-mismatch" && contra && f.target.account === contra.id);

    return (
      <g>
        <rect width={width} height={height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="sch-title">
          <rect width={width} height={g.plotTop - 20} fill="none" />
          {frames ? (
            <TitleBlock name={asset.name} caption={caption(asset)} lines={captionLines(asset, width)} width={width} theme={theme} />
          ) : (
            titleBlock({ name: asset.name, caption: caption(asset), lines: captionLines(asset, width), width, theme })
          )}
        </g>
        {flagged.length > 0 && (
          <path
            id="dx-schedule"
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

        {/* The axes and the table are hidden from screen readers, which get the schedule as a table instead.
            Each lifted element (one with an id) carries the marker itself: nothing inherits from a wrapper. */}
        <g id="sch-grid" aria-hidden="true">
          {yTicks.map((v, i) => (
            <g id={`sch-y-${i}`} transform={translate(0, yAt(v))} aria-hidden="true">
              <line x1={g.plotLeft} x2={g.plotRight} y1={0} y2={0} stroke={i === 0 ? theme.ink : theme.border} strokeWidth={i === 0 ? 1 : 0.75} />
              <text transform={translate(g.plotLeft - 8, 4)} textAnchor="end" fontSize={11} fill={theme.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
                {money$(v)}
              </text>
            </g>
          ))}
          {ticks.map((m, i) => {
            // Where the labels would touch, only every second (or third) one is written.
            const label = i % labelEvery ? "" : yearly ? String(Math.floor((firstMonth + m) / 12)) : monthLabel(firstMonth + m);
            // Keeps the last label inside the card; the anchor stays the same, since Dragology can't blend an attribute between two different strings.
            const room = width - 14 - xAt(m) - label.length * 3;
            return (
              <g id={`sch-x-${i}`} transform={translate(xAt(m), base)} aria-hidden="true">
                <line x1={0} x2={0} y1={0} y2={4} stroke={theme.ink} strokeWidth={1} />
                <text transform={translate(Math.min(0, room), 30)} textAnchor="middle" fontSize={11} fill={theme.muted}>
                  {label}
                </text>
              </g>
            );
          })}
        </g>

        <path id="sch-area" dragologyZIndex={1} d={area} fill={theme.accentSoft} opacity={0.7} />
        <path
          id="sch-salvage-line"
          dragologyZIndex={1}
          // A salvage value of 0 would draw over the axis.
          opacity={asset.salvage > 0 ? 1 : 0}
          d={`M${g.plotLeft} ${salvageY.toFixed(1)}H${g.plotRight}`}
          stroke={theme.muted}
          strokeWidth={1}
          strokeDasharray="4 3"
          fill="none"
        />
        <path
          id="sch-life-guide"
          dragologyZIndex={1}
          d={`M${xAt(lifeEnd).toFixed(1)} ${base}V${salvageY.toFixed(1)}`}
          stroke={theme.muted}
          strokeWidth={1}
          strokeDasharray="2 3"
          fill="none"
        />
        <path id="sch-line" dragologyZIndex={2} d={line} stroke={theme.accent} strokeWidth={2} fill="none" strokeLinejoin="round" />

        {showNow && (
          <g id="sch-now" dragologyZIndex={3} transform={translate(xAt(now!), 0)}>
            <title>{`${longDate(date!)}: book value ${money$(Math.round(valueAt(now!)))}`}</title>
            <line x1={0} x2={0} y1={g.plotTop - 6} y2={base} stroke={theme.ink} strokeWidth={0.75} strokeDasharray="1 2" />
            {/* Hidden near the cost handle by its opacity, not a zero radius: the change springs, and a radius below 0 is an error. */}
            <circle
              transform={translate(0, yAt(valueAt(now!)))}
              r={3.5}
              opacity={xAt(now!) - g.plotLeft < 14 ? 0 : 1}
              pointerEvents="none"
              fill={theme.ink}
            />
            <text transform={translate(0, g.plotTop - 12)} textAnchor="middle" fontSize={11} fill={theme.ink}>
              {`${MONTHS[+date!.slice(5, 7) - 1]} ${+date!.slice(8, 10)}, ${date!.slice(0, 4)}`}
            </text>
          </g>
        )}

        <g
          id="sch-handle-cost"
          transform={translate(g.plotLeft, costY)}
          dragologyZIndex={z("sch-handle-cost")}
          {...handleAttrs("cost", asset.cost / 100, asset.salvage / 100, axis.top / 100, amountText(asset.cost, book))}
        >
          <title>{`Cost, ${money$(asset.cost)}${hint("cost", "up or down")}`}</title>
          <rect transform={translate(-12, -12)} width={24} height={24} fill="transparent" />
          <circle r={6} fill={theme.surface} stroke={theme.accent} strokeWidth={2} />
          <text transform={translate(12, -8)} fontSize={12} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {`Cost ${money$(asset.cost)}`}
          </text>
        </g>
        <g
          id="sch-handle-salvage"
          transform={translate(g.plotLeft, salvageY)}
          dragologyZIndex={z("sch-handle-salvage")}
          {...handleAttrs("salvage", asset.salvage / 100, 0, asset.cost / 100, amountText(asset.salvage, book))}
        >
          <title>{`Salvage value, ${money$(asset.salvage)}${hint("salvage value", "up or down")}`}</title>
          <rect transform={translate(-12, -12)} width={24} height={24} fill="transparent" />
          <circle r={5} fill={theme.surface} stroke={theme.muted} strokeWidth={2} />
          <text transform={translate(12, crowded ? 16 : -7)} fontSize={12} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {`Salvage ${money$(asset.salvage)}`}
          </text>
        </g>
        {asset.method !== "units" && (
          <g
            id="sch-handle-life"
            transform={translate(xAt(lifeEnd), base)}
            dragologyZIndex={z("sch-handle-life")}
            {...handleAttrs("life", asset.life ?? 0, lifeUnit(asset), axis.months, formatLife(asset.life ?? 0))}
          >
            <title>{`Useful life, ${formatLife(asset.life ?? 0)}${hint("useful life", "left or right")}`}</title>
            {/* At least 24 tall to point at (WCAG 2.5.8). */}
            {hitArea(-36, -12, 72, TARGET)}
            <rect transform={translate(-34, -10)} width={68} height={20} rx={10} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
            <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
              {formatLife(asset.life ?? 0)}
            </text>
          </g>
        )}

        <g id="sch-head" transform={translate(0, tableTop)} aria-hidden="true">
          <line x1={g.pad + 4} x2={width - g.pad - 4} y1={HEADER_H - 6} y2={HEADER_H - 6} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, HEADER_H - 12)} fontSize={11} fontWeight={600} fill={theme.muted}>
            {state.grain === "month" ? "Month" : "Year"}
          </text>
          {heads.map(([a, b], i) => (
            <g id={`sch-head-${i}`} transform={translate(g.cols[i]!, 0)} aria-hidden="true">
              <text transform={translate(0, HEADER_H - 26)} textAnchor="end" fontSize={headSize} fontWeight={600} fill={theme.muted}>
                {a}
              </text>
              <text transform={translate(0, HEADER_H - 12)} textAnchor="end" fontSize={headSize} fontWeight={600} fill={theme.muted}>
                {b}
              </text>
            </g>
          ))}
        </g>
        {table.rows.map((r, k) => {
          const current = nowMonth !== undefined && nowMonth >= monthIndex(r.start) && nowMonth <= monthIndex(r.end);
          const label = periodLabel(r, state.grain, g.narrow);
          const values = [r.opening, depreciation[k]!, r.accumulated, r.closing];
          return (
            <g id={`sch-row-${r.number}`} transform={translate(0, rowsTop + (r.number - 1) * ROW_H)} aria-hidden="true">
              <title>{`${label}: opening book value ${money$(r.opening)}, depreciation ${money$(depreciation[k]!)}, accumulated depreciation ${money$(r.accumulated)}, closing book value ${money$(r.closing)}`}</title>
              <rect transform={translate(g.pad + 2, 0)} width={width - 2 * g.pad - 4} height={ROW_H} rx={3} fill={current ? theme.accentSoft : "transparent"} />
              <text transform={translate(g.pad + 8, 14)} fontSize={12} fill={theme.ink}>
                {label}
              </text>
              {values.map((v, i) => (
                <text
                  id={`sch-row-${r.number}-${i}`}
                  transform={translate(g.cols[i]!, 14)}
                  textAnchor="end"
                  fontSize={12}
                  fill={theme.ink}
                  aria-hidden="true"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {money$(v)}
                </text>
              ))}
            </g>
          );
        })}
        <g id="sch-total" transform={translate(0, rowsTop + table.rows.length * ROW_H)} aria-hidden="true">
          <line x1={g.cols[1] - g.colW + 16} x2={g.cols[1]} y1={1} y2={1} stroke={theme.ink} strokeWidth={0.75} />
          <text transform={translate(g.pad + 8, 15)} fontSize={12} fontWeight={600} fill={theme.ink}>
            Total
          </text>
          <text transform={translate(g.cols[1], 15)} textAnchor="end" fontSize={12} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {money$(total)}
          </text>
        </g>
      </g>
    );
  };
}

const DEFAULTS = defaultSettings();

/** The findings the schedule draws: accumulated depreciation that doesn't match the schedule. */
const drawnHere = (f: Diagnostic) => f.code === "depreciation-mismatch";

/**
 * The schedule as a table, for screen readers: Dragology lifts each figure
 * out of its row's group, so the drawing alone reads as loose numbers.
 */
function ScheduleTable({ book, asset, grain, settings }: { book: Book; asset: Asset; grain: ScheduleGrain; settings: EntrypadSettings }) {
  const table = depreciationSchedule(book, asset, { grain, settings });
  if (!table) return null;
  const total = table.rows.reduce((sum, r) => sum + r.depreciation, 0);
  const depreciation =
    settings.display?.footColumns !== false ? footColumn(table.rows.map((r) => r.depreciation), total, book.settings.decimals) : table.rows.map((r) => r.depreciation);
  return (
    <table>
      <caption>{`${asset.name}: depreciation schedule. ${caption(asset)}.`}</caption>
      <thead>
        <tr>
          <th scope="col">{grain === "month" ? "Month" : "Year"}</th>
          <th scope="col">Opening book value</th>
          <th scope="col">Depreciation</th>
          <th scope="col">Accumulated depreciation</th>
          <th scope="col">Closing book value</th>
        </tr>
      </thead>
      <tbody>
        {table.rows.map((r, k) => (
          <tr key={r.number}>
            <th scope="row">{periodLabel(r, grain, false)}</th>
            <td>{money(r.opening, book)}</td>
            <td>{money(depreciation[k]!, book)}</td>
            <td>{money(r.accumulated, book)}</td>
            <td>{money(r.closing, book)}</td>
          </tr>
        ))}
        <tr>
          <th scope="row">Total</th>
          <td />
          <td>{money(total, book)}</td>
          <td />
          <td />
        </tr>
      </tbody>
    </table>
  );
}

/**
 * A depreciation schedule for one asset: book value over its life as a
 * line chart, and the schedule as a table by year or by month. Drag the
 * handles on the chart to change the cost, the salvage value or the useful
 * life (or focus one and use the arrow keys); the schedule follows, and
 * the change goes to the asset's line in the book. In a whole-dollar book
 * the depreciation column adds up to its total as shown, unless
 * `display.footColumns` is off in `settings`.
 */
export function Schedule(props: ScheduleProps) {
  const { book, onBookChange, showDiagnostics = false, at, maxWidth = 1200, controls = true, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, animateChanges = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const assets = book.assets ?? [];
  const [chosen, setChosen] = useState<string | undefined>(props.asset);
  useEffect(() => setChosen(props.asset), [props.asset]);
  const asset = assets.find((a) => a.id === chosen || a.name === chosen) ?? assets[0];
  const [grain, setGrain] = useState<ScheduleGrain>(props.grain ?? "year");
  useEffect(() => {
    if (props.grain) setGrain(props.grain);
  }, [props.grain]);
  const findings = useFindings(book, props.diagnostics, showDiagnostics, drawnHere);
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onBookChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(wrapper);

  const months = useMemo(() => (asset ? (depreciationSchedule(book, asset, { grain: "month", settings })?.rows.length ?? 0) : 0), [book, asset, settings]);
  const axis = useMemo(() => (asset ? axisFor(asset, Math.max(months, asset.life ?? 0)) : { months: 12, top: 100 }), [asset, months]);
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const g = asset ? geometry(maxWidth, captionLines(asset, width)) : undefined;

  const handlers = {
    ...(editable && {
      onKeyDown: (e: KeyboardEvent) => {
        const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle") as Handle | undefined;
        if (!handle || !asset) return;
        const up = e.key === "ArrowUp" || e.key === "ArrowRight";
        const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
        if (!up && !down) return;
        e.preventDefault();
        e.stopPropagation();
        const steps = (up ? 1 : -1) * (e.shiftKey && handle !== "life" ? 10 : 1);
        const next = nudgeAsset(asset, handle, steps, book.settings.decimals);
        if (handle === "life" && next.life! > axis.months) return;
        if (JSON.stringify(next) === JSON.stringify(asset)) return;
        // Dragology may draw the handle anew while it animates the change; the focus follows it.
        focus(`[data-entrypad-handle="${handle}"]`);
        onBookChange?.(withAsset(book, next));
      },
    }),
  };

  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const draggable = useMemo(
    () => makeDraggable(maxWidth, at, settings, findings, theme, staticPartsAsComponents, editable, () => onRender.current?.()),
    [maxWidth, at, settings, findings, theme, staticPartsAsComponents, editable],
  );
  const state = useMemo<SState | undefined>(() => (asset ? { book, assetId: asset.id, grain, axis } : undefined), [book, asset, grain, axis]);

  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const dropped = useLatest((s: SState) => {
    if (s.book !== book) onBookChange?.(s.book);
  });
  const status = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));
  const redraw = useRedrawKey([book, at], animateChanges);

  if (!asset || !state || !g) {
    return (
      <div role="note" style={{ font: `13px/1.5 ${theme.font}`, color: theme.muted, padding: "12px 0" }}>
        No depreciable assets in this book. Add an asset line to draw a depreciation schedule.
      </div>
    );
  }

  const tableRows = grain === "month" ? months : (depreciationSchedule(book, asset, { grain: "year", settings })?.rows.length ?? 0);
  const height = g.plotTop + g.plotH + 58 + HEADER_H + (tableRows + 1) * ROW_H + 4 + g.pad;
  const button = (pressed?: boolean): CSSProperties => ({
    font: `13px/1.3 ${theme.font}`,
    padding: "4px 11px",
    border: `1px solid ${pressed ? theme.accent : theme.border}`,
    background: pressed ? theme.accentSoft : theme.surface,
    color: theme.ink,
    borderRadius: 6,
    cursor: "pointer",
  });

  if (props.staticRender) return staticSvg(draggable, state, g.width, height, theme, `Depreciation schedule, ${asset.name}`);

  return (
    <VisualShell
      label={`Depreciation schedule, ${asset.name}`}
      theme={theme}
      singlePointerDrags={singlePointerDrags}
      touchScroll={touchScroll}
      fingerDrags={props.fingerDrags}
      stepSize={props.targetSize}
      onAbort={() => report("idle")}
      handlers={handlers}
      screenReader={<ScheduleTable book={book} asset={asset} grain={grain} settings={settings} />}
    >
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%" }}>
          {controls && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", margin: "0 0 8px" }}>
              {assets.length > 1 && (
                <label style={{ font: `13px/1.3 ${theme.font}`, color: theme.ink }}>
                  Asset{" "}
                  <select
                    value={asset.id}
                    onChange={(e) => {
                      setChosen(e.target.value);
                      props.onAssetChange?.(e.target.value);
                    }}
                    style={{ font: "inherit" }}
                  >
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div role="group" aria-label="Rows" style={{ display: "inline-flex", gap: 4 }}>
                {(["year", "month"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    data-entrypad-grain={v}
                    aria-pressed={grain === v}
                    style={button(grain === v)}
                    onClick={() => {
                      setGrain(v);
                      props.onGrainChange?.(v);
                    }}
                  >
                    {v === "year" ? "Yearly" : "Monthly"}
                  </button>
                ))}
              </div>
            </div>
          )}
          <DraggableRenderer<SState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={height}
            onDropState={dropped}
            onDragStatus={status}
          />
        </div>
      )}
    </VisualShell>
  );
}
