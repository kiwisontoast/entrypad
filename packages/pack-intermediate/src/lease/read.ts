/**
 * The `lease` directive: a lease the book carries as the
 * lessee, read from one line such as
 *
 *     lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years
 *
 * It posts nothing. Its classification (classify.ts) and schedules
 * (schedule.ts) are views, and the `lease-mismatch` check compares the
 * book's entries with them.
 */
import { formatAmount, formatCents, isRealDate, matchAccount, parseAmount, quoted, readFullDate, tokenize } from "@entrypad/core";
import type { Account, Book, DirectiveReader, PackLine, ReadContext, SourceRange, Span, TextChange, Token } from "@entrypad/core";
import { formatPercent, parsePercent } from "../rates.js";
import type { Rate } from "../rates.js";
import { leaseKeyword } from "./keyword.js";
import { leaseSettings } from "./settings.js";
import { commencementFigures, fitsLease, MAX_CENTS, MONTHS_PER_PERIOD } from "./schedule.js";

export type LeaseFrequency = "monthly" | "quarterly" | "annually";
export type LeaseTiming = "advance" | "arrears";
export type LeaseType = "finance" | "operating";

/**
 * A lease, from a `lease` line. Amounts are integer cents, rates basis
 * points, and the term and life months. Optional facts are present only
 * when the line gives them.
 */
export interface Lease {
  /** Stable identifier made from the name, e.g. "delivery-van". */
  id: string;
  name: string;
  /** The first lease year's periodic payment. */
  payment: number;
  frequency: LeaseFrequency;
  /** As the line says, or else `lease.timing`. */
  timing: LeaseTiming;
  /** The lease term in months, a whole number of payment periods. */
  term: number;
  /** The annual discount rate. */
  rate: Rate;
  /** ISO commencement date. */
  from: string;
  /** The classification the line states, which wins over the tests. */
  type?: LeaseType;
  fairValue?: number;
  /** The asset's remaining economic life in months, at least the term. */
  life?: number;
  transfersOwnership?: boolean;
  /** A purchase option the lessee is reasonably certain to exercise, paid at the end of the term. */
  purchaseOption?: number;
  specialized?: boolean;
  /** The rise in the payment each lease year, compounding. */
  escalation?: Rate;
  initialDirectCosts?: number;
  incentive?: number;
  /**
   * Accounts the line names: its id when it matched the chart, otherwise the
   * name as written. Absent when left out; see `leaseAccounts` for the defaults.
   */
  account?: string;
  asset?: string;
  interest?: string;
  expense?: string;
  /** The line, from the word `lease` to the end of its content. */
  source?: SourceRange;
}

/** The words that start each part of a `lease` line. An account name containing one is quoted. */
export const leaseWords = leaseKeyword.words;
type Keyword = (typeof leaseWords)[number];

const REQUIRED = ["payment", "term", "rate", "from"] as const;
const FLAGS: readonly Keyword[] = ["transfers-ownership", "specialized"];
const ACCOUNT_PARTS = ["account", "asset", "interest", "expense"] as const;
type AccountPart = (typeof ACCOUNT_PARTS)[number];

/** The longest term (and life) a lease line accepts, in months. */
export const MAX_TERM = 50 * 12;

const FORM = 'Write it as: lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01';

const isKeyword = (t: Token) => !t.quoted && (leaseWords as readonly string[]).includes(t.text.toLowerCase());

interface Part {
  key: Keyword;
  keyToken: Token;
  values: Token[];
}

/** Splits the tokens after a lease's name into parts, each a part word and the words up to the next one. */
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
 * `5 years`, `36 months` or `2.5 years`, as a whole number of months, read
 * exactly so a length that isn't a whole number of months is refused. A
 * length beyond any lease comes back as Infinity, for the caller's limit.
 */
export function readMonths(count: string, unit: string): number | undefined {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(count);
  const perUnit = /^years?$/i.test(unit) ? 12n : /^months?$/i.test(unit) ? 1n : 0n;
  if (!m || !perUnit) return undefined;
  const scale = 10n ** BigInt(m[2]?.length ?? 0);
  const scaled = BigInt(m[1]! + (m[2] ?? "")) * perUnit;
  if (scaled % scale !== 0n || scaled === 0n) return undefined;
  const months = scaled / scale;
  return months > 1_000_000n ? Infinity : Number(months);
}

/** Months as a lease line writes them: in years when they are a whole number of them (unless `unit` says months). */
export function formatMonths(months: number, unit: "years" | "months" = months % 12 === 0 ? "years" : "months"): string {
  if (unit === "years" && months % 12 === 0) return `${months / 12} year${months === 12 ? "" : "s"}`;
  return `${months} month${months === 1 ? "" : "s"}`;
}

const FREQUENCY_NOUN: Record<LeaseFrequency, string> = { monthly: "month", quarterly: "quarter", annually: "year" };

function slug(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "lease";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** Ids already given out in each book, so two leases with one name get different ids. */
const idsByBook = new WeakMap<Book, Set<string>>();

const isoOf = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** "an asset account", "a liability account". */
const typeName = (type: Account["type"]) => `${type === "asset" || type === "expense" || type === "equity" ? "an" : "a"} ${type} account`;

const ACCOUNT_NEEDS: Record<AccountPart, { type: Account["type"]; what: string; example: string }> = {
  account: { type: "liability", what: "the liability account the lease is carried in", example: "Finance Lease Liability" },
  asset: { type: "asset", what: "the right-of-use asset account", example: "Finance Lease Right-of-Use Asset" },
  interest: { type: "expense", what: "the expense account a finance lease's interest is recorded in", example: "Interest Expense" },
  expense: { type: "expense", what: "the expense account for amortization (a finance lease) or lease cost (an operating lease)", example: "Operating Lease Cost" },
};

/**
 * Reads one `lease` line. A part that can't be read is reported with its
 * exact range and the lease is left out, so no schedule is drawn from a
 * guess; an account that isn't in the chart is kept as written and flagged,
 * as in a posting.
 */
export function readLease(line: PackLine, { book, settings, report }: ReadContext): Lease | undefined {
  const abs = (span: Span): SourceRange => ({ from: line.from + span.from, to: line.from + span.to });
  const source = abs({ from: line.start, to: line.end });
  let ok = true;
  const flag = (code: string, message: string, span?: Span) => {
    ok = false;
    report({ code, message, target: { source: span ? abs(span) : source } });
  };

  const tokens = tokenize(line.text, { from: line.start + "lease".length, to: line.end });
  if (!tokens?.length || !tokens[0]!.quoted || !tokens[0]!.text.trim()) {
    flag("unreadable-line", `Put the lease's name in double quotes after the word lease. ${FORM}`);
    return undefined;
  }
  const name = tokens[0]!.text.trim();
  const { parts, stray } = splitParts(tokens.slice(1));
  if (stray) {
    flag("unreadable-line", `"${stray.text}" isn't part of a lease line. ${FORM}`, stray.span);
    return undefined;
  }

  const seen = new Set<Keyword>();
  const spans: Partial<Record<Keyword, Span>> = {};
  const accounts: Partial<Record<AccountPart, { name: string; span: Span }>> = {};
  const lease: Partial<Lease> = {};
  let timing: LeaseTiming | undefined;
  let paymentAmountSpan: Span | undefined;

  const amount = (label: string, valueText: string, one: string | undefined, span: Span, allowZero: boolean): number | undefined => {
    const r = one === undefined ? undefined : parseAmount(one, settings);
    if (!r || !r.ok || r.negative || (!allowZero && r.cents === 0)) {
      const problem = !r ? "isn't a single amount" : !r.ok ? r.problem : r.negative ? "is negative" : "is zero";
      flag("invalid-amount", `The ${label} "${valueText}" ${problem}`, span);
      return undefined;
    }
    return r.cents;
  };
  const length = (label: string, values: Token[], span: Span, valueSpan: Span): number | undefined => {
    const months = values.length === 2 ? readMonths(values[0]!.text, values[1]!.text) : undefined;
    if (months === undefined) flag("unreadable-line", `Write the ${label} as a number of years or months, e.g. ${label} 5 years or ${label} 36 months`, span);
    else if (months > MAX_TERM) flag("unreadable-line", `A lease's ${label} can be 50 years at most`, valueSpan);
    else return months;
    return undefined;
  };

  for (const part of parts) {
    const span: Span = { from: part.keyToken.span.from, to: part.values[part.values.length - 1]?.span.to ?? part.keyToken.span.to };
    if (seen.has(part.key)) {
      flag("unreadable-line", `This lease line gives ${part.key} more than once`, span);
      continue;
    }
    seen.add(part.key);
    if (FLAGS.includes(part.key)) {
      if (part.values.length) flag("unreadable-line", `${part.key} takes no value. ${FORM}`, { from: part.values[0]!.span.from, to: span.to });
      else if (part.key === "transfers-ownership") lease.transfersOwnership = true;
      else lease.specialized = true;
      continue;
    }
    if (!part.values.length) {
      const quote = (ACCOUNT_PARTS as readonly string[]).includes(part.key)
        ? ` An account name that contains one of the lease line's words goes in double quotes, e.g. ${part.key} "${ACCOUNT_NEEDS[part.key as AccountPart].example}".`
        : ` ${FORM}`;
      flag("unreadable-line", `Write a value after ${part.key}.${quote}`, span);
      continue;
    }
    const valueSpan: Span = { from: part.values[0]!.span.from, to: part.values[part.values.length - 1]!.span.to };
    const valueText = line.text.slice(valueSpan.from, valueSpan.to);
    const one = part.values.length === 1 ? part.values[0]!.text : undefined;
    spans[part.key] = valueSpan;

    switch (part.key) {
      case "payment": {
        const [first, frequency, word, when, ...rest] = part.values;
        const r = parseAmount(first!.text, settings);
        if (!r.ok || r.negative || r.cents === 0) {
          flag("invalid-amount", `The payment "${first!.text}" ${!r.ok ? r.problem : r.negative ? "is negative" : "is zero"}`, first!.span);
          break;
        }
        const f = frequency?.text.toLowerCase();
        if (f !== "monthly" && f !== "quarterly" && f !== "annually") {
          flag("unreadable-line", `Say how often the payment is made after its amount: monthly, quarterly or annually, e.g. payment 1,100 annually`, frequency?.span ?? span);
          break;
        }
        if (word || when || rest.length) {
          const w = when?.text.toLowerCase();
          if (word?.text.toLowerCase() !== "in" || (w !== "advance" && w !== "arrears") || rest.length) {
            flag("unreadable-line", "After the frequency, write in advance or in arrears, e.g. payment 1,100 annually in advance", { from: word!.span.from, to: valueSpan.to });
            break;
          }
          timing = w;
        }
        lease.payment = r.cents;
        lease.frequency = f;
        paymentAmountSpan = first!.span;
        break;
      }
      case "term": {
        const months = length("term", part.values, span, valueSpan);
        if (months !== undefined) lease.term = months;
        break;
      }
      case "life": {
        const months = length("life", part.values, span, valueSpan);
        if (months !== undefined) lease.life = months;
        break;
      }
      case "rate":
      case "escalation": {
        const r = one === undefined ? undefined : parsePercent(one);
        const example = part.key === "rate" ? "rate 6%" : "escalation 3%";
        if (!r || !r.ok) flag("unreadable-line", `The ${part.key} "${valueText}" ${r && !r.ok ? r.problem : `should be one percentage, e.g. ${example}`}`, valueSpan);
        else if (r.rate < 0) flag("unreadable-line", `The ${part.key} "${valueText}" is negative`, valueSpan);
        else if (part.key === "rate") lease.rate = r.rate;
        else lease.escalation = r.rate;
        break;
      }
      case "from": {
        const d = readFullDate(valueText, settings);
        if (!d || !isRealDate(d.year, d.month, d.day)) flag("invalid-date", `"${valueText}" isn't a real date with a year, e.g. from 2026-01-01`, valueSpan);
        else lease.from = isoOf(d.year, d.month, d.day);
        break;
      }
      case "type": {
        const t = one?.toLowerCase();
        if (t !== "finance" && t !== "operating") flag("unreadable-line", `"${valueText}" isn't a lease type. Write type finance or type operating.`, valueSpan);
        else lease.type = t;
        break;
      }
      case "fair-value": {
        const cents = amount("fair value", valueText, one, valueSpan, false);
        if (cents !== undefined) lease.fairValue = cents;
        break;
      }
      case "purchase-option": {
        const cents = amount("purchase option", valueText, one, valueSpan, true);
        if (cents !== undefined) lease.purchaseOption = cents;
        break;
      }
      case "initial-direct-costs": {
        const cents = amount("initial direct costs", valueText, one, valueSpan, true);
        if (cents !== undefined) lease.initialDirectCosts = cents;
        break;
      }
      case "incentive": {
        const cents = amount("incentive", valueText, one, valueSpan, true);
        if (cents !== undefined) lease.incentive = cents;
        break;
      }
      case "account":
      case "asset":
      case "interest":
      case "expense": {
        const first = part.values[0]!;
        if (first.quoted && part.values.length > 1) flag("unreadable-line", `Only one account name can follow ${part.key}`, span);
        else accounts[part.key] = { name: first.quoted ? first.text.trim() : valueText, span: valueSpan };
        break;
      }
    }
  }
  if (!ok) return undefined;

  const missing = REQUIRED.filter((k) => !seen.has(k));
  if (missing.length) {
    flag("unreadable-line", `This lease line has no ${missing.join(" or ")}. ${FORM}`);
    return undefined;
  }
  const frequency = lease.frequency!;
  const per = MONTHS_PER_PERIOD[frequency];
  if (lease.term! % per !== 0) {
    flag("unreadable-line", `With ${frequency} payments, the term must be a whole number of ${FREQUENCY_NOUN[frequency]}s`, spans.term);
    return undefined;
  }
  if (lease.life !== undefined) {
    if (lease.life < lease.term!) {
      flag("unreadable-line", `The life (${formatMonths(lease.life)}) is shorter than the term (${formatMonths(lease.term!)}). Write the asset's remaining economic life, which is at least the term.`, spans.life);
      return undefined;
    }
    if (lease.life % per !== 0) {
      flag("unreadable-line", `With ${frequency} payments, the life must be a whole number of ${FREQUENCY_NOUN[frequency]}s`, spans.life);
      return undefined;
    }
  }

  const read: Lease = {
    id: "",
    name,
    payment: lease.payment!,
    frequency,
    timing: timing ?? leaseSettings(settings).timing,
    term: lease.term!,
    rate: lease.rate!,
    from: lease.from!,
    ...(lease.type && { type: lease.type }),
    ...(lease.fairValue !== undefined && { fairValue: lease.fairValue }),
    ...(lease.life !== undefined && { life: lease.life }),
    ...(lease.transfersOwnership && { transfersOwnership: true }),
    ...(lease.purchaseOption !== undefined && { purchaseOption: lease.purchaseOption }),
    ...(lease.specialized && { specialized: true }),
    ...(lease.escalation !== undefined && { escalation: lease.escalation }),
    ...(lease.initialDirectCosts !== undefined && { initialDirectCosts: lease.initialDirectCosts }),
    ...(lease.incentive !== undefined && { incentive: lease.incentive }),
  };

  // Every figure must be one Entrypad can show exactly; otherwise nothing is drawn from the line.
  if (!fitsLease(read)) {
    flag(
      "lease-too-large",
      `The payments over this lease's term come to more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show, so no schedule is drawn`,
      read.escalation ? spans.escalation : paymentAmountSpan,
    );
    return undefined;
  }

  // An incentive can't take the right-of-use asset below zero.
  if (read.incentive) {
    const { liability, atCommencement } = commencementFigures(read);
    const before = liability + atCommencement + (read.initialDirectCosts ?? 0);
    if (read.incentive > before) {
      flag(
        "invalid-amount",
        `The incentive (${formatAmount(read.incentive)}) is more than the lease liability, the payment at commencement and the initial direct costs together (${formatAmount(before)}), so the right-of-use asset would be negative`,
        spans.incentive,
      );
      return undefined;
    }
  }

  for (const part of ACCOUNT_PARTS) {
    const named = accounts[part];
    if (!named) continue;
    const need = ACCOUNT_NEEDS[part];
    const found = matchAccount(named.name, book.chart, settings);
    if (found && found.type !== need.type) {
      flag("unreadable-line", `${found.name} is ${typeName(found.type)}. The ${part} part needs ${need.what}, such as ${need.example}.`, named.span);
      return undefined;
    }
    if (!found) report({ code: "unknown-account", message: `"${named.name}" isn't in the chart`, target: { account: named.name, source: abs(named.span) } });
    read[part] = found?.id ?? named.name;
  }

  let ids = idsByBook.get(book);
  if (!ids) idsByBook.set(book, (ids = new Set()));
  read.id = slug(name, ids);
  read.source = source;
  return read;
}

/** Where each part's value sits in the text of a `lease` line, and the payment's amount on its own. */
export interface LeaseSpans {
  parts: Partial<Record<Keyword, Span>>;
  paymentAmount?: Span;
}

/**
 * Where the value of each part sits in the text of a `lease` line (from the
 * word `lease` to the end of its content), so one part can be rewritten in
 * place. Returns undefined for a line that can't be read this far.
 */
export function leaseValueSpans(lineText: string): LeaseSpans | undefined {
  if (!/^lease\b/i.test(lineText)) return undefined;
  const tokens = tokenize(lineText, { from: "lease".length, to: lineText.length });
  if (!tokens?.length || !tokens[0]!.quoted) return undefined;
  const { parts, stray } = splitParts(tokens.slice(1));
  if (stray) return undefined;
  const out: LeaseSpans = { parts: {} };
  for (const part of parts) {
    if (out.parts[part.key]) return undefined;
    if (!part.values.length) {
      if (FLAGS.includes(part.key)) continue;
      return undefined;
    }
    out.parts[part.key] = { from: part.values[0]!.span.from, to: part.values[part.values.length - 1]!.span.to };
    if (part.key === "payment") out.paymentAmount = part.values[0]!.span;
  }
  return out;
}

const nameOf = (account: string, chart: readonly Account[]) => chart.find((a) => a.id === account)?.name ?? account;

/** An account name as a lease line writes it: quoted when it holds one of the line's words or a double quote, with each double quote inside written twice. */
function shownName(account: string, chart: readonly Account[]): string {
  const name = nameOf(account, chart);
  const clashes = name.split(/\s+/).some((w) => (leaseWords as readonly string[]).includes(w.toLowerCase()));
  return clashes || name !== name.trim() || name.includes('"') ? quoted(name) : name;
}

/** Writes a `lease` line with every part it has spelled out, in a fixed order, including its timing. */
export function formatLease(lease: Lease, chart: readonly Account[]): string {
  const parts = [
    `lease ${quoted(lease.name)}`,
    `payment ${formatAmount(lease.payment)} ${lease.frequency} in ${lease.timing}`,
    lease.escalation !== undefined && `escalation ${formatPercent(lease.escalation)}`,
    `term ${formatMonths(lease.term)}`,
    `rate ${formatPercent(lease.rate)}`,
    `from ${lease.from}`,
    lease.initialDirectCosts !== undefined && `initial-direct-costs ${formatAmount(lease.initialDirectCosts)}`,
    lease.incentive !== undefined && `incentive ${formatAmount(lease.incentive)}`,
    lease.transfersOwnership && "transfers-ownership",
    lease.purchaseOption !== undefined && `purchase-option ${formatAmount(lease.purchaseOption)}`,
    lease.specialized && "specialized",
    lease.fairValue !== undefined && `fair-value ${formatAmount(lease.fairValue)}`,
    lease.life !== undefined && `life ${formatMonths(lease.life)}`,
    lease.type && `type ${lease.type}`,
    ...ACCOUNT_PARTS.map((p) => lease[p] !== undefined && `${p} ${shownName(lease[p]!, chart)}`),
  ];
  return parts.filter(Boolean).join(" ");
}

/** Everything a visual can't change: when any of it differs, the whole line is written afresh. */
const FIXED = [
  "id",
  "name",
  "frequency",
  "timing",
  "from",
  "fairValue",
  "life",
  "transfersOwnership",
  "purchaseOption",
  "specialized",
  "escalation",
  "initialDirectCosts",
  "incentive",
  "account",
  "asset",
  "interest",
  "expense",
] as const;

/**
 * The changes that rewrite a `lease` line (`leaseLineChanges`, the reader's
 * `rewrite` hook). When only the payment, rate, term or type changed, just
 * those values are rewritten, so the line keeps its order and wording (a
 * term written in months stays in months), and a type the line didn't give
 * is added at its end; any other change writes the whole line afresh.
 */
export function leaseLineChanges(text: string, was: Lease, next: Lease, chart: readonly Account[]): TextChange[] {
  if (!was.source) return [];
  const { from, to } = was.source;
  const whole: TextChange[] = [{ from, to, insert: formatLease(next, chart) }];
  if (FIXED.some((k) => was[k] !== next[k]) || (was.type !== undefined && next.type === undefined)) return whole;
  const lineText = text.slice(from, to);
  const spans = leaseValueSpans(lineText);
  if (!spans?.paymentAmount || !spans.parts.rate || !spans.parts.term) return whole;
  const out: TextChange[] = [];
  const at = (span: Span, insert: string) => out.push({ from: from + span.from, to: from + span.to, insert });
  if (was.payment !== next.payment) at(spans.paymentAmount, formatAmount(next.payment));
  if (was.rate !== next.rate) at(spans.parts.rate, formatPercent(next.rate));
  if (was.term !== next.term) {
    const unit = /months?$/i.test(lineText.slice(spans.parts.term.from, spans.parts.term.to)) ? "months" : "years";
    at(spans.parts.term, formatMonths(next.term, unit));
  }
  if (was.type !== next.type && next.type) {
    if (spans.parts.type) at(spans.parts.type, next.type);
    else out.push({ from: to, to, insert: ` type ${next.type}` });
  }
  return out;
}

/** The leases in a book, from its `lease` lines, in file order. */
export function leasesOf(book: Book): Lease[] {
  return (book.directives?.lease ?? []) as Lease[];
}

/** A copy of the book with one lease replaced. */
export function withLease(book: Book, lease: Lease): Book {
  return { ...book, directives: { ...book.directives, lease: leasesOf(book).map((l) => (l.id === lease.id ? lease : l)) } };
}

export const leaseReader: DirectiveReader = {
  ...leaseKeyword,
  read: readLease,
  rewrite: (text, was, next, { book }) => leaseLineChanges(text, was as Lease, next as Lease, book.chart),
};
