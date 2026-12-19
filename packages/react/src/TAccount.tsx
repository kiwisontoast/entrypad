import { ledger } from "@entrypad/core";
import type { Account, AccountLedger, Book, Diagnostic, LedgerRow } from "@entrypad/core";
import { DraggableRenderer, translate } from "dragology";
import type { Draggable, DragSpec, DragSpecBuilder, Svgx } from "dragology";
import { memo, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useHighlight } from "./highlight.js";
import type { Highlight } from "./highlight.js";
import type { Theme } from "./theme.js";
import {
  amountText,
  closestWith,
  DRAG_HANDLE,
  entryAttrs,
  highlightHandlers,
  hitArea,
  amountStep,
  KEEP_CLICKS,
  lazyDropTarget,
  mirroredAria,
  money,
  outOfTabOrder,
  scrubAmount,
  spokenMoney,
  withAmount,
  resolveTheme,
  squiggle,
  staticSvg,
  STEPS,
  touchRow,
  useDragReporter,
  useLatest,
  useRedrawKey,
  useFindings,
  useFocusKeeper,
  useVisibleAccounts,
  viewBook,
  VisualShell,
} from "./visual.js";
import type { InteractionProps, StaticProps, VisualProps } from "./visual.js";

export type TAccountProps = VisualProps &
  InteractionProps &
  StaticProps & {
    /** Put before every element id, so several T-account visuals can share a page. */
    idPrefix?: string;
  };

interface TState {
  book: Book;
  highlight: Highlight | null;
  /** The posting picked up by click or keyboard, waiting for a target account. */
  moving: string | null;
}

// Layout, in SVG user units.
const PAD = 16;
const GAP = 16;
const T_W_MAX = 184;
const T_W_MIN = 150;
const ROW_TOP = 50;
const ROW_H = 17;
const MAX_ROWS = 4;
/** Below the last row: enough that a full column's last amount clears the rule above the balance. */
const T_FOOT = 22;
/** The smallest a target may be in either direction (WCAG 2.5.8). */
const TARGET = 24;

interface Layout {
  cols: number;
  tW: number;
  /** A T-account's height: 140 on the desktop, taller with touch-sized rows. */
  tH: number;
  /** Spacing of the posting rows. */
  rowH: number;
  /** True when each posting's touch area is its whole row (`targetSize`); otherwise the desktop's. */
  touchRows: boolean;
  width: number;
  height: number;
}

function computeLayout(count: number, maxWidth: number, targetSize?: number): Layout {
  // Touch-sized rows are `targetSize` apart, so each posting's area is its whole row and none overlap.
  const rowH = touchRow(ROW_H, targetSize);
  const T_H = ROW_TOP + MAX_ROWS * rowH + T_FOOT;
  const fitCols = Math.max(1, Math.min(6, Math.floor((maxWidth - 2 * PAD + GAP) / (T_W_MIN + GAP))));
  const cols = Math.max(1, Math.min(fitCols, count));
  // On narrow screens, shrink the T-accounts rather than overflow.
  const fit = Math.floor((maxWidth - 2 * PAD - (cols - 1) * GAP) / cols);
  const tW = Math.max(T_W_MIN, Math.min(T_W_MAX, fit));
  const width = 2 * PAD + cols * (tW + GAP) - GAP;
  const rows = Math.max(1, Math.ceil(count / cols));
  return { cols, tW, tH: T_H, rowH, touchRows: targetSize !== undefined, width, height: 2 * PAD + rows * (T_H + GAP) - GAP };
}

interface FrameProps {
  name: string;
  width: number;
  height: number;
  normal: Account["normal"];
  lit: boolean;
  /** The balance as drawn, and whether it is below zero (drawn in the error colour). */
  balance: string;
  negative: boolean;
  theme: Theme;
}

/**
 * The parts of a T-account that don't move during a drag, the balance
 * included: a figure can't be blended, so it changes at once either way. As
 * a memoised component it is opaque to Dragology, so it isn't walked or
 * blended on every frame, which on a long book is most of a frame's cost.
 */
const TFrame = memo(function TFrame(props: FrameProps) {
  return <g ref={outOfTabOrder}>{tFrame(props)}</g>;
});

function tFrame({ name, width, height: T_H, normal, lit, balance, negative, theme }: FrameProps): Svgx {
  const balRight = normal === "debit" ? width / 2 - 10 : width - 12;
  const balLeft = normal === "debit" ? 12 : width / 2 + 10;
  const maxChars = Math.floor((width - 16) / 7);
  return (
    <g>
      <rect width={width} height={T_H} rx={6} fill={lit ? theme.accentSoft : theme.surface} stroke={lit ? theme.accent : theme.border} strokeWidth={lit ? 1.5 : 1} />
      <text transform={translate(width / 2, 21)} textAnchor="middle" fontSize={12.5} fontWeight={600} fill={theme.ink}>
        {name.length > maxChars ? name.slice(0, maxChars - 1) + "…" : name}
      </text>
      <line x1={12} y1={31} x2={width - 12} y2={31} stroke={theme.ink} strokeWidth={1.25} />
      <line x1={width / 2} y1={31} x2={width / 2} y2={T_H - 34} stroke={theme.ink} strokeWidth={1.25} />
      <line x1={balLeft} y1={T_H - 30} x2={balRight + 2} y2={T_H - 30} stroke={theme.border} />
      <text transform={translate(balLeft, T_H - 13)} fontSize={11} fill={theme.muted}>
        Bal.
      </text>
      <text
        transform={translate(balRight, T_H - 13)}
        textAnchor="end"
        fontSize={12}
        fontWeight={600}
        fill={negative ? theme.error : theme.ink}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {balance}
      </text>
    </g>
  );
}

/** The id of the one description every posting shares, which says how to change or move it. */
const helpId = (prefix: string) => `${prefix}t-posting-help`;

export const tAccountId = (accountId: string) => `t-${accountId}`;
export const postingId = (entryId: string, lineIndex: number) => `p-${entryId}-${lineIndex}`;
const postingKey = (r: LedgerRow) => `${r.entryId}:${r.lineIndex}`;
/** The line a posting key ("e3:0") names, if the book still has it. */
const lineAt = (book: Book, key: string) => {
  const [entryId, line] = key.split(":");
  return book.entries.find((e) => e.id === entryId)?.lines[Number(line)];
};

/** A copy of the book with one posting moved to another account. */
export function reclassify(book: Book, entryId: string, lineIndex: number, accountId: string): Book {
  return {
    ...book,
    entries: book.entries.map((e) =>
      e.id !== entryId ? e : { ...e, lines: e.lines.map((l, i) => (i === lineIndex ? { ...l, account: accountId } : l)) },
    ),
  };
}

/** Where the T-account at a given index sits, in canvas coordinates. */
function tPosition(layout: Layout, index: number) {
  return {
    x: PAD + (index % layout.cols) * (layout.tW + GAP),
    y: PAD + Math.floor(index / layout.cols) * (layout.tH + GAP),
  };
}

const tBox = (layout: Layout, index: number) => ({ ...tPosition(layout, index), width: layout.tW, height: layout.tH });

/**
 * Dragging a posting. While the pointer stays inside the posting's own
 * T-account, moving up or down changes the amount (and the other side of a
 * two-line entry with it). Once it leaves, the posting floats and drops onto
 * any other shown account to reclassify it; far from all of them, nothing
 * changes. Targets render their preview only when the pointer reaches them,
 * which keeps picking a posting up cheap.
 */
function dragPosting(
  d: DragSpecBuilder<TState>,
  state: TState,
  accounts: readonly Account[],
  layout: Layout,
  row: LedgerRow,
  from: string,
): DragSpec<TState> {
  const targets: DragSpec<TState>[] = [];
  let own: number | undefined;
  accounts.forEach((a, index) => {
    if (a.id === from) return void (own = index);
    targets.push(lazyDropTarget(d, tBox(layout, index), { ...state, book: reclassify(state.book, row.entryId, row.lineIndex, a.id), moving: null }));
  });
  const move = d.closest(targets).whenFar(state).withFloating();
  if (own === undefined) return move;
  const step = amountStep(row.amount, state.book.settings.decimals);
  // First in the list, so it wins the tie at the start of the drag.
  const scrub = scrubAmount(d, tBox(layout, own), row.amount, step, (cents) => ({
    ...state,
    book: withAmount(state.book, row.entryId, row.lineIndex, cents),
    moving: null,
  }));
  return d.closest([scrub, move]);
}

const isActivation = (e: KeyboardEvent) => e.key === "Enter" || e.key === " ";

function makeDraggable(
  accounts: readonly Account[],
  layout: Layout,
  at: number | undefined,
  findings: readonly Diagnostic[],
  theme: Theme,
  frames: boolean,
  editable: boolean,
  onRenderState: (() => void) | undefined,
  prefix: string,
): Draggable<TState> {
  const T_W = layout.tW;
  const T_H = layout.tH;
  const abnormal = new Map(findings.filter((f) => f.code === "abnormal-balance" && f.target.account).map((f) => [f.target.account!, f]));

  return ({ state, d, draggedId }) => {
    onRenderState?.();
    const view = viewBook(state.book, at);
    const rows = ledger(view);
    const z = (id: string) => (draggedId === id ? "/1" : false);
    // The account the picked-up posting is in: every other one is a place to move it.
    const from = state.moving === null ? undefined : lineAt(state.book, state.moving)?.account;

    const drawPosting = (r: LedgerRow, account: Account, slot: number): Svgx => {
      const id = prefix + postingId(r.entryId, r.lineIndex);
      const key = postingKey(r);
      const colRight = r.side === "dr" ? T_W / 2 - 10 : T_W - 12;
      const lit = state.highlight?.entry === r.entryId;
      const picked = state.moving === key;
      const amount = money(r.amount, view);
      const side = r.side === "dr" ? "debit" : "credit";
      return (
        <g
          id={id}
          transform={translate(colRight, ROW_TOP + slot * layout.rowH)}
          dragologyZIndex={z(id)}
          {...entryAttrs(r.entryId, r.lineIndex)}
          {...(editable && {
            ...DRAG_HANDLE,
            ...KEEP_CLICKS,
            ...STEPS,
            "data-entrypad-posting": key,
            tabIndex: 0,
            // A spin button: the arrow keys step the amount, and Enter picks it up to move.
            role: "spinbutton",
            "aria-valuenow": r.amount / 100,
            "aria-valuemin": view.settings.decimals === 2 ? 0.01 : 1,
            // A string that changes with the amount, so it goes through a data attribute (see mirroredAria).
            ...mirroredAria("valuetext", amountText(r.amount, view)),
            ...mirroredAria("label", `${account.name} ${side}${r.memo ? `, ${r.memo}` : ""}`),
            // Only ever "" or absent: Dragology can't blend two different strings.
            ...(picked && { "data-entrypad-picked": "" }),
            // One description for every posting, outside the drawing, rather than one each: fewer elements for Dragology to walk.
            "aria-describedby": helpId(prefix),
            dragologyOnDrag: () => dragPosting(d, state, accounts, layout, r, account.id),
          })}
        >
          {/* The accessible name lives in a <title>, not aria-label: Dragology
              blends attributes between states and can't blend two strings. A
              posting that can be changed is named by its mirrored aria-label
              too, so on touch layouts, where nothing shows a <title> on hover,
              it goes: one element fewer per posting for Dragology to walk. */}
          {editable ? (
            !layout.touchRows && <title>{`${account.name} ${side}${r.memo ? `, ${r.memo}` : ""}`}</title>
          ) : (
            <title>{`${account.name}, ${side} ${spokenMoney(r.amount, view)}${r.memo ? `, ${r.memo}` : ""}`}</title>
          )}
          {/* No fragments: Dragology refuses them. Touch-sized rows make the touch area the whole row, as wide as
              the column, so neighbours touch but never overlap: the highlight below is that area. On the desktop the
              area is at least 24 tall and reaches down under the next amount, which covers it there. */}
          {editable && !layout.touchRows && hitArea(-72, -13, 78, TARGET)}
          <rect
            x={layout.touchRows ? (r.side === "dr" ? 6 : T_W / 2 + 4) - colRight : -72}
            y={layout.touchRows ? -4 - layout.rowH / 2 : -13}
            width={layout.touchRows ? T_W / 2 - 10 : 78}
            height={layout.touchRows ? layout.rowH : 17}
            rx={3}
            fill={picked || draggedId === id || lit ? theme.accentSoft : "transparent"}
            stroke={picked ? theme.accent : "none"}
          />
          <text textAnchor="end" fontSize={12} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {amount}
          </text>
        </g>
      );
    };

    const drawColumn = (posted: LedgerRow[], account: Account, side: "dr" | "cr"): Svgx[] => {
      const overflow = posted.length > MAX_ROWS;
      const shown = overflow ? posted.slice(posted.length - (MAX_ROWS - 1)) : posted;
      const out = shown.map((r, i) => drawPosting(r, account, overflow ? i + 1 : i));
      if (overflow) {
        const colRight = side === "dr" ? T_W / 2 - 10 : T_W - 12;
        out.unshift(
          <text id={`${prefix}more-${account.id}-${side}`} transform={translate(colRight, ROW_TOP)} textAnchor="end" fontSize={11} fill={theme.muted}>
            {`${posted.length - (MAX_ROWS - 1)} earlier`}
          </text>,
        );
      }
      return out;
    };

    const position = (index: number) => tPosition(layout, index);

    const drawT = (account: Account, row: AccountLedger, index: number): Svgx => {
      const { x, y } = position(index);
      const lit = state.highlight !== null && row.rows.some((r) => r.entryId === state.highlight!.entry);
      const target = from !== undefined && account.id !== from;
      const balance = money(row.balance, view);
      return (
        <g
          id={prefix + tAccountId(account.id)}
          transform={translate(x, y)}
          data-entrypad-account={account.id}
          {...(editable && target && { tabIndex: 0, role: "button" })}
        >
          <title>{target ? `Move to ${account.name}` : `${account.name} T-account, balance ${spokenMoney(row.balance, view)}`}</title>
          {/* Dragology can't see inside components, so this invisible box gives the drop target its full size. */}
          <rect width={T_W} height={T_H} fill="none" />
          {frames ? (
            <TFrame name={account.name} width={T_W} height={T_H} normal={account.normal} lit={lit} balance={balance} negative={row.balance < 0} theme={theme} />
          ) : (
            tFrame({ name: account.name, width: T_W, height: T_H, normal: account.normal, lit, balance, negative: row.balance < 0, theme })
          )}
          {/* The postings straight in the account's group: a group per column would be more for Dragology to walk. */}
          {drawColumn(row.rows.filter((r) => r.side === "dr"), account, "dr")}
          {drawColumn(row.rows.filter((r) => r.side === "cr"), account, "cr")}
        </g>
      );
    };

    // Each squiggle carries the layer marker itself: Dragology lifts it out
    // of the wrapper group, so the wrapper's marker wouldn't reach it.
    const squiggles: Svgx[] = [];
    accounts.forEach((account, index) => {
      const finding = abnormal.get(account.id);
      const row = rows.get(account.id);
      if (!finding || !row || row.balance >= 0) return;
      const { x, y } = position(index);
      const right = account.normal === "debit" ? T_W / 2 - 10 : T_W - 12;
      squiggles.push(
        <path
          id={`${prefix}dx-abnormal-${account.id}`}
          data-entrypad-layer="diagnostics"
          transform={translate(x + right - 52, y + T_H - 8)}
          d={squiggle(54)}
          fill="none"
          stroke={theme[finding.severity]}
          strokeWidth={1.25}
        >
          <title>{finding.message}</title>
        </path>,
      );
    });

    return (
      <g>
        <rect width={layout.width} height={layout.height} fill={theme.canvas} />
        {accounts.map((a, i) => drawT(a, rows.get(a.id) ?? { account: a, rows: [], debits: 0, credits: 0, balance: 0 }, i))}
        <g id={`${prefix}t--diagnostics`} data-entrypad-layer="diagnostics" dragologyZIndex={2}>
          {squiggles}
        </g>
      </g>
    );
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;

/**
 * The T-accounts as a table, for screen readers: Dragology lifts every
 * posting out of its T-account's group, so the drawing alone reads as loose
 * numbers. A row per posting, then the balance on the side it falls.
 */
function LedgerTable({ view, accounts }: { view: Book; accounts: readonly Account[] }) {
  const ledgers = ledger(view);
  return (
    <table>
      <caption>T-accounts</caption>
      <thead>
        <tr>
          <th scope="col">Account</th>
          <th scope="col">Entry</th>
          <th scope="col">Debit</th>
          <th scope="col">Credit</th>
        </tr>
      </thead>
      <tbody>
        {accounts.flatMap((a) => {
          const l = ledgers.get(a.id);
          const balance = l?.balance ?? 0;
          // A balance below zero is a balance on the other side.
          const debit = (a.normal === "debit") === balance >= 0;
          return [
            ...(l?.rows ?? []).map((r) => (
              <tr key={postingKey(r)}>
                <th scope="row">{a.name}</th>
                <td>{[r.date && shortDate(r.date), r.memo].filter(Boolean).join(", ") || "No memo"}</td>
                <td>{r.side === "dr" ? money(r.amount, view) : ""}</td>
                <td>{r.side === "cr" ? money(r.amount, view) : ""}</td>
              </tr>
            )),
            <tr key={`${a.id} balance`}>
              <th scope="row">{a.name}</th>
              <td>Balance</td>
              <td>{debit ? money(Math.abs(balance), view) : ""}</td>
              <td>{debit ? "" : money(Math.abs(balance), view)}</td>
            </tr>,
          ];
        })}
      </tbody>
    </table>
  );
}
/** The findings a T-account draws: a squiggle under a balance on the wrong side. */
const drawnHere = (f: Diagnostic) => f.code === "abnormal-balance" && f.target.account !== undefined;

/**
 * A grid of T-accounts with every posting, a running total and the balance.
 * Drag a posted amount onto another T-account to reclassify it, or click it
 * (or press Enter) and then click the account to move it to. Drag it up or
 * down inside its own T-account (or press the arrow keys) to change it.
 * Read-only, it gives screen readers a table of the postings instead.
 */
export function TAccount(props: TAccountProps) {
  const {
    book,
    onBookChange,
    showDiagnostics = false,
    at,
    maxWidth = 1200,
    staticPartsAsComponents = true,
    animateChanges = true,
    singlePointerDrags = true,
    touchScroll = true,
    onDragStatus,
    idPrefix = "",
  } = props;
  const theme = resolveTheme(props.theme);
  const accounts = useVisibleAccounts(book, props.accounts);
  const view = useMemo(() => viewBook(book, at), [book, at]);
  const findings = useFindings(view, props.diagnostics, showDiagnostics, drawnHere);
  const store = useHighlight();
  // A pick belongs to the book it was made on: once the book changes (another
  // example, an edit), "e3:0" may be a different posting, so it is dropped.
  const [pick, setPick] = useState<{ key: string; book: Book } | null>(null);
  const moving = pick?.book === book ? pick.key : null;
  const [announcement, setAnnouncement] = useState("");
  const report = useDragReporter(store, onDragStatus);
  const container = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(container);

  const layout = computeLayout(accounts.length, maxWidth, props.targetSize);
  const editable = onBookChange !== undefined && !props.staticRender;
  const nameOf = (accountId: string) => book.chart.find((a) => a.id === accountId)?.name ?? accountId;
  const postingSelector = (key: string) => `[data-entrypad-posting="${key}"]`;
  /** An account's balance in a book, as a screen reader should hear it. */
  const balanceIn = (next: Book, accountId: string) => spokenMoney(ledger(viewBook(next, at)).get(accountId)?.balance ?? 0, next);

  const pickUp = (key: string) => {
    if (moving === key) {
      setPick(null);
      return setAnnouncement("Put back.");
    }
    const line = lineAt(book, key);
    if (!line) return;
    setPick({ key, book });
    const first = accounts.find((a) => a.id !== line.account);
    if (first) focus(`[data-entrypad-account="${first.id}"]`);
    setAnnouncement(`Picked up ${nameOf(line.account)} ${line.side === "dr" ? "debit" : "credit"} ${spokenMoney(line.amount, book)}. Choose the account to move it to, or press Escape.`);
  };

  const putBack = () => {
    if (moving === null) return;
    setPick(null);
    focus(postingSelector(moving));
    setAnnouncement("Put back.");
  };

  /** Moves the picked-up posting to an account, and keeps the focus on it. */
  const moveTo = (accountId: string) => {
    if (moving === null) return;
    const line = lineAt(book, moving);
    if (!line || line.account === accountId) return putBack();
    const [entryId, index] = moving.split(":");
    const next = reclassify(book, entryId!, Number(index), accountId);
    setPick(null);
    focus(postingSelector(moving));
    onBookChange?.(next);
    setAnnouncement(`Moved to ${nameOf(accountId)}. ${nameOf(accountId)} balance ${balanceIn(next, accountId)}.`);
  };

  /** The keyboard version of dragging an amount: one step per press (ten with Shift). */
  const nudge = (key: string, steps: number) => {
    const [entryId, line] = key.split(":");
    const posting = book.entries.find((e) => e.id === entryId)?.lines[Number(line)];
    if (!posting) return;
    const step = amountStep(posting.amount, book.settings.decimals);
    const cents = Math.max(step, posting.amount + steps * step);
    if (cents === posting.amount) return;
    const next = withAmount(book, entryId!, Number(line), cents);
    // Dragology may draw the changed amount as a new element; keep the focus on it.
    focus(postingSelector(key));
    onBookChange?.(next);
    setAnnouncement(`${amountText(cents, book)}. ${nameOf(posting.account)} balance ${balanceIn(next, posting.account)}.`);
  };

  // Clicks and keys are handled here, on the container, from the elements'
  // data attributes (see entryAttrs).
  const activate = (target: EventTarget | null) => {
    const posting = closestWith(target, "entrypad-posting")?.getAttribute("data-entrypad-posting");
    if (posting) return pickUp(posting);
    const account = closestWith(target, "entrypad-account")?.getAttribute("data-entrypad-account");
    if (account && moving !== null) moveTo(account);
  };
  const handlers = {
    ...highlightHandlers(store),
    ...(editable && {
      onClick: (e: { target: EventTarget | null }) => activate(e.target),
      onKeyDown: (e: KeyboardEvent) => {
        if (isActivation(e)) {
          e.preventDefault();
          activate(e.target);
        } else if (e.key === "Escape") putBack();
        else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          const posting = closestWith(e.target, "entrypad-posting")?.getAttribute("data-entrypad-posting");
          if (!posting) return;
          e.preventDefault();
          nudge(posting, (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1));
        }
      },
    }),
  };

  const onRender = useRef(props.onRenderState);
  onRender.current = props.onRenderState;
  const draggable = useMemo(
    () => makeDraggable(accounts, layout, at, findings, theme, staticPartsAsComponents, editable, () => onRender.current?.(), idPrefix),
    // Layout is plain numbers; rebuild only when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts, layout.cols, layout.tW, layout.tH, layout.rowH, layout.touchRows, layout.width, layout.height, at, findings, theme, staticPartsAsComponents, editable, idPrefix],
  );
  const state = useMemo<TState>(() => ({ book, highlight: store.value, moving }), [book, store.value, moving]);

  // The same functions on every render, or Dragology would redraw the whole visual each time (see useLatest).
  const dropped = useLatest((s: TState) => {
    if (s.book !== book) onBookChange?.(s.book);
  });
  const status = useLatest((s: { type: "idle" | "dragging" }) => report(s.type));
  const redraw = useRedrawKey([book, at], animateChanges);

  if (props.staticRender) return staticSvg(draggable, state, layout.width, layout.height, theme, "T-accounts");

  return (
    <VisualShell
      label="T-accounts"
      theme={theme}
      singlePointerDrags={singlePointerDrags}
      touchScroll={touchScroll}
      fingerDrags={props.fingerDrags}
      onSelect={props.onSelect}
      stepSize={props.targetSize}
      onAbort={() => report("idle")}
      handlers={handlers}
      containerRef={container}
      // Read-only, the drawing has nothing to operate, so screen readers get the table instead of loose numbers.
      {...(editable ? { announce: announcement } : { screenReader: <LedgerTable view={view} accounts={accounts} /> })}
    >
      {(epoch) => (
        <div {...(!editable && { "aria-hidden": "true" })}>
          <DraggableRenderer<TState>
            key={`${epoch}.${redraw}`}
            draggable={draggable}
            state={state}
            width={layout.width}
            height={layout.height}
            onDropState={dropped}
            onDragStatus={status}
          />
          {editable && (
            <p id={helpId(idPrefix)} hidden>
              Press the up or down arrow to change the amount, or Enter, then another account, to move it. A click shows minus and plus buttons for the amount.
            </p>
          )}
        </div>
      )}
    </VisualShell>
  );
}
