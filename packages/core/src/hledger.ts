import { matchAccount, normaliser } from "./accounts.js";
import { joinBlocks } from "./blocks.js";
import { readBack } from "./rows.js";
import type { BlockLine } from "./blocks.js";
import type { Diagnostic, DiagnosticCode } from "./diagnostics.js";
import { formatAmount, formatEntry } from "./format.js";
import type { EntryContext } from "./format.js";
import { defaultChart } from "./packs.js";
import { parseAmount } from "./parse/amount.js";
import { isoDate, isRealDate } from "./parse/date.js";
import { entryTags, OPENING_ENTRY_ID } from "./parse/parse.js";
import { splitLines } from "./parse/text.js";
import type { SourceLine } from "./parse/text.js";
import { defaultSettings } from "./settings.js";
import type { EntrypadSettings } from "./settings.js";
import type { Account, AccountType, Book, Entry, EntryTag, Line, SourceRange } from "./types.js";

/** hledger's top-level account names, and the types they hold. A Map, since the names come from the journal: a plain object would also "hold" constructor and __proto__. */
const TOP_LEVEL = new Map<string, AccountType>([
  ["assets", "asset"],
  ["asset", "asset"],
  ["liabilities", "liability"],
  ["liability", "liability"],
  ["equity", "equity"],
  ["revenues", "revenue"],
  ["revenue", "revenue"],
  ["income", "revenue"],
  ["expenses", "expense"],
  ["expense", "expense"],
]);
const PREFIX: Record<AccountType, string> = {
  asset: "assets",
  liability: "liabilities",
  equity: "equity",
  revenue: "revenues",
  expense: "expenses",
};

export interface HledgerImport {
  /** The journal as Entrypad shorthand: from here on, this text is the book. */
  text: string;
  book: Book;
  /** What the import noticed, located in the journal it was given. */
  diagnostics: Diagnostic[];
  /**
   * The same findings located in `text` instead, for an editor to underline
   * once the shorthand is inserted: on the comment a directive was kept as,
   * the posting an amount belongs to, or the first line of the entry for a
   * date. Findings about lines that were left out aren't included.
   */
  textDiagnostics: Diagnostic[];
}

export interface HledgerOptions {
  /** The chart to match account names against. Defaults to the US GAAP intro chart with the registered packs' accounts. */
  chart?: readonly Account[];
  /** The period of the book the entries go into: dates inside it are written without a year. */
  period?: { start: string; end: string };
  today?: Date;
}

interface Finding {
  code: DiagnosticCode;
  message: string;
  source: SourceRange;
  /** Where it ended up in the shorthand, once known. */
  place?: BlockLine;
}

/** A comment line to be written, and the finding about it, if any. */
interface Note {
  text: string;
  finding?: Finding;
}

const wholeWords = (haystack: string, needle: string) =>
  new RegExp(`(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(haystack);

/**
 * An account name as an hledger journal can hold it, so that hledger reads
 * a posting to it as one posting to one account (see "Account names" in
 * hledger's journal format). hledger takes single spaces in a name and ends
 * it at two, while ledger and Entrypad's import end it at a single tab too.
 * hledger reads a name in parentheses or brackets as a virtual posting and
 * refuses an empty part between colons, and Entrypad's import reads a
 * semicolon as the start of a comment. So runs of spaces and tabs become
 * one space, a semicolon becomes a comma, a bracket the name starts with
 * goes (with its closing one), and empty parts close up. Any other name
 * comes back as it is.
 */
export function hledgerAccountName(name: string): string {
  let out = name.replace(/\s+/g, " ").replace(/;/g, ",").trim();
  for (let before = ""; out !== before; ) {
    before = out;
    if (out[0] === "(" || out[0] === "[") {
      const close = out.indexOf(out[0] === "(" ? ")" : "]");
      out = close === -1 ? out.slice(1) : out.slice(1, close) + out.slice(close + 1);
    }
    out = out
      .split(":")
      .filter((part) => part.trim())
      .join(":")
      .replace(/\s+/g, " ")
      .trim();
  }
  return out;
}

/** The chart's accounts by the name an export gives them (see `hledgerAccountName`), where that name is one account's alone. */
const exportedCache = new WeakMap<readonly Account[], Map<string, Map<string, Account | null>>>();
function byExportedName(chart: readonly Account[], settings: EntrypadSettings): Map<string, Account | null> {
  const key = normaliser(settings.accounts);
  const flags = `${+settings.accounts.ignoreCase}${+settings.accounts.collapseSpaces}`;
  let perChart = exportedCache.get(chart);
  if (!perChart) exportedCache.set(chart, (perChart = new Map()));
  let names = perChart.get(flags);
  if (!names) {
    names = new Map();
    for (const account of chart) {
      const k = key(hledgerAccountName(account.name));
      if (k) names.set(k, names.has(k) ? null : account);
    }
    perChart.set(flags, names);
  }
  return names;
}

/**
 * Finds the chart account an hledger name means. By the last part first
 * (`assets:cash` is Cash), then by longer runs of parts, since an account
 * name can hold a colon; each by the name or by the name an export gives
 * it, so a name exported with its spaces closed up still matches. Failing
 * that, the one account of the right type whose name contains the last
 * part, so `liabilities:notes` is Notes Payable.
 */
export function matchHledgerAccount(name: string, chart: readonly Account[], settings: EntrypadSettings): Account | undefined {
  const exported = byExportedName(chart, settings);
  const key = normaliser(settings.accounts);
  const find = (text: string) => matchAccount(text, chart, settings) ?? exported.get(key(hledgerAccountName(text))) ?? undefined;
  if (settings.hledger.importMatch === "full-name") return find(name);
  const parts = name.split(":");
  const last = parts[parts.length - 1]!.trim();
  const type = parts.length > 1 ? TOP_LEVEL.get(parts[0]!.trim().toLowerCase()) : undefined;
  for (let i = parts.length - 1; i >= (type ? 1 : 0); i--) {
    const found = find(parts.slice(i).join(":").trim());
    if (found) return found;
  }
  if (parts.length < 2) return undefined;
  const needle = last.toLowerCase().replace(/\s+/g, " ");
  const candidates = chart.filter((a) => (!type || a.type === type) && wholeWords(a.name.toLowerCase(), needle));
  return candidates.length === 1 ? candidates[0] : undefined;
}

const HEADER_DATE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|^(\d{1,2})[-/](\d{1,2})(?=[\s=*!(]|$)/;

/**
 * Reads an hledger amount such as `$8,000`, `$-4,000.50`, `-$12`, `+ $5` or
 * `100 USD` into signed cents. As hledger reads it, the sign, a minus or a
 * plus, can come before or after a `$` on the left, with spaces after it.
 */
function readHledgerAmount(text: string, settings: EntrypadSettings): { ok: true; cents: number } | { ok: false; problem: string } {
  let t = text.replace(/\s+/g, "");
  t = t.replace(/^USD|USD$/i, "");
  let negative = false;
  let signs = 0;
  const sign = () => {
    if (t.startsWith("-") || t.startsWith("+")) {
      if (t[0] === "-") negative = !negative;
      t = t.slice(1);
      signs++;
    }
  };
  sign();
  if (t.startsWith("$")) t = t.slice(1);
  sign();
  if (signs > 1) return { ok: false, problem: "has two signs" };
  if (!/^[0-9.,]+$/.test(t)) return { ok: false, problem: "isn't an amount in dollars" };
  const read = parseAmount(t, { parsing: { ...settings.parsing, thousandsSuffix: false } });
  if (!read.ok) return read;
  return { ok: true, cents: negative ? -read.cents : read.cents };
}

/**
 * Reads an hledger or ledger journal into Entrypad shorthand. Positive
 * amounts are debits and negative ones credits. Directives Entrypad doesn't
 * use are kept as comments (`hledger.keepUnsupportedAsComments`) and hinted.
 */
export function importHledger(
  journal: string,
  settings: EntrypadSettings = defaultSettings(),
  options: HledgerOptions = {},
): HledgerImport {
  const chart = options.chart ?? defaultChart();
  const findings: Finding[] = [];
  const keep = settings.hledger.keepUnsupportedAsComments;
  const blocks: string[] = [];
  let comments: Note[] = [];
  let entry: Entry | undefined;
  /** Findings about the entry being read: on its first line, or on one of its postings. */
  let entryFindings: { finding: Finding; posting?: number }[] = [];
  let mode: "none" | "entry" | "unsupported" | "comment-block" = "none";
  let previousYear: number | undefined;
  /** The year a `Y` or `year` directive set, and those of the `apply year` blocks open, innermost last. */
  let defaultYear: number | undefined;
  const applied: (number | undefined)[] = [];
  let count = 0;
  const currentYear = (options.today ?? new Date()).getFullYear();
  const ctx: EntryContext = { chart, settings, ...(options.period && { period: options.period }) };
  const at = (line: SourceLine, from = 0, to = line.text.length): SourceRange => ({ from: line.from + from, to: line.from + to });

  const placeNotes = () =>
    comments.forEach((c, line) => {
      if (c.finding) c.finding.place = { block: blocks.length, line };
    });
  const flushComments = () => {
    if (comments.length) {
      placeNotes();
      blocks.push(comments.map((c) => c.text).join("\n"));
    }
    comments = [];
  };
  const finish = () => {
    if (entry) {
      // hledger's blank amount has no side of its own: it takes whatever
      // balances the transaction. A shorthand blank needs one, so pick it.
      const blanks = entry.lines.filter((l) => l.blank);
      if (blanks.length === 1) {
        let net = 0;
        for (const l of entry.lines) if (!l.blank) net += l.side === "dr" ? l.amount : -l.amount;
        blanks[0]!.side = net > 0 ? "cr" : "dr";
      }
      // Comments just above a transaction, or inside it, stay with it.
      // formatEntry writes the header, then one line per posting in order.
      placeNotes();
      for (const { finding, posting } of entryFindings) {
        finding.place = { block: blocks.length, line: comments.length + (posting === undefined ? 0 : 1 + posting) };
      }
      blocks.push([...comments.map((c) => c.text), formatEntry(entry, ctx)].join("\n"));
      comments = [];
      if (entry.date) ctx.previousDate = entry.date;
    }
    entry = undefined;
    entryFindings = [];
  };
  /** `posting` is the posting the finding is about, when the directive was part of one that is kept. */
  const unsupported = (line: SourceLine, what: string, posting?: number) => {
    const finding: Finding = {
      code: "unsupported-directive",
      message: `${what} isn't used by Entrypad${keep ? ", so it was kept as a comment" : " and was left out"}`,
      source: at(line, line.text.search(/\S/), line.text.trimEnd().length),
    };
    findings.push(finding);
    if (keep) comments.push({ text: `# ${line.text.trim()}`, finding });
    else if (posting !== undefined) entryFindings.push({ finding, posting });
  };

  for (const line of splitLines(journal)) {
    const text = line.text;
    const trimmed = text.trim();

    if (mode === "comment-block") {
      if (/^end\s+comment\b/i.test(trimmed)) mode = "none";
      else comments.push({ text: trimmed ? `# ${trimmed}` : "#" });
      continue;
    }
    if (!trimmed) {
      finish();
      if (mode !== "none") mode = "none";
      flushComments();
      continue;
    }

    const indented = /^[ \t]/.test(text);
    if (!indented) {
      finish();
      mode = "none";
      if (/^[;#*%|]/.test(text)) {
        comments.push({ text: `# ${text.slice(1).trim()}`.trimEnd() });
        continue;
      }
      if (/^comment\s*$/i.test(trimmed)) {
        mode = "comment-block";
        continue;
      }
      const date = HEADER_DATE.exec(text);
      if (date) {
        readHeader(line, date);
        continue;
      }
      // hledger's default year for later dates written without one: Y 2026, Y2026 or year 2026, and apply year blocks.
      const year = /^(?:y[ \t]*|year[ \t]+|apply[ \t]+year[ \t]+)([0-9]{4})[ \t]*(?:;.*)?$/i.exec(text);
      if (year) {
        if (/^apply/i.test(text)) applied.push(defaultYear);
        defaultYear = +year[1]!;
        continue;
      }
      if (/^end[ \t]+apply[ \t]+year[ \t]*(?:;.*)?$/i.test(text) && applied.length) {
        defaultYear = applied.pop();
        continue;
      }
      if (/^[~=]/.test(text)) unsupported(line, text[0] === "~" ? "A periodic transaction" : "An automated transaction");
      else unsupported(line, `The ${trimmed.split(/\s/)[0]} directive`);
      mode = "unsupported";
      continue;
    }

    // Indented lines belong to whatever started above them.
    if (mode === "unsupported") {
      if (keep) comments.push({ text: `# ${trimmed}` });
      continue;
    }
    if (!entry) {
      findings.push({ code: "unreadable-line", message: "This indented line isn't part of a transaction", source: at(line, text.search(/\S/), text.trimEnd().length) });
      continue;
    }
    if (trimmed.startsWith(";") || trimmed.startsWith("#")) {
      // A comment line in a transaction is a comment on it or on a posting; a transaction takes its postings' tags too.
      addTags(trimmed.slice(1));
      comments.push({ text: `# ${trimmed.slice(1).trim()}`.trimEnd() });
      continue;
    }
    readPosting(line);
  }
  finish();
  flushComments();

  function readHeader(line: SourceLine, m: RegExpExecArray) {
    count++;
    entry = { id: `e${count}`, lines: [] };
    mode = "entry";
    const [year, month, day] = m[1] ? [+m[1], +m[2]!, +m[3]!] : [defaultYear ?? previousYear ?? currentYear, +m[4]!, +m[5]!];
    if (isRealDate(year, month, day)) {
      entry.date = isoDate(year, month, day);
      previousYear = year;
    } else {
      const finding: Finding = { code: "invalid-date", message: `"${m[0]}" isn't a real date`, source: at(line, 0, m[0].length) };
      findings.push(finding);
      entryFindings.push({ finding });
    }
    let rest = line.text.slice(m[0].length);
    rest = rest.replace(/^=\S+/, ""); // a secondary date
    // As hledger reads them (statusp and codep in hledger-lib's Hledger/Read/Common.hs): a status
    // mark after any spaces, then a code in parentheses after at least one space. The code can be
    // empty, as `()` is when the export puts one before a memo that starts with ( or a mark.
    rest = rest.replace(/^[ \t]*[*!]/, "").replace(/^[ \t]+\([^)]*\)/, "");
    const semicolon = rest.indexOf(";");
    const comment = semicolon >= 0 ? rest.slice(semicolon + 1) : "";
    if (semicolon >= 0) rest = rest.slice(0, semicolon);
    rest = rest.trim();
    if (rest) entry.memo = rest;
    addTags(comment);
  }

  /** Adds the Entrypad tags among the hledger tags in a comment (`adjusting:`, `operating:`) to the entry being read. */
  function addTags(comment: string) {
    const tags = [...comment.matchAll(/([A-Za-z][\w-]*):/g)].map((t) => t[1]!.toLowerCase()).filter((t): t is EntryTag => entryTags.includes(t as EntryTag));
    if (tags.length && entry) entry.tags = [...new Set([...(entry.tags ?? []), ...tags])];
  }

  function readPosting(line: SourceLine) {
    const text = line.text;
    const start = text.search(/\S/);
    let body = text.slice(start);
    const semicolon = body.indexOf(";");
    if (semicolon >= 0) body = body.slice(0, semicolon);
    body = body.trimEnd().replace(/^[*!]\s+/, "");
    const gap = /\t| {2,}/.exec(body);
    const name = (gap ? body.slice(0, gap.index) : body).trim();
    let amountText = gap ? body.slice(gap.index).trim() : "";
    if (/^[([]/.test(name)) {
      unsupported(line, "A virtual posting");
      return;
    }
    for (const mark of ["=", "@"]) {
      const i = amountText.indexOf(mark);
      if (i >= 0) {
        unsupported(line, mark === "=" ? "A balance assertion" : "A price", entry!.lines.length);
        amountText = amountText.slice(0, i).trim();
      }
    }
    const account = matchHledgerAccount(name, chart, settings);
    const written = settings.hledger.importMatch === "full-name" ? name : name.split(":").pop()!.trim();
    const posting: Line = { account: account?.id ?? written, side: "dr", amount: 0 };
    if (!amountText) posting.blank = true;
    else {
      const amount = readHledgerAmount(amountText, settings);
      if (amount.ok) {
        posting.side = amount.cents < 0 ? "cr" : "dr";
        posting.amount = Math.abs(amount.cents);
      } else {
        const from = start + text.slice(start).indexOf(amountText);
        const finding: Finding = { code: "invalid-amount", message: `"${amountText}" ${amount.problem}`, source: at(line, from, from + amountText.length) };
        findings.push(finding);
        entryFindings.push({ finding, posting: entry!.lines.length });
        posting.blank = true;
      }
    }
    entry!.lines.push(posting);
  }

  const joined = joinBlocks(blocks);
  const shorthand = joined.text;
  const book = readBack(shorthand, settings, chart, options);
  const diagnostics: Diagnostic[] = [];
  const textDiagnostics: Diagnostic[] = [];
  for (const f of findings) {
    const severity = settings.diagnostics[f.code];
    if (severity === "off") continue;
    diagnostics.push({ severity, code: f.code, message: f.message, target: { source: f.source } });
    const source = f.place && joined.range(f.place);
    if (source) textDiagnostics.push({ severity, code: f.code, message: f.message, target: { source } });
  }
  textDiagnostics.sort((a, b) => a.target.source!.from - b.target.source!.from);
  return { text: shorthand, book, diagnostics, textDiagnostics };
}

/**
 * The name an exported posting uses, following `hledger.exportAccountNames`,
 * written so hledger reads it as that one account (see `hledgerAccountName`).
 * An account the chart doesn't have keeps its name as written, with no type.
 */
function exportName(accountId: string, chart: readonly Account[], settings: EntrypadSettings): string {
  const account = chart.find((a) => a.id === accountId);
  const name = hledgerAccountName(account?.name ?? accountId) || hledgerAccountName(accountId) || "unknown";
  if (!account || settings.hledger.exportAccountNames === "plain") return name;
  return `${PREFIX[account.type]}:${name.toLowerCase()}`;
}

function exportAmount(cents: number, settings: EntrypadSettings): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  // Two decimal places always, so 8,000.00 can't be mistaken for 8.000.
  const text = formatAmount(abs).includes(".") ? formatAmount(abs) : `${formatAmount(abs)}.00`;
  return settings.hledger.exportCurrencySymbol ? `$${sign}${text}` : `${sign}${text}`;
}

const today = (d: Date) => isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate());

/**
 * A memo as a transaction's description. hledger reads a `*` or `!` at the
 * start of the text after the date as a status mark, and text in
 * parentheses there as a transaction code (statusp and codep in
 * hledger-lib's Hledger/Read/Common.hs), so a memo such as "(To record
 * depreciation)" would lose itself to the code. Such a memo goes after an
 * empty code, `()`, which hledger reads as no code, and everything after it
 * as the description. Any other memo is written as it is.
 */
const description = (memo: string) => (/^[ \t]*[*!(]/.test(memo) ? `() ${memo}` : memo);

/**
 * Writes a book as an hledger journal, which ledger also reads. Debits are
 * positive and credits negative. Every transaction needs a date, so an
 * undated entry takes the date of the nearest dated entry above it, then
 * the period start, then the first dated entry's (so opening balances in a
 * book without a period come before its first entry), then today, with a
 * comment saying so.
 */
export function exportHledger(book: Book, settings: EntrypadSettings = defaultSettings(), options: { today?: Date } = {}): string {
  const out: string[] = [];
  if (book.name) out.push(`; ${book.name}`);
  if (book.period) out.push(`; Period ${book.period.start} to ${book.period.end}`);
  if (out.length) out.push("");

  let previous: string | undefined;
  const firstDated = book.entries.find((e) => e.date)?.date;
  for (const entry of book.entries) {
    let date = entry.date;
    let note = "";
    if (!date) {
      date = previous ?? book.period?.start ?? firstDated ?? today(options.today ?? new Date());
      note = "undated in Entrypad";
    }
    if (entry.date) previous = entry.date;
    // hledger reads a semicolon in a description as the start of a comment, and the words after it
    // ending in a colon as tags. It has no way to escape one, so a memo's semicolons are written as commas.
    const memo = (entry.memo ?? (entry.id === OPENING_ENTRY_ID ? "Opening balances" : "")).replace(/;/g, ",");
    const comment = [note, ...(entry.tags ?? []).map((t) => `${t}:`)].filter(Boolean).join(", ");
    out.push(`${date}${memo ? ` ${description(memo)}` : ""}${comment ? `  ; ${comment}` : ""}`);

    const names = entry.lines.map((l) => exportName(l.account, book.chart, settings));
    const width = Math.max(...names.map((n) => n.length), 0) + 2;
    entry.lines.forEach((l, i) => {
      const unfilled = l.blank && !l.inferred;
      const signed = l.side === "dr" ? l.amount : -l.amount;
      out.push(unfilled ? `    ${names[i]}` : `    ${names[i]!.padEnd(width)}${exportAmount(signed, settings)}`);
    });
    out.push("");
  }
  return out.join("\n");
}
