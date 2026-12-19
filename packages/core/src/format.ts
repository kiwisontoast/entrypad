import { isGroupFor } from "./groups.js";
import { defaultChart, packBlockReaders, packDirectiveReaders, registeredPacks } from "./packs.js";
import { groupThousands } from "./money.js";
import { looksLikeAmount } from "./parse/amount.js";
import { assetKeywords } from "./parse/asset.js";
import { classifyLine } from "./parse/classify.js";
import { inferYear } from "./parse/date.js";
import { formatMemo, quoteMemo } from "./parse/header.js";
import { OPENING_ENTRY_ID } from "./parse/parse.js";
import { normalizeSpaces, splitLines } from "./parse/text.js";
import type { Show } from "./parse/parse.js";
import { defaultSettings, fileSettingLines } from "./settings.js";
import type { EntrypadSettings } from "./settings.js";
import type { Account, Asset, Book, Entry, Line, Side } from "./types.js";

export interface FormatOptions {
  /** Written as `set` lines where they differ from the defaults, and used to decide when a year can be left out. */
  settings?: EntrypadSettings;
  /** `show` lines, written at the end. */
  shows?: readonly Show[];
  /** The chart the book started from; only accounts that differ from it get `account` lines. Defaults to the US GAAP intro chart with the registered packs' accounts. */
  baseChart?: readonly Account[];
  /**
   * The text the book was read from. The registered packs' directive lines
   * and blocks in it, such as a `loan` line or a DCF `model`, are copied
   * word for word into their places among the entries: a book holds what
   * they say, but not how to write them. Without it, they are left out.
   */
  source?: string;
  newline?: "\n" | "\r\n";
}

/** Context for writing one entry: what a reader will know when they reach it. */
export interface EntryContext {
  chart: readonly Account[];
  settings: EntrypadSettings;
  period?: { start: string; end: string };
  /** The year of the nearest dated entry above. */
  previousYear?: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DEBIT_INDENT = "  ";
const CREDIT_INDENT = "      ";

/** Writes integer cents exactly: 1,200 or 1,200.50. */
export function formatAmount(cents: number): string {
  const abs = Math.abs(cents);
  const whole = groupThousands(Math.floor(abs / 100));
  const frac = abs % 100;
  return (cents < 0 ? "-" : "") + (frac ? `${whole}.${String(frac).padStart(2, "0")}` : whole);
}

/**
 * Quotes a name that would otherwise be misread, e.g. one ending in a
 * number. `sideWordLast` is for `open` lines, where `dr` or `cr` can follow
 * the name; `inList` for a posting in the one-line form, where a comma can
 * end one posting and start the next. With `endOfLineComments` (the
 * `parsing.endOfLineComments` setting) a `#` or `;` after a space would
 * start a comment, so a name holding one is quoted too. A non-breaking
 * space counts as an ordinary one, as the parser reads it with
 * `parsing.normalizeSpaces` on (with it off, the quotes are harmless).
 */
export function quoteName(name: string, { sideWordLast = false, inList = false, endOfLineComments = false } = {}): string {
  const plain = normalizeSpaces(name);
  const words = plain.split(/\s+/);
  const last = words[words.length - 1] ?? "";
  const risky =
    looksLikeAmount(last) ||
    /^(dr|cr)\s/i.test(plain) ||
    (sideWordLast && words.length > 1 && /^(dr|cr)$/i.test(last)) ||
    (inList && /,[ \t]/.test(plain)) ||
    (endOfLineComments && /[ \t][#;]/.test(plain)) ||
    /^[#;"]/.test(plain) ||
    // A name is read without the spaces and tabs around it. A carriage return ends the line, so a name ending
    // in one can't read back; quoted, it leaves an unclosed quote that is flagged, not an amount read from the name.
    /^[ \t]|[ \t\r]$/.test(plain);
  return risky ? quoted(name) : name;
}

/** A name in double quotes, with each double quote inside written twice. */
export const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;

const nameOf = (account: string, chart: readonly Account[]) => chart.find((a) => a.id === account)?.name ?? account;

/** A line with a negative amount is the same posting on the other side. */
function normalised(line: Line): { side: Side; amount: number } {
  return line.amount < 0
    ? { side: line.side === "dr" ? "cr" : "dr", amount: -line.amount }
    : { side: line.side, amount: line.amount };
}

/**
 * Writes a date, leaving the year out when a reader would infer the same
 * one. A year is always written with four digits (`Jan 3, 0999`), as the
 * parser reads it.
 */
export function formatDate(iso: string, ctx: EntryContext): string {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  const short = `${MONTHS[month - 1]} ${day}`;
  // The current year is no use: the file would mean something else next year.
  const NONE = -1;
  const inferred = inferYear(
    month,
    day,
    { ...(ctx.period && { period: ctx.period }), ...(ctx.previousYear !== undefined && { previousYear: ctx.previousYear }), currentYear: NONE },
    ctx.settings,
  );
  return inferred === year ? short : `${short}, ${String(year).padStart(4, "0")}`;
}

/**
 * Writes an entry's header line: its date, memo and tags. The memo is in
 * double quotes when it needs them, or always with `quotedMemo`.
 */
export function formatHeader(entry: Entry, ctx: EntryContext, { quotedMemo = false } = {}): string {
  const date = entry.date ? formatDate(entry.date, ctx) : "-";
  const memo = entry.memo ?? "";
  let header = date.padEnd(6) + " " + (quotedMemo && memo ? quoteMemo(memo) : formatMemo(memo, ctx.settings));
  if (entry.tags?.length) header += `${entry.memo ? "   " : ""}[${entry.tags.join(", ")}]`;
  return header.trimEnd();
}

/** A posting ready to lay out: its side, its account name as it is to be written, and its amount as written ("" when blank). */
export interface PostingText {
  side: Side;
  name: string;
  amount: string;
}

/** The text of a line's account name and amount, as the formatter writes them. */
export function postingText(line: Line, ctx: EntryContext): PostingText {
  const { side, amount } = normalised(line);
  return { side, name: quoteName(nameOf(line.account, ctx.chart), { endOfLineComments: ctx.settings.parsing.endOfLineComments }), amount: line.blank ? "" : formatAmount(amount) };
}

/**
 * Lays out posting lines the way the formatter does: debits under the
 * header, credits indented further, and each side's amounts right-aligned
 * in a column of its own.
 */
export function formatPostings(lines: readonly PostingText[]): string[] {
  // The first posting sets the reference column, so an entry that starts
  // with a credit spells out every side.
  const explicit = lines[0]?.side === "cr";
  const lead = (side: Side) => (explicit ? `${DEBIT_INDENT}${side} ` : side === "dr" ? DEBIT_INDENT : CREDIT_INDENT);
  const width = Math.max(...lines.map((l) => lead(l.side).length + l.name.length), 0) + 2;
  const amountWidth = Math.max(...lines.map((l) => l.amount.length), 0);
  return lines.map((l) => {
    const start = (lead(l.side) + l.name).padEnd(width);
    const column = l.side === "dr" || explicit ? 0 : amountWidth + 2;
    return l.amount ? start + " ".repeat(column) + l.amount.padStart(amountWidth) : lead(l.side) + l.name;
  });
}

/** Writes one entry (not the opening balances) as canonical shorthand. */
export function formatEntry(entry: Entry, ctx: EntryContext, newline = "\n"): string {
  return [formatHeader(entry, ctx), ...formatPostings(entry.lines.map((l) => postingText(l, ctx)))].join(newline);
}

/**
 * Writes one opening balance as an `open` line, naming a side only when it
 * isn't the account's normal one. A blank balance the parser filled in is
 * written as its amount; one it couldn't fill in (one of two or more
 * blanks) is written blank, so `ambiguous-blank` still flags it.
 */
export function formatOpenLine(line: Line, chart: readonly Account[], settings: EntrypadSettings = defaultSettings()): string {
  const { side, amount } = normalised(line);
  const account = chart.find((a) => a.id === line.account);
  const normal: Side = account?.normal === "credit" ? "cr" : "dr";
  const name = quoteName(nameOf(line.account, chart), { sideWordLast: true, endOfLineComments: settings.parsing.endOfLineComments });
  const shown = line.blank && !line.inferred ? "" : ` ${formatAmount(amount)}`;
  return `open ${name}${side === normal ? "" : ` ${side}`}${shown}`;
}

/** Writes the opening balances as `open` lines (see `formatOpenLine`). */
export function formatOpening(entry: Entry, chart: readonly Account[], newline = "\n", settings: EntrypadSettings = defaultSettings()): string {
  return entry.lines.map((l) => formatOpenLine(l, chart, settings)).join(newline);
}

/** `original` is the same account in the starting chart, whose group a redefinition keeps. */
function accountLine(account: Account, chart: readonly Account[], original?: Account): string {
  let line = `account ${quoted(account.name)} ${account.type}`;
  const keptGroup = isGroupFor(account.type, original?.group) ? original!.group : undefined;
  if (isGroupFor(account.type, account.group) && account.group !== keptGroup) line += ` group ${account.group}`;
  const base = account.contraOf ? chart.find((a) => a.id === account.contraOf) : undefined;
  if (base) line += ` contra ${quoted(base.name)}`;
  for (const alias of account.aliases ?? []) line += ` alias ${quoted(alias)}`;
  const implied = base
    ? base.normal === "debit"
      ? "credit"
      : "debit"
    : account.type === "asset" || account.type === "expense"
      ? "debit"
      : "credit";
  if (account.normal !== implied) line += ` normal ${account.normal}`;
  return line;
}

const same = (a: Account, b: Account) => JSON.stringify(a) === JSON.stringify(b);

const MONTH_YEAR = (month: string) => `${MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;

/** Writes an `asset` line with every part spelled out, in a fixed order. */
export function formatAsset(asset: Asset, chart: readonly Account[]): string {
  const account = nameOf(asset.account, chart);
  const clashes = account.split(/\s+/).some((w) => (assetKeywords as readonly string[]).includes(w.toLowerCase()));
  const shownAccount = clashes || /^"/.test(account) || account !== account.trim() ? quoted(account) : account;
  let line = `asset ${quoted(asset.name)} account ${shownAccount} cost ${formatAmount(asset.cost)} salvage ${formatAmount(asset.salvage)}`;
  if (asset.method === "units") {
    line += ` units ${formatAmount((asset.units ?? 0) * 100)} from ${asset.from}`;
    for (const u of asset.usage ?? []) line += ` used ${formatAmount(u.units * 100)} in ${MONTH_YEAR(u.month)}`;
    return line;
  }
  return `${line} life ${formatLife(asset.life ?? 0)} method ${asset.method} from ${asset.from}`;
}

/** A useful life in months as an `asset` line writes it: in years when it is a whole number of them. */
export function formatLife(months: number): string {
  return months % 12 === 0 && months > 0 ? `${months / 12} year${months === 12 ? "" : "s"}` : `${months} month${months === 1 ? "" : "s"}`;
}

/** A term in months as a loan or bond line writes it: in years when it is a whole number of them (or as `unit` asks), otherwise in months. */
export function formatTerm(months: number, unit: "years" | "months" = months % 12 === 0 ? "years" : "months"): string {
  if (unit === "years" && months % 12 === 0) return `${months / 12} year${months === 12 ? "" : "s"}`;
  return `${months} month${months === 1 ? "" : "s"}`;
}

/** A registered pack's directive line or block, as written, and where it starts in the text. */
interface PackText {
  from: number;
  lines: string[];
}

/**
 * The registered packs' directive lines and blocks in `text`, in order: a
 * block from its keyword line through the last line before the next blank
 * line or directive, comment lines inside it included, as the parser reads
 * it. Lines are classified with `settings`, as the parser would read them.
 */
function packTexts(text: string, settings: EntrypadSettings): PackText[] {
  if (!registeredPacks().length) return [];
  const blocks = packBlockReaders();
  const directives = packDirectiveReaders();
  const raw = splitLines(text);
  const lines = raw.map((l) => classifyLine(l, settings));
  const out: PackText[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.kind !== "directive" || line.keyword === undefined) continue;
    if (directives.has(line.keyword)) {
      out.push({ from: line.from, lines: [raw[i]!.text.trimEnd()] });
      continue;
    }
    if (!blocks.has(line.keyword)) continue;
    let j = i + 1;
    while (j < lines.length && lines[j]!.kind !== "blank" && lines[j]!.kind !== "directive") j++;
    out.push({ from: line.from, lines: raw.slice(i, j).map((l) => l.text.trimEnd()) });
    i = j - 1;
  }
  return out;
}

export function formatShow(show: Show): string {
  return `show ${show.visual}${show.options.length ? `: ${show.options.join(", ")}` : ""}`;
}

/**
 * Writes a whole book as canonical shorthand. Reading the result gives the
 * same book back, and formatting that again gives the same text. A
 * registered pack's lines and blocks come from `options.source`, word for
 * word, in their places among the entries (see `FormatOptions.source`):
 * pass the text the book was read from, or a book with loans, models or
 * other pack lines loses them.
 */
export function format(book: Book, options: FormatOptions = {}): string {
  const nl = options.newline ?? "\n";
  const settings = options.settings ?? defaultSettings();
  const baseChart = options.baseChart ?? defaultChart();
  const sections: string[] = [];

  const head: string[] = [];
  if (book.name !== undefined || book.period) {
    head.push(`book ${quoted(book.name ?? "")}${book.period ? ` period ${book.period.start}..${book.period.end}` : ""}`);
  }
  head.push(...fileSettingLines(settings));
  for (const account of book.chart) {
    const base = baseChart.find((a) => a.id === account.id);
    if (!base || !same(base, account)) head.push(accountLine(account, book.chart, base));
  }
  for (const asset of book.assets ?? []) head.push(formatAsset(asset, book.chart));
  if (head.length) sections.push(head.join(nl));

  // Pack lines and blocks go in front of the first entry that came after them in the source.
  const packs = options.source === undefined ? [] : packTexts(options.source, settings);
  let next = 0;
  const packsBefore = (at: number) => {
    const run: string[] = [];
    while (next < packs.length && packs[next]!.from < at) run.push(...packs[next++]!.lines);
    if (run.length) sections.push(run.join(nl));
  };

  const ctx: EntryContext = { chart: book.chart, settings, ...(book.period && { period: book.period }) };
  for (const entry of book.entries) {
    if (entry.source) packsBefore(entry.source.from);
    if (entry.id === OPENING_ENTRY_ID) {
      if (entry.lines.length) sections.push(formatOpening(entry, book.chart, nl, settings));
      continue;
    }
    sections.push(formatEntry(entry, ctx, nl));
    if (entry.date) ctx.previousYear = +entry.date.slice(0, 4);
  }
  packsBefore(Infinity);

  if (options.shows?.length) sections.push(options.shows.map(formatShow).join(nl));
  return sections.join(nl + nl) + nl;
}
