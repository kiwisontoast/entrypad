import { formatAmount, formatAsset, formatDate, formatEntry, formatHeader, formatLife, formatOpening, formatOpenLine, formatPostings, postingText, quoteName } from "./format.js";
import type { EntryContext, PostingText } from "./format.js";
import { parseAmount } from "./parse/amount.js";
import { assetValueSpans } from "./parse/asset.js";
import { classifyLine } from "./parse/classify.js";
import type { ClassifiedLine } from "./parse/classify.js";
import { OPENING_ENTRY_ID, parse } from "./parse/parse.js";
import type { ParseOptions } from "./parse/parse.js";
import { normalizeSpaces, splitLines } from "./parse/text.js";
import type { SourceLine } from "./parse/text.js";
import { backSpaces, skipSpaces } from "./parse/tokens.js";
import { defaultSettings } from "./settings.js";
import type { EntrypadSettings } from "./settings.js";
import type { Account, Asset, Book, Entry, Line, Side } from "./types.js";

/** Replace `text.slice(from, to)` with `insert`. The same shape CodeMirror uses. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/**
 * Applies non-overlapping changes, given in any order. Changes at the same
 * place come out in the order given, as CodeMirror applies them.
 */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
  const sorted = changes.map((c, i) => ({ c, i })).sort((a, b) => a.c.from - b.c.from || a.i - b.i);
  let out = "";
  let at = 0;
  for (const { c } of sorted) {
    out += text.slice(at, Math.max(at, c.from)) + c.insert;
    at = Math.max(at, c.to);
  }
  return out + text.slice(at);
}

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
/** Offset of the start of the next line, or the end of the text. */
const nextLineStart = (text: string, at: number) => {
  const nl = text.indexOf("\n", at);
  return nl === -1 ? text.length : nl + 1;
};
/** Offset of the end of the line holding `at`, before its line break. */
const lineEnd = (text: string, at: number) => {
  const nl = text.indexOf("\n", at);
  if (nl === -1) return text.length;
  return text[nl - 1] === "\r" ? nl - 1 : nl;
};
const isBlankLine = (text: string, from: number) => /^[ \t   ]*(\r?\n|$)/.test(text.slice(from, nextLineStart(text, from)));

/**
 * Text as the parser reads it: with `parsing.normalizeSpaces` on, a
 * non-breaking space counts as an ordinary one. Each is one character
 * replaced by one, so offsets into the result hold for the original text.
 */
const readable = (text: string, settings: EntrypadSettings) => (settings.parsing.normalizeSpaces ? normalizeSpaces(text) : text);

const isSpace = (ch: string | undefined) => ch === " " || ch === "\t";
const other = (side: Side): Side => (side === "dr" ? "cr" : "dr");
const nameOf = (account: string, chart: readonly Account[]) => chart.find((a) => a.id === account)?.name ?? account;

/** A line with a negative amount is the same posting on the other side. */
const normalised = (line: Line): Line => (line.amount < 0 ? { ...line, side: other(line.side), amount: -line.amount } : line);

/** What a posting says, without where it came from or an amount the parser filled in. */
const lineKey = (l: Line) => JSON.stringify([l.account, l.side, l.blank ? null : l.amount]);
const sameLine = (a: Line, b: Line) => lineKey(a) === lineKey(b);

/** An entry's meaning, without where it came from in the text. */
function meaning(entry: Entry): string {
  return JSON.stringify({
    date: entry.date,
    memo: entry.memo,
    tags: entry.tags,
    lines: entry.lines.map((l) => ({
      account: l.account,
      side: l.side,
      // A blank amount is rewritten blank, so its filled-in value doesn't count.
      amount: l.blank ? null : l.amount,
    })),
  });
}

/** What an entry says, for checking that rewritten text reads back as intended. */
const readBackKey = (entry: Entry) =>
  JSON.stringify([entry.date ?? null, entry.memo ?? "", entry.tags ?? [], entry.lines.map((l) => lineKey(normalised(l)))]);

/** The text as read once, with its lines classified as the parser classifies them. */
interface Reading {
  text: string;
  book: Book;
  resolved: EntrypadSettings;
  options: ParseOptions;
  nl: string;
  lines: SourceLine[];
  classified: (ClassifiedLine | undefined)[];
}

function reading(text: string, settings: EntrypadSettings, options: ParseOptions): Reading {
  const { book, resolved } = parse(text, settings, options);
  const lines = splitLines(text);
  return { text, book, resolved, options, nl: text.includes("\r\n") ? "\r\n" : "\n", lines, classified: [] };
}

/** The index of the line holding an offset. */
function lineIndex(r: Reading, at: number): number {
  let lo = 0;
  let hi = r.lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (r.lines[mid]!.from <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function classified(r: Reading, index: number): ClassifiedLine {
  return (r.classified[index] ??= classifyLine(r.lines[index]!, r.resolved));
}

/**
 * Lines matched between an entry as written and as asked for: by position
 * when there are as many of each, otherwise around the longest run of
 * postings both share. An unmatched old line was removed; an unmatched new
 * one was added.
 */
interface Pair {
  o: number | undefined;
  n: number | undefined;
}

function alignLines(old: readonly Line[], next: readonly Line[]): Pair[] {
  if (old.length === next.length) return old.map((_, i) => ({ o: i, n: i }));
  const a = old.map(lineKey);
  const b = next.map(lineKey);
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const pairs: Pair[] = [];
  let gone: number[] = [];
  let added: number[] = [];
  const flush = () => {
    for (let k = 0; k < Math.max(gone.length, added.length); k++) pairs.push({ o: gone[k], n: added[k] });
    gone = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      flush();
      pairs.push({ o: i++, n: j++ });
    } else if (j >= b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) gone.push(i++);
    else added.push(j++);
  }
  flush();
  return pairs;
}

/** Where the parts of an entry's header line sit, as offsets into the line. */
interface HeaderParts {
  /** Just past the date, or the `-`. */
  markEnd: number;
  /** Where the memo starts, after the spaces (and any comma) following the date. */
  bodyFrom: number;
  /** Just past the memo, before the spaces in front of any tags. */
  memoEnd: number;
  groupsStart: number;
  groupsEnd: number;
  /** In the one-line form, the colon before the postings and the slash between the sides. */
  colon?: number;
  slash?: number;
  /** Just past the line's content: before trailing spaces and any end-of-line comment. */
  end: number;
}

/** Splits a header line as the parser does (see `readHeader` in parse.ts). */
function headerParts(line: ClassifiedLine): HeaderParts {
  const t = line.text;
  const markEnd = line.date!.length;
  let bodyFrom = skipSpaces(t, markEnd, line.end);
  if (t[bodyFrom] === ",") bodyFrom = skipSpaces(t, bodyFrom + 1, line.end);
  const slash = /[ \t]\/(?=[ \t]|$)/g;
  slash.lastIndex = bodyFrom;
  const slashMatch = slash.exec(t.slice(0, line.end));
  let colon: number | undefined;
  if (slashMatch) {
    for (let i = slashMatch.index; i >= bodyFrom; i--) {
      if (t[i] === ":" && isSpace(t[i + 1])) {
        colon = i;
        break;
      }
    }
  }
  // Step back over the tag groups, as the parser reads them.
  const groupsEnd = backSpaces(t, colon ?? line.end, bodyFrom);
  let groupsStart = groupsEnd;
  let memoEnd = groupsEnd;
  while (memoEnd > bodyFrom && t[memoEnd - 1] === "]") {
    const open = t.lastIndexOf("[", memoEnd - 1);
    if (open < bodyFrom || (open > bodyFrom && !isSpace(t[open - 1]))) break;
    groupsStart = open;
    memoEnd = backSpaces(t, open, bodyFrom);
  }
  return {
    markEnd,
    bodyFrom,
    memoEnd,
    groupsStart,
    groupsEnd,
    ...(colon !== undefined && { colon, slash: slashMatch!.index + 1 }),
    end: line.end,
  };
}

/** An entry as it sits in the text: its header, its posting lines and where each of its lines is written. */
interface Shape {
  header: ClassifiedLine;
  parts: HeaderParts;
  /** Every posting line below the header, readable or not, in order. */
  postings: ClassifiedLine[];
  /** For each of the entry's lines, its line below the header; undefined for a posting in the header (the one-line form). */
  lineOf: (ClassifiedLine | undefined)[];
  /** From the header to just past the line break ending the entry's last line. */
  from: number;
  to: number;
}

function shapeOf(r: Reading, entry: Entry): Shape {
  const first = lineIndex(r, entry.source!.from);
  const last = lineIndex(r, entry.source!.to);
  const header = classified(r, first);
  const postings: ClassifiedLine[] = [];
  for (let i = first + 1; i <= last; i++) {
    const line = classified(r, i);
    if (line.kind === "posting") postings.push(line);
  }
  const lineOf = entry.lines.map((l) => {
    const i = lineIndex(r, l.source!.line.from);
    return i === first ? undefined : classified(r, i);
  });
  return { header, parts: headerParts(header), postings, lineOf, from: header.from, to: nextLineStart(r.text, entry.source!.to) };
}

/** What a posting line holds, as written. */
interface Written {
  /** `dr` or `cr` at the start of the line, as written, with the spaces after it. */
  marker?: { word: string; space: string };
  name: string;
  amount?: string;
  /** The spaces between the name and the amount. */
  gap?: string;
}

function written(r: Reading, line: Line, at: ClassifiedLine | undefined): Written {
  const src = line.source!;
  const raw = r.text;
  const out: Written = { name: raw.slice(src.account.from, src.account.to) };
  if (src.amount) {
    out.amount = raw.slice(src.amount.from, src.amount.to);
    out.gap = raw.slice(src.account.to, src.amount.from);
  }
  if (at) {
    const m = /^(dr|cr)([ \t]+)/i.exec(at.text.slice(at.start, at.end));
    const from = at.from + at.start;
    if (m) out.marker = { word: raw.slice(from, from + 2), space: raw.slice(from + 2, from + m[0].length) };
  }
  return out;
}

/**
 * The side a line has to be written on so it reads as `side`: a negative
 * amount read with `parsing.negativeAmounts other-side` lands on the side
 * opposite the one it is written on.
 */
function writtenSide(r: Reading, side: Side, amount: string | undefined): Side {
  if (r.resolved.parsing.negativeAmounts !== "other-side" || amount === undefined) return side;
  const read = parseAmount(amount, r.resolved);
  return read.ok && read.negative ? other(side) : side;
}

/** The marker word for a side, in the case of the one it replaces. */
const markerLike = (word: string | undefined, side: Side) => (word && word === word.toUpperCase() ? side.toUpperCase() : side);

/** How the entry's lines on one side are laid out, read from the lines that stay as they are. */
interface SideStyle {
  /** The indentation of a line on this side, as written. */
  indent: string;
  /** Where its amounts end, counted in characters from the start of the line, when they are lined up in a column. */
  column?: number;
}

/** The edit that rewrites one entry, or the reason it can't be done this way. */
type Attempt = TextChange[] | undefined;

interface EntryEdit {
  r: Reading;
  existing: Entry;
  entry: Entry;
  shape: Shape;
  ctx: EntryContext;
  /** Write every posting with `dr` or `cr`, so no side depends on its indentation. */
  marked: boolean;
}

/** The layout of a side, from the lines below the header that aren't rewritten. */
function sideStyle(e: EntryEdit, side: Side, skip: ReadonlySet<number>): SideStyle {
  const { r, existing, shape } = e;
  const ref = shape.postings[0];
  const refIndent = ref ? r.text.slice(ref.from, ref.from + ref.start) : "  ";
  let indent: string | undefined;
  let column: number | undefined;
  existing.lines.forEach((l, i) => {
    const at = shape.lineOf[i];
    if (!at || skip.has(i)) return;
    const w = written(r, l, at);
    if (writtenSide(r, l.side, w.amount) !== side) return;
    if (indent === undefined && !w.marker) indent = r.text.slice(at.from, at.from + at.start);
    if (column === undefined && w.amount !== undefined && w.gap!.length >= 2 && !/\t/.test(r.text.slice(at.from, l.source!.amount!.to))) {
      column = l.source!.amount!.to - at.from;
    }
  });
  return { indent: indent ?? (side === "dr" ? refIndent : refIndent + "    "), ...(column !== undefined && { column }) };
}

/** Spaces that end an amount at `column`, after `before` characters of the line; at least one. */
const padTo = (column: number, before: number, amount: string) => " ".repeat(Math.max(1, column - before - amount.length));

/**
 * The changes to the posting lines below the header: each changed line is
 * rewritten in place, keeping what didn't change as written; a removed line
 * loses its line; an added line is written after the line before it, in the
 * layout of its side. Comment lines and lines the parser couldn't read stay.
 */
function postingChanges(e: EntryEdit, next: readonly Line[], pairs: readonly Pair[]): Attempt {
  const { r, existing, shape, ctx, marked } = e;
  const out: TextChange[] = [];
  const quote = (account: string) => quoteName(nameOf(account, ctx.chart), { endOfLineComments: r.resolved.parsing.endOfLineComments });
  const rewritten = new Set<number>();
  for (const p of pairs) if (p.o !== undefined && (p.n === undefined || !sameLine(existing.lines[p.o]!, next[p.n]!) || marked)) rewritten.add(p.o);
  const styles = { dr: sideStyle(e, "dr", rewritten), cr: sideStyle(e, "cr", rewritten) };
  const ref = shape.postings[0];
  const below = existing.lines.flatMap((l, i) => (shape.lineOf[i] ? [written(r, l, shape.lineOf[i])] : []));
  // An entry whose every posting names its side gets added lines that do too.
  const explicitStyle = below.length > 0 && below.every((w) => w.marker);

  // With no posting lines below the header yet, the added ones are laid out as the formatter would.
  if (!shape.postings.length) {
    const added = pairs.filter((p) => p.o === undefined).map((p) => postingText(next[p.n!]!, ctx));
    if (!added.length) return out;
    const at = lineEnd(r.text, shape.header.from);
    return [{ from: at, to: at, insert: formatPostings(added).map((l) => r.nl + l).join("") }];
  }

  let anchor = lineEnd(r.text, shape.header.from);
  let first = true;
  for (const p of pairs) {
    const o = p.o === undefined ? undefined : existing.lines[p.o]!;
    const at = p.o === undefined ? undefined : shape.lineOf[p.o];
    if (o && !at) return undefined;
    if (o && at && p.n === undefined) {
      out.push({ from: at.from, to: nextLineStart(r.text, at.from), insert: "" });
      continue;
    }
    const n = next[p.n!]!;
    if (!o || !at) {
      // An added line.
      const amount = n.blank ? undefined : formatAmount(n.amount);
      const useMarker = marked || explicitStyle || (first && n.side === "cr");
      const refIndent = ref ? r.text.slice(ref.from, ref.from + ref.start) : "  ";
      const indent = useMarker ? refIndent : styles[n.side].indent;
      const head = (useMarker ? `${n.side} ` : "") + quote(n.account);
      const column = styles[n.side].column;
      const gap = amount === undefined ? "" : column !== undefined && !indent.includes("\t") ? padTo(column, indent.length + head.length, amount) : " ";
      out.push({ from: anchor, to: anchor, insert: r.nl + indent + head + gap + (amount ?? "") });
      first = false;
      continue;
    }
    first = false;
    anchor = lineEnd(r.text, at.from);
    if (!rewritten.has(p.o!)) continue;

    const w = written(r, o, at);
    const accountChanged = o.account !== n.account;
    const amountChanged = !!o.blank !== !!n.blank || (!n.blank && o.amount !== n.amount);
    const name = accountChanged ? quote(n.account) : w.name;
    const amount = amountChanged ? (n.blank ? undefined : formatAmount(n.amount)) : w.amount;
    const want = writtenSide(r, n.side, amount);
    const was = writtenSide(r, o.side, w.amount);
    const indentRaw = r.text.slice(at.from, at.from + at.start);
    let indent = indentRaw;
    let marker = w.marker;
    let moved = false;
    if (want !== was || (marked && !marker)) {
      if (marker) marker = { word: markerLike(marker.word, want), space: marker.space };
      else if (marked || at === ref) marker = { word: want, space: " " };
      else {
        indent = styles[want].indent;
        moved = true;
      }
    }
    const head = (marker ? marker.word + marker.space : "") + name;
    let gap = "";
    if (amount !== undefined) {
      // Keep the amount's right edge where its column puts it, when the amounts are lined up.
      const ownEdge = w.amount !== undefined && w.gap!.length >= 2 && !/\t/.test(r.text.slice(at.from, o.source!.amount!.to)) ? o.source!.amount!.to - at.from : undefined;
      const column = moved ? (styles[want].column ?? ownEdge) : w.amount !== undefined ? ownEdge : styles[want].column;
      if (column !== undefined && !indent.includes("\t")) gap = padTo(column, indent.length + head.length, amount);
      else gap = w.gap ?? " ";
    }
    const from = moved ? at.from : at.from + at.start;
    out.push({ from, to: at.from + at.end, insert: (moved ? indent : "") + head + gap + (amount ?? "") });
  }
  return out;
}

/**
 * The changes to an entry in the one-line form, kept on its one line when it
 * still fits: changed postings are rewritten in place, and when sides or
 * postings change, the postings after the colon are written again (keeping
 * the unchanged ones as written). Returns undefined when the entry has to
 * become a multi-line one.
 */
function oneLineChanges(e: EntryEdit, next: readonly Line[], pairs: readonly Pair[]): Attempt {
  const { r, existing, shape, ctx } = e;
  const h = shape.header;
  const quote = (account: string) => quoteName(nameOf(account, ctx.chart), { inList: true, endOfLineComments: r.resolved.parsing.endOfLineComments });
  const itemText = (o: Line | undefined, n: Line) => {
    if (o && sameLine(o, n)) return r.text.slice(o.source!.line.from, o.source!.line.to);
    const w = o ? written(r, o, undefined) : undefined;
    const name = !o || o.account !== n.account ? quote(n.account) : w!.name;
    const amountChanged = !o || !!o.blank !== !!n.blank || (!n.blank && o.amount !== n.amount);
    const amount = amountChanged ? (n.blank ? undefined : formatAmount(n.amount)) : w!.amount;
    return amount === undefined ? name : name + (w?.gap ?? " ") + amount;
  };

  const inPlace = pairs.every((p) => p.o !== undefined && p.n !== undefined && existing.lines[p.o]!.side === next[p.n]!.side);
  if (inPlace) {
    const out: TextChange[] = [];
    for (const p of pairs) {
      const o = existing.lines[p.o!]!;
      const n = next[p.n!]!;
      if (sameLine(o, n)) continue;
      if (writtenSide(r, o.side, written(r, o, undefined).amount) !== o.side) return undefined;
      out.push({ from: o.source!.line.from, to: o.source!.line.to, insert: itemText(o, n) });
    }
    return out;
  }

  // Debits before the slash and credits after it, each blank one last on its side.
  const sides = next.map((l) => l.side);
  const firstCredit = sides.indexOf("cr");
  if (firstCredit <= 0 || sides.slice(firstCredit).includes("dr")) return undefined;
  const byNew = new Map(pairs.filter((p) => p.n !== undefined).map((p) => [p.n!, p.o]));
  const items = next.map((n, i) => {
    const o = byNew.get(i);
    return itemText(o === undefined ? undefined : existing.lines[o], n);
  });
  for (const [from, to] of [[0, firstCredit], [firstCredit, next.length]] as const) {
    for (let i = from; i < to - 1; i++) if (next[i]!.blank) return undefined;
  }
  const colon = shape.parts.colon!;
  return [{ from: h.from + colon + 1, to: h.from + h.end, insert: ` ${items.slice(0, firstCredit).join(", ")} / ${items.slice(firstCredit).join(", ")}` }];
}

/** The posting lines of a one-line entry, written out below its header instead. */
function multiLineChanges(e: EntryEdit, next: readonly Line[], pairs: readonly Pair[]): Attempt {
  const { r, existing, shape, ctx } = e;
  if (shape.postings.length) return undefined;
  const h = shape.header;
  const byNew = new Map(pairs.filter((p) => p.n !== undefined).map((p) => [p.n!, p.o]));
  const lines = next.map((n, i): PostingText => {
    const o = byNew.get(i) === undefined ? undefined : existing.lines[byNew.get(i)!];
    const text = postingText(n, ctx);
    if (!o) return text;
    const w = written(r, o, undefined);
    const amountChanged = !!o.blank !== !!n.blank || (!n.blank && o.amount !== n.amount);
    return { side: n.side, name: o.account === n.account ? w.name : text.name, amount: amountChanged ? text.amount : (w.amount ?? "") };
  });
  const colonFrom = backSpaces(h.text, shape.parts.colon!, shape.parts.bodyFrom);
  const at = lineEnd(r.text, h.from);
  return [
    { from: h.from + colonFrom, to: h.from + h.end, insert: "" },
    { from: at, to: at, insert: formatPostings(lines).map((l) => r.nl + l).join("") },
  ];
}

/**
 * The changes to the header line: a new date replaces the date as written,
 * a new memo replaces the memo, and new tags replace the tag groups. What
 * didn't change stays as written, spacing included.
 */
function headerChanges(e: EntryEdit): TextChange[] {
  const { r, existing, entry, shape, ctx } = e;
  const h = shape.header;
  const p = shape.parts;
  const at = (from: number, to: number, insert: string): TextChange => ({ from: h.from + from, to: h.from + to, insert });
  const out: TextChange[] = [];

  if (existing.date !== entry.date) out.push(at(0, p.markEnd, entry.date ? formatDate(entry.date, ctx) : "-"));

  const memoChanged = (existing.memo ?? "") !== (entry.memo ?? "");
  const tagsChanged = (existing.tags ?? []).join() !== (entry.tags ?? []).join();
  const memo = entry.memo ?? "";
  const group = entry.tags?.length ? `[${entry.tags.join(", ")}]` : "";
  const hasGroups = p.groupsStart < p.groupsEnd;
  // A word needs a space between it and the date.
  const lead = p.bodyFrom === p.markEnd ? " " : "";

  if (memoChanged && tagsChanged) {
    const insert = memo + (group ? (memo ? "   " : "") + group : "");
    if (insert) out.push(at(p.bodyFrom, p.groupsEnd, lead + insert));
    else out.push(at(p.colon === undefined ? p.markEnd : p.bodyFrom, p.groupsEnd, ""));
  } else if (memoChanged) {
    if (memo) out.push(at(p.bodyFrom, p.memoEnd, lead + memo + (p.memoEnd === p.bodyFrom && hasGroups ? " " : "")));
    else if (hasGroups) out.push(at(p.bodyFrom, p.groupsStart, ""));
    else out.push(at(p.colon === undefined ? p.markEnd : p.bodyFrom, p.memoEnd, ""));
  } else if (tagsChanged) {
    if (hasGroups) out.push(group ? at(p.groupsStart, p.groupsEnd, group) : at(p.memoEnd, p.groupsEnd, ""));
    else if (group) out.push(at(p.groupsEnd, p.groupsEnd, (p.colon !== undefined || !existing.memo ? " " : "   ") + group));
  }
  return out;
}

/** Every change for one attempt at rewriting an entry. */
function entryAttempt(e: EntryEdit): Attempt {
  const { existing, entry, shape } = e;
  const next = entry.lines.map(normalised);
  const pairs = alignLines(existing.lines, next);
  const header = headerChanges(e);
  const onHeader = shape.lineOf.some((l) => l === undefined);
  if (!onHeader) {
    const postings = postingChanges(e, next, pairs);
    return postings && [...header, ...postings];
  }
  // The one-line form, with nothing below the header: keep it on one line if it fits.
  if (shape.postings.length) return undefined;
  const items = e.marked ? undefined : oneLineChanges(e, next, pairs);
  if (items) return [...header, ...items];
  const lines = multiLineChanges(e, next, pairs);
  return lines && [...header, ...lines];
}

/**
 * The last resort: the header as asked for and the postings as the
 * formatter writes them, keeping an amount the parser couldn't read as
 * written, and every comment line and unreadable line after them.
 */
function wholeEntry(e: EntryEdit): TextChange[] {
  const { r, existing, entry, shape, ctx } = e;
  const h = shape.header;
  const next = entry.lines.map(normalised);
  const pairs = alignLines(existing.lines, next);
  const byNew = new Map(pairs.filter((p) => p.n !== undefined).map((p) => [p.n!, p.o]));
  const lines = next.map((n, i): PostingText => {
    const text = postingText(n, ctx);
    const o = byNew.get(i) === undefined ? undefined : existing.lines[byNew.get(i)!];
    const kept = o && sameLine(o, n) && o.blank && o.source?.amount ? r.text.slice(o.source.amount.from, o.source.amount.to) : undefined;
    return kept ? { ...text, amount: kept } : text;
  });
  const keep: string[] = [];
  for (let i = lineIndex(r, h.from) + 1; i <= lineIndex(r, shape.to - 1); i++) {
    const line = classified(r, i);
    const used = existing.lines.some((l) => l.source && lineIndex(r, l.source.line.from) === i);
    if (line.kind === "comment" || (line.kind === "posting" && !used)) keep.push(r.text.slice(line.from, line.to));
  }
  const sameHeader = existing.date === entry.date && (existing.memo ?? "") === (entry.memo ?? "") && (existing.tags ?? []).join() === (entry.tags ?? []).join();
  const header =
    sameHeader && shape.parts.colon === undefined
      ? r.text.slice(h.from, h.to)
      : sameHeader
        ? r.text.slice(h.from, h.from + backSpaces(h.text, shape.parts.colon!, shape.parts.bodyFrom))
        : formatHeader(entry, ctx);
  const body = [header, ...formatPostings(lines), ...keep].join(r.nl);
  return [{ from: h.from, to: lineEnd(r.text, existing.source!.to), insert: body }];
}

/**
 * True when the entry, with the changes applied, reads back as `entry`
 * and has no more problems the parser reports than it had. Only the
 * entry's own lines are read, with the book's chart, settings and period.
 */
function readsBack(e: EntryEdit, changes: readonly TextChange[]): boolean {
  const { r, entry, shape, ctx } = e;
  if (changes.some((c) => c.from < shape.from || c.to > shape.to)) return false;
  const region = r.text.slice(shape.from, shape.to);
  const edited = applyChanges(
    region,
    changes.map((c) => ({ from: c.from - shape.from, to: c.to - shape.from, insert: c.insert })),
  );
  const prefix =
    (r.book.period ? `book "" period ${r.book.period.start}..${r.book.period.end}\n` : "") +
    (ctx.previousYear !== undefined ? `${String(ctx.previousYear).padStart(4, "0")}-01-01\n` : "");
  const read = (text: string) => parse(prefix + text, r.resolved, { ...r.options, chart: r.book.chart });
  const after = read(edited);
  const entries = after.book.entries.filter((x) => x.id !== OPENING_ENTRY_ID);
  const expected = ctx.previousYear !== undefined ? 2 : 1;
  if (entries.length !== expected || readBackKey(entries[expected - 1]!) !== readBackKey(entry)) return false;
  return after.diagnostics.length <= read(region).diagnostics.length;
}

/**
 * The changes that rewrite an entry that is in the text, touching only
 * what changed: see `postingChanges`, `oneLineChanges` and `headerChanges`.
 * Each attempt is read back before it is used; when the light-touch edit
 * would read differently (say a removed first posting moves the column
 * that decides sides), every posting is written with `dr` or `cr`, and
 * failing that the entry is written as the formatter writes it.
 */
function rewriteEntry(r: Reading, existing: Entry, entry: Entry, ctx: EntryContext): TextChange[] {
  const shape = shapeOf(r, existing);
  for (const marked of [false, true]) {
    const e: EntryEdit = { r, existing, entry, shape, ctx, marked };
    const changes = entryAttempt(e);
    if (changes && readsBack(e, changes)) return changes;
  }
  return wholeEntry({ r, existing, entry, shape, ctx, marked: true });
}

/** The context for writing an entry: the chart, settings and period, and the year of the entry above it. */
function contextFor(r: Reading, entries: readonly Entry[], index: number): EntryContext {
  const above = entries.slice(0, index).filter((e) => e.id !== OPENING_ENTRY_ID && e.date);
  return {
    chart: r.book.chart,
    settings: r.resolved,
    ...(r.book.period && { period: r.book.period }),
    ...(above.length && { previousYear: +above[above.length - 1]!.date!.slice(0, 4) }),
  };
}

/** True when `text`, read on its own as an `open` line, gives `line`, with no more problems than `was` had. */
function openReadsBack(r: Reading, text: string, line: Line, was: string): boolean {
  const read = (t: string) => parse(t, r.resolved, { ...r.options, chart: r.book.chart });
  const after = read(text);
  const lines = after.book.entries.find((e) => e.id === OPENING_ENTRY_ID)?.lines ?? [];
  return lines.length === 1 && lineKey(lines[0]!) === lineKey(normalised(line)) && after.diagnostics.length <= read(was).diagnostics.length;
}

/**
 * The changes for the opening balances (`open` lines, which can be
 * scattered). Each changed `open` line is rewritten where it is: just its
 * amount when only the amount changed (keeping its right edge when the
 * amounts are lined up), otherwise the whole line. Lines that didn't change
 * stay as written, even with an amount the parser couldn't read; a removed
 * balance loses its line, and an added one goes after the `open` line
 * before it. With no `open` lines yet, they go before the first entry.
 */
function openingChanges(r: Reading, existing: Entry | undefined, entry: Entry | null): TextChange[] {
  const { text, book, nl } = r;
  const old = existing?.lines.filter((l) => l.source) ?? [];
  if (!entry?.lines.length) return old.map((l) => ({ from: lineStart(text, l.source!.line.from), to: nextLineStart(text, l.source!.line.to), insert: "" }));
  if (!old.length) {
    const block = formatOpening(entry, book.chart, nl, r.resolved);
    const first = book.entries.find((e) => e.id !== OPENING_ENTRY_ID && e.source);
    const at = first ? lineStart(text, first.source!.from) : text.length;
    const before = at === text.length && text.length && !text.endsWith("\n") ? nl : "";
    return [{ from: at, to: at, insert: before + block + nl + (first ? nl : "") }];
  }

  const next = entry.lines.map(normalised);
  const changes: TextChange[] = [];
  let anchor: number | undefined;
  for (const p of alignLines(old, next)) {
    const o = p.o === undefined ? undefined : old[p.o]!;
    const n = p.n === undefined ? undefined : next[p.n]!;
    if (o && !n) {
      changes.push({ from: lineStart(text, o.source!.line.from), to: nextLineStart(text, o.source!.line.to), insert: "" });
      continue;
    }
    if (!o) {
      const line = formatOpenLine(n!, book.chart, r.resolved);
      if (anchor === undefined) {
        const at = lineStart(text, old[0]!.source!.line.from);
        changes.push({ from: at, to: at, insert: line + nl });
      } else changes.push({ from: anchor, to: anchor, insert: nl + line });
      continue;
    }
    anchor = lineEnd(text, o.source!.line.from);
    if (sameLine(o, n!)) continue;
    const src = o.source!;
    const was = text.slice(src.line.from, src.line.to);
    const whole: TextChange = { from: src.line.from, to: src.line.to, insert: formatOpenLine(n!, book.chart, r.resolved) };
    const amountChanged = !!o.blank !== !!n!.blank || (!n!.blank && o.amount !== n!.amount);
    let edit: TextChange;
    if (o.account === n!.account && o.side === n!.side && !n!.blank && src.amount) {
      // Only the amount: keep its right edge when there are two or more spaces before it.
      const amount = formatAmount(n!.amount);
      const gap = text.slice(src.account.to, src.amount.from);
      const aligned = gap.length >= 2 && !/\t/.test(text.slice(lineStart(text, src.line.from), src.amount.to));
      const spaces = aligned ? " ".repeat(Math.max(1, gap.length + (src.amount.to - src.amount.from) - amount.length)) : gap;
      edit = { from: src.account.to, to: src.amount.to, insert: spaces + amount };
    } else if (!amountChanged && src.amount) {
      // A new account or side, with the amount kept as written, even one the parser couldn't read.
      const account = book.chart.find((a) => a.id === n!.account);
      const normal: Side = account?.normal === "credit" ? "cr" : "dr";
      const name = quoteName(nameOf(n!.account, book.chart), { sideWordLast: true, endOfLineComments: r.resolved.parsing.endOfLineComments });
      edit = { from: src.line.from, to: src.line.to, insert: `open ${name}${n!.side === normal ? "" : ` ${n!.side}`} ${text.slice(src.amount.from, src.amount.to)}` };
    } else edit = whole;
    const line = applyChanges(text.slice(src.line.from, src.line.to), [{ from: edit.from - src.line.from, to: edit.to - src.line.from, insert: edit.insert }]);
    changes.push(edit === whole || openReadsBack(r, line, n!, was) ? edit : whole);
  }
  return changes;
}

/** The change that deletes an entry, with one blank line after it. */
function deleteEntry(r: Reading, existing: Entry): TextChange {
  const { text } = r;
  const { from, to } = existing.source!;
  let end = nextLineStart(text, to);
  if (end < text.length && isBlankLine(text, end)) end = nextLineStart(text, end);
  return { from: lineStart(text, from), to: end, insert: "" };
}

/** The change that adds an entry at the end of the text. */
function addEntry(r: Reading, entry: Entry, ctx: EntryContext): TextChange {
  const { text, nl } = r;
  const gap = !text.length ? "" : text.endsWith(nl + nl) || text === nl ? "" : text.endsWith("\n") ? nl : nl + nl;
  return { from: text.length, to: text.length, insert: gap + formatEntry(entry, ctx, nl) + nl };
}

/**
 * The changes that rewrite one entry in the text and touch nothing else, so
 * a drag in a visual never reformats the rest of the user's file.
 *
 * - An entry that exists is edited in place: only the lines, or the values
 *   within lines, that changed are rewritten. Comment lines, lines the
 *   parser couldn't read and amounts it couldn't read stay as written, and
 *   an entry in the one-line form stays on one line while it fits.
 * - `null` deletes the entry, with one blank line after it.
 * - An id that isn't in the text adds the entry at the end.
 * - The opening balances (`open` lines, which can be scattered) are written
 *   where the first `open` line was, and the other `open` lines removed.
 *
 * Changing an entry's year can change the year inferred for undated-year
 * entries below it; the visuals never change dates, so this rarely matters.
 */
export function entryChanges(
  text: string,
  entryId: string,
  entry: Entry | null,
  settings: EntrypadSettings = defaultSettings(),
  options: ParseOptions = {},
): TextChange[] {
  const r = reading(text, settings, options);
  const index = r.book.entries.findIndex((e) => e.id === entryId);
  return changesFor(r, entryId, entry, index === -1 ? r.book.entries.length : index);
}

/** The changes for one entry, which sits at `index` among the entries. */
function changesFor(r: Reading, entryId: string, entry: Entry | null, index: number): TextChange[] {
  const existing = r.book.entries.find((e) => e.id === entryId);
  if (entryId === OPENING_ENTRY_ID) return openingChanges(r, existing, entry);
  const ctx = contextFor(r, r.book.entries, index);
  if (!existing?.source) return entry ? [addEntry(r, entry, ctx)] : [];
  if (!entry) return [deleteEntry(r, existing)];
  return rewriteEntry(r, existing, entry, ctx);
}

/** An asset's meaning, without where it came from in the text. */
function assetMeaning(asset: Asset): string {
  const { source: _source, ...rest } = asset;
  return JSON.stringify(
    Object.entries(rest)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * The changes that rewrite one `asset` line. When only the cost, salvage
 * or life changed, just those values are rewritten, so the line keeps its
 * order and wording; any other change writes the whole line afresh.
 */
function assetLineChanges(text: string, was: Asset, next: Asset, chart: readonly Account[], settings: EntrypadSettings): TextChange[] {
  const { from, to } = was.source!;
  const whole: TextChange[] = [{ from, to, insert: formatAsset(next, chart) }];
  const fixed = ["name", "account", "method", "units", "usage", "from"] as const;
  if (fixed.some((k) => JSON.stringify(was[k]) !== JSON.stringify(next[k]))) return whole;
  if ((was.life === undefined) !== (next.life === undefined)) return whole;
  // The parts are found as the parser reads the line, so a non-breaking space between two parts doesn't join them.
  const spans = assetValueSpans(readable(text.slice(from, to), settings));
  if (!spans?.cost) return whole;

  const out: TextChange[] = [];
  const at = (span: { from: number; to: number }, insert: string) => out.push({ from: from + span.from, to: from + span.to, insert });
  // A salvage value the line leaves out goes straight after the cost.
  const addSalvage = was.salvage !== next.salvage && !spans.salvage ? ` salvage ${formatAmount(next.salvage)}` : "";
  if (was.cost !== next.cost) at(spans.cost, formatAmount(next.cost) + addSalvage);
  else if (addSalvage) at({ from: spans.cost.to, to: spans.cost.to }, addSalvage);
  if (was.salvage !== next.salvage && spans.salvage) at(spans.salvage, formatAmount(next.salvage));
  if (was.life !== next.life) {
    if (!spans.life) return whole;
    at(spans.life, formatLife(next.life!));
  }
  return out;
}

/**
 * The changes that bring the `asset` lines in line with `assets`, matched
 * by id: a changed asset rewrites its own line (see assetLineChanges), a
 * new one is added after the last asset line (or before the first entry),
 * and a removed one loses its line.
 */
function assetChanges(r: Reading, assets: readonly Asset[]): TextChange[] {
  const { text, book, resolved, nl } = r;
  const current = (book.assets ?? []).filter((a) => a.source);
  const byId = new Map(current.map((a) => [a.id, a]));
  const keep = new Set(assets.map((a) => a.id));
  const changes: TextChange[] = [];
  const added: string[] = [];
  for (const asset of assets) {
    const was = byId.get(asset.id);
    if (!was) added.push(formatAsset(asset, book.chart));
    else if (assetMeaning(was) !== assetMeaning(asset)) changes.push(...assetLineChanges(text, was, asset, book.chart, resolved));
  }
  for (const was of current) {
    if (!keep.has(was.id)) changes.push({ from: lineStart(text, was.source!.from), to: nextLineStart(text, was.source!.to), insert: "" });
  }
  if (added.length) {
    const last = current[current.length - 1];
    const first = book.entries.find((e) => e.source);
    if (last) {
      const at = last.source!.to;
      changes.push({ from: at, to: at, insert: added.map((line) => nl + line).join("") });
    } else if (first) {
      const at = lineStart(text, first.source!.from);
      changes.push({ from: at, to: at, insert: added.join(nl) + nl + nl });
    } else {
      const before = text.length && !text.endsWith("\n") ? nl : "";
      changes.push({ from: text.length, to: text.length, insert: before + added.join(nl) + nl });
    }
  }
  return changes;
}

/**
 * The changes that turn the text for `before` into text for `after`,
 * touching only the entries and `asset` lines that differ, and within an
 * entry only what changed (see `entryChanges`). A visual reports a drag as
 * a new book; this is how the editor writes it back. Entries and assets
 * are matched by id.
 */
export function bookChanges(
  text: string,
  before: Book,
  after: Book,
  settings: EntrypadSettings = defaultSettings(),
  options: ParseOptions = {},
): TextChange[] {
  const old = new Map(before.entries.map((e) => [e.id, e]));
  const kept = new Set(after.entries.map((e) => e.id));
  const changed = after.entries.filter((entry) => {
    const was = old.get(entry.id);
    return !was || meaning(was) !== meaning(entry);
  });
  const deleted = before.entries.filter((entry) => !kept.has(entry.id));

  const oldAssets = new Map((before.assets ?? []).map((a) => [a.id, a]));
  const newAssets = after.assets ?? [];
  const assetsChanged =
    newAssets.length !== oldAssets.size ||
    newAssets.some((a) => {
      const was = oldAssets.get(a.id);
      return !was || assetMeaning(was) !== assetMeaning(a);
    });
  if (!changed.length && !deleted.length && !assetsChanged) return [];

  const r = reading(text, settings, options);
  const changes: TextChange[] = [];
  for (const entry of changed) {
    const index = r.book.entries.findIndex((e) => e.id === entry.id);
    changes.push(...changesFor(r, entry.id, entry, index === -1 ? r.book.entries.length : index));
  }
  for (const entry of deleted) changes.push(...changesFor(r, entry.id, null, 0));
  if (assetsChanged) changes.push(...assetChanges(r, newAssets));
  return changes;
}

/** Returns the text with one entry rewritten, added or deleted. See `entryChanges`. */
export function editEntry(
  text: string,
  entryId: string,
  entry: Entry | null,
  settings: EntrypadSettings = defaultSettings(),
  options: ParseOptions = {},
): string {
  return applyChanges(text, entryChanges(text, entryId, entry, settings, options));
}
