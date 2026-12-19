import { matchAccount, normaliser } from "../accounts.js";
import { groupsFor, isGroupFor } from "../groups.js";
import type { Diagnostic, DiagnosticCode, DiagnosticFix } from "../diagnostics.js";
import { formatCents } from "../money.js";
import { defaultSettings, parseSettingText, setSetting, settingSpec } from "../settings.js";
import type { EntrypadSettings, SettingValue } from "../settings.js";
import { defaultChart, packBlockReaders, packDirectiveReaders, registeredPacks } from "../packs.js";
import type { PackLine, ReadContext } from "../packs.js";
import type { Account, AccountType, Book, Entry, EntryTag, Line, Model, Side, SourceRange } from "../types.js";
import { looksLikeAmount, misformedAmount, parseAmount } from "./amount.js";
import type { MisformedAmount } from "./amount.js";
import { readAssetLines } from "./asset.js";
import { readBookLine } from "./bookLine.js";
import { splitHeader } from "./header.js";
import { classifyLine } from "./classify.js";
import type { ClassifiedLine } from "./classify.js";
import { inferYear, isoDate, isRealDate, readFullDate } from "./date.js";
import { splitLines } from "./text.js";
import { backSpaces, lastWord, readAccountAndAmount, readName, skipSpaces, tokenize } from "./tokens.js";
import type { Span } from "./tokens.js";

/** A `show` line: which visual a slide displays, with its options as written. */
export interface Show {
  visual: string;
  options: string[];
  source: SourceRange;
}

export interface ParseResult {
  book: Book;
  /** The registered packs' blocks, such as a DCF `model`, in text order. */
  models: Model[];
  diagnostics: Diagnostic[];
  shows: Show[];
  /** The file's own settings, from its `set` lines, by dotted key. */
  settings: Record<string, SettingValue>;
  /** The settings the book was read with: the reader's own, overridden by the file's. */
  resolved: EntrypadSettings;
}

export interface ParseOptions {
  /** The starting chart of accounts. Defaults to the US GAAP intro chart with the registered packs' accounts (`defaultChart`). */
  chart?: readonly Account[];
  /** Today's date, for the year of a date when nothing else gives one. */
  today?: Date;
}

/** Core's visuals, which a `show` line can name. Registered packs add theirs (see `knownVisuals`). */
export const visuals = [
  "entry-cards",
  "t-accounts",
  "equation",
  "statement-flow",
  "cash-flow",
  "trial-balance",
  "schedule",
] as const;

/** Every visual a `show` line can name: core's, then each registered pack's. */
export function knownVisuals(): readonly string[] {
  const packs = registeredPacks();
  return packs.length ? [...visuals, ...packs.flatMap((p) => p.visuals ?? [])] : visuals;
}

export const entryTags: readonly EntryTag[] = ["adjusting", "closing", "operating", "investing", "financing"];

/** The id of the entry that `open` lines form. */
export const OPENING_ENTRY_ID = "opening";

/** A finding before its severity is looked up in the settings. Pack readers report their own codes. */
interface Finding {
  code: DiagnosticCode | (string & {});
  message: string;
  target: Diagnostic["target"];
  fixes?: DiagnosticFix[];
}
type Report = (f: Finding) => void;

const abs = (line: ClassifiedLine, span: Span): SourceRange => ({ from: line.from + span.from, to: line.from + span.to });
const content = (line: ClassifiedLine): Span => ({ from: line.start, to: line.end });
const sideName = (side: Side) => (side === "dr" ? "debit" : "credit");

/**
 * Reads `set` lines first, because they apply to the whole file wherever
 * they sit. Only file settings can be set; personal ones are flagged.
 */
function readSetLines(lines: ClassifiedLine[], base: EntrypadSettings, report: Report) {
  let settings = base;
  const own: Record<string, SettingValue> = {};
  for (const line of lines) {
    if (line.kind !== "directive" || line.keyword !== "set") continue;
    const source = abs(line, content(line));
    const words = line.text.slice(line.start, line.end).split(/[ \t]+/).slice(1);
    const [key, value, ...extra] = words;
    const spec = key === undefined ? undefined : settingSpec(key);
    if (!key || value === undefined || extra.length) {
      report({ code: "unknown-setting", message: "Write a setting as: set <setting> <value>", target: { source } });
    } else if (!spec) {
      report({ code: "unknown-setting", message: `"${key}" isn't a setting`, target: { source } });
    } else if (spec.scope !== "file") {
      report({ code: "unknown-setting", message: `${key} is a personal setting, so it can't be set in a book`, target: { source } });
    } else {
      const parsed = parseSettingText(spec, value);
      if (parsed === undefined) {
        report({ code: "unknown-setting", message: `"${value}" isn't a valid value for ${key}`, target: { source } });
      } else {
        settings = setSetting(settings, key, parsed);
        own[key] = parsed;
      }
    }
  }
  return { settings, own };
}

/** Reads the `book` line, or the one that counts when there are several. */
function readBookLines(lines: ClassifiedLine[], book: Book, settings: EntrypadSettings, report: Report) {
  const bookLines = lines.filter((l) => l.kind === "directive" && l.keyword === "book");
  if (!bookLines.length) return;
  const firstWins = settings.parsing.duplicateBook === "first-wins";
  const counted = firstWins ? bookLines[0]! : bookLines[bookLines.length - 1]!;
  for (const line of bookLines) {
    if (line === counted) continue;
    report({
      code: "duplicate-book",
      message: `This file has more than one book line, and the ${firstWins ? "first" : "last"} one counts`,
      target: { source: abs(line, content(line)) },
    });
  }

  const line = counted;
  const m = readBookLine(line.text.slice(0, line.end));
  if (!m) {
    report({
      code: "unreadable-line",
      message: 'Write the book line as: book "Name" period 2026-01-01..2026-01-31',
      target: { source: abs(line, content(line)) },
    });
    return;
  }
  book.name = m.name;
  if (m.start === undefined) return;
  const start = readFullDate(m.start, settings);
  const end = readFullDate(m.end!, settings);
  const periodRange = abs(line, { from: line.text.indexOf(m.start, 4), to: line.end });
  if (!start || !end || !isRealDate(start.year, start.month, start.day) || !isRealDate(end.year, end.month, end.day)) {
    report({
      code: "invalid-date",
      message: "The period needs two real dates with years, e.g. 2026-01-01..2026-01-31",
      target: { source: periodRange },
    });
    return;
  }
  const period = { start: isoDate(start.year, start.month, start.day), end: isoDate(end.year, end.month, end.day) };
  if (period.end < period.start) {
    report({ code: "invalid-date", message: "The period ends before it starts", target: { source: periodRange } });
    return;
  }
  book.period = period;
}

const ACCOUNT_TYPES: readonly AccountType[] = ["asset", "liability", "equity", "revenue", "expense"];
const ACCOUNT_FORM =
  'Write it as: account "Name" asset, optionally followed by contra "Account", alias "Name", normal debit or group current-assets';

export function accountId(name: string, chart: readonly Account[]): string {
  return freshId(name, new Set(chart.map((a) => a.id)));
}

/** An id made from the name, numbered on if another account has it. */
function freshId(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "account";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/**
 * Reads every `account` line before any posting, since postings above an
 * `account` line can use the account. The chart is built in a local array,
 * with its names and ids kept in step, and set on the book once: account
 * lookups cache an index per chart array, so a new array per line would
 * rebuild that index every time, and a long chart would take quadratic time.
 */
function readAccountLines(lines: ClassifiedLine[], book: Book, settings: EntrypadSettings, report: Report) {
  const contras: { account: Account; name: string; line: ClassifiedLine; span: Span; explicitNormal: boolean }[] = [];
  const chart = [...book.chart];
  const nameKey = normaliser(settings.accounts);
  /** Where each name is in the chart; the first account with a name keeps it, as in `matchAccount`. */
  const byName = new Map<string, number>();
  chart.forEach((a, i) => {
    const key = nameKey(a.name);
    if (key && !byName.has(key)) byName.set(key, i);
  });
  const ids = new Set(chart.map((a) => a.id));

  for (const line of lines) {
    if (line.kind !== "directive" || line.keyword !== "account") continue;
    const source = abs(line, content(line));
    const tokens = tokenize(line.text, { from: line.start + "account".length, to: line.end });
    const fail = () => report({ code: "unreadable-line", message: ACCOUNT_FORM, target: { source } });
    if (!tokens || tokens.length < 2 || !tokens[0]!.quoted || !tokens[0]!.text.trim()) {
      fail();
      continue;
    }
    const name = tokens[0]!.text.trim();
    const type = tokens[1]!.text.toLowerCase() as AccountType;
    if (tokens[1]!.quoted || !ACCOUNT_TYPES.includes(type)) {
      fail();
      continue;
    }
    const aliases: string[] = [];
    let normal: Account["normal"] | undefined;
    let contra: Span | undefined;
    let contraName: string | undefined;
    let group: string | undefined;
    let ok = true;
    for (let i = 2; i < tokens.length; i += 2) {
      const option = tokens[i]!.text.toLowerCase();
      const value = tokens[i + 1];
      if (!value || tokens[i]!.quoted) ok = false;
      else if (option === "alias") aliases.push(value.text);
      else if (option === "contra") [contraName, contra] = [value.text, value.span];
      else if (option === "normal" && /^(debit|credit)$/i.test(value.text)) normal = value.text.toLowerCase() as Account["normal"];
      else if (option === "group") group = value.text.toLowerCase();
      else ok = false;
    }
    if (!ok) {
      fail();
      continue;
    }
    if (group !== undefined && !isGroupFor(type, group)) {
      report({
        code: "unreadable-line",
        message: `"${group}" isn't a group for ${type} accounts. The groups are ${groupsFor(type).join(", ")}.`,
        target: { source },
      });
      continue;
    }

    // A line naming an account already in the chart redefines it in place.
    const key = nameKey(name);
    const at = byName.get(key);
    const existing = at === undefined ? undefined : chart[at];
    // A redefined account keeps its group unless the line names one or the group doesn't suit the new type.
    group ??= isGroupFor(type, existing?.group) ? existing!.group : undefined;
    const account: Account = {
      id: existing?.id ?? freshId(name, ids),
      name,
      type,
      normal: normal ?? (type === "asset" || type === "expense" ? "debit" : "credit"),
      ...(group !== undefined && { group }),
      ...(aliases.length && { aliases }),
    };
    if (at === undefined) {
      byName.set(key, chart.length);
      chart.push(account);
      ids.add(account.id);
    } else {
      chart[at] = account;
    }
    if (contraName !== undefined) contras.push({ account, name: contraName, line, span: contra!, explicitNormal: !!normal });
  }
  book.chart = chart;
  if (!contras.length) return;

  // Contra accounts can name an account declared further down. Setting a
  // contra changes no name, alias or id, so every lookup can use the chart
  // as declared, while the changes go into a copy (an indexed chart must
  // not change), each account read back as it stands after earlier changes.
  const declared = chart;
  const linked = [...declared];
  const slot = new Map<Account, number>();
  const position = new Map<string, number>();
  declared.forEach((a, i) => {
    if (!slot.has(a)) slot.set(a, i);
    if (!position.has(a.id)) position.set(a.id, i);
  });
  for (const c of contras) {
    const found = matchAccount(c.name, declared, settings);
    if (!found) {
      report({ code: "unknown-account", message: `"${c.name}" isn't in the chart`, target: { account: c.name, source: abs(c.line, c.span) } });
      continue;
    }
    const base = linked[slot.get(found)!]!;
    const at = position.get(c.account.id)!;
    linked[at] = {
      ...linked[at]!,
      contraOf: base.id,
      ...(!c.explicitNormal && { normal: base.normal === "debit" ? "credit" : "debit" }),
    };
  }
  book.chart = linked;
}

const packLine = (line: ClassifiedLine): PackLine => ({
  text: line.text,
  from: line.from,
  start: line.start,
  end: line.end,
  column: line.column,
});

/**
 * Hands each registered pack its blocks and directive lines. A block runs
 * from its keyword line to the next blank line or directive; its lines are
 * returned so the entry reader skips them. Directive lines need the chart
 * and the period, so this runs after the book, account and asset lines.
 */
function readPackLines(lines: ClassifiedLine[], book: Book, settings: EntrypadSettings, report: Report) {
  const models: Model[] = [];
  const consumed = new Set<number>();
  if (!registeredPacks().length) return { models, consumed };
  const blocks = packBlockReaders();
  const directives = packDirectiveReaders();
  const context: ReadContext = { book, settings, report };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.kind !== "directive" || line.keyword === undefined) continue;
    const directive = directives.get(line.keyword);
    if (directive) {
      const value = directive.reader.read(packLine(line), context);
      if (value !== undefined) ((book.directives ??= {})[line.keyword] ??= []).push(value);
      continue;
    }
    const block = blocks.get(line.keyword);
    if (!block) continue;
    const body: PackLine[] = [];
    let last = line;
    let j = i + 1;
    for (; j < lines.length; j++) {
      const next = lines[j]!;
      if (next.kind === "blank" || next.kind === "directive") break;
      consumed.add(j);
      if (next.kind === "comment") continue;
      body.push(packLine(next));
      last = next;
    }
    const source = { from: line.from + line.start, to: last.from + last.end };
    const read = block.reader.read({ keyword: line.keyword, header: packLine(line), body, source }, context);
    if (read) models.push({ kind: line.keyword, pack: block.pack.id, ...read, source });
    i = j - 1;
  }
  return { models, consumed };
}

/** A check's severity: from the settings, else the default of the pack that owns it. */
function severityOf(code: string, settings: EntrypadSettings): Diagnostic["severity"] | "off" {
  const set = (settings.diagnostics as Record<string, Diagnostic["severity"] | "off">)[code];
  if (set) return set;
  for (const pack of registeredPacks()) {
    const check = pack.checks?.find((c) => c.code === code);
    if (check) return check.severity;
  }
  return "error";
}

/** An entry being read, with what the next posting line needs to know. */
interface Building {
  entry: Entry;
  /** Display column of the first posting line: lines further right are credits. */
  referenceColumn?: number;
  /** Absolute offset just past the entry's last content. */
  end: number;
}

/**
 * Reads a whole `.entrypad` file. Never throws: anything it can't read is
 * kept as a diagnostic with the exact range of text involved, and the rest
 * of the file is read as usual.
 */
export function parse(text: string, settings: EntrypadSettings = defaultSettings(), options: ParseOptions = {}): ParseResult {
  const findings: Finding[] = [];
  const report: Report = (f) => findings.push(f);

  // Set lines are recognisable before any setting applies: they start at
  // the first column with "set", which no comment or header can.
  const raw = splitLines(text);
  const { settings: s, own } = readSetLines(raw.map((l) => classifyLine(l, settings)), settings, report);
  const lines = raw.map((l) => classifyLine(l, s));

  const book: Book = {
    chart: [...(options.chart ?? defaultChart())],
    entries: [],
    settings: {
      standard: "us-gaap",
      currency: "USD",
      decimals: s.book.decimals,
      overdrafts: s.balanceSheet?.overdrafts ?? "per-account",
      ...(s.balanceSheet?.splitBalances === false && { splitBalances: false }),
    },
  };
  const shows: Show[] = [];

  readBookLines(lines, book, s, report);
  readAccountLines(lines, book, s, report);
  // Asset lines need the period and the whole chart, so they come after both.
  readAssetLines(lines, book, s, report);
  const { models, consumed } = readPackLines(lines, book, s, report);

  const blockKeywords = new Set(registeredPacks().flatMap((p) => (p.blocks ?? []).map((b) => b.keyword)));
  const currentYear = (options.today ?? new Date()).getFullYear();
  let previousDate: string | undefined;
  let current: Building | undefined;
  const opening: Line[] = [];
  let openingSource: SourceRange | undefined;

  /**
   * Reads an amount onto a line, applying `parsing.negativeAmounts`. An
   * amount whose meaning is plain though it can't be read as written, such
   * as `1.234,56` (`misformed`, found by the caller, or `12,5`), is flagged
   * with how to write it, and with a fix that writes it so when
   * `autofix.suggestAmountFormat` is on.
   */
  const readAmount = (line: ClassifiedLine, span: Span | undefined, l: Line, target: Diagnostic["target"], misformed?: MisformedAmount) => {
    if (!span) {
      l.blank = true;
      return;
    }
    const word = line.text.slice(span.from, span.to);
    const source = abs(line, span);
    const result = misformed ? undefined : parseAmount(word, s);
    if (!result?.ok) {
      const plain = misformed ?? misformedAmount(word, s);
      const fix = plain && s.autofix.suggestAmountFormat && target.entry !== undefined && target.line !== undefined ? amountFix(target.entry, target.line, plain.cents) : undefined;
      report({ code: "invalid-amount", message: `"${word}" ${plain?.problem ?? (result as { problem: string }).problem}`, target: { ...target, source }, ...(fix && { fixes: [fix] }) });
      l.blank = true;
      return;
    }
    if (result.negative) {
      const mode = s.parsing.negativeAmounts;
      if (mode === "invalid") {
        report({
          code: "invalid-amount",
          message: `"${word}" is negative. Amounts are always positive; indentation or dr and cr set the side.`,
          target: { ...target, source },
        });
        l.blank = true;
        return;
      }
      if (mode === "other-side") l.side = l.side === "dr" ? "cr" : "dr";
      report({
        code: "negative-amount",
        message: `Amounts are always positive, so "${word}" is read as ${word.replace(/[-()$]/g, "")} on the ${sideName(l.side)} side`,
        target: { ...target, source },
      });
    }
    l.amount = result.cents;
  };

  /** Turns `<account> [<amount>]` into a line on the given side. */
  const makeLine = (line: ClassifiedLine, span: Span, side: Side, entry: Entry): Line | undefined => {
    const read = readAccountAndAmount(line.text, span);
    if (!read.ok) {
      report({ code: "unreadable-line", message: read.problem, target: { entry: entry.id, source: abs(line, span) } });
      return undefined;
    }
    let { name, nameSpan, amount } = read.value;
    let account = matchAccount(name, book.chart, s);
    // An amount written as in another country, or with a sign or currency code, isn't shaped like one, so it
    // ends up in the name. When the name then matches no account, take it out and flag it.
    const tail = !account && !amount ? misformedTail(line.text, nameSpan, s) : undefined;
    if (tail) [name, nameSpan, amount, account] = [tail.name, tail.nameSpan, tail.amount, matchAccount(tail.name, book.chart, s)];
    const l: Line = {
      account: account?.id ?? name,
      side,
      amount: 0,
      source: { line: abs(line, span), account: abs(line, nameSpan), ...(amount && { amount: abs(line, amount) }) },
    };
    readAmount(line, amount, l, { entry: entry.id, line: entry.lines.length }, tail?.misformed);
    return l;
  };

  const finish = () => {
    if (!current) return;
    current.entry.source = { from: current.entry.source!.from, to: current.end };
    inferBlank(current.entry, s);
    current = undefined;
  };

  /** Reads the tags at the end of a span; returns the span without them. */
  const readTags = (line: ClassifiedLine, span: Span, entry: Entry): Span => {
    // Groups are read from the right, so each one goes in front of those after it.
    let tags: EntryTag[] = [];
    let to = backSpaces(line.text, span.to, span.from);
    while (to > span.from && line.text[to - 1] === "]") {
      const open = line.text.lastIndexOf("[", to - 1);
      if (open < span.from || (open > span.from && line.text[open - 1] !== " " && line.text[open - 1] !== "\t")) break;
      let at = open + 1;
      const group: EntryTag[] = [];
      for (const part of line.text.slice(open + 1, to - 1).split(",")) {
        const tag = part.trim().toLowerCase();
        const from = at + part.length - part.trimStart().length;
        const range = abs(line, { from, to: from + Math.max(1, part.trim().length) });
        if (entryTags.includes(tag as EntryTag)) {
          group.push(tag as EntryTag);
        } else {
          report({
            code: "unknown-tag",
            message: `"${part.trim()}" isn't a tag. The tags are adjusting, closing, operating, investing and financing.`,
            target: { entry: entry.id, source: range },
          });
        }
        at += part.length + 1;
      }
      tags = [...group, ...tags];
      to = backSpaces(line.text, open, span.from);
    }
    tags = tags.filter((t, i) => tags.indexOf(t) === i);
    if (tags.length) entry.tags = tags;
    return { from: span.from, to };
  };

  /** Splits one side of a one-line entry into postings. */
  const readSideItems = (line: ClassifiedLine, span: Span, side: Side, entry: Entry) => {
    const from = skipSpaces(line.text, span.from, span.to);
    const to = backSpaces(line.text, span.to, from);
    if (from >= to) {
      report({
        code: "unreadable-line",
        message: `This one-line entry has no ${sideName(side)}s ${side === "dr" ? "before" : "after"} the slash.`,
        target: { entry: entry.id, source: abs(line, { from: Math.min(span.from, to), to: Math.max(span.to, from) }) },
      });
      return;
    }
    const always = s.parsing.oneLineCommas === "always";
    const items: Span[] = [];
    let start = from;
    let quoted = false;
    for (let i = from; i < to; i++) {
      const ch = line.text[i];
      if (ch === '"') quoted = !quoted;
      if (ch !== "," || quoted || (line.text[i + 1] !== " " && line.text[i + 1] !== "\t")) continue;
      let w = i;
      while (w > start && line.text[w - 1] !== " " && line.text[w - 1] !== "\t") w--;
      if (!always && !looksLikeAmount(line.text.slice(w, i))) continue;
      items.push({ from: start, to: backSpaces(line.text, i, start) });
      start = skipSpaces(line.text, i + 1, to);
    }
    items.push({ from: start, to });
    for (const item of items) {
      const l = makeLine(line, item, side, entry);
      if (l) entry.lines.push(l);
    }
  };

  const readHeader = (line: ClassifiedLine) => {
    const entry: Entry = { id: `e${book.entries.length + 1}`, lines: [], source: abs(line, { from: 0, to: line.end }) };
    const mark = line.date!;
    if (mark.kind === "date") {
      const year =
        mark.year ??
        inferYear(
          mark.month,
          mark.day,
          { ...(book.period && { period: book.period }), ...(previousDate !== undefined && { previousDate }), currentYear },
          s,
        );
      if (isRealDate(year, mark.month, mark.day)) {
        entry.date = isoDate(year, mark.month, mark.day);
        previousDate = entry.date;
      } else {
        report({
          code: "invalid-date",
          message: `"${line.text.slice(0, mark.length)}" isn't a real date`,
          target: { entry: entry.id, source: abs(line, { from: 0, to: mark.length }) },
        });
      }
    }

    let bodyFrom = skipSpaces(line.text, mark.length, line.end);
    if (line.text[bodyFrom] === ",") bodyFrom = skipSpaces(line.text, bodyFrom + 1, line.end);
    // The memo, in double quotes or not, the tags, and the one-line form's
    // "<memo> [tags]: <debits> / <credits>" (see splitHeader).
    const split = splitHeader(line.text, bodyFrom, line.end, s);
    const head = readTags(line, split.head, entry);
    const memo = split.quoted ? split.quoted.memo : line.text.slice(head.from, head.to).trim();
    if (memo) entry.memo = memo;

    if (split.colon !== undefined) {
      readSideItems(line, { from: split.colon + 1, to: split.slash! }, "dr", entry);
      readSideItems(line, { from: split.slash! + 1, to: line.end }, "cr", entry);
    }
    book.entries.push(entry);
    current = { entry, end: line.from + line.end };
  };

  const readPosting = (line: ClassifiedLine, b: Building) => {
    let span = content(line);
    const explicit = /^(dr|cr)[ \t]+/i.exec(line.text.slice(span.from, span.to));
    b.referenceColumn ??= line.column;
    const side: Side = explicit
      ? (explicit[1]!.toLowerCase() as Side)
      : line.column > b.referenceColumn
        ? "cr"
        : "dr";
    if (explicit) span = { from: span.from + explicit[0].length, to: span.to };
    const l = makeLine(line, span, side, b.entry);
    if (l) {
      l.source!.line = abs(line, content(line));
      b.entry.lines.push(l);
    }
    b.end = line.from + line.end;
  };

  const readOpen = (line: ClassifiedLine) => {
    const span = { from: skipSpaces(line.text, line.start + "open".length, line.end), to: line.end };
    const form = "Write an opening balance as: open <Account> <amount>, with dr or cr before the amount for an abnormal balance";
    if (span.from >= span.to) {
      report({ code: "unreadable-line", message: form, target: { entry: OPENING_ENTRY_ID, source: abs(line, content(line)) } });
      return;
    }
    // The amount can be left blank, as on a posting line: the one blank balance is filled in.
    const split = lastWord(line.text, span);
    const amount = split && looksLikeAmount(line.text.slice(split.word.from, split.word.to)) ? split.word : undefined;
    let nameSpan = amount ? split!.rest : span;
    let side: Side | undefined;
    const sideWord = lastWord(line.text, nameSpan);
    if (sideWord && /^(dr|cr)$/i.test(line.text.slice(sideWord.word.from, sideWord.word.to))) {
      side = line.text.slice(sideWord.word.from, sideWord.word.to).toLowerCase() as Side;
      nameSpan = sideWord.rest;
    }
    const name = readName(line.text, nameSpan);
    if (!name.ok) {
      report({ code: "unreadable-line", message: form, target: { entry: OPENING_ENTRY_ID, source: abs(line, content(line)) } });
      return;
    }
    let accountName = name.name;
    let account = matchAccount(accountName, book.chart, s);
    let amountSpan = amount;
    const tail = !account && !amount && !side ? misformedTail(line.text, nameSpan, s) : undefined;
    if (tail) {
      [accountName, nameSpan, amountSpan, account] = [tail.name, tail.nameSpan, tail.amount, matchAccount(tail.name, book.chart, s)];
      const sideWord = lastWord(line.text, nameSpan);
      if (sideWord && /^(dr|cr)$/i.test(line.text.slice(sideWord.word.from, sideWord.word.to))) {
        side = line.text.slice(sideWord.word.from, sideWord.word.to).toLowerCase() as Side;
        nameSpan = sideWord.rest;
        const plain = readName(line.text, nameSpan);
        accountName = plain.ok ? plain.name : line.text.slice(nameSpan.from, nameSpan.to);
        account = matchAccount(accountName, book.chart, s);
      }
    }
    const l: Line = {
      account: account?.id ?? accountName,
      side: side ?? (account?.normal === "credit" ? "cr" : "dr"),
      amount: 0,
      source: { line: abs(line, content(line)), account: abs(line, nameSpan), ...(amountSpan && { amount: abs(line, amountSpan) }) },
    };
    readAmount(line, amountSpan, l, { entry: OPENING_ENTRY_ID, line: opening.length }, tail?.misformed);
    opening.push(l);
    const range = abs(line, content(line));
    openingSource = openingSource ? { from: openingSource.from, to: range.to } : range;
  };

  /**
   * A block's keyword line without its quoted name, such as `model years
   * ago`, right below an entry's lines: probably a posting at the first
   * column, which the block takes instead, ending the entry and taking the
   * postings below it, which would otherwise vanish without a word. (A
   * directive's line, such as `lease expense`, takes only itself, and the
   * postings below it are flagged as outside any entry.)
   */
  const keywordInEntry = (line: ClassifiedLine) => {
    const keyword = line.unquoted!;
    report({
      code: "keyword-in-entry",
      message: `This line starts with "${line.text.slice(line.start, line.start + keyword.length)}" at the first column, so it and the lines below it, up to a blank line, are read as a ${keyword} block instead of postings in the entry above. Indent a posting, or put its account name in double quotes.`,
      target: { entry: current!.entry.id, source: abs(line, content(line)) },
    });
  };

  const readShow = (line: ClassifiedLine) => {
    const after = line.start + "show".length;
    const colonAt = line.text.indexOf(":", after);
    const colon = colonAt >= 0 && colonAt < line.end ? colonAt : -1;
    const visualFrom = skipSpaces(line.text, after, line.end);
    const visualSpan = { from: visualFrom, to: backSpaces(line.text, colon >= 0 ? colon : line.end, visualFrom) };
    const visual = line.text.slice(visualSpan.from, visualSpan.to);
    const all = knownVisuals();
    const known = all.find((v) => v === visual.toLowerCase());
    const source = abs(line, content(line));
    let options = colon >= 0 ? line.text.slice(colon + 1, line.end).split(",").map((o) => o.trim()) : [];
    if (options.length === 1 && options[0] === "") options = [];
    // Rejoin account names that contain a comma, e.g. "Accumulated Depreciation, Equipment".
    const merged: string[] = [];
    for (let i = 0; i < options.length; i++) {
      const joined = `${options[i]}, ${options[i + 1]}`;
      if (i + 1 < options.length && !matchAccount(options[i]!, book.chart, s) && matchAccount(joined, book.chart, s)) {
        merged.push(joined);
        i++;
      } else merged.push(options[i]!);
    }
    if (!known) {
      report({
        code: "unknown-visual",
        message: `"${visual}" isn't a visual. The visuals are ${all.join(", ")}.`,
        target: { source: abs(line, visualSpan.from < visualSpan.to ? visualSpan : content(line)) },
      });
    }
    shows.push({ visual: known ?? visual, options: merged.filter(Boolean), source });
  };

  for (const [index, line] of lines.entries()) {
    if (consumed.has(index)) continue;
    switch (line.kind) {
      case "blank":
        if (s.parsing.blankLineEndsEntry) finish();
        break;
      case "comment":
        break;
      case "directive":
        if (current && line.unquoted !== undefined && blockKeywords.has(line.unquoted)) keywordInEntry(line);
        finish();
        if (line.keyword === "open") readOpen(line);
        else if (line.keyword === "show") readShow(line);
        break;
      case "header":
        finish();
        readHeader(line);
        break;
      case "posting":
        if (current) readPosting(line, current);
        else {
          // A keyword line missing its quotes, such as `book Sunrise Bakery`, is read as a posting.
          const quote = line.unquoted ? `, or put the name in double quotes to start a ${line.unquoted} line: ${line.unquoted} "Name"` : "";
          report({
            code: "unreadable-line",
            message: `This line isn't part of an entry. Start an entry with a date or "-"${quote}.`,
            target: { source: abs(line, content(line)) },
          });
        }
        break;
    }
  }
  finish();

  if (opening.length) {
    const entry: Entry = {
      id: OPENING_ENTRY_ID,
      ...(book.period && { date: book.period.start }),
      memo: "Opening balances",
      lines: opening,
      source: openingSource!,
    };
    inferBlank(entry, s);
    book.entries.unshift(entry);
  }

  const diagnostics: Diagnostic[] = [];
  for (const f of findings) {
    const severity = severityOf(f.code, s);
    if (severity !== "off") diagnostics.push({ severity, ...f });
  }
  return { book, models, diagnostics, shows, settings: own, resolved: s };
}

/** The fix that writes a line's amount as `cents`. */
function amountFix(entryId: string, index: number, cents: number): DiagnosticFix {
  return {
    label: `Change to ${formatCents(cents, cents % 100 ? 2 : 0)}`,
    apply: (book) => ({
      ...book,
      entries: book.entries.map((e) =>
        e.id === entryId ? { ...e, lines: e.lines.map((l, i) => (i === index ? { account: l.account, side: l.side, amount: cents, ...(l.source && { source: l.source }) } : l)) } : e,
      ),
    }),
  };
}

/**
 * An amount at the end of a name, written so it isn't shaped like one:
 * `Cash 1.234,56`, `Cash +500` or `Cash 500 USD`. Gives the name without
 * it, where the amount is, and what it stands for; undefined when the name
 * doesn't end that way, or nothing would be left of it.
 */
function misformedTail(text: string, nameSpan: Span, settings: EntrypadSettings): { name: string; nameSpan: Span; amount: Span; misformed: MisformedAmount } | undefined {
  const last = lastWord(text, nameSpan);
  if (!last) return undefined;
  const word = text.slice(last.word.from, last.word.to);
  let rest = last.rest;
  let amount = last.word;
  let misformed: MisformedAmount | undefined;
  if (/^usd$/i.test(word)) {
    const number = lastWord(text, last.rest);
    if (!number) return undefined;
    const written = text.slice(number.word.from, number.word.to);
    const read = parseAmount(written, settings);
    const cents = read.ok && !read.negative ? read.cents : misformedAmount(written, settings)?.cents;
    if (cents === undefined) return undefined;
    const plain = formatCents(cents, cents % 100 ? 2 : 0);
    misformed = { cents, problem: `has a currency code. Amounts are in US dollars and written without one, as in ${plain}.` };
    rest = number.rest;
    amount = { from: number.word.from, to: last.word.to };
  } else {
    misformed = misformedAmount(word, settings);
  }
  if (!misformed) return undefined;
  const name = readName(text, rest);
  return name.ok ? { name: name.name, nameSpan: rest, amount, misformed } : undefined;
}

/**
 * Fills in the one blank amount that balances an entry, when
 * `autofix.inferBlankAmount` is on. With two or more blanks, or when the
 * balancing amount would be zero or negative, nothing is filled in and the
 * book rules flag the entry.
 */
function inferBlank(entry: Entry, settings: EntrypadSettings) {
  const blanks = entry.lines.filter((l) => l.blank);
  if (blanks.length !== 1 || !settings.autofix.inferBlankAmount) return;
  let net = 0;
  for (const l of entry.lines) if (!l.blank) net += l.side === "dr" ? l.amount : -l.amount;
  const blank = blanks[0]!;
  const needed = blank.side === "dr" ? -net : net;
  if (needed > 0) {
    blank.amount = needed;
    blank.inferred = true;
  }
}
