import { balances, diagnosticDefaults, effectiveGroup, formatCents } from "@entrypad/core";
import type { Account, AccountBalance, Book, DiagnosticCode, Entry, Posting, Severity, Side } from "@entrypad/core";
import { DraggableRenderer, translate } from "dragology";
import type { Draggable, DragSpec, DragSpecBuilder, Svgx } from "dragology";
import { memo, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { theme } from "./theme.js";
import { closestWith, DRAG_HANDLE, hitArea, KEEP_CLICKS, outOfTabOrder, spokenMoney, squiggle, useFocusKeeper, VisualShell } from "./visual.js";

/**
 * A transaction that hasn't been posted yet. One side is known (e.g. "Cr Cash
 * 1,200"); the other side's account is decided by where the card is dropped.
 */
export interface DraftCard {
  id: string;
  memo: string;
  /** Integer cents. */
  amount: number;
  fixed: { account: string; side: Side };
}

export interface BoardValue {
  book: Book;
  drafts: DraftCard[];
}

export interface PostingBoardProps extends BoardValue {
  onChange: (next: BoardValue) => void;
  /** Ids of the accounts to draw, in order. Defaults to the whole chart. */
  accounts?: string[];
  /** Draw the diagnostics overlay (editor only; never in exports). */
  showDiagnostics?: boolean;
  /** Severity of each check, from settings. Defaults to the registry's. */
  severities?: Partial<Record<DiagnosticCode, Severity>>;
  /** Width available for the visual, used to pick a column count. */
  maxWidth?: number;
  /**
   * Draw the static parts of each T-account as memoised React components,
   * which Dragology neither walks nor blends per frame. On by default; off
   * draws them as plain SVG, for comparison.
   */
  opaqueFrames?: boolean;
  /**
   * Make each drag follow one pointer and abandon drags the browser cancels
   * (see usePointerGuard). On by default.
   */
  singlePointerDrags?: boolean;
  /**
   * Let a finger on an empty part of the board scroll and zoom the page.
   * On by default.
   */
  touchScroll?: boolean;
  /** Put before every element id, so two boards (or a board and a TAccount) can share a page. */
  idPrefix?: string;
  /** Instrumentation hook: called whenever the drag state machine updates. */
  onDragStatus?: (status: "idle" | "dragging") => void;
}

/** A card, or a posted amount ("entry:line"), picked up by a click or the keyboard and waiting for an account. */
interface Picked {
  kind: "card" | "posting";
  id: string;
}

interface BoardState extends BoardValue {
  /** The account a pending drop would post to, drawn highlighted. */
  highlight: string | null;
  picked: Picked | null;
}

// Layout, in SVG user units.
const PAD = 16;
const GAP = 16;
const T_W_MAX = 184;
const T_W_MIN = 140;
const T_H = 132;
const CARD_W = 264;
const CARD_H = 84;
const HEADER_H = 24;
const ROW_TOP = 50;
const ROW_H = 17;
const MAX_ROWS = 4;
/** The smallest a target may be in either direction (WCAG 2.5.8). */
const TARGET = 24;

interface Layout {
  cols: number;
  /** Width of one T-account. */
  tW: number;
  /** Width of one card; narrower than usual only on a phone. */
  cardW: number;
  width: number;
  height: number;
  cardsPerRow: number;
  gridTop: number;
  /** Left edge of the T-accounts, centred under the cards when those are wider. */
  gridLeft: number;
}

function computeLayout(accountCount: number, cardCount: number, maxWidth: number): Layout {
  const room = maxWidth - 2 * PAD + GAP;
  // Two columns whenever two narrow ones fit; one only on the narrowest phones.
  const cols = Math.max(Math.min(2, Math.max(1, Math.floor(room / (T_W_MIN + GAP)))), Math.min(6, Math.floor(room / (T_W_MAX + GAP))));
  // On narrow screens, shrink the T-accounts and the cards rather than overflow.
  const fit = Math.floor((maxWidth - 2 * PAD - (cols - 1) * GAP) / cols);
  const tW = Math.max(T_W_MIN, Math.min(T_W_MAX, fit));
  const gridW = cols * (tW + GAP) - GAP;
  const cardW = Math.max(200, Math.min(CARD_W, maxWidth - 2 * PAD));
  const width = 2 * PAD + Math.max(gridW, cardW);
  const cardsPerRow = Math.max(1, Math.floor((width - 2 * PAD + GAP) / (cardW + GAP)));
  const cardRows = Math.max(1, Math.ceil(cardCount / cardsPerRow));
  const gridTop = PAD + HEADER_H + cardRows * (CARD_H + GAP) + HEADER_H;
  const rows = Math.ceil(accountCount / cols);
  const height = gridTop + rows * (T_H + GAP) - GAP + PAD;
  return { cols, tW, cardW, width, height, cardsPerRow, gridTop, gridLeft: PAD + Math.floor((width - 2 * PAD - gridW) / 2) };
}

interface TFrameProps {
  name: string;
  width: number;
  normal: Account["normal"];
  lit: boolean;
}

/**
 * The parts of a T-account that don't move during a drag: box, title, rules
 * and the balance label. As a React component it is opaque to Dragology, so
 * it is neither re-walked nor blended on every frame, and memo lets React
 * skip it entirely while its props are unchanged.
 */
const TFrame = memo(function TFrame({ name, width, normal, lit }: TFrameProps) {
  return <g ref={outOfTabOrder}>{tFrame({ name, width, normal, lit })}</g>;
});

/**
 * Plain-function form: Dragology walks and blends it like any other SVG.
 * Hidden from screen readers, which get the account's name and balance from
 * the T-account's title instead.
 */
function tFrame({ name, width, normal, lit }: TFrameProps): Svgx {
  const balRight = normal === "debit" ? width / 2 - 10 : width - 12;
  const balLeft = normal === "debit" ? 12 : width / 2 + 10;
  const maxChars = Math.floor((width - 16) / 7);
  return (
    <g aria-hidden="true">
      <rect
        width={width}
        height={T_H}
        rx={6}
        fill={lit ? theme.accentSoft : theme.surface}
        stroke={lit ? theme.accent : theme.border}
        strokeWidth={lit ? 1.5 : 1}
      />
      <text transform={translate(width / 2, 21)} textAnchor="middle" fontSize={12.5} fontWeight={600} fill={theme.ink}>
        {name.length > maxChars ? name.slice(0, maxChars - 1) + "…" : name}
      </text>
      <line x1={12} y1={31} x2={width - 12} y2={31} stroke={theme.ink} strokeWidth={1.25} />
      <line x1={width / 2} y1={31} x2={width / 2} y2={T_H - 34} stroke={theme.ink} strokeWidth={1.25} />
      <line x1={balLeft} y1={T_H - 30} x2={balRight + 2} y2={T_H - 30} stroke={theme.border} />
      <text transform={translate(balLeft, T_H - 13)} fontSize={11} fill={theme.muted}>
        Bal.
      </text>
    </g>
  );
}

const opposite = (side: Side): Side => (side === "dr" ? "cr" : "dr");
const sideName = (side: Side) => (side === "dr" ? "debit" : "credit");

/** The entry a card becomes once posted to an account, and where its open line sits in it. */
function cardEntry(card: DraftCard, accountId: string): { entry: Entry; openIndex: number } {
  const open = { account: accountId, side: opposite(card.fixed.side), amount: card.amount };
  const fixed = { ...card.fixed, amount: card.amount };
  const debitFirst = open.side === "dr";
  return { entry: { id: `je-${card.id}`, memo: card.memo, lines: debitFirst ? [open, fixed] : [fixed, open] }, openIndex: debitFirst ? 0 : 1 };
}

function postDraft(state: BoardState, card: DraftCard, accountId: string): BoardState {
  return {
    book: { ...state.book, entries: [...state.book.entries, cardEntry(card, accountId).entry] },
    drafts: state.drafts.filter((c) => c.id !== card.id),
    highlight: accountId,
    picked: null,
  };
}

function reclassify(state: BoardState, posting: { entryId: string; lineIndex: number }, accountId: string): BoardState {
  return {
    ...state,
    book: {
      ...state.book,
      entries: state.book.entries.map((e) =>
        e.id !== posting.entryId
          ? e
          : {
              ...e,
              lines: e.lines.map((l, i) => (i === posting.lineIndex ? { ...l, account: accountId } : l)),
            },
      ),
    },
    highlight: accountId,
    picked: null,
  };
}

const postingKey = (p: { entryId: string; lineIndex: number }) => `${p.entryId}:${p.lineIndex}`;

/** "je-rent:1" -> the entry and line it names. */
function parsePostingKey(key: string): { entryId: string; lineIndex: number } {
  const at = key.lastIndexOf(":");
  return { entryId: key.slice(0, at), lineIndex: Number(key.slice(at + 1)) };
}

/** Whether a picked card or amount can go to an account: never to the account it already uses. */
function canTake(value: BoardValue, picked: Picked | null, accountId: string): boolean {
  if (!picked) return false;
  if (picked.kind === "card") {
    const card = value.drafts.find((c) => c.id === picked.id);
    return card !== undefined && card.fixed.account !== accountId;
  }
  const { entryId, lineIndex } = parsePostingKey(picked.id);
  const line = value.book.entries.find((e) => e.id === entryId)?.lines[lineIndex];
  return line !== undefined && line.account !== accountId;
}

/**
 * Drop onto any account except `exclude`. Far from every account, the
 * dragged element floats and the books stay as they were.
 */
function dropOnAccount(
  d: DragSpecBuilder<BoardState>,
  state: BoardState,
  accounts: readonly Account[],
  exclude: string,
  tId: (accountId: string) => string,
  next: (accountId: string) => BoardState,
): DragSpec<BoardState> {
  const targets = accounts
    .filter((a) => a.id !== exclude)
    .map((a) => d.dropTarget(tId(a.id), next(a.id)));
  return d
    .closest(targets)
    .whenFar({ ...state, picked: null })
    .withFloating()
    .onDrop((s) => ({ ...s, highlight: null }));
}

function makeBoard(
  accounts: readonly Account[],
  layout: Layout,
  showDiagnostics: boolean,
  opaqueFrames: boolean,
  severities: Partial<Record<DiagnosticCode, Severity>>,
  prefix: string,
): Draggable<BoardState> {
  const T_W = layout.tW;
  const cardW = layout.cardW;
  /** Right edges of the debit and credit amount columns on a card. */
  const drRight = cardW - 104;
  const crRight = cardW - 30;
  const tId = (accountId: string) => `${prefix}t-${accountId}`;
  const postingId = (p: Posting) => `${prefix}p-${p.entryId}-${p.lineIndex}`;
  const cardId = (c: DraftCard) => `${prefix}card-${c.id}`;
  const tPosition = (index: number) => ({
    x: layout.gridLeft + (index % layout.cols) * (T_W + GAP),
    y: layout.gridTop + Math.floor(index / layout.cols) * (T_H + GAP),
  });

  return ({ state, d, draggedId }) => {
    const totals = balances(state.book);
    const z = (id: string) => (draggedId === id ? "/1" : false);
    const money = (cents: number) => formatCents(cents, state.book.settings.decimals);
    const names = new Map(state.book.chart.map((a) => [a.id, a.name]));
    const picked = state.picked;

    const drawPosting = (p: Posting, account: Account, row: number): Svgx => {
      const colRight = p.side === "dr" ? T_W / 2 - 10 : T_W - 12;
      const id = postingId(p);
      const key = postingKey(p);
      const isPicked = picked?.kind === "posting" && picked.id === key;
      return (
        <g
          id={id}
          transform={translate(colRight, ROW_TOP + row * ROW_H)}
          {...DRAG_HANDLE}
          {...KEEP_CLICKS}
          data-entrypad-posting={key}
          tabIndex={0}
          role="button"
          // Only ever "true" or absent: Dragology can't blend two different strings.
          {...(isPicked && { "aria-pressed": "true" })}
          dragologyZIndex={z(id)}
          dragologyOnDrag={() => dropOnAccount(d, state, accounts, account.id, tId, (target) => reclassify(state, p, target))}
        >
          <title>{`${account.name} ${sideName(p.side)} ${spokenMoney(p.amount, state.book)}${p.memo ? `, ${p.memo}` : ""}`}</title>
          <desc>Press Enter, then choose another account to move it to.</desc>
          {/* An invisible target at least 24 tall. It reaches down under the next amount, which covers it there. */}
          {hitArea(-72, -13, 78, TARGET)}
          <rect
            x={-72}
            y={-13}
            width={78}
            height={17}
            rx={3}
            fill={isPicked || draggedId === id ? theme.accentSoft : "transparent"}
            stroke={isPicked ? theme.accent : "none"}
          />
          <text textAnchor="end" fontSize={12} fill={theme.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
            {money(p.amount)}
          </text>
        </g>
      );
    };

    const drawColumn = (rows: Posting[], account: Account): Svgx[] => {
      const shown = rows.length > MAX_ROWS ? rows.slice(rows.length - (MAX_ROWS - 1)) : rows;
      const out = shown.map((p, i) => drawPosting(p, account, rows.length > MAX_ROWS ? i + 1 : i));
      if (rows.length > MAX_ROWS) {
        const side = rows[0]?.side ?? "dr";
        const colRight = side === "dr" ? T_W / 2 - 10 : T_W - 12;
        out.unshift(
          <text id={`${prefix}more-${account.id}-${side}`} transform={translate(colRight, ROW_TOP)} textAnchor="end" fontSize={11} fill={theme.muted}>
            {`${rows.length - (MAX_ROWS - 1)} earlier`}
          </text>,
        );
      }
      return out;
    };

    const drawT = (account: Account, row: AccountBalance, index: number): Svgx => {
      const { x, y } = tPosition(index);
      const lit = state.highlight === account.id;
      const debits = row.postings.filter((p) => p.side === "dr");
      const credits = row.postings.filter((p) => p.side === "cr");
      const balRight = account.normal === "debit" ? T_W / 2 - 10 : T_W - 12;
      const abnormal = row.balance < 0;
      const frame: TFrameProps = { name: account.name, width: T_W, normal: account.normal, lit };
      const target = canTake(state, picked, account.id);
      return (
        <g
          id={tId(account.id)}
          transform={translate(x, y)}
          data-entrypad-account={account.id}
          // A target only while a card or an amount is picked up; role and tab stop are one value or absent.
          {...(target && { tabIndex: 0, role: "button" })}
        >
          {/* The name lives in a <title>, not aria-label: Dragology can't blend two different strings. */}
          <title>
            {target
              ? `${picked!.kind === "card" ? "Post to" : "Move to"} ${account.name}`
              : `${account.name} T-account, balance ${spokenMoney(row.balance, state.book)}`}
          </title>
          {/* Dragology can't see inside components, so this invisible box is
              what gives the drop target its full size. */}
          <rect width={T_W} height={T_H} fill="none" />
          {opaqueFrames ? <TFrame {...frame} /> : tFrame(frame)}
          <text
            transform={translate(balRight, T_H - 13)}
            textAnchor="end"
            fontSize={12}
            fontWeight={600}
            fill={abnormal ? theme.error : theme.ink}
            aria-hidden="true"
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {money(row.balance)}
          </text>
          <g id={`${prefix}dr-${account.id}`}>{drawColumn(debits, account)}</g>
          <g id={`${prefix}cr-${account.id}`}>{drawColumn(credits, account)}</g>
        </g>
      );
    };

    const drawCard = (card: DraftCard, index: number): Svgx => {
      const col = index % layout.cardsPerRow;
      const rowN = Math.floor(index / layout.cardsPerRow);
      const x = PAD + col * (cardW + GAP);
      const y = PAD + HEADER_H + rowN * (CARD_H + GAP);
      const id = cardId(card);
      const fixedAccount = names.get(card.fixed.account) ?? card.fixed.account;
      const amount = money(card.amount);
      const openIsDebit = card.fixed.side === "cr";
      const isPicked = picked?.kind === "card" && picked.id === card.id;
      const lines: { label: string; side: Side; open: boolean }[] = openIsDebit
        ? [
            { label: "?", side: "dr", open: true },
            { label: fixedAccount, side: "cr", open: false },
          ]
        : [
            { label: fixedAccount, side: "dr", open: false },
            { label: "?", side: "cr", open: true },
          ];
      return (
        <g
          id={id}
          transform={translate(x, y)}
          {...DRAG_HANDLE}
          {...KEEP_CLICKS}
          data-entrypad-card={card.id}
          tabIndex={0}
          role="button"
          {...(isPicked && { "aria-pressed": "true" })}
          dragologyZIndex={z(id)}
          dragologyOnDrag={() => dropOnAccount(d, state, accounts, card.fixed.account, tId, (target) => postDraft(state, card, target))}
        >
          <title>{`Unposted: ${card.memo}, ${fixedAccount} ${sideName(card.fixed.side)} ${spokenMoney(card.amount, state.book)}`}</title>
          <desc>{`Press Enter, then choose the account to ${sideName(opposite(card.fixed.side))}.`}</desc>
          <rect
            width={cardW}
            height={CARD_H}
            rx={8}
            fill={theme.surface}
            stroke={isPicked || draggedId === id ? theme.accent : theme.border}
            strokeWidth={isPicked || draggedId === id ? 1.5 : 1}
          />
          <text transform={translate(14, 22)} fontSize={12.5} fontWeight={600} fill={theme.ink}>
            {card.memo}
          </text>
          {lines.map((l, i) => {
            const indent = l.side === "cr" ? 26 : 0;
            const rowY = 46 + i * 20;
            return (
              <g transform={translate(14, rowY)}>
                {l.open ? (
                  <rect x={indent - 4} y={-13} width={112} height={18} rx={4} fill={theme.accentSoft} stroke={theme.accent} strokeDasharray="3 3" />
                ) : (
                  <g />
                )}
                <text transform={translate(indent, 0)} fontSize={12} fill={l.open ? theme.accent : theme.ink}>
                  {l.open ? "Drop on an account" : l.label}
                </text>
                <text
                  transform={translate(l.side === "dr" ? drRight : crRight, 0)}
                  textAnchor="end"
                  fontSize={12}
                  fill={theme.ink}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {amount}
                </text>
              </g>
            );
          })}
        </g>
      );
    };

    const diagnostics: Svgx[] = [];
    const abnormal = severities["abnormal-balance"] ?? diagnosticDefaults["abnormal-balance"];
    if (showDiagnostics && abnormal !== "off") {
      accounts.forEach((a, i) => {
        const row = totals.get(a.id);
        // A debit balance in retained earnings is an accumulated deficit, as the abnormal-balance check holds.
        if (!row || row.balance >= 0 || effectiveGroup(a, accounts) === "retained-earnings") return;
        const { x, y } = tPosition(i);
        const right = a.normal === "debit" ? T_W / 2 - 10 : T_W - 12;
        diagnostics.push(
          <path
            id={`${prefix}dx-abnormal-${a.id}`}
            data-entrypad-layer="diagnostics"
            transform={translate(x + right - 52, y + T_H - 8)}
            d={squiggle(54)}
            fill="none"
            stroke={theme[abnormal]}
            strokeWidth={1.25}
          >
            <title>{`${a.name} has an abnormal balance`}</title>
          </path>,
        );
      });
    }

    return (
      <g>
        <rect width={layout.width} height={layout.height} fill={theme.canvas} />
        <text transform={translate(PAD, PAD + 12)} fontSize={11} fontWeight={600} fill={theme.muted} letterSpacing={0.6}>
          UNPOSTED
        </text>
        <text transform={translate(PAD, layout.gridTop - 12)} fontSize={11} fontWeight={600} fill={theme.muted} letterSpacing={0.6}>
          LEDGER
        </text>
        {accounts.map((a, i) => drawT(a, totals.get(a.id) ?? emptyBalance(a), i))}
        {state.drafts.map(drawCard)}
        {/* Dragology lifts every element with an id into its own top-level
            layer, so each diagnostic carries the marker itself; the wrapper's
            marker alone would not reach them. */}
        <g id={`${prefix}diagnostics`} data-entrypad-layer="diagnostics" dragologyZIndex={2}>
          {diagnostics}
        </g>
      </g>
    );
  };
}

function emptyBalance(account: Account): AccountBalance {
  return { account, debits: 0, credits: 0, balance: 0, postings: [] };
}

const noOverrides: Partial<Record<DiagnosticCode, Severity>> = {};
const isActivation = (e: KeyboardEvent) => e.key === "Enter" || e.key === " ";

/**
 * The first prototype of Entrypad's dragging: unposted transaction cards above a grid
 * of T-accounts. Dropping a card on an account posts it; dragging a posted
 * amount to another account reclassifies it. Without a mouse, a card or an
 * amount is picked up with a click, Enter or Space, then put down on the
 * account chosen the same way; Escape puts it back.
 */
export function PostingBoard(props: PostingBoardProps) {
  const {
    book,
    drafts,
    onChange,
    showDiagnostics = true,
    maxWidth = 1200,
    opaqueFrames = true,
    singlePointerDrags = true,
    touchScroll = true,
    severities = noOverrides,
    idPrefix = "",
    onDragStatus,
  } = props;

  const accounts = useMemo(() => {
    if (!props.accounts) return book.chart;
    const byId = new Map(book.chart.map((a) => [a.id, a]));
    return props.accounts.map((id) => byId.get(id)).filter((a): a is Account => a !== undefined);
  }, [book.chart, props.accounts]);

  const layout = computeLayout(accounts.length, drafts.length, maxWidth);
  const draggable = useMemo(
    () => makeBoard(accounts, layout, showDiagnostics, opaqueFrames, severities, idPrefix),
    // Layout is plain numbers; rebuild only when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts, layout.cols, layout.tW, layout.cardW, layout.width, layout.height, layout.cardsPerRow, layout.gridTop, layout.gridLeft, showDiagnostics, opaqueFrames, severities, idPrefix],
  );
  // A pick belongs to the books it was made on: any change to them (a drop, a reset) puts it down.
  const [pick, setPick] = useState<{ picked: Picked; book: Book; drafts: DraftCard[] } | null>(null);
  const picked = pick && pick.book === book && pick.drafts === drafts ? pick.picked : null;
  const [announcement, setAnnouncement] = useState("");
  const state = useMemo<BoardState>(() => ({ book, drafts, highlight: null, picked }), [book, drafts, picked]);
  const container = useRef<HTMLDivElement>(null);
  const focus = useFocusKeeper(container);

  const nameOf = (accountId: string) => book.chart.find((a) => a.id === accountId)?.name ?? accountId;
  const selectorFor = (p: Picked) => (p.kind === "card" ? `[data-entrypad-card="${p.id}"]` : `[data-entrypad-posting="${p.id}"]`);

  const pickUp = (next: Picked) => {
    if (picked && picked.kind === next.kind && picked.id === next.id) {
      setPick(null);
      return setAnnouncement("Put back.");
    }
    setPick({ picked: next, book, drafts });
    const first = accounts.find((a) => canTake({ book, drafts }, next, a.id));
    if (first) focus(`[data-entrypad-account="${first.id}"]`);
    if (next.kind === "card") {
      const card = drafts.find((c) => c.id === next.id)!;
      setAnnouncement(`Picked up ${card.memo}. Choose the account to ${sideName(opposite(card.fixed.side))}, or press Escape.`);
    } else {
      const { entryId, lineIndex } = parsePostingKey(next.id);
      const line = book.entries.find((e) => e.id === entryId)?.lines[lineIndex];
      setAnnouncement(line ? `Picked up ${nameOf(line.account)} ${sideName(line.side)} ${spokenMoney(line.amount, book)}. Choose the account to move it to, or press Escape.` : "");
    }
  };

  const putDown = (accountId: string) => {
    if (!picked || !canTake({ book, drafts }, picked, accountId)) return;
    const base: BoardState = { book, drafts, highlight: null, picked: null };
    setPick(null);
    if (picked.kind === "card") {
      const index = drafts.findIndex((c) => c.id === picked.id);
      const card = drafts[index]!;
      const next = postDraft(base, card, accountId);
      onChange({ book: next.book, drafts: next.drafts });
      // On to the next card; after the last one, to the amount just posted.
      const following = next.drafts[Math.min(index, next.drafts.length - 1)];
      focus(following ? `[data-entrypad-card="${following.id}"]` : `[data-entrypad-posting="je-${card.id}:${cardEntry(card, accountId).openIndex}"]`);
      setAnnouncement(
        `Posted ${card.memo}: ${nameOf(accountId)} ${sideName(opposite(card.fixed.side))} and ${nameOf(card.fixed.account)} ${sideName(card.fixed.side)} ${spokenMoney(card.amount, book)}.`,
      );
    } else {
      const next = reclassify(base, parsePostingKey(picked.id), accountId);
      onChange({ book: next.book, drafts: next.drafts });
      focus(`[data-entrypad-posting="${picked.id}"]`);
      setAnnouncement(`Moved to ${nameOf(accountId)}.`);
    }
  };

  const cancel = () => {
    if (!picked) return;
    setPick(null);
    focus(selectorFor(picked));
    setAnnouncement("Put back.");
  };

  // Clicks and keys are handled here, on the container, from the elements'
  // data attributes: while Dragology animates a change it keeps the old
  // render's handlers on every element.
  const activate = (target: EventTarget | null) => {
    const card = closestWith(target, "entrypad-card")?.getAttribute("data-entrypad-card");
    if (card) return pickUp({ kind: "card", id: card });
    const posting = closestWith(target, "entrypad-posting")?.getAttribute("data-entrypad-posting");
    if (posting) return pickUp({ kind: "posting", id: posting });
    const account = closestWith(target, "entrypad-account")?.getAttribute("data-entrypad-account");
    if (account && canTake({ book, drafts }, picked, account)) return putDown(account);
    if (picked) cancel();
  };
  const handlers = {
    onClick: (e: { target: EventTarget | null }) => activate(e.target),
    onKeyDown: (e: KeyboardEvent) => {
      if (isActivation(e) && e.target instanceof SVGElement) {
        e.preventDefault();
        activate(e.target);
      } else if (e.key === "Escape" && picked) {
        e.preventDefault();
        cancel();
      }
    },
  };

  return (
    // The shell sets the font outside the SVG: Dragology lifts elements with
    // an id out of their parent groups, so they couldn't inherit it.
    <VisualShell
      label="Posting board"
      theme={theme}
      singlePointerDrags={singlePointerDrags}
      touchScroll={touchScroll}
      onAbort={() => onDragStatus?.("idle")}
      handlers={handlers}
      containerRef={container}
      announce={announcement}
    >
      {(epoch) => (
        <DraggableRenderer<BoardState>
          // A new epoch remounts the renderer, which aborts a cancelled drag.
          key={epoch}
          draggable={draggable}
          state={state}
          width={layout.width}
          height={layout.height}
          onDropState={(s) => onChange({ book: s.book, drafts: s.drafts })}
          {...(onDragStatus && { onDragStatus: (s) => onDragStatus(s.type) })}
        />
      )}
    </VisualShell>
  );
}
