import { CORE_DIRECTIVES, packsVersion, registeredPacks } from "../packs.js";
import type { EntrypadSettings } from "../settings.js";
import type { AccountType } from "../types.js";
import { looksLikeAmount } from "./amount.js";
import { assetKeywords } from "./asset.js";
import { readDateMark } from "./date.js";
import type { DateMark } from "./date.js";
import { indentOf, isSpace, normalizeSpaces, trimEnd } from "./text.js";
import type { SourceLine } from "./text.js";
import { lastWord, skipSpaces, tokenize } from "./tokens.js";

export type LineKind = "blank" | "comment" | "directive" | "header" | "posting";

export const DIRECTIVES = CORE_DIRECTIVES;
/** A core directive, or a block or directive keyword of a registered pack. */
export type DirectiveKeyword = string;

/**
 * What has to follow a keyword for a first-column line to be read as its
 * directive or block rather than as a posting (see "Lines" in
 * docs/shorthand.md):
 * - `named`: a double-quoted name; or, so that a line missing its quotes
 *   still gets the reader's help, one of `words` in lower case later on a
 *   line that doesn't end in an amount.
 * - `most`: nothing in particular, but a line that ends in an amount and has
 *   more than `most` words after the keyword (before any colon, for `show`)
 *   can't be the directive, so it is a posting.
 * - neither: anything; the line is always the directive.
 */
interface KeywordRule {
  named?: boolean;
  words?: readonly string[];
  most?: number;
  /** For `most`: a colon after the keyword makes the line the directive. */
  colon?: boolean;
}

const ACCOUNT_TYPES: readonly AccountType[] = ["asset", "liability", "equity", "revenue", "expense"];

/**
 * Core's directives. `open` has no rule: an opening balance has exactly a
 * posting's shape (`open Cash 5,000` against `Open Orders 5,000`), so
 * nothing in the line can tell them apart.
 */
const CORE_RULES: Record<(typeof CORE_DIRECTIVES)[number], KeywordRule> = {
  book: { named: true, words: ["period"] },
  account: { named: true, words: [...ACCOUNT_TYPES, "contra", "alias", "normal", "group"] },
  asset: { named: true, words: assetKeywords },
  open: {},
  show: { most: 1, colon: true },
  set: { most: 2 },
};

let packRules: { version: number; rules: ReadonlyMap<string, KeywordRule> } | undefined;

/** The rule for a keyword: core's, or a registered pack's block or directive. Undefined for any other word. */
function keywordRule(word: string): KeywordRule | undefined {
  if (Object.hasOwn(CORE_RULES, word)) return CORE_RULES[word as keyof typeof CORE_RULES];
  const version = packsVersion();
  if (packRules?.version !== version) {
    const readers = registeredPacks().flatMap((p) => [...(p.blocks ?? []), ...(p.directives ?? [])]);
    packRules = { version, rules: new Map(readers.map((r) => [r.keyword, { named: !!r.named, words: r.words ?? [] }])) };
  }
  return packRules.rules.get(word);
}

/** True when the line's last word is shaped like an amount, as a posting's would be. */
function endsInAmount(text: string, end: number): boolean {
  const last = lastWord(text, { from: 0, to: end });
  return !!last && looksLikeAmount(text.slice(last.word.from, last.word.to));
}

/** Whether a first-column line whose first word is a keyword (ending at `after`) starts that keyword's line. */
function startsKeywordLine(rule: KeywordRule, text: string, after: number, end: number): boolean {
  const rest = skipSpaces(text, after, end);
  if (rule.named) {
    if (text[rest] === '"') return true;
    if (endsInAmount(text, end)) return false;
    const words = tokenize(text, { from: rest, to: end }) ?? [];
    return words.some((w) => !w.quoted && rule.words!.includes(w.text));
  }
  if (rule.most === undefined) return true;
  const colon = text.indexOf(":", rest);
  if (rule.colon && colon >= 0 && colon < end) return true;
  const count = text.slice(rest, end).split(/[ \t]+/).filter(Boolean).length;
  return count <= rule.most || !endsInAmount(text, end);
}

export interface ClassifiedLine extends SourceLine {
  kind: LineKind;
  /** The line with non-breaking spaces made ordinary (when that setting is on). Same length as the original. */
  text: string;
  /** Display column of the first non-space character, with tabs expanded. */
  column: number;
  /** Offset within the line of the first non-space character. */
  start: number;
  /** Offset within the line just past the content: trailing spaces and any end-of-line comment excluded. */
  end: number;
  keyword?: DirectiveKeyword;
  /**
   * For a line at the first column that starts with a keyword needing a
   * quoted name but has none: that keyword. On a posting (`book Sunrise
   * Bakery`), so that a line outside any entry can be told how to start the
   * keyword's line; on a directive read for one of its words (`lease
   * expense`), so that one inside an entry can be told why it ended it.
   */
  unquoted?: DirectiveKeyword;
  date?: DateMark;
}

type ReadSettings = Pick<EntrypadSettings, "parsing">;

function isCommentMark(ch: string | undefined, s: ReadSettings["parsing"]): boolean {
  return (ch === "#" && s.hashComments) || (ch === ";" && s.semicolonComments);
}

/**
 * Where content ends when end-of-line comments are on: at the first comment
 * mark that follows a space and sits outside double quotes.
 */
function contentEnd(text: string, start: number, s: ReadSettings["parsing"]): number {
  if (!s.endOfLineComments) return trimEnd(text);
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && isCommentMark(ch, s) && isSpace(text[i - 1])) return trimEnd(text, i);
  }
  return trimEnd(text);
}

/** Decides what kind of line this is, following the table in docs/shorthand.md. */
export function classifyLine(line: SourceLine, settings: ReadSettings): ClassifiedLine {
  const s = settings.parsing;
  const text = s.normalizeSpaces ? normalizeSpaces(line.text) : line.text;
  const { column, start } = indentOf(text, s.tabWidth);
  const base = { ...line, text, column, start, end: text.length };

  if (start === text.length) return { ...base, kind: "blank", end: start };
  if (isCommentMark(text[start], s)) return { ...base, kind: "comment" };

  const end = contentEnd(text, start, s);
  if (end <= start) return { ...base, kind: "comment" };

  let unquoted: string | undefined;
  if (start === 0) {
    const word = /^[A-Za-z][A-Za-z-]*(?=[ \t])/.exec(text)?.[0];
    const keyword = word?.toLowerCase();
    const rule = keyword === undefined ? undefined : keywordRule(keyword);
    if (rule && startsKeywordLine(rule, text, word!.length, end)) {
      const bare = rule.named && text[skipSpaces(text, word!.length, end)] !== '"';
      return { ...base, end, kind: "directive", keyword, ...(bare && { unquoted: keyword }) };
    }
    if (rule?.named) unquoted = keyword;
    const date = readDateMark(text.slice(0, end), settings);
    if (date) return { ...base, end, kind: "header", date };
  }
  return { ...base, end, kind: "posting", ...(unquoted !== undefined && { unquoted }) };
}
