/**
 * The `loan` directive: a loan in a book, read from one line such as
 *
 *     loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-15
 *
 * An optional `interest <account>` part names the expense account its
 * interest is recorded in; without it, Interest Expense.
 *
 * It posts nothing. Its schedule is a view (see schedule.ts), and the
 * `loan-mismatch` check compares the book's entries with it.
 */
import { formatAmount, formatCents, formatTerm, isRealDate, matchAccount, parseAmount, quoted, readFullDate, tokenize } from "@entrypad/core";
import type { Account, Book, DirectiveReader, PackLine, ReadContext, SourceRange, Span, TextChange, Token } from "@entrypad/core";
import { formatPercent, MAX_CENTS, parsePercent } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";
import { fitsLoan, loanSchedule } from "./schedule.js";

export type LoanPayments = "monthly" | "annually";

/** A loan, from a `loan` line. Amounts are integer cents and the rate a `Rate`. */
export interface Loan {
  /** Stable identifier made from the name, e.g. "bank-loan". */
  id: string;
  name: string;
  /** The liability account the loan is carried in: its id when it matched the chart, otherwise the name as written. */
  account: string;
  /**
   * The expense account its interest is recorded in, when the line names
   * one (its id when it matched the chart, otherwise the name as written).
   * Absent when the line leaves it out: then Interest Expense.
   */
  interest?: string;
  /** The amount borrowed, in cents. */
  principal: number;
  /** The annual rate: 6.875% is 68,750 millionths. */
  rate: Rate;
  /** The term in months (a whole number of years when payments are annual). */
  term: number;
  payments: LoanPayments;
  /** ISO date the loan is taken out; the first payment falls one period later. */
  from: string;
  /** The line, from the word `loan` to the end of its content. */
  source?: SourceRange;
}

/** The words that start each part of a `loan` line. An account name containing one is quoted. */
export const loanKeywords = ["account", "interest", "principal", "rate", "term", "payments", "from"] as const;
/** The parts every loan line must have; `interest` is optional. */
const REQUIRED = ["account", "principal", "rate", "term", "payments", "from"] as const;
type Keyword = (typeof loanKeywords)[number];

/** The longest term a loan line accepts, in months. */
export const MAX_TERM = 50 * 12;

const FORM = 'Write it as: loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-15';

const isKeyword = (t: Token) => !t.quoted && (loanKeywords as readonly string[]).includes(t.text.toLowerCase());

interface Part {
  key: Keyword;
  keyToken: Token;
  values: Token[];
}

/** Splits the tokens after a loan's name into parts, each a keyword and the words up to the next one. */
function splitParts(tokens: readonly Token[]): { parts: Part[]; stray?: Token } {
  const parts: Part[] = [];
  for (const t of tokens) {
    const current = parts[parts.length - 1];
    if (isKeyword(t)) parts.push({ key: t.text.toLowerCase() as Keyword, keyToken: t, values: [] });
    else if (current) current.values.push(t);
    else return { parts, stray: t };
  }
  return { parts };
}

/**
 * `3 years`, `36 months` or `2.5 years`, as a whole number of months. The
 * count is read exactly, in BigInt, so a term that isn't a whole number of
 * months (0.0833333 years) is refused rather than rounded. A term beyond
 * any loan comes back as Infinity, for the caller's limit to refuse.
 */
export function readTerm(count: string, unit: string): number | undefined {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(count);
  const perUnit = /^years?$/i.test(unit) ? 12n : /^months?$/i.test(unit) ? 1n : 0n;
  if (!m || !perUnit) return undefined;
  const scale = 10n ** BigInt(m[2]?.length ?? 0);
  const scaled = BigInt(m[1]! + (m[2] ?? "")) * perUnit;
  if (scaled % scale !== 0n || scaled === 0n) return undefined;
  const months = scaled / scale;
  return months > 1_000_000n ? Infinity : Number(months);
}

const isoOf = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

function slug(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "loan";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** Ids already given out in each book, so two loans with one name get different ids. */
const idsByBook = new WeakMap<Book, Set<string>>();

/**
 * Reads one `loan` line. A part that can't be read is reported with its
 * exact range and the loan is left out, so no schedule is drawn from a
 * guess; an account that isn't in the chart is kept as written and flagged,
 * as in a posting.
 */
export function readLoan(line: PackLine, { book, settings, report }: ReadContext): Loan | undefined {
  const abs = (span: Span): SourceRange => ({ from: line.from + span.from, to: line.from + span.to });
  const source = abs({ from: line.start, to: line.end });
  let ok = true;
  const flag = (code: string, message: string, span?: Span) => {
    ok = false;
    report({ code, message, target: { source: span ? abs(span) : source } });
  };

  const tokens = tokenize(line.text, { from: line.start + "loan".length, to: line.end });
  if (!tokens?.length || !tokens[0]!.quoted || !tokens[0]!.text.trim()) {
    flag("unreadable-line", FORM);
    return undefined;
  }
  const name = tokens[0]!.text.trim();
  const { parts, stray } = splitParts(tokens.slice(1));
  if (stray) {
    flag("unreadable-line", `"${stray.text}" isn't part of a loan line. ${FORM}`, stray.span);
    return undefined;
  }

  // An unquoted account name that holds one of the line's words, as in
  // `interest Interest Expense`, leaves its part empty and starts another
  // part that then appears twice. Say what is wrong once, rather than the
  // two confusing findings that would follow.
  for (const [i, part] of parts.entries()) {
    const next = parts[i + 1];
    if (part.values.length || (part.key !== "account" && part.key !== "interest") || !next) continue;
    if (next.key !== part.key && parts.filter((p) => p.key === next.key).length < 2) continue;
    const words = [next.keyToken, ...next.values];
    const name = line.text.slice(next.keyToken.span.from, words[words.length - 1]!.span.to);
    flag(
      "unreadable-line",
      `The account name "${name}" contains "${next.keyToken.text}", one of the loan line's words, so it needs double quotes: ${part.key} "${name}"`,
      { from: part.keyToken.span.from, to: words[words.length - 1]!.span.to },
    );
    return undefined;
  }

  const seen = new Set<Keyword>();
  let account: { name: string; span: Span } | undefined;
  let interest: { name: string; span: Span } | undefined;
  let principal: number | undefined;
  let principalSpan: Span | undefined;
  let rate: Rate | undefined;
  let term: number | undefined;
  let termSpan: Span | undefined;
  let payments: LoanPayments | undefined;
  let from: string | undefined;

  for (const part of parts) {
    const span: Span = { from: part.keyToken.span.from, to: part.values[part.values.length - 1]?.span.to ?? part.keyToken.span.to };
    if (seen.has(part.key)) {
      flag("unreadable-line", `This loan line gives ${part.key} more than once`, span);
      continue;
    }
    seen.add(part.key);
    if (!part.values.length) {
      const quote =
        part.key === "account" || part.key === "interest"
          ? ` An account name that contains one of the loan line's words goes in double quotes, e.g. ${part.key} "${part.key === "account" ? "Term Loan" : "Interest Expense"}".`
          : ` ${FORM}`;
      flag("unreadable-line", `Write a value after ${part.key}.${quote}`, span);
      continue;
    }
    const valueSpan: Span = { from: part.values[0]!.span.from, to: part.values[part.values.length - 1]!.span.to };
    const valueText = line.text.slice(valueSpan.from, valueSpan.to);
    const one = part.values.length === 1 ? part.values[0]!.text : undefined;

    switch (part.key) {
      case "account":
      case "interest": {
        const first = part.values[0]!;
        const named = { name: first.quoted ? first.text.trim() : valueText, span: valueSpan };
        if (first.quoted && part.values.length > 1) flag("unreadable-line", `Only one account name can follow ${part.key}`, span);
        else if (part.key === "account") account = named;
        else interest = named;
        break;
      }
      case "principal": {
        const r = one === undefined ? undefined : parseAmount(one, settings);
        if (!r || !r.ok || r.negative || r.cents === 0) {
          const problem = !r ? "isn't a single amount" : !r.ok ? r.problem : r.negative ? "is negative" : "is zero";
          flag("invalid-amount", `The principal "${valueText}" ${problem}`, valueSpan);
        } else {
          principal = r.cents;
          principalSpan = valueSpan;
        }
        break;
      }
      case "rate": {
        const r = one === undefined ? undefined : parsePercent(one);
        if (!r || !r.ok) flag("invalid-amount", `The rate "${valueText}" ${r && !r.ok ? r.problem : "should be one percentage, e.g. rate 6%"}`, valueSpan);
        else if (r.rate < 0) flag("invalid-amount", `The rate "${valueText}" is negative`, valueSpan);
        else rate = r.rate;
        break;
      }
      case "term": {
        const months = part.values.length === 2 ? readTerm(part.values[0]!.text, part.values[1]!.text) : undefined;
        if (months === undefined) flag("unreadable-line", "Write the term as a number of years or months, e.g. term 3 years or term 36 months", span);
        else if (months > MAX_TERM) flag("unreadable-line", "A loan's term can be 50 years at most", valueSpan);
        else {
          term = months;
          termSpan = valueSpan;
        }
        break;
      }
      case "payments": {
        const p = one?.toLowerCase();
        if (p !== "monthly" && p !== "annually") flag("unreadable-line", `"${valueText}" isn't a payment frequency. Write payments monthly or payments annually.`, valueSpan);
        else payments = p;
        break;
      }
      case "from": {
        const d = readFullDate(valueText, settings);
        if (!d || !isRealDate(d.year, d.month, d.day)) flag("invalid-date", `"${valueText}" isn't a real date with a year, e.g. from 2026-01-15`, valueSpan);
        else from = isoOf(d.year, d.month, d.day);
        break;
      }
    }
  }
  if (!ok) return undefined;

  const missing = REQUIRED.filter((k) => !seen.has(k));
  if (missing.length) {
    flag("unreadable-line", `This loan line has no ${missing.join(" or ")}. ${FORM}`);
    return undefined;
  }
  if (payments === "annually" && term! % 12 !== 0) {
    flag("unreadable-line", "With annual payments, the term must be a whole number of years", termSpan);
    return undefined;
  }

  // A principal of a few cents spread over many payments would pay nothing each time.
  const periods = payments === "monthly" ? term! : term! / 12;
  const probe: Loan = { id: "", name, account: "", principal: principal!, rate: rate!, term: term!, payments: payments!, from: from! };
  // Every figure must be one Entrypad can show exactly; otherwise nothing is drawn from the line.
  if (!fitsLoan(probe)) {
    flag("loan-too-large", `The payments over this loan's term come to more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show, so no schedule is drawn`, principalSpan);
    return undefined;
  }
  if (loanSchedule(probe).payment <= 0) {
    flag("invalid-amount", `The principal is too small for ${periods} payments: each payment would round to $0.00`, principalSpan);
    return undefined;
  }

  const matched = matchAccount(account!.name, book.chart, settings);
  if (matched && matched.type !== "liability") {
    const article = matched.type === "asset" || matched.type === "expense" || matched.type === "equity" ? "an" : "a";
    flag("unreadable-line", `${matched.name} is ${article} ${matched.type} account. A loan line needs the liability account it is carried in, such as Notes Payable.`, account!.span);
    return undefined;
  }
  let interestId: string | undefined;
  if (interest) {
    const found = matchAccount(interest.name, book.chart, settings);
    if (found && found.type !== "expense") {
      const article = found.type === "asset" || found.type === "equity" ? "an" : "a";
      flag("unreadable-line", `${found.name} is ${article} ${found.type} account. The interest part needs the expense account the loan's interest is recorded in, such as Interest Expense.`, interest.span);
      return undefined;
    }
    interestId = found?.id ?? interest.name;
    if (!found) report({ code: "unknown-account", message: `"${interest.name}" isn't in the chart`, target: { account: interest.name, source: abs(interest.span) } });
  }
  if (!matched) {
    report({ code: "unknown-account", message: `"${account!.name}" isn't in the chart`, target: { account: account!.name, source: abs(account!.span) } });
  }

  let ids = idsByBook.get(book);
  if (!ids) idsByBook.set(book, (ids = new Set()));
  return {
    id: slug(name, ids),
    name,
    account: matched?.id ?? account!.name,
    ...(interestId !== undefined && { interest: interestId }),
    principal: principal!,
    rate: rate!,
    term: term!,
    payments: payments!,
    from: from!,
    source,
  };
}

/**
 * Where the value of each part sits in the text of a `loan` line (from the
 * word `loan` to the end of its content), so one part can be rewritten in
 * place. Returns undefined for a line that can't be read this far.
 */
export function loanValueSpans(lineText: string): Partial<Record<Keyword, Span>> | undefined {
  if (!/^loan\b/i.test(lineText)) return undefined;
  const tokens = tokenize(lineText, { from: "loan".length, to: lineText.length });
  if (!tokens?.length || !tokens[0]!.quoted) return undefined;
  const { parts, stray } = splitParts(tokens.slice(1));
  if (stray) return undefined;
  const out: Partial<Record<Keyword, Span>> = {};
  for (const part of parts) {
    if (!part.values.length || out[part.key]) return undefined;
    out[part.key] = { from: part.values[0]!.span.from, to: part.values[part.values.length - 1]!.span.to };
  }
  return out;
}

const nameOf = (account: string, chart: readonly Account[]) => chart.find((a) => a.id === account)?.name ?? account;

/** An account name as a loan line writes it: quoted when it holds one of the line's words or a double quote, with each double quote inside written twice. */
function shownName(account: string, chart: readonly Account[]): string {
  const name = nameOf(account, chart);
  const clashes = name.split(/\s+/).some((w) => (loanKeywords as readonly string[]).includes(w.toLowerCase()));
  return clashes || name !== name.trim() || name.includes('"') ? quoted(name) : name;
}

/** Writes a `loan` line with every part spelled out, in a fixed order; `interest` only when the loan names its account. */
export function formatLoan(loan: Loan, chart: readonly Account[]): string {
  const interest = loan.interest !== undefined ? ` interest ${shownName(loan.interest, chart)}` : "";
  return `loan ${quoted(loan.name)} account ${shownName(loan.account, chart)}${interest} principal ${formatAmount(loan.principal)} rate ${formatPercent(loan.rate)} term ${formatTerm(loan.term)} payments ${loan.payments} from ${loan.from}`;
}

/**
 * The changes that rewrite a `loan` line. When only the principal, rate or
 * term changed, just those values are rewritten, so the line keeps its
 * order and wording (a term written in months stays in months); any other
 * change writes the whole line afresh.
 */
export function loanLineChanges(text: string, was: Loan, next: Loan, chart: readonly Account[]): TextChange[] {
  if (!was.source) return [];
  const { from, to } = was.source;
  const whole: TextChange[] = [{ from, to, insert: formatLoan(next, chart) }];
  const fixed = ["name", "account", "interest", "payments", "from"] as const;
  if (fixed.some((k) => was[k] !== next[k])) return whole;
  // Read as the parser reads it: non-breaking spaces are ordinary ones (one character for one, so offsets hold).
  const lineText = text.slice(from, to).replace(/[   ]/g, " ");
  const spans = loanValueSpans(lineText);
  if (!spans?.principal || !spans.rate || !spans.term) return whole;
  const out: TextChange[] = [];
  const at = (span: Span, insert: string) => out.push({ from: from + span.from, to: from + span.to, insert });
  if (was.principal !== next.principal) at(spans.principal, formatAmount(next.principal));
  if (was.rate !== next.rate) at(spans.rate, formatPercent(next.rate));
  if (was.term !== next.term) {
    const unit = /months?$/i.test(lineText.slice(spans.term.from, spans.term.to)) ? "months" : "years";
    at(spans.term, formatTerm(next.term, unit));
  }
  return out;
}

/** The loans in a book, from its `loan` lines, in file order. */
export function loansOf(book: Book): Loan[] {
  return (book.directives?.loan ?? []) as Loan[];
}

/** A copy of the book with one loan replaced. */
export function withLoan(book: Book, loan: Loan): Book {
  return { ...book, directives: { ...book.directives, loan: loansOf(book).map((l) => (l.id === loan.id ? loan : l)) } };
}

export const loanReader: DirectiveReader = {
  keyword: "loan",
  // So that a posting such as `Loan Payable 500` at the first column stays a posting.
  named: true,
  words: loanKeywords,
  read: readLoan,
  rewrite: (text, was, next, { book }) => loanLineChanges(text, was as Loan, next as Loan, book.chart),
};
