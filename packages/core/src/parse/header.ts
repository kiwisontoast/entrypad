import type { EntrypadSettings } from "../settings.js";
import { isSpace, normalizeSpaces } from "./text.js";
import { closingQuote } from "./tokens.js";
import type { Span } from "./tokens.js";

/** Where the parts of an entry header's text sit, after its date. Offsets are into the line. */
export interface HeaderSplit {
  /** The memo and any tags: up to the colon in the one-line form, otherwise the rest of the line. */
  head: Span;
  /** The one-line form's colon, before the debits. */
  colon?: number;
  /** The one-line form's slash, between the debits and the credits. */
  slash?: number;
  /** A memo written in double quotes: the quotes' span and the memo they hold. */
  quoted?: { span: Span; memo: string };
}

/** The first slash with a space before it and a space (or the end) after it, at or after `from`. */
function slashAt(text: string, from: number, to: number): number | undefined {
  const slash = /[ \t]\/(?=[ \t]|$)/g;
  slash.lastIndex = from;
  const m = slash.exec(text.slice(0, to));
  return m ? m.index + 1 : undefined;
}

/** Just past the tag groups (each after a space) and spaces that follow `from`. */
function pastTags(text: string, from: number, to: number): number {
  const group = /[ \t]+\[[^[\]]*\]/y;
  let at = from;
  for (;;) {
    group.lastIndex = at;
    const m = group.exec(text.slice(0, to));
    if (!m) break;
    at = group.lastIndex;
  }
  while (at < to && isSpace(text[at])) at++;
  return at;
}

/** A memo's text in double quotes: two double quotes stand for one. */
export const quoteMemo = (memo: string) => `"${memo.replace(/"/g, '""')}"`;

/**
 * Splits a header's text after its date (`from` to `to`, its content's
 * end) into the memo and tags and, in the one-line form, the postings.
 *
 * - With `parsing.quotedMemos` on, a memo that starts with a double quote
 *   runs to the closing one (two double quotes inside stand for one),
 *   provided only tags, the one-line form's colon, or the end follow. So
 *   `"Transfer: checking / savings"` and `"Rent [March]"` are memos.
 * - Otherwise the one-line form starts at the last colon (followed by a
 *   space) before the first slash, and the memo is everything before it.
 */
export function splitHeader(text: string, from: number, to: number, settings: Pick<EntrypadSettings, "parsing">): HeaderSplit {
  if (settings.parsing.quotedMemos && text[from] === '"') {
    const close = closingQuote(text, from, to);
    if (close !== undefined) {
      const quoted = { span: { from, to: close + 1 }, memo: text.slice(from + 1, close).replace(/""/g, '"') };
      const rest = pastTags(text, close + 1, to);
      if (rest === to) return { head: { from, to }, quoted };
      if (text[rest] === ":" && isSpace(text[rest + 1])) {
        const slash = slashAt(text, rest, to);
        if (slash !== undefined) return { head: { from, to: rest }, colon: rest, slash, quoted };
      }
    }
  }
  const slash = slashAt(text, from, to);
  if (slash !== undefined) {
    for (let i = slash - 1; i >= from; i--) {
      if (text[i] === ":" && isSpace(text[i + 1])) return { head: { from, to: i }, colon: i, slash };
    }
  }
  return { head: { from, to } };
}

/**
 * True when a memo written as it is would read back differently: when it
 * starts with a comma or a space, ends in what reads as a tag group, would
 * start the one-line form, holds a comment mark with end-of-line comments
 * on, or is itself in double quotes. Such a memo is written in double quotes.
 * It is judged as the parser will read it: with `parsing.normalizeSpaces`
 * on, a non-breaking space counts as an ordinary one, so a memo that only
 * has one before "[March]" still ends in a tag group.
 */
export function memoNeedsQuotes(written: string, settings: Pick<EntrypadSettings, "parsing">): boolean {
  const p = settings.parsing;
  const memo = p.normalizeSpaces ? normalizeSpaces(written) : written;
  if (!memo || !p.quotedMemos || /[\r\n]/.test(memo)) return false;
  if (memo !== memo.trim() || memo.startsWith(",")) return true;
  if (/(^|[ \t])\[[^[]*\]$/.test(memo)) return true;
  const split = splitHeader(memo, 0, memo.length, settings);
  if (split.colon !== undefined || split.quoted) return true;
  if (p.endOfLineComments) {
    let quoted = false;
    const line = " " + memo;
    for (let i = 1; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ((ch === "#" && p.hashComments) || (ch === ";" && p.semicolonComments)) && isSpace(line[i - 1])) return true;
    }
  }
  return false;
}

/** A memo as a header writes it: as it is, or in double quotes when it would otherwise read back differently. */
export const formatMemo = (memo: string, settings: Pick<EntrypadSettings, "parsing">) => (memoNeedsQuotes(memo, settings) ? quoteMemo(memo) : memo);
