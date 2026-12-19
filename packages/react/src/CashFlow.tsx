import { cashFlow, cashFlowSections, defaultSettings } from "@entrypad/core";
import type {
  Book,
  CashActivity,
  CashClass,
  CashFlowItem,
  CashFlowMethod,
  CashFlowSection,
  Diagnostic,
  EntrypadSettings,
  EntryTag,
  FootNode,
  IndirectCashFlow,
  IndirectOperating,
} from "@entrypad/core";
import { DraggableRenderer, translate } from "dragology";
import type { Draggable, DragSpec, DragSpecBuilder, Svgx } from "dragology";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { useHighlight } from "./highlight.js";
import type { Highlight } from "./highlight.js";
import type { Theme } from "./theme.js";
import {
  closestWith,
  DRAG_HANDLE,
  entryAttrs,
  highlightHandlers,
  hitArea,
  KEEP_CLICKS,
  lazyDropTarget,
  mirroredAria,
  money,
  outOfTabOrder,
  resolveTheme,
  shownFigures,
  spokenMoney,
  staticSvg,
  useDragReporter,
  useLatest,
  useRedrawKey,
  useFindings,
  useFocusKeeper,
  MIN_TARGET,
  VisualShell,
} from "./visual.js";
import type { Box, InteractionProps, StaticProps, VisualProps } from "./visual.js";

export interface CashFlowProps extends Omit<VisualProps, "accounts">, InteractionProps, StaticProps {
  /** The method the statement opens with: the indirect method (the default) or the direct method. The on-screen switch changes it. */
  method?: CashFlowMethod;
  /** Called when the on-screen switch changes the method, so a page can keep track of what is shown (to export it, say). */
  onMethodChange?: (method: CashFlowMethod) => void;
  /**
   * Settings the statement follows (the `cashFlow` settings, such as
   * `cashFlow.inferSections` and, by the direct method,
   * `cashFlow.suppliersAndEmployees` and `cashFlow.reconciliation`; by the
   * indirect method, `cashFlow.supplemental`; and `display.footColumns` for
   * rounding). Defaults to the default settings.
   */
  settings?: EntrypadSettings;
  /** Show the method switch and the step-through buttons above the statement. On by default; exports leave them out. */
  controls?: boolean;
  /** Open the indirect method part way through its step-through, with this many adjustments shown. */
  step?: number;
}

interface CState {
  book: Book;
  highlight: Highlight | null;
  /** The entry whose section picker is open. */
  picking: string | null;
  /** By the direct method, the classes of operating cash opened to show their entries. */
  open: readonly string[];
  /** An entry moved into operating activities, whose class is open so its line stays in view. */
  reveal: string | null;
}

// Layout, in SVG user units.
const PAD = 24;
const MAX_W = 640;
const TITLE_H = 86;
const ROW_H = 20;
const HEAD_H = 28;
const GAP = 10;
const BASE = 14;
const INDENT = 14;
const DATE_W = 42;
/** Room for the open or closed mark before a class of operating cash. */
const MARK_W = 14;
/** Average advance of a 12px character of the text face: generous for wrapping, closer for underlines. */
const CH = 6.1;
const CH_TIGHT = 5.5;

const SECTION_NAMES: Record<CashFlowSection, string> = { operating: "Operating", investing: "Investing", financing: "Financing" };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const shortDate = (iso?: string) => (iso ? `${MONTHS[+iso.slice(5, 7) - 1]!.slice(0, 3)} ${+iso.slice(8, 10)}` : "");
const longDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** "For the month ended January 31, 2026", and the like, from the book's period. */
export function periodCaption(period?: { start: string; end: string }): string | undefined {
  if (!period) return undefined;
  const [sy, sm, sd] = period.start.split("-").map(Number) as [number, number, number];
  const [ey, em, ed] = period.end.split("-").map(Number) as [number, number, number];
  const months = (ey - sy) * 12 + em - sm + 1;
  if (sd === 1 && ed === lastDay(ey, em)) {
    const span = months === 1 ? "month" : months === 3 ? "quarter" : months === 12 ? "year" : undefined;
    if (span) return `For the ${span} ended ${longDate(period.end)}`;
  }
  return `For the period ${longDate(period.start)} to ${longDate(period.end)}`;
}

/** Splits a label into lines of at most `max` characters, at spaces. */
function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + 1 + word.length > max) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  out.push(line);
  if (out.length > MAX_LINES) {
    out.length = MAX_LINES;
    out[MAX_LINES - 1] += "…";
  }
  return out.map((l) => (l.length > max ? l.slice(0, Math.max(1, max - 1)) + "…" : l));
}

const MAX_LINES = 3;
const LINE_SLOTS = [0, 1, 2] as const;

type Style = "heading" | "item" | "class" | "line" | "subhead" | "total" | "grand" | "note";

interface Row {
  id: string;
  y: number;
  h: number;
  style: Style;
  label: string[];
  labelX: number;
  date?: string;
  /** Where the date starts, when the line is indented under a class. */
  dateX?: number;
  amount?: number;
  /** The column the amount is in: an entry under a class of operating cash is in the one to the left of the classes. */
  column?: "detail" | "inner" | "outer";
  /** A draggable line: the entry it stands for, and where it sits. */
  entryId?: string;
  section?: CashFlowSection;
  inferred?: boolean;
  /** A class of operating cash, or the class an entry's line is listed under. */
  classId?: string;
  /** For a class, whether it is open to show its entries. */
  expanded?: boolean;
  /** Its place in the indirect method's step-through. */
  step?: number;
  hidden?: boolean;
  current?: boolean;
  dim?: boolean;
  ruleAbove?: "inner" | "outer";
  doubleBelow?: boolean;
  /** For screen readers. */
  title: string;
  /** The label in full, before it is wrapped. */
  text: string;
}

interface Geometry {
  width: number;
  outerRight: number;
  innerRight: number;
  /** The right edge of the entries listed under a class of operating cash. */
  detailRight: number;
  amountWidth: number;
}

function geometry(maxWidth: number): Geometry {
  const width = Math.max(320, Math.min(MAX_W, Math.floor(maxWidth)));
  const outerRight = width - PAD;
  // On a phone the totals share the one amount column, set apart by weight and rules.
  if (width < 480) return { width, outerRight, innerRight: outerRight, detailRight: outerRight, amountWidth: 72 };
  return { width, outerRight, innerRight: outerRight - 100, detailRight: outerRight - 200, amountWidth: 100 };
}

const rightOf = (g: Geometry, column: Row["column"]) => (column === "outer" ? g.outerRight : column === "detail" ? g.detailRight : g.innerRight);

export interface CashFlowLayout {
  rows: Row[];
  /** The area of each section, the drop target for retagging. */
  sections: Record<CashFlowSection, Box>;
  /** Adjustments in the indirect method's step-through. */
  steps: number;
  height: number;
  geometry: Geometry;
}

interface Options {
  method: CashFlowMethod;
  at: number | undefined;
  settings: EntrypadSettings;
  /** How many adjustments are shown, or null for all of them. */
  step: number | null;
  geometry: Geometry;
  /** With touch-sized targets, each entry's row is at least this high, and never under 24 (WCAG 2.5.8). */
  targetSize?: number | undefined;
  /** By the direct method, the classes open to show their entries. */
  open: readonly string[];
  /** An entry whose class is open whatever `open` says. */
  reveal: string | null;
}

const netLabel = (section: CashFlowSection, total: number) => `Net cash ${total < 0 ? "used in" : "provided by"} ${section} activities`;

/**
 * An adjustment's part of its row id: its account's id, or the key core
 * gives a line kept apart from another under the same account, with its
 * colon made a double hyphen, which no account id holds.
 */
const adjustmentId = (l: { account: { id: string }; key?: string }) => (l.key ?? l.account.id).replace(/:/g, "--");

/** The indirect method's adjustments, in the order they are drawn. */
function indirectAdjustments(op: IndirectOperating) {
  return [
    ...op.adjustments.map((l) => ({ id: `cf-adj-${adjustmentId(l)}`, text: l.label ?? l.account.name, amount: l.amount })),
    ...op.currentAssets.map((l) => ({ id: `cf-ca-${l.account.id}`, text: `${l.amount < 0 ? "Increase" : "Decrease"} in ${l.account.name}`, amount: l.amount })),
    ...op.currentLiabilities.map((l) => ({ id: `cf-cl-${l.account.id}`, text: `${l.amount > 0 ? "Increase" : "Decrease"} in ${l.account.name}`, amount: l.amount })),
  ];
}

/**
 * The indirect method's operating section as a tree of figures: net income
 * (the income statement's, so fixed) plus total adjustments, with the
 * adjustments under their total. `prefix` keeps the reconciliation's ids
 * apart from the section's.
 */
function reconciliationTree(op: IndirectOperating, prefix: string): FootNode {
  const adjustments = indirectAdjustments(op).map((a) => ({ id: prefix + a.id.slice(3), value: a.amount }));
  const adjusted = adjustments.reduce((sum, a) => sum + a.value, 0);
  return {
    id: prefix === "cf-" ? "cf-total-operating" : `${prefix}total`,
    value: op.netIncome + adjusted,
    parts: [
      { id: `${prefix}net-income`, value: op.netIncome, fixed: true },
      ...(adjustments.length ? [{ id: `${prefix}total-adjustments`, value: adjusted, parts: adjustments }] : []),
    ],
  };
}

/**
 * The statement's figures as a tree keyed by row id, for footing: ending
 * cash over beginning cash and the net change, the net change over the
 * three sections, and each section over its lines. The indirect operating
 * section is net income plus total adjustments, with the adjustments under
 * their total; the direct one is its classes, each over its entries, and its
 * total is fixed, since the reconciliation beneath carries it too. Ending
 * cash (the balance sheet's cash) is the root and net income (the income
 * statement's) is fixed, so both keep their own rounding.
 */
function cashFlowTree(flow: ReturnType<typeof cashFlow>, ids: ItemIds): FootNode {
  const sections = cashFlowSections.map((section): FootNode => {
    if (flow.method === "indirect" && section === "operating") return reconciliationTree(flow.operating, "cf-");
    if (flow.method === "direct" && section === "operating") {
      const op = flow.operating;
      return {
        id: "cf-total-operating",
        value: op.total,
        fixed: true,
        parts: op.classes.map((c) => ({ id: classRowId(c.class), value: c.total, parts: c.items.map((item) => ({ id: ids(item), value: item.amount })) })),
      };
    }
    const activity = flow[section] as CashActivity;
    return { id: `cf-total-${section}`, value: activity.total, parts: activity.items.map((item) => ({ id: ids(item), value: item.amount })) };
  });
  return {
    id: "cf-ending",
    value: flow.endingCash,
    parts: [
      { id: "cf-beginning", value: flow.beginningCash },
      { id: "cf-net-change", value: flow.netChange, parts: sections },
    ],
  };
}

/** The statement as rows, top to bottom. */
function layout(book: Book, o: Options): CashFlowLayout {
  const g = o.geometry;
  const flow = cashFlow(book, o.method, o.at, o.settings);
  const rows: Row[] = [];
  const sections = {} as Record<CashFlowSection, Box>;
  let y = TITLE_H;
  let steps = 0;
  let stepping = false;
  const money$ = (cents: number) => money(cents, book);
  const foot = o.settings.display?.footColumns !== false;
  const ids = itemIds(flow);
  // Every figure as shown, by row id: footed so each column adds up, unless the setting is off.
  const figures = shownFigures(cashFlowTree(flow, ids), book, foot);
  const reconciled = flow.method === "direct" && o.settings.cashFlow?.reconciliation !== false ? flow.reconciliation : undefined;
  // The reconciliation is footed on its own: its total is the operating total, fixed above, so it shows the same figure.
  if (reconciled) for (const [id, value] of shownFigures(reconciliationTree(reconciled, "cf-rec-"), book, foot)) figures.set(id, value);
  const fig = (id: string, exact: number) => figures.get(id) ?? exact;

  const add = (row: Omit<Row, "y" | "h" | "label" | "title"> & { text: string; title?: string; lines?: string[] }) => {
    const right = row.amount === undefined ? g.outerRight : rightOf(g, row.column) - g.amountWidth + 10;
    const max = Math.max(8, Math.floor((right - row.labelX) / (row.style === "heading" || row.style === "grand" ? CH + 0.5 : CH)));
    const label = row.lines ?? wrap(row.text, max);
    const pressable = row.entryId !== undefined || row.style === "class";
    const h = Math.max(Math.max(1, label.length) * ROW_H, pressable && o.targetSize ? Math.max(MIN_TARGET, o.targetSize) : 0);
    const { text, title, lines: _lines, ...rest } = row;
    const r: Row = { ...rest, y, h, label, text, title: title ?? (row.amount === undefined ? text : `${text}, ${spokenMoney(row.amount, book)}`) };
    rows.push(r);
    y += h;
    return r;
  };

  for (const section of cashFlowSections) {
    const top = y;
    y += section === "operating" ? 0 : GAP;
    add({ id: `cf-head-${section}`, style: "heading", text: `Cash flows from ${section} activities`, labelX: PAD, section, ...(stepping && { dim: true }) });
    y += HEAD_H - ROW_H;

    if (o.method === "indirect" && section === "operating") {
      const op = flow.operating as IndirectOperating;
      const netIncome = fig("cf-net-income", op.netIncome);
      add({ id: "cf-net-income", style: "line", text: "Net income", labelX: PAD + INDENT, amount: netIncome, column: "outer" });
      // While stepping through, the totals are the sums of the adjustments shown so far, as shown.
      const adjustments = indirectAdjustments(op).map((a) => ({ ...a, amount: fig(a.id, a.amount) }));
      steps = adjustments.length;
      const shown = o.step === null ? steps : Math.max(0, Math.min(steps, o.step));
      stepping = shown < steps;
      let sum = 0;
      if (adjustments.length) {
        add({
          id: "cf-adjustments",
          style: "subhead",
          text: "Adjustments to reconcile net income to net cash provided by operating activities:",
          labelX: PAD + INDENT,
        });
        adjustments.forEach((a, i) => {
          if (i < shown) sum += a.amount;
          add({
            ...a,
            style: "line",
            labelX: PAD + 2 * INDENT,
            column: "inner",
            step: i,
            ...(i >= shown && { hidden: true }),
            ...(o.step !== null && i === shown - 1 && { current: true }),
          });
        });
        add({ id: "cf-total-adjustments", style: "total", text: "Total adjustments", labelX: PAD + INDENT, amount: sum, column: "outer", ruleAbove: "inner" });
      }
      const total = netIncome + sum;
      add({
        id: "cf-total-operating",
        style: "total",
        text: stepping ? "Running total" : netLabel("operating", total),
        labelX: PAD,
        amount: total,
        column: "outer",
        ruleAbove: "outer",
      });
    } else {
      const activity = flow[section] as CashActivity;
      if (!activity.items.length) add({ id: `cf-none-${section}`, style: "note", text: `No ${section} activities`, labelX: PAD + INDENT, ...(stepping && { dim: true }) });
      const addItem = (item: CashFlowItem, under?: CashClass) => {
        const id = ids(item);
        const indent = under ? INDENT : 0;
        add({
          id,
          style: "item",
          text: item.memo ?? "No memo",
          title: `${shortDate(item.date) || "No date"}, ${item.memo ?? "no memo"}: cash ${item.amount < 0 ? "paid" : "received"} ${money$(Math.abs(fig(id, item.amount)))}, ${under ? `${under.label.toLowerCase()}, ` : ""}${section} activities${item.inferred ? " (inferred)" : ""}`,
          labelX: PAD + INDENT + indent + DATE_W,
          ...(under && { dateX: PAD + INDENT + indent, classId: under.class }),
          date: shortDate(item.date),
          amount: fig(id, item.amount),
          column: under ? "detail" : "inner",
          entryId: item.entryId,
          section,
          ...(item.inferred && { inferred: true }),
          ...(stepping && { dim: true }),
        });
      };
      if (flow.method === "direct" && section === "operating") {
        // The classes of operating cash, each opening to the entries in it.
        for (const c of flow.operating.classes) {
          const label = c.label;
          const amount = fig(classRowId(c.class), c.total);
          const expanded = o.open.includes(c.class) || (o.reveal !== null && c.items.some((i) => i.entryId === o.reveal));
          const entries = `${c.items.length} ${c.items.length === 1 ? "entry" : "entries"}`;
          add({
            id: classRowId(c.class),
            style: "class",
            text: label,
            // Which key to press only where a keyboard is likely: a target size means a touch layout.
            title: `${label}, ${spokenMoney(amount, book)}, ${entries}.${o.targetSize ? "" : ` Press Enter to ${expanded ? "hide" : "show"} them.`}`,
            labelX: PAD + INDENT + MARK_W,
            amount,
            column: "inner",
            classId: c.class,
            ...(expanded && { expanded: true }),
          });
          if (expanded) for (const item of c.items) addItem(item, c);
        }
      } else for (const item of activity.items) addItem(item);
      if (activity.items.length) {
        add({
          id: `cf-total-${section}`,
          style: "total",
          text: netLabel(section, activity.total),
          labelX: PAD,
          amount: fig(`cf-total-${section}`, activity.total),
          column: "outer",
          ruleAbove: "inner",
          ...(stepping && { dim: true }),
        });
      }
    }
    sections[section] = { x: 0, y: top, width: g.width, height: y - top };
  }

  const dim = stepping ? { dim: true } : {};
  y += GAP;
  add({ id: "cf-net-change", style: "total", text: `Net ${flow.netChange < 0 ? "decrease" : "increase"} in cash`, labelX: PAD, amount: fig("cf-net-change", flow.netChange), column: "outer", ruleAbove: "outer", ...dim });
  add({ id: "cf-beginning", style: "line", text: "Cash at beginning of period", labelX: PAD, amount: fig("cf-beginning", flow.beginningCash), column: "outer", ...dim });
  add({ id: "cf-ending", style: "grand", text: "Cash at end of period", labelX: PAD, amount: fig("cf-ending", flow.endingCash), column: "outer", ruleAbove: "outer", doubleBelow: true, ...dim });

  // By the direct method, the reconciliation of net income to net cash from operating activities, as a separate schedule.
  if (reconciled) {
    const total = fig("cf-rec-total", reconciled.total);
    const direction = total < 0 ? "used in" : "provided by";
    y += GAP + 4;
    add({ id: "cf-head-reconciliation", style: "heading", text: `Reconciliation of net income to net cash ${direction} operating activities`, labelX: PAD });
    y += HEAD_H - ROW_H;
    add({ id: "cf-rec-net-income", style: "line", text: "Net income", labelX: PAD + INDENT, amount: fig("cf-rec-net-income", reconciled.netIncome), column: "outer" });
    const adjustments = indirectAdjustments(reconciled).map((a) => ({ ...a, id: `cf-rec-${a.id.slice(3)}` }));
    if (adjustments.length) {
      add({ id: "cf-rec-adjustments", style: "subhead", text: `Adjustments to reconcile net income to net cash ${direction} operating activities:`, labelX: PAD + INDENT });
      for (const a of adjustments) add({ id: a.id, style: "line", text: a.text, labelX: PAD + 2 * INDENT, amount: fig(a.id, a.amount), column: "inner" });
      const adjusted = adjustments.reduce((sum, a) => sum + fig(a.id, a.amount), 0);
      add({ id: "cf-rec-total-adjustments", style: "total", text: "Total adjustments", labelX: PAD + INDENT, amount: adjusted, column: "outer", ruleAbove: "inner" });
    }
    add({ id: "cf-rec-total", style: "total", text: netLabel("operating", total), labelX: PAD, amount: total, column: "outer", ruleAbove: "outer", doubleBelow: true });
  }

  // By the indirect method, the interest and income taxes paid, which US GAAP asks to be disclosed (ASC 230-10-50-2).
  const supplemental = flow.method === "indirect" && o.settings.cashFlow?.supplemental !== false ? (flow as IndirectCashFlow).supplemental : undefined;
  if (supplemental && (supplemental.interestPaid !== 0 || supplemental.incomeTaxesPaid !== 0)) {
    y += GAP + 4;
    add({ id: "cf-head-supplemental", style: "heading", text: "Supplemental cash flow information", labelX: PAD, ...dim });
    y += HEAD_H - ROW_H;
    add({ id: "cf-interest-paid", style: "line", text: "Interest paid", labelX: PAD + INDENT, amount: supplemental.interestPaid, column: "inner", ...dim });
    add({ id: "cf-income-taxes-paid", style: "line", text: "Income taxes paid, net of refunds", labelX: PAD + INDENT, amount: supplemental.incomeTaxesPaid, column: "inner", ...dim });
  }

  if (flow.nonCashActivities.length) {
    y += GAP + 4;
    add({ id: "cf-head-noncash", style: "heading", text: "Noncash investing and financing activities", labelX: PAD, ...dim });
    y += HEAD_H - ROW_H;
    for (const a of flow.nonCashActivities) {
      add({
        id: `cf-noncash-${a.entryId}`,
        style: "note",
        text: a.memo ?? "No memo",
        labelX: PAD + INDENT + DATE_W,
        date: shortDate(a.date),
        amount: a.amount,
        column: "inner",
        ...dim,
      });
    }
  }
  return { rows, sections, steps, height: y + PAD, geometry: g };
}

/**
 * The statement as a table, for screen readers: every row as drawn with all
 * of its adjustments shown, each with its amount, negatives read as
 * "negative". By the direct method the classes of operating cash are rows,
 * with their entries listed when a class is open.
 */
function CashFlowTable({ rows, book, method }: { rows: readonly Row[]; book: Book; method: CashFlowMethod }) {
  const caption = [book.name, `Statement of cash flows, ${method} method`, periodCaption(book.period)].filter((x) => x).join(", ");
  return (
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Line</th>
          <th scope="col">Amount</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <th scope="row">{r.date ? `${r.date}, ${r.text}` : r.text}</th>
            <td>{r.amount === undefined ? "" : spokenMoney(r.amount, book)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The id of an entry's line on the statement. An entry whose cash is split
 * between sections has a line in each, told apart by the section, and one
 * whose operating cash is in more than one class (by the direct method) a
 * line in each of those, told apart by the class.
 */
export const cashItemId = (entryId: string, section?: CashFlowSection, cashClass?: string) =>
  `cf-item-${entryId}${section ? `-${section}` : ""}${cashClass ? `-${cashClass}` : ""}`;

/** The id of a class of operating cash's line. */
const classRowId = (c: string) => `cf-class-${c}`;

type ItemIds = (item: CashFlowItem) => string;

/** The ids of a statement's entry lines (see `cashItemId`). */
function itemIds(flow: ReturnType<typeof cashFlow>): ItemIds {
  const classes = new Map<string, number>();
  if (flow.method === "direct") for (const i of flow.operating.items) classes.set(i.entryId, (classes.get(i.entryId) ?? 0) + 1);
  return (item) => cashItemId(item.entryId, item.split ? item.section : undefined, item.class && (classes.get(item.entryId) ?? 0) > 1 ? item.class : undefined);
}

const isSection = (tag: EntryTag): tag is CashFlowSection => (cashFlowSections as readonly string[]).includes(tag);

/** A copy of the book with an entry's cash flow tag set to `section`, its other tags kept. */
export function retag(book: Book, entryId: string, section: CashFlowSection): Book {
  return {
    ...book,
    entries: book.entries.map((e) => (e.id !== entryId ? e : { ...e, tags: [...(e.tags ?? []).filter((t) => !isSection(t)), section] })),
  };
}

interface TitleProps {
  name: string;
  caption: string;
  width: number;
  theme: Theme;
}

/** The heading, which never moves. As a memoised component it is opaque to Dragology, so it isn't walked or blended on every frame. */
const TitleBlock = memo(function TitleBlock(props: TitleProps) {
  return <g ref={outOfTabOrder}>{titleBlock(props)}</g>;
});

function titleBlock({ name, caption, width, theme }: TitleProps): Svgx {
  return (
    <g>
      <text transform={translate(width / 2, 34)} textAnchor="middle" fontFamily={theme.headingFont} fontSize={16} fontWeight={600} fill={theme.ink}>
        {name}
      </text>
      <text transform={translate(width / 2, 53)} textAnchor="middle" fontSize={13} fontWeight={600} fill={theme.ink}>
        Statement of Cash Flows
      </text>
      <text transform={translate(width / 2, 70)} textAnchor="middle" fontSize={12} fill={theme.muted}>
        {caption}
      </text>
    </g>
  );
}

const PICK_W = 318;
/** The smallest a target may be in either direction (WCAG 2.5.8). */
const TARGET = 24;

function makeDraggable(
  options: Omit<Options, "geometry" | "open" | "reveal">,
  g: Geometry,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
): Draggable<CState> {
  const hints = new Map(findings.filter((f) => f.code === "inferred-cash-section" && f.target.entry).map((f) => [f.target.entry!, f]));
  return ({ state, d, draggedId }) => {
    const book = state.book;
    const { rows, sections, height } = layout(book, { ...options, open: state.open, reveal: state.reveal, geometry: g });
    const width = g.width;
    const z = (id: string) => (draggedId === id ? "/1" : false);

    const retagSpec = (row: Row): DragSpec<CState> =>
      d
        .closest(
          cashFlowSections
            .filter((s) => s !== row.section)
            // A line moved into operating activities keeps its class open, so it stays in view.
            .map((s) => lazyDropTarget(d as DragSpecBuilder<CState>, sections[s], { ...state, book: retag(book, row.entryId!, s), picking: null, reveal: row.entryId! })),
        )
        .whenFar(state)
        .withFloating();

    const drawRow = (row: Row): Svgx => {
      const draggable = editable && row.entryId !== undefined;
      const toggle = row.style === "class";
      const lit = (row.entryId !== undefined && state.highlight?.entry === row.entryId) || (state.highlight?.rows?.includes(row.id) ?? false);
      const picked = row.entryId !== undefined && state.picking === row.entryId;
      const strong = row.style === "heading" || row.style === "total" || row.style === "grand";
      const amountRight = rightOf(g, row.column);
      // Rows outside the current step are set back in the muted colour rather than faded, so they stay readable (4.5:1).
      const fill = row.style === "note" || row.dim ? theme.muted : theme.ink;
      const rule = row.dim ? theme.muted : theme.ink;
      return (
        <g
          id={row.id}
          transform={translate(0, row.y)}
          opacity={row.hidden ? 0 : 1}
          dragologyZIndex={z(row.id)}
          {...(row.hidden && { "aria-hidden": "true" })}
          {...(row.entryId !== undefined && entryAttrs(row.entryId))}
          {...(toggle && {
            "data-entrypad-cash-class": row.classId,
            tabIndex: 0,
            role: "button",
            // "true" or "false", two strings, so it goes through a data attribute (see mirroredAria).
            ...mirroredAria("expanded", row.expanded ? "true" : "false"),
          })}
          {...(draggable && {
            ...DRAG_HANDLE,
            ...KEEP_CLICKS,
            "data-entrypad-cash-item": row.entryId,
            tabIndex: 0,
            role: "button",
            // "true" or "false", two strings, so it goes through a data attribute (see mirroredAria).
            ...mirroredAria("expanded", picked ? "true" : "false"),
            dragologyOnDrag: () => retagSpec(row),
          })}
        >
          <title>{draggable && !options.targetSize ? `${row.title}. Press Enter to move it to another section.` : row.title}</title>
          {/* At least 24 tall to point at (WCAG 2.5.8); it reaches down under the next row, which covers it there. */}
          {(draggable || toggle) && hitArea(PAD - 8, 0, width - 2 * PAD + 16, Math.max(row.h, TARGET))}
          <rect
            transform={translate(PAD - 8, 0)}
            width={width - 2 * PAD + 16}
            height={row.h}
            rx={3}
            fill={picked || lit || row.current || draggedId === row.id ? theme.accentSoft : "transparent"}
            stroke={picked ? theme.accent : "none"}
          />
          {/* Closed and open marks, both always drawn, one shown: a path's shape can't change between states. */}
          {toggle && (
            <path transform={translate(PAD + INDENT + 2, BASE - 4)} d="M0 -4L5 0L0 4Z" fill={theme.muted} opacity={row.expanded ? 0 : 1} />
          )}
          {toggle && (
            <path transform={translate(PAD + INDENT + 4.5, BASE - 4)} d="M-4 -2.5L4 -2.5L0 2.5Z" fill={theme.muted} opacity={row.expanded ? 1 : 0} />
          )}
          {row.date !== undefined && (
            <text transform={translate(row.dateX ?? PAD + INDENT, BASE)} fontSize={11.5} fill={theme.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {row.date}
            </text>
          )}
          {/* Always the same number of lines, without ids: an id would lift a
              line out of the row (Dragology puts every element with an id in a layer
              of its own), so it couldn't be grabbed. */}
          {LINE_SLOTS.map((i) => (
            <text
              transform={translate(row.labelX, BASE + i * ROW_H)}
              fontSize={row.style === "heading" ? 12.5 : 12}
              fontWeight={strong ? 600 : 400}
              fill={fill}
              {...(row.style === "note" && { fontStyle: "italic" })}
            >
              {row.label[i] ?? ""}
            </text>
          ))}
          {row.amount !== undefined && (
            <text
              transform={translate(amountRight, BASE + (row.label.length - 1) * ROW_H)}
              textAnchor="end"
              fontSize={12}
              fontWeight={strong ? 600 : 400}
              fill={row.dim || row.column === "detail" ? theme.muted : theme.ink}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {money(row.amount, book)}
            </text>
          )}
          {row.ruleAbove !== undefined && (
            <line
              x1={(row.ruleAbove === "outer" ? g.outerRight : g.innerRight) - g.amountWidth + 18}
              x2={row.ruleAbove === "outer" ? g.outerRight : g.innerRight}
              y1={1}
              y2={1}
              stroke={rule}
              strokeWidth={0.75}
            />
          )}
          {row.doubleBelow && (
            <path
              d={`M${g.outerRight - g.amountWidth + 18} ${row.h - 1}H${g.outerRight}M${g.outerRight - g.amountWidth + 18} ${row.h + 1.5}H${g.outerRight}`}
              stroke={rule}
              strokeWidth={0.75}
              fill="none"
            />
          )}
        </g>
      );
    };

    // Inferred sections: a dotted underline under the memo, in the hint colour.
    const marks: Svgx[] = [];
    for (const row of rows) {
      const finding = row.inferred && row.entryId !== undefined ? hints.get(row.entryId) : undefined;
      if (!finding) continue;
      const w = Math.min(row.label[0]!.length * CH_TIGHT, g.innerRight - g.amountWidth - row.labelX);
      marks.push(
        <path
          id={`dx-cf-${row.id.slice("cf-item-".length)}`}
          data-entrypad-layer="diagnostics"
          data-code={finding.code}
          transform={translate(row.labelX, row.y + BASE + 3.5)}
          d={`M0 0H${Math.max(12, w)}`}
          fill="none"
          stroke={theme[finding.severity]}
          strokeWidth={1.1}
          strokeDasharray="1 2.5"
          strokeLinecap="round"
          opacity={row.dim ? 0.35 : 1}
        >
          <title>{finding.message}</title>
        </path>,
      );
    }

    // The section picker, under the line it moves.
    const pickedRow = state.picking === null ? undefined : rows.find((r) => r.entryId === state.picking);
    const picker = pickedRow && editable && (
      <g
        id="cf-picker"
        transform={translate(Math.max(PAD - 8, Math.min(pickedRow.labelX - DATE_W, width - PAD + 8 - PICK_W)), pickedRow.y + pickedRow.h + 2)}
        dragologyZIndex={3}
      >
        <rect width={PICK_W} height={36} rx={6} fill={theme.surface} stroke={theme.accent} />
        <text transform={translate(12, 22)} fontSize={12} fill={theme.muted}>
          Move to
        </text>
        {cashFlowSections.map((s, i) => {
          const current = pickedRow.section === s;
          return (
            <g
              id={`cf-pick-${s}`}
              transform={translate(64 + i * 82, 7)}
              data-entrypad-section={s}
              tabIndex={0}
              role="button"
              {...(current && { "aria-pressed": "true" })}
            >
              <title>{current && !pickedRow.inferred ? `Keep in ${s} activities` : `Move to ${s} activities`}</title>
              {hitArea(0, -1, 76, TARGET)}
              <rect width={76} height={22} rx={11} fill={current ? theme.accentSoft : theme.canvas} stroke={current ? theme.accent : theme.border} />
              <text transform={translate(38, 15)} textAnchor="middle" fontSize={12} fill={theme.ink}>
                {SECTION_NAMES[s]}
              </text>
            </g>
          );
        })}
      </g>
    );

    return (
      <g>
        <rect width={width} height={height} fill={theme.canvas} />
        <rect transform={translate(8, 8)} width={width - 16} height={height - 16} rx={8} fill={theme.surface} stroke={theme.border} />
        <g id="cf-title">
          <rect width={width} height={TITLE_H} fill="none" />
          {frames ? (
            <TitleBlock name={book.name ?? "Statement of cash flows"} caption={periodCaption(book.period) ?? ""} width={width} theme={theme} />
          ) : (
            titleBlock({ name: book.name ?? "Statement of cash flows", caption: periodCaption(book.period) ?? "", width, theme })
          )}
        </g>
        {rows.map(drawRow)}
        <g id="cf-diagnostics" data-entrypad-layer="diagnostics" dragologyZIndex={2}>
          {marks}
        </g>
        {picker}
      </g>
    );
  };
}

const DEFAULTS = defaultSettings();
const isActivation = (e: KeyboardEvent) => e.key === "Enter" || e.key === " ";

/** The findings the statement draws: a hint on each item whose section was inferred. */
const drawnHere = (f: Diagnostic) => f.code === "inferred-cash-section" && f.target.entry !== undefined;

/**
 * The statement of cash flows: operating, investing and financing
 * activities, then the net change, beginning and ending cash. The indirect
 * method starts from net income and can be stepped through one adjustment
 * at a time (the buttons, or the left and right arrow keys). Drag a cash
 * entry's line to another section to tag it for that section, or focus it,
 * press Enter and choose one. In a whole-dollar book every column adds up
 * as shown, unless `display.footColumns` is off in `settings`.
 */
export function CashFlow(props: CashFlowProps) {
  const {
    book,
    onBookChange,
    showDiagnostics = false,
    at,
    maxWidth = 1200,
    controls = true,
    staticPartsAsComponents = true,
    animateChanges = true,
    singlePointerDrags = true,
    touchScroll = true,
    onDragStatus,
  } = props;
  const theme = resolveTheme(props.theme);
  const settings = props.settings ?? DEFAULTS;
  const [method, setMethod] = useState<CashFlowMethod>(props.method ?? "indirect");
  useEffect(() => {
    if (props.method) setMethod(props.method);
  }, [props.method]);
  const [step, setStep] = useState<number | null>(props.step ?? null);
  // An open picker belongs to the book it was opened on: once the book
  // changes, the entry it names may be another one, so it closes.
  const [pick, setPick] = useState<{ entryId: string; book: Book } | null>(null);
  const picking = pick?.book === book ? pick.entryId : null;
  const setPicking = (entryId: string | null) => setPick(entryId === null ? null : { entryId, book });
  // By the direct method, the classes of operating cash opened to show their entries.
  const [opened, setOpened] = useState<readonly string[]>([]);
  const [reveal, setReveal] = useState<string | null>(null);
  const findings = useFindings(book, props.diagnostics, showDiagnostics, drawnHere);
  const store = useHighlight();
  const report = useDragReporter(store, onDragStatus);
  const editable = onBookChange !== undefined && !props.staticRender;
  const wrapper = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(wrapper);
  const [announcement, setAnnouncement] = useState("");

  const g = geometry(maxWidth);
  const shownStep = method === "indirect" ? step : null;
  const options = { method, at, settings, step: shownStep, targetSize: props.targetSize };
  const built = useMemo(() => layout(book, { ...options, open: opened, reveal, geometry: g }), [book, method, at, settings, shownStep, g.width, props.targetSize, opened, reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  const steps = built.steps;
  // For screen readers, the whole statement, whatever step the drawing is at.
  const readRows = useMemo(
    () => (shownStep === null ? built.rows : layout(book, { ...options, step: null, open: opened, reveal, geometry: g }).rows),
    [built, shownStep], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const placedSection = (entryId: string) => built.rows.find((r) => r.entryId === entryId);
  const itemSelector = (entryId: string) => `[data-entrypad-cash-item="${entryId}"]`;

  const open = (entryId: string) => {
    if (picking === entryId) return setPicking(null);
    const row = placedSection(entryId);
    const first = cashFlowSections.find((s) => s !== row?.section) ?? "operating";
    focus(`[data-entrypad-section="${first}"]`);
    setPicking(entryId);
  };
  const close = () => {
    setPicking(null);
    // The entry's first line, when its cash is split between sections.
    if (picking) focus(itemSelector(picking));
  };
  const choose = (section: CashFlowSection) => {
    const id = picking;
    const row = id ? placedSection(id) : undefined;
    if (!id || !row || (row.section === section && !row.inferred)) return close();
    setPicking(null);
    // The indirect method doesn't list operating cash line by line, so a line
    // moved there goes, and the focus moves on to the next line instead.
    // Otherwise the focus follows the line to its new section, where Dragology may draw it anew.
    const listed = !(method === "indirect" && section === "operating");
    const others = built.rows.filter((r) => r.entryId !== undefined && r.entryId !== id);
    const next = listed ? row : (others.find((r) => r.y > row.y) ?? others.at(-1));
    focus(next ? itemSelector(next.entryId!) : '[data-entrypad-method="indirect"]');
    setAnnouncement(`Moved to ${section} activities.${listed ? "" : " The indirect method reports it within net income and its adjustments."}`);
    // By the direct method its class opens, so the line stays in view.
    if (listed) setReveal(id);
    onBookChange?.(retag(book, id, section));
  };
  /** Opens or closes a class of operating cash. The focus stays on its line. */
  const toggle = (c: string) => {
    const row = built.rows.find((r) => r.style === "class" && r.classId === c);
    if (!row) return;
    setPicking(null);
    if (row.expanded) {
      setOpened(opened.filter((x) => x !== c));
      // A line moved into this class no longer keeps it open.
      if (built.rows.some((r) => r.entryId === reveal && r.classId === c)) setReveal(null);
    } else setOpened([...opened, c]);
    focus(`[data-entrypad-cash-class="${c}"]`);
  };
  const moveStep = (by: number) => {
    if (method !== "indirect" || !steps) return;
    setStep((s) => {
      const next = (s ?? (by > 0 ? -1 : steps)) + by;
      return Math.max(0, Math.min(steps, next));
    });
  };
  /** Starts or ends the step-through. The button pressed goes away, so the focus moves to the one that takes its place. */
  const startStepping = () => {
    setStep(0);
    focus('[data-entrypad-step="next"]');
  };
  const showAll = () => {
    setStep(null);
    focus('[data-entrypad-step="start"]');
  };

  const handlers = {
    ...highlightHandlers(store),
    onClick: (e: { target: EventTarget | null }) => {
      const section = closestWith(e.target, "entrypad-section")?.getAttribute("data-entrypad-section");
      if (section) return choose(section as CashFlowSection);
      const cashClass = closestWith(e.target, "entrypad-cash-class")?.getAttribute("data-entrypad-cash-class");
      if (cashClass) return toggle(cashClass);
      const item = closestWith(e.target, "entrypad-cash-item")?.getAttribute("data-entrypad-cash-item");
      if (item && editable) return open(item);
      if (picking) setPicking(null);
    },
    onKeyDown: (e: KeyboardEvent) => {
      const chip = closestWith(e.target, "entrypad-section");
      const item = closestWith(e.target, "entrypad-cash-item")?.getAttribute("data-entrypad-cash-item");
      const cashClass = closestWith(e.target, "entrypad-cash-class")?.getAttribute("data-entrypad-cash-class");
      if (cashClass && isActivation(e)) toggle(cashClass);
      else if (chip) {
        const section = chip.getAttribute("data-entrypad-section") as CashFlowSection;
        if (isActivation(e)) choose(section);
        else if (e.key === "Escape") close();
        else if (e.key.startsWith("Arrow")) {
          const by = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
          const i = (cashFlowSections.indexOf(section) + by + cashFlowSections.length) % cashFlowSections.length;
          wrapper.current?.querySelector<SVGElement>(`[data-entrypad-section="${cashFlowSections[i]}"]`)?.focus();
        } else return;
      } else if (item && isActivation(e) && editable) open(item);
      else if (e.key === "Escape" && picking) close();
      else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && method === "indirect" && steps && !(e.target instanceof HTMLSelectElement)) {
        moveStep(e.key === "ArrowRight" ? 1 : -1);
      } else return;
      e.preventDefault();
      // Keep the keys this visual uses from also stepping a page's entries.
      e.stopPropagation();
    },
  };

  const draggable = useMemo(
    () => makeDraggable(options, g, findings, theme, staticPartsAsComponents, editable),
    [method, at, settings, shownStep, g.width, props.targetSize, findings, theme, staticPartsAsComponents, editable], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const state = useMemo<CState>(() => ({ book, highlight: store.value, picking, open: opened, reveal }), [book, store.value, picking, opened, reveal]);

  const stepping = method === "indirect" && step !== null;
  const button = (pressed?: boolean, unavailable?: boolean): CSSProperties => ({
    font: `13px/1.3 ${theme.font}`,
    padding: "4px 11px",
    border: `1px solid ${pressed ? theme.accent : theme.border}`,
    background: pressed ? theme.accentSoft : theme.surface,
    color: unavailable ? theme.muted : theme.ink,
    borderRadius: 6,
    cursor: unavailable ? "default" : "pointer",
  });

  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const dropped = useLatest((s: CState) => {
    if (s.book === book) return;
    setReveal(s.reveal);
    onBookChange?.(s.book);
  });
  const status = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));
  const redraw = useRedrawKey([book, at], animateChanges);

  if (props.staticRender) return staticSvg(draggable, state, g.width, built.height, theme, `Statement of cash flows, ${method} method`);

  return (
    <VisualShell
      label={`Statement of cash flows, ${method} method`}
      theme={theme}
      singlePointerDrags={singlePointerDrags}
      touchScroll={touchScroll}
      fingerDrags={props.fingerDrags}
      onAbort={() => report("idle")}
      handlers={handlers}
      screenReader={<CashFlowTable rows={readRows} book={book} method={method} />}
      {...(editable && { announce: announcement })}
    >
      {(epoch) => (
        <div ref={wrapper} style={{ width: g.width, maxWidth: "100%" }}>
          {controls && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", margin: "0 0 8px" }}>
              <div role="group" aria-label="Method" style={{ display: "inline-flex", gap: 4 }}>
                {(["indirect", "direct"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-entrypad-method={m}
                    aria-pressed={method === m}
                    style={button(method === m)}
                    onClick={() => {
                      setMethod(m);
                      props.onMethodChange?.(m);
                    }}
                  >
                    {m === "indirect" ? "Indirect" : "Direct"}
                  </button>
                ))}
              </div>
              {method === "indirect" && steps > 0 && !stepping && (
                <button type="button" data-entrypad-step="start" style={button()} onClick={startStepping}>
                  Step through adjustments
                </button>
              )}
              {stepping && (
                <div role="group" aria-label="Step through adjustments" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {/* aria-disabled rather than disabled at either end: a disabled button would drop the focus to the page. */}
                  <button type="button" data-entrypad-step="previous" style={button(false, step === 0)} aria-disabled={step === 0 || undefined} onClick={() => moveStep(-1)}>
                    Previous
                  </button>
                  <span role="status" style={{ font: `13px/1.3 ${theme.font}`, color: theme.muted, minWidth: 112, textAlign: "center" }}>
                    {step === 0 ? "Net income" : `Adjustment ${step} of ${steps}`}
                  </span>
                  <button type="button" data-entrypad-step="next" style={button(false, step! >= steps)} aria-disabled={step! >= steps || undefined} onClick={() => moveStep(1)}>
                    Next
                  </button>
                  <button type="button" data-entrypad-step="all" style={button()} onClick={showAll}>
                    Show all
                  </button>
                </div>
              )}
            </div>
          )}
          <DraggableRenderer<CState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={g.width}
            height={built.height}
            onDropState={dropped}
            onDragStatus={status}
          />
        </div>
      )}
    </VisualShell>
  );
}
