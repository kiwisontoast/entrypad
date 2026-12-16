import { defaultSettings, diagnoseModels, formatCents, OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Diagnostic, EntrypadSettings, Model } from "@entrypad/core";
import { closestWith, DRAG_HANDLE, KEEP_CLICKS, resolveTheme, squiggle, staticSvg, useDragReporter, useHighlight, VisualShell } from "@entrypad/react";
import type { InteractionProps, StaticProps, Theme } from "@entrypad/react";
import { DraggableRenderer, renderStateReadOnly, translate } from "dragology";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "dragology";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, RefObject } from "react";
import { balanceAt, controlBalance } from "../job/book.js";
import { controlTotals, jobAt, jobCosts } from "../job/costs.js";
import type { JobCosts, JobStatus } from "../job/costs.js";
import { shortDate } from "../job/date.js";
import { moveJob, nudgeRate, statusDate } from "../job/edit.js";
import { formatRate, rateValueText } from "../job/rate.js";
import type { OverheadRateInputs } from "../job/rate.js";
import { jobSettings } from "../job/settings.js";
import { isComplete, jobSetOf } from "../job/show.js";
import type { JobSet } from "../job/show.js";
import { formatPercentOf, formatUnitAmount } from "../quantity.js";

export interface JobCostFlowProps extends InteractionProps, StaticProps {
  /** The file's book: its control accounts are drawn beside the jobs' totals. */
  book: Book;
  /** The file's blocks, as the parser reads them. The visual draws the overhead-rate block and every job. */
  models: readonly Model[];
  /**
   * Called with the edited rate and jobs when a card is moved to another
   * stage or the rate handle moves. Without it the visual is read-only.
   * Pass it to `jobChanges` with the set read from the text to write it back.
   */
  onChange?: (next: JobSet) => void;
  /** Settings the visual follows: `job.disposal`, `job.prorateBasis`, `job.rateStep` and `job.percentStep`. */
  settings?: EntrypadSettings;
  /** Draw the job costing findings as squiggles. */
  showDiagnostics?: boolean;
  /** The findings to draw. Defaults to the pack's checks on the file. */
  diagnostics?: readonly Diagnostic[];
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

/** The three stages a job card can sit in, in order. */
const STAGES: readonly JobStatus[] = ["in-process", "finished", "sold"];
const STAGE_ACCOUNT: Record<JobStatus, string> = { "in-process": "Work in Process", finished: "Finished Goods", sold: "Cost of Goods Sold" };
const STAGE_SHORT: Record<JobStatus, string> = { "in-process": "WIP", finished: "Finished Goods", sold: "COGS" };

/** The scale of the overhead bars, fixed for the length of a drag so the handle stays under the pointer. */
interface Axis {
  overheadMax: number;
  /** The height of the cards' area, with room for one more card in any column, so a card dragged across never runs off the drawing. */
  areaH: number;
}

interface JState {
  set: Required<JobSet>;
  book: Book;
  /** The job whose card shows its cost sheet, by index. */
  expanded: number | null;
  axis: Axis;
}

const MAX_W = 760;
const HEAD_H = 84;
const CARD_H = 44;
const DETAIL_H = 15;
const CARD_GAP = 6;
const OVERHEAD_H = 160;
/** The smallest a target may be in either direction (WCAG 2.5.8). */
const TARGET = 24;
/** The hidden paragraph that tells screen readers how to move a card. */
const HINT_ID = "jc-moves-hint";

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten that is at least `n`. */
function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n) return Math.round(m * p);
  return Math.round(10 * p);
}

/** A job set's jobs as cost sheets, with the figures the visual draws. */
function costsOf(state: Pick<JState, "set" | "book">, settings: EntrypadSettings): JobCosts {
  return jobCosts(
    state.set.jobs.map((j) => j.data),
    state.set.rate.data,
    state.book,
    settings,
  );
}

/** Element ids from job numbers, unique within the visual. */
function cardIds(set: Required<JobSet>): string[] {
  const seen = new Set<string>();
  return set.jobs.map((j, i) => {
    const base = `jc-card-${j.data.number.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || i}`;
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
    seen.add(id);
    return id;
  });
}

interface Geometry {
  width: number;
  pad: number;
  narrow: boolean;
  /** Raw Materials: a column on wide screens, a strip above the stages on narrow ones. */
  rm: { x: number; y: number; w: number; h: number };
  /** The three stage columns: left edge and width. */
  cols: { x: number; w: number }[];
  colTop: number;
  cardsTop: number;
}

function geometry(maxWidth: number): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const narrow = width < 560;
  const pad = narrow ? 12 : 24;
  const gap = narrow ? 6 : 12;
  const top = 72;
  if (narrow) {
    const w = (width - 2 * pad - 2 * gap) / 3;
    const colTop = top + 48;
    return {
      width,
      pad,
      narrow,
      rm: { x: pad, y: top, w: width - 2 * pad, h: 40 },
      cols: STAGES.map((_, i) => ({ x: pad + i * (w + gap), w })),
      colTop,
      cardsTop: colTop + HEAD_H + 10,
    };
  }
  const w = (width - 2 * pad - 3 * gap) / 4;
  return {
    width,
    pad,
    narrow,
    rm: { x: pad, y: top, w, h: HEAD_H },
    cols: STAGES.map((_, i) => ({ x: pad + (i + 1) * (w + gap), w })),
    colTop: top,
    cardsTop: top + HEAD_H + 10,
  };
}

/** Each card's place: its stage column and how far down it sits. */
interface Placed {
  index: number;
  stage: number;
  y: number;
  h: number;
}

function placeCards(costs: JobCosts, expanded: number | null, cardsTop: number): { cards: Placed[]; areaH: number } {
  const depth = [0, 0, 0];
  let tallest = CARD_H;
  const cards = costs.sheets.map((sheet, index) => {
    const stage = STAGES.indexOf(jobAt(sheet, costs.end).status);
    const h = CARD_H + (expanded === index ? 4 * DETAIL_H + 4 : 0);
    tallest = Math.max(tallest, h);
    const placed = { index, stage, y: cardsTop + depth[stage]!, h };
    depth[stage]! += h + CARD_GAP;
    return placed;
  });
  return { cards, areaH: Math.max(...depth) + tallest + CARD_GAP };
}

/** The visual's height for a state, which a drag can't change: cards only move between columns. */
function heightOf(g: Geometry, areaH: number): number {
  return g.cardsTop + areaH + 24 + OVERHEAD_H + g.pad;
}

/**
 * A drop target that renders its preview only once the pointer enters it
 * (the same as `lazyDropTarget` in @entrypad/react, which that package
 * doesn't export): Dragology's own `d.dropTarget` renders every target's
 * state as soon as a drag starts.
 */
function lazyDropTarget(d: DragSpecBuilder<JState>, box: { x: number; y: number; w: number; h: number }, state: JState): DragSpec<JState> {
  return d.custom((ctx) => {
    let preview: LayeredSvgx | undefined;
    const render = () => (preview ??= renderStateReadOnly(ctx, state));
    return (frame) => {
      const { x, y } = frame.pointer;
      const inside = x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
      return { preview: render, dropState: state, gap: inside ? 0 : Infinity };
    };
  });
}

/** The state with one job moved to a stage, dated as the visual dates moves. Undefined when it is already there. */
function withStage(state: JState, index: number, stage: JobStatus): JState | undefined {
  const job = state.set.jobs[index]!.data;
  const date = statusDate(state.book, job);
  const moved = date ? moveJob(job, stage, date) : undefined;
  if (!moved) return undefined;
  return { ...state, set: { ...state.set, jobs: state.set.jobs.map((j, i) => (i === index ? { ...j, data: moved } : j)) } };
}

/** The state with the rate moved by a number of steps. */
function withRate(state: JState, steps: number, settings: EntrypadSettings): JState | undefined {
  const rate = nudgeRate(state.set.rate.data, steps, jobSettings(settings));
  return rate ? { ...state, set: { ...state.set, rate: { ...state.set.rate, data: rate } } } : undefined;
}

/** The rate as the handle shows it: $30.00/hr, or 150%. */
const handleText = (rate: OverheadRateInputs) => (rate.base === "labor-cost" ? formatPercentOf(rate.rate) : `$${formatUnitAmount(rate.rate, 2)}/hr`);
/** The rate's value for a spin button: dollars an hour, or the percentage, to two places. */
const rateNumber = (rate: OverheadRateInputs) => Number(rate.base === "labor-cost" ? formatPercentOf(rate.rate).replace(/[%,]/g, "") : formatUnitAmount(rate.rate, 2).replace(/,/g, ""));

/** The total of the base the rate applies to (hours or labor cents), for turning a drag of the applied bar into rate steps. Pixels only. */
function baseTotal(costs: JobCosts): number {
  const rate = costs.rate;
  let total = 0;
  for (const sheet of costs.sheets) {
    for (const a of sheet.applied) {
      const line = sheet.inputs.lines[a.line]!;
      total += rate.base === "labor-cost" ? line.amount! : Number(line.hours!.num) / Number(line.hours!.den);
    }
  }
  return total;
}

/** Dragging the rate handle along the overhead bars: the applied bar follows the pointer, in whole rate steps. */
function dragRate(d: DragSpecBuilder<JState>, state: JState, settings: EntrypadSettings, perCent: number, costs: JobCosts): DragSpec<JState> {
  const s = jobSettings(settings);
  // Cents of applied overhead one rate step adds, roughly: for turning pixels into steps only.
  const base = baseTotal(costs);
  const stepCents = costs.rate.base === "labor-cost" ? (base * s.percentStep) / 10_000 : base * s.rateStep;
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    let originX: number | undefined;
    return (frame) => {
      const x = frame.pointer.x;
      originX ??= x;
      const steps = stepCents > 0 ? Math.round((x - originX) / perCent / stepCents) : Math.round((x - originX) / 8);
      const dropState = (steps && withRate(state, steps, settings)) || state;
      const preview = () => {
        let p = previews.get(steps);
        if (!p) previews.set(steps, (p = renderStateReadOnly(ctx, dropState)));
        return p;
      };
      return { preview, dropState, gap: 0 };
    };
  });
}

interface TitleProps {
  title: string;
  caption: string;
  width: number;
  theme: Theme;
}

/** Keeps a memoised part out of the Tab order (see the Dragology workarounds): its portal container would otherwise be a Tab stop. */
function outOfTabOrder(el: Element | null): void {
  const container = el?.parentElement;
  if (container?.tagName === "g" && container.attributes.length === 0) container.setAttribute("tabindex", "-1");
}

/** The heading, which changes only with the book and the rate (Phase 0 rule 2). */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ title, caption, width, theme }: TitleProps): Svgx {
  return (
    <g>
      <rect width={width} height={60} fill="none" />
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {title}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {caption}
      </text>
    </g>
  );
}

/** Truncates text to fit a width, roughly, at a font size: pixels only. */
function fit(text: string, width: number, size: number): string {
  const most = Math.max(3, Math.floor(width / (size * 0.52)));
  return text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}...`;
}

function makeDraggable(
  maxWidth: number,
  settings: EntrypadSettings,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRenderState: () => void,
): Draggable<JState> {
  return ({ state, d, draggedId }) => {
    onRenderState();
    const g = geometry(maxWidth);
    const costs = costsOf(state, settings);
    const { cards } = placeCards(costs, state.expanded, g.cardsTop);
    const areaH = state.axis.areaH;
    const height = heightOf(g, areaH);
    const width = g.width;
    const accounts = costs.accounts;
    const end = costs.end;
    const totals = costs.atEnd;
    const book = state.book;
    const s = jobSettings(settings);
    const disposal = costs.disposal;
    const leftInBook = balanceAt(book, accounts.overhead, end);
    const overheadName = book.chart.find((a) => a.id === accounts.overhead)?.name ?? accounts.overhead;
    const hasEntries = book.entries.some((e) => e.date !== undefined && e.id !== OPENING_ENTRY_ID);

    const figures = [
      totals.workInProcess,
      totals.finishedGoods,
      totals.costOfGoodsSold,
      costs.actual,
      costs.applied,
      disposal.shares.workInProcess,
      disposal.shares.finishedGoods,
      disposal.shares.costOfGoodsSold,
      leftInBook,
      ...costs.sheets.map((sh) => jobAt(sh, end).cost),
    ];
    const decimals: 0 | 2 = figures.some((c) => c % 100 !== 0) ? 2 : 0;
    const money = (cents: number) => formatCents(cents, decimals);
    const z = (id: string) => (draggedId === id ? "/1" : 4);
    const ids = cardIds(state.set);

    // Each column's book figure beside the jobs' figure, the disposal left out.
    const bookAt = (account: string) => controlBalance(book, account, accounts, end);
    const columns: { stage: JobStatus; jobs: number; inBook: number }[] = [
      { stage: "in-process", jobs: totals.workInProcess, inBook: bookAt(accounts["work-in-process"]) },
      { stage: "finished", jobs: totals.finishedGoods, inBook: bookAt(accounts["finished-goods"]) },
      { stage: "sold", jobs: totals.costOfGoodsSold, inBook: bookAt(accounts["cost-of-goods-sold"]) },
    ];
    const rawInBook = balanceAt(book, accounts["raw-materials"], end);
    const issued = controlTotals(costs.sheets, end).materials;

    // The overhead bars.
    const ohTop = g.cardsTop + areaH + 24;
    const barLeft = g.pad + (g.narrow ? 56 : 70);
    const barRight = width - g.pad - (g.narrow ? 74 : 96);
    const perCent = (barRight - barLeft) / state.axis.overheadMax;
    const barW = (cents: number) => Math.max(0, Math.min(barRight - barLeft, cents * perCent));
    const actualY = ohTop + 22;
    const appliedY = ohTop + 50;
    const under = costs.underapplied;
    const disposalHead =
      under === 0 ? "Nothing to dispose of" : disposal.method === "cogs" ? "Closed to Cost of Goods Sold:" : `Prorated on ${s.prorateBasis === "applied-overhead" ? "applied overhead" : "ending balances"}:`;
    const sharesText =
      under === 0
        ? ""
        : disposal.method === "cogs"
          ? money(disposal.shares.costOfGoodsSold)
          : `WIP ${money(disposal.shares.workInProcess)}, FG ${money(disposal.shares.finishedGoods)}, COGS ${money(disposal.shares.costOfGoodsSold)}`;
    // On a phone the shares take a line of their own.
    const resultLines = g.narrow ? [disposalHead, sharesText, ""] : [`${disposalHead} ${sharesText}`.trim(), "", ""];
    const bookText = !hasEntries
      ? "The book has no entries yet"
      : leftInBook === 0
        ? `In the book: ${overheadName} is closed`
        : `In the book: ${money(Math.abs(leftInBook))} ${leftInBook > 0 ? "debit" : "credit"} left in ${overheadName}`;

    const findingFor = (codes: string[]) => findings.find((f) => codes.includes(f.code));
    const squiggles: { id: string; x: number; y: number; w: number; finding: Diagnostic | undefined }[] = [
      { id: "dx-job-wip", x: g.cols[0]!.x + 8, y: g.colTop + HEAD_H - 4, w: g.cols[0]!.w - 16, finding: findingFor(["job-wip-mismatch"]) },
      { id: "dx-job-fg", x: g.cols[1]!.x + 8, y: g.colTop + HEAD_H - 4, w: g.cols[1]!.w - 16, finding: findingFor(["job-finished-goods-mismatch"]) },
      { id: "dx-job-applied", x: g.pad + 4, y: appliedY + 22, w: barLeft - g.pad - 12, finding: findingFor(["job-applied-mismatch"]) },
      { id: "dx-job-overhead", x: g.pad + 4, y: ohTop + 96, w: Math.min(220, width - 2 * g.pad - 8), finding: findingFor(["job-overhead-open", "job-misapplied-share"]) },
    ];

    const head = (stage: number) => {
      const col = g.cols[stage]!;
      const c = columns[stage]!;
      const agrees = c.jobs === c.inBook;
      const name = g.narrow ? STAGE_SHORT[c.stage] : STAGE_ACCOUNT[c.stage];
      const size = g.narrow ? 10.5 : 12;
      return (
        <g id={`jc-head-${stage}`} transform={translate(col.x, g.colTop)} aria-hidden="true">
          <title>{`${STAGE_ACCOUNT[c.stage]}: jobs ${money(c.jobs)}, book ${money(c.inBook)}${agrees ? ", in agreement" : `, a difference of ${money(c.inBook - c.jobs)}`}`}</title>
          <rect width={col.w} height={HEAD_H} rx={6} fill={theme.canvas} stroke={theme.border} />
          <text transform={translate(8, 18)} fontSize={size} fontWeight={600} fill={theme.ink}>
            {name}
          </text>
          <text transform={translate(8, 38)} fontSize={size - 1} fill={theme.muted}>
            Jobs
          </text>
          <text transform={translate(col.w - 8, 38)} textAnchor="end" fontSize={size} fontWeight={600} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {money(c.jobs)}
          </text>
          <text transform={translate(8, 56)} fontSize={size - 1} fill={theme.muted}>
            Book
          </text>
          <text transform={translate(col.w - 8, 56)} textAnchor="end" fontSize={size} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {money(c.inBook)}
          </text>
          <text transform={translate(8, 75)} fontSize={size - 1} fontWeight={600} fill={theme.accent} opacity={agrees ? 1 : 0}>
            {g.narrow ? "Agrees" : "Agrees with the book"}
          </text>
          <text transform={translate(8, 75)} fontSize={size - 1} fontWeight={600} fill={theme.warning} opacity={agrees ? 0 : 1}>
            {`${g.narrow ? "Off" : "Differs by"} ${money(Math.abs(c.inBook - c.jobs))}`}
          </text>
        </g>
      );
    };

    const card = (p: Placed) => {
      const sheet = costs.sheets[p.index]!;
      const at = jobAt(sheet, end);
      const col = g.cols[p.stage]!;
      const id = ids[p.index]!;
      const open = state.expanded === p.index;
      const stage = STAGES[p.stage]!;
      // Drops on the next stage and the one before, never two stages away. Worked out when a drag starts.
      const targets = () =>
        [p.stage - 1, p.stage + 1]
          .filter((t) => t >= 0 && t < STAGES.length)
          .flatMap((t) => {
            const moved = withStage(state, p.index, STAGES[t]!);
            const c = g.cols[t]!;
            return moved ? [lazyDropTarget(d, { x: c.x, y: g.colTop, w: c.w, h: g.cardsTop - g.colTop + areaH }, moved)] : [];
          });
      const narrow = g.narrow;
      const size = narrow ? 11 : 12;
      const rows: [string, string][] = [
        ["Materials", money(at.materials)],
        ["Labor", money(at.labor)],
        ["Overhead", money(at.overhead)],
        [sheet.sold ? `Sold ${shortDate(sheet.sold)}` : sheet.finished ? `Finished ${shortDate(sheet.finished)}` : "In process", sheet.price !== undefined ? money(sheet.price) : ""],
      ];
      // The card's text as drawn, in order, so its accessible name starts with what it shows (WCAG 2.5.3).
      const numberText = fit(sheet.number, narrow ? col.w - 16 : col.w / 2, size);
      const descriptionText = narrow ? "" : fit(sheet.description ?? "", col.w - 16, size - 1);
      const shown = [numberText, money(at.cost), descriptionText, ...(open ? rows.flatMap(([label, value]) => [fit(label, col.w / 2, size - 1.5), value]) : [])].filter(Boolean);
      return (
        <g
          id={id}
          transform={translate(col.x, p.y)}
          dragologyZIndex={z(id)}
          data-entrypad-job={String(p.index)}
          {...(editable && {
            ...DRAG_HANDLE,
            ...KEEP_CLICKS,
            tabIndex: 0,
            role: "button",
            "data-entrypad-aria-label": `${shown.join(" ")}, in ${STAGE_ACCOUNT[stage]}`,
            "data-entrypad-aria-expanded": open ? "true" : "false",
            "aria-describedby": HINT_ID,
            dragologyOnDrag: () => d.closest(targets()).whenFar(state).withFloating(),
          })}
        >
          {/* A card that can be moved is named by its label, which starts with the text it shows (WCAG 2.5.3); a title would add text the name lacks. */}
          {editable ? null : <title>{`${sheet.number}${sheet.description ? `, ${sheet.description}` : ""}: ${STAGE_ACCOUNT[stage]}, cost ${money(at.cost)}`}</title>}
          <rect width={col.w} height={p.h} rx={6} fill={theme.surface} stroke={draggedId === id ? theme.accent : theme.border} strokeWidth={1.25} />
          <line x1={8} x2={col.w - 8} y1={CARD_H} y2={CARD_H} stroke={theme.border} strokeWidth={0.75} opacity={open ? 1 : 0} />
          {/* One text element, its parts spaced, so the text a checker reads off the card is the start of its label. */}
          <text fontSize={size} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            <tspan x={8} y={17} fontWeight={600}>
              {numberText}
            </tspan>{" "}
            <tspan x={col.w - 8} y={narrow ? 34 : 17} textAnchor="end">
              {money(at.cost)}
            </tspan>{" "}
            <tspan x={8} y={34} fontSize={size - 1} fill={theme.muted}>
              {descriptionText}
            </tspan>
            {rows.map(([label, value], k) => (
              <tspan>
                {" "}
                <tspan x={8} y={CARD_H + 13 + k * DETAIL_H} fontSize={size - 1.5} fill={theme.muted}>
                  {open ? fit(label, col.w / 2, size - 1.5) : ""}
                </tspan>{" "}
                <tspan x={col.w - 8} y={CARD_H + 13 + k * DETAIL_H} fontSize={size - 1.5} textAnchor="end">
                  {open ? value : ""}
                </tspan>
              </tspan>
            ))}
          </text>
        </g>
      );
    };

    const appliedEnd = barLeft + barW(costs.applied);
    const handleW = g.narrow ? 64 : 76;
    const caption = `At ${shortDate(end)}, ${end.slice(0, 4)} · Overhead ${formatRate(costs.rate)}`;
    const title = `${book.name ?? "Jobs"}: job costs`;
    const arrowY = g.colTop + 18;

    return (
      <g>
        <rect width={width} height={height} fill={theme.canvas} />
        <rect id="jc-frame" transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="jc-title" aria-hidden="true">
          <rect width={width} height={60} fill="none" />
          {frames ? <TitleBlock title={title} caption={caption} width={width} theme={theme} /> : titleBlock({ title, caption, width, theme })}
        </g>

        <g id="jc-raw" transform={translate(g.rm.x, g.rm.y)} aria-hidden="true">
          <title>{`Raw Materials: book ${money(rawInBook)}; materials issued to jobs ${money(issued)}`}</title>
          <rect width={g.rm.w} height={g.rm.h} rx={6} fill={theme.canvas} stroke={theme.border} />
          <text transform={translate(8, 18)} fontSize={g.narrow ? 10.5 : 12} fontWeight={600} fill={theme.ink}>
            Raw Materials
          </text>
          <text transform={translate(g.narrow ? 8 : 8, g.narrow ? 33 : 38)} fontSize={g.narrow ? 10 : 11} fill={theme.muted}>
            {g.narrow ? `Book ${money(rawInBook)} · issued to jobs ${money(issued)}` : "Book"}
          </text>
          <text transform={translate(g.rm.w - 8, 38)} textAnchor="end" fontSize={12} fill={theme.ink} opacity={g.narrow ? 0 : 1} style={{ fontVariantNumeric: "tabular-nums" }}>
            {g.narrow ? "" : money(rawInBook)}
          </text>
          <text transform={translate(8, 56)} fontSize={11} fill={theme.muted} opacity={g.narrow ? 0 : 1}>
            {g.narrow ? "" : "Issued to jobs"}
          </text>
          <text transform={translate(g.rm.w - 8, 56)} textAnchor="end" fontSize={12} fill={theme.ink} opacity={g.narrow ? 0 : 1} style={{ fontVariantNumeric: "tabular-nums" }}>
            {g.narrow ? "" : money(issued)}
          </text>
        </g>
        <g id="jc-arrows" aria-hidden="true">
          {(g.narrow ? [0, 1] : [-1, 0, 1]).map((i) => {
            const from = i < 0 ? g.rm.x + g.rm.w : g.cols[i]!.x + g.cols[i]!.w;
            const to = g.cols[i + 1]!.x;
            const mid = (from + to) / 2;
            return <path transform={translate(mid, arrowY)} d="M-3 -5 L2 0 L-3 5" fill="none" stroke={theme.muted} strokeWidth={1.5} />;
          })}
        </g>
        {head(0)}
        {head(1)}
        {head(2)}
        <g id="jc-empty" aria-hidden="true">
          {STAGES.map((_, i) => (
            <text transform={translate(g.cols[i]!.x + g.cols[i]!.w / 2, g.cardsTop + 26)} textAnchor="middle" fontSize={11} fill={theme.muted}>
              {cards.some((c) => c.stage === i) ? "" : "No jobs"}
            </text>
          ))}
        </g>
        {cards.map(card)}

        <g id="jc-overhead" transform={translate(0, ohTop)} aria-hidden="true">
          <text transform={translate(g.pad + 4, 4)} fontSize={12} fontWeight={600} fill={theme.ink}>
            Manufacturing Overhead
          </text>
          <text transform={translate(g.pad + 4, actualY - ohTop + 13)} fontSize={11} fill={theme.muted}>
            Actual
          </text>
          <text transform={translate(g.pad + 4, appliedY - ohTop + 13)} fontSize={11} fill={theme.muted}>
            Applied
          </text>
          <rect transform={translate(barLeft, actualY - ohTop)} width={barRight - barLeft} height={18} fill={theme.canvas} />
          <rect transform={translate(barLeft, appliedY - ohTop)} width={barRight - barLeft} height={18} fill={theme.canvas} />
          <text transform={translate(width - g.pad - 4, actualY - ohTop + 13)} textAnchor="end" fontSize={12} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {money(costs.actual)}
          </text>
        </g>
        <rect id="jc-bar-actual" transform={translate(barLeft, actualY)} width={barW(costs.actual)} height={18} fill={theme.accentSoft} stroke={theme.accent} strokeWidth={1} />
        <rect id="jc-bar-applied" transform={translate(barLeft, appliedY)} width={barW(costs.applied)} height={18} fill={theme.accent} />
        <text id="jc-applied" transform={translate(width - g.pad - 4, appliedY + 13)} textAnchor="end" fontSize={12} fill={theme.ink} aria-hidden="true" style={{ fontVariantNumeric: "tabular-nums" }}>
          {money(costs.applied)}
        </text>
        <g id="jc-result" transform={translate(g.pad + 4, ohTop + 94)} aria-hidden="true">
          <text fontSize={12} fontWeight={600} fill={theme.ink}>
            {under === 0 ? "Fully applied" : `${under > 0 ? "Underapplied" : "Overapplied"} ${money(Math.abs(under))}`}
          </text>
          <text transform={translate(0, 18)} fontSize={11} fill={theme.muted}>
            {fit(resultLines[0]!, width - 2 * g.pad - 8, 11)}
          </text>
          <text transform={translate(0, 35)} fontSize={11} fill={theme.muted}>
            {fit(g.narrow ? resultLines[1]! : bookText, width - 2 * g.pad - 8, 11)}
          </text>
          <text transform={translate(0, 52)} fontSize={11} fill={theme.muted}>
            {g.narrow ? fit(bookText, width - 2 * g.pad - 8, 11) : ""}
          </text>
        </g>
        <g
          id="jc-handle-rate"
          transform={translate(Math.max(barLeft + handleW / 2, Math.min(barRight, appliedEnd)), appliedY + 9)}
          dragologyZIndex={z("jc-handle-rate")}
          {...(editable && {
            "data-entrypad-handle": "rate",
            ...DRAG_HANDLE,
            ...KEEP_CLICKS,
            tabIndex: 0,
            role: "spinbutton",
            "aria-label": "Overhead rate",
            "aria-valuenow": rateNumber(costs.rate),
            "aria-valuemin": 0,
            "data-entrypad-aria-valuetext": formatRate(costs.rate),
            dragologyOnDrag: () => dragRate(d, state, settings, perCent, costs),
          })}
        >
          <title>{`Overhead rate, ${formatRate(costs.rate)}${editable ? ". Drag it, or press the arrow keys, to change the rate." : ""}`}</title>
          <rect transform={translate(-handleW / 2 - 2, -TARGET / 2)} width={handleW + 4} height={TARGET} fill="transparent" />
          <rect transform={translate(-handleW / 2, -11)} width={handleW} height={22} rx={11} fill={theme.surface} stroke={theme.accent} strokeWidth={1.5} />
          <text transform={translate(0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={theme.ink}>
            {handleText(costs.rate)}
          </text>
        </g>

        {squiggles.map((q) =>
          q.finding ? (
            <path
              id={q.id}
              data-entrypad-layer="diagnostics"
              data-code={q.finding.code}
              transform={translate(q.x, q.y)}
              d={squiggle(q.w)}
              fill="none"
              stroke={theme[q.finding.severity]}
              strokeWidth={1.25}
            >
              <title>{q.finding.message}</title>
            </path>
          ) : null,
        )}
      </g>
    );
  };
}

const DEFAULTS = defaultSettings();

/** Visually hidden, still read by screen readers. */
const SR_ONLY: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
  border: 0,
};

/** A figure as a screen reader should say it: "negative 680.00" rather than "(680.00)". */
const spoken = (cents: number) => (cents < 0 ? `negative ${formatCents(-cents, 2)}` : formatCents(cents, 2));

/**
 * The job costs as tables, for screen readers: Dragology lifts each figure
 * out of its group, so the drawing alone reads as loose numbers.
 */
function JobTables({ costs, book }: { costs: JobCosts; book: Book }) {
  const end = costs.end;
  const a = costs.accounts;
  const rows: [string, number | undefined, number][] = [
    ["Raw Materials", undefined, balanceAt(book, a["raw-materials"], end)],
    ["Work in Process", costs.atEnd.workInProcess, controlBalance(book, a["work-in-process"], a, end)],
    ["Finished Goods", costs.atEnd.finishedGoods, controlBalance(book, a["finished-goods"], a, end)],
    ["Cost of Goods Sold", costs.atEnd.costOfGoodsSold, controlBalance(book, a["cost-of-goods-sold"], a, end)],
  ];
  const d = costs.disposal;
  return (
    <>
      <table>
        <caption>{`Control accounts at ${shortDate(end)}, ${end.slice(0, 4)}, before disposing of overhead`}</caption>
        <thead>
          <tr>
            <th scope="col">Account</th>
            <th scope="col">Jobs</th>
            <th scope="col">Book</th>
            <th scope="col">Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, jobs, inBook]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{jobs === undefined ? "Not tracked by job" : spoken(jobs)}</td>
              <td>{spoken(inBook)}</td>
              <td>{jobs === undefined ? "" : inBook === jobs ? "None" : spoken(inBook - jobs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <caption>Job cost sheets</caption>
        <thead>
          <tr>
            <th scope="col">Job</th>
            <th scope="col">Description</th>
            <th scope="col">Materials</th>
            <th scope="col">Labor</th>
            <th scope="col">Overhead</th>
            <th scope="col">Cost</th>
            <th scope="col">Account</th>
          </tr>
        </thead>
        <tbody>
          {costs.sheets.map((sheet, i) => {
            const at = jobAt(sheet, end);
            return (
              <tr key={i}>
                <th scope="row">{sheet.number}</th>
                <td>{sheet.description ?? ""}</td>
                <td>{spoken(at.materials)}</td>
                <td>{spoken(at.labor)}</td>
                <td>{spoken(at.overhead)}</td>
                <td>{spoken(at.cost)}</td>
                <td>{STAGE_ACCOUNT[at.status]}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <table>
        <caption>{`Manufacturing Overhead at ${formatRate(costs.rate)}`}</caption>
        <tbody>
          <tr>
            <th scope="row">Actual</th>
            <td>{spoken(costs.actual)}</td>
          </tr>
          <tr>
            <th scope="row">Applied</th>
            <td>{spoken(costs.applied)}</td>
          </tr>
          <tr>
            <th scope="row">{costs.underapplied >= 0 ? "Underapplied" : "Overapplied"}</th>
            <td>{spoken(Math.abs(costs.underapplied))}</td>
          </tr>
          <tr>
            <th scope="row">To Work in Process</th>
            <td>{spoken(d.shares.workInProcess)}</td>
          </tr>
          <tr>
            <th scope="row">To Finished Goods</th>
            <td>{spoken(d.shares.finishedGoods)}</td>
          </tr>
          <tr>
            <th scope="row">To Cost of Goods Sold</th>
            <td>{spoken(d.shares.costOfGoodsSold)}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}

/**
 * ARIA states that change with the state go in `data-entrypad-aria-*`, which
 * Dragology never blends (it throws on two different strings), and are
 * copied to the real attributes here, as new elements arrive. The same as
 * the shared shell does on the a11y branch; this copy can go once that lands.
 */
function useAriaMirror(container: RefObject<Element | null>): void {
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const names = ["label", "expanded", "valuetext"];
    const sync = () => {
      for (const name of names) {
        for (const el of root.querySelectorAll(`[data-entrypad-aria-${name}]`)) {
          const value = el.getAttribute(`data-entrypad-aria-${name}`)!;
          if (el.getAttribute(`aria-${name}`) !== value) el.setAttribute(`aria-${name}`, value);
        }
      }
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: names.map((n) => `data-entrypad-aria-${n}`) });
    return () => observer.disconnect();
  }, [container]);
}

/**
 * Puts the focus back on an element after a change has drawn, for about a
 * second, if Dragology replaced it while animating and the focus fell to
 * the page. A deliberate move elsewhere is left alone.
 */
function useFocusKeeper(container: RefObject<Element | null>): (selector: string) => void {
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return useCallback(
    (selector: string) => {
      cancelAnimationFrame(frame.current);
      const until = performance.now() + 1000;
      let placed = false;
      const tick = () => {
        const el = container.current?.querySelector<HTMLElement | SVGElement>(selector);
        const active = document.activeElement;
        const lost = active === null || active === document.body || !active.isConnected;
        if (el && el !== active && (!placed || lost)) el.focus();
        if (el && document.activeElement === el) placed = true;
        if (performance.now() < until) frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    },
    [container],
  );
}

/** What a dropped state is, for telling whether the props that come back after a drop say the same. */
function signature(state: JState): string {
  return JSON.stringify([
    rateValueText(state.set.rate.data),
    state.set.jobs.map((j) => j.data.lines.map((l) => [l.kind, l.date])),
    state.expanded,
    state.book.entries.length,
  ]);
}

/**
 * Job costing at a glance: Raw Materials, Work in Process, Finished Goods
 * and Cost of Goods Sold, each with the jobs' total beside the book's
 * balance; a card for each job in the account it sits in, with its cost
 * sheet on Enter or a click; and Manufacturing Overhead as actual against
 * applied, with what is under- or overapplied and where it goes.
 *
 * Drag a card from Work in Process to Finished Goods, or on to Cost of
 * Goods Sold (or focus it and press the right arrow key), to add a
 * `finished` or `sold` line to the job; back again removes it. Drag the
 * rate handle along the applied bar, or use the arrow keys on it, to change
 * the overhead rate. `onChange` gets the edited rate and jobs, for
 * `jobChanges` to write back.
 */
export function JobCostFlow(props: JobCostFlowProps) {
  const { book, models, onChange, showDiagnostics = false, maxWidth = 1200, singlePointerDrags = true, touchScroll = true, staticPartsAsComponents = true, onDragStatus } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  useAriaMirror(wrapper);
  const focus = useFocusKeeper(wrapper);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [announce, setAnnounce] = useState("");
  const dropped = useRef<JState | null>(null);
  const lastDrag = useRef(0);

  const set = useMemo(() => jobSetOf(models), [models]);
  const complete = isComplete(set) && set.jobs.length > 0;
  const findings = useMemo(() => {
    if (!showDiagnostics || !complete) return [];
    const all = props.diagnostics ?? diagnoseModels(models, book, settings);
    return all.filter((f) => f.code.startsWith("job-"));
  }, [showDiagnostics, complete, props.diagnostics, models, book, settings]);

  const baseState = useMemo(() => {
    if (!complete) return undefined;
    const ready = set as Required<JobSet>;
    const costs = costsOf({ set: ready, book }, settings);
    const overheadMax = niceCeil(Math.max(costs.actual, costs.applied, 100) * 1.4);
    const open = expanded !== null && expanded < ready.jobs.length ? expanded : null;
    const { areaH } = placeCards(costs, open, 0);
    return { set: ready, book, expanded: open, axis: { overheadMax, areaH } } satisfies JState;
  }, [complete, set, book, settings, expanded]);
  // After a drop, the props that come back say what the dropped state said: hand Dragology that very state, so it doesn't spring again.
  const state = useMemo(() => {
    const was = dropped.current;
    if (was && baseState && signature(was) === signature(baseState)) return was;
    return baseState;
  }, [baseState]);
  // Only the props that come straight after a drop are matched with it.
  useEffect(() => {
    dropped.current = null;
  }, [baseState]);

  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const draggable = useMemo(
    () => makeDraggable(maxWidth, settings, findings, theme, staticPartsAsComponents, editable, () => onRender.current?.()),
    [maxWidth, settings, findings, theme, staticPartsAsComponents, editable],
  );

  if (!state) {
    const reason = !set.rate
      ? "No job costs to draw. Add an overhead-rate block and job blocks to draw them."
      : !set.jobs.length
        ? "No jobs to draw. Add a job block below the overhead rate."
        : "The job costs can't be drawn until the lines flagged in the text are fixed.";
    return (
      <div role="note" style={{ font: `13px/1.5 ${theme.font}`, color: theme.muted, padding: "12px 0" }}>
        {reason}
      </div>
    );
  }

  const g = geometry(maxWidth);
  const costs = costsOf(state, settings);
  const height = heightOf(g, state.axis.areaH);
  const label = `Job costs, ${book.name ?? "jobs"}`;

  if (props.staticRender) return staticSvg(draggable, state, g.width, height, theme, label);

  const change = (next: JState | undefined, message: string, selector: string) => {
    if (!next) return;
    focus(selector);
    setAnnounce(message);
    onChange?.(next.set);
  };
  const toggle = (index: number) => setExpanded((e) => (e === index ? null : index));

  const handlers = {
    onClick: (e: { target: EventTarget | null }) => {
      // A click that ends a drag isn't a click.
      if (performance.now() - lastDrag.current < 400) return;
      const job = closestWith(e.target, "entrypad-job")?.getAttribute("data-entrypad-job");
      if (job !== null && job !== undefined) toggle(Number(job));
    },
    onKeyDown: (e: KeyboardEvent) => {
      const job = closestWith(e.target, "entrypad-job")?.getAttribute("data-entrypad-job");
      if (job !== null && job !== undefined) {
        const index = Number(job);
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggle(index);
          return;
        }
        if (!editable) return;
        const now = STAGES.indexOf(jobAt(costs.sheets[index]!, costs.end).status);
        const to = e.key === "ArrowRight" ? now + 1 : e.key === "ArrowLeft" ? now - 1 : e.key === "Home" ? 0 : e.key === "End" ? STAGES.length - 1 : undefined;
        if (to === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        if (to < 0 || to >= STAGES.length || to === now) return;
        const number = costs.sheets[index]!.number;
        change(withStage(state, index, STAGES[to]!), `${number} moved to ${STAGE_ACCOUNT[STAGES[to]!]}`, `[data-entrypad-job="${index}"]`);
        return;
      }
      const handle = closestWith(e.target, "entrypad-handle")?.getAttribute("data-entrypad-handle");
      if (handle !== "rate" || !editable) return;
      const up = e.key === "ArrowUp" || e.key === "ArrowRight";
      const down = e.key === "ArrowDown" || e.key === "ArrowLeft";
      if (!up && !down) return;
      e.preventDefault();
      e.stopPropagation();
      const next = withRate(state, (up ? 1 : -1) * (e.shiftKey ? 10 : 1), settings);
      if (next) {
        const after = costsOf(next, settings);
        change(next, `Overhead rate ${formatRate(after.rate)}, applied ${spoken(after.applied)}`, '[data-entrypad-handle="rate"]');
      }
    },
  };

  return (
    <VisualShell label={label} theme={theme} singlePointerDrags={singlePointerDrags} touchScroll={touchScroll} onAbort={() => report("idle")} handlers={handlers}>
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%", position: "relative" }}>
          <DraggableRenderer<JState>
            key={epoch}
            draggable={draggable}
            state={state}
            width={g.width}
            height={height}
            onDropState={(s) => {
              lastDrag.current = performance.now();
              if (s.set === state.set) return;
              dropped.current = s;
              onChange?.(s.set);
            }}
            onDragStatus={(s) => {
              if (s.type === "dragging") lastDrag.current = performance.now();
              report(s.type);
            }}
          />
          <div style={SR_ONLY}>
            <p id={HINT_ID}>Drag a job card, or press the left or right arrow key, to move it a stage; Home and End move it to the first or last. Enter shows or hides its cost sheet.</p>
            <JobTables costs={costs} book={state.book} />
          </div>
          <p role="status" style={SR_ONLY}>
            {announce}
          </p>
        </div>
      )}
    </VisualShell>
  );
}
