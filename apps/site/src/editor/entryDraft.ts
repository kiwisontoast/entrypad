import { formatAmount, formatEntry, matchAccount, OPENING_ENTRY_ID, parse, parseAmount, suggestAccounts } from "@entrypad/core";
import type { Account, AccountType, Book, Entry, EntryTag, EntrypadSettings, Line, Side } from "@entrypad/core";

/**
 * The entry form's working copy of an entry (decisions 94 to 97), and the
 * reading and writing between it and core's `Entry`. Fields hold what the
 * person typed; core reads them exactly as it reads the shorthand, so the
 * form and the text never disagree. Nothing here touches the text: saving
 * goes through core's `entryChanges` (entryForm.tsx).
 */

export interface DraftLine {
  /** Stable React key for the row. */
  key: number;
  /** The account's name as chosen or typed. */
  account: string;
  /** The amount as typed; empty for a blank amount the parser fills in. */
  amount: string;
  side: Side;
}

export interface Draft {
  /** ISO date from the date picker, or empty. */
  date: string;
  /** The date as typed, when the form uses a text field for it. */
  dateText: string;
  memo: string;
  tags: EntryTag[];
  lines: DraftLine[];
}

/** An account added from the picker, written as an `account` line when the entry is saved. */
export interface NewAccount {
  name: string;
  type: AccountType;
}

export const TAGS: readonly EntryTag[] = ["adjusting", "closing", "operating", "investing", "financing"];

let keys = 0;
export const lineKey = () => ++keys;

const nameOf = (account: string, chart: readonly Account[]) => chart.find((a) => a.id === account)?.name ?? account;

/** `M/D/YYYY`, the way the date text field shows an ISO date. */
export function dateText(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}/${iso.slice(0, 4)}`;
}

/** The form's copy of an entry. Blank amounts stay blank; written ones are shown as the shorthand writes them. */
export function draftFromEntry(entry: Entry, chart: readonly Account[]): Draft {
  return {
    date: entry.date ?? "",
    dateText: entry.date ? dateText(entry.date) : "",
    memo: entry.memo ?? "",
    tags: [...(entry.tags ?? [])],
    lines: entry.lines.map((l) => ({ key: lineKey(), account: nameOf(l.account, chart), amount: l.blank ? "" : formatAmount(l.amount), side: l.side })),
  };
}

/** A new entry: a debit line and a credit line, nothing chosen yet. */
export function blankDraft(date: string): Draft {
  return {
    date,
    dateText: dateText(date),
    memo: "",
    tags: [],
    lines: [
      { key: lineKey(), account: "", amount: "", side: "dr" },
      { key: lineKey(), account: "", amount: "", side: "cr" },
    ],
  };
}

const lastDated = (book: Book) => [...book.entries].reverse().find((e) => e.id !== OPENING_ENTRY_ID && e.date)?.date;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** The date a new entry starts with (`entryForm.newEntryDate`), falling back to the period's start, then today. */
export function newEntryDate(book: Book, choice: EntrypadSettings["entryForm"]["newEntryDate"]): string {
  if (choice === "today") return today();
  if (choice === "last-entry") return lastDated(book) ?? book.period?.start ?? today();
  return book.period?.start ?? today();
}

/**
 * Reads a typed date the way the shorthand reads an entry's date: `1/3` is
 * month first unless `parsing.dateOrder` says otherwise, and a missing year
 * comes from the book's period, or else from the entry above it, as it
 * would in the text. `previousYear` is that entry's year; it defaults to
 * the year of the book's last dated entry, where a new entry usually goes.
 * Undefined when it isn't a date.
 */
export function readDateText(text: string, book: Book, settings: EntrypadSettings, previousYear = lastYear(book)): string | undefined {
  const t = text.trim();
  if (!t || t === "-") return undefined;
  const head = book.period ? `book "" period ${book.period.start}..${book.period.end}\n` : "";
  const above = previousYear !== undefined ? `${String(previousYear).padStart(4, "0")}-01-01 x\n\n` : "";
  const read = parse(`${head}${above}${t} x\n`, settings);
  const entry = read.book.entries[above ? 1 : 0];
  return entry && read.diagnostics.every((d) => d.code !== "invalid-date") ? entry.date : undefined;
}

/** The year of the book's last dated entry. */
function lastYear(book: Book): number | undefined {
  const date = lastDated(book);
  return date ? +date.slice(0, 4) : undefined;
}

/** The year of the nearest dated entry above an entry, which the parser takes a missing year from. */
export function yearAbove(book: Book, entryId: string): number | undefined {
  const i = book.entries.findIndex((e) => e.id === entryId);
  const above = book.entries.slice(0, i === -1 ? book.entries.length : i).filter((e) => e.id !== OPENING_ENTRY_ID && e.date);
  const date = above[above.length - 1]?.date;
  return date ? +date.slice(0, 4) : undefined;
}

export type AmountReading = { blank: true } | { cents: number; negative: boolean } | { problem: string };

/** Reads a typed amount with core's `parseAmount`, so `10k`, `$1,200` and `1,200.50` work as in the text. */
export function readAmount(text: string, settings: EntrypadSettings): AmountReading {
  const t = text.trim();
  if (!t) return { blank: true };
  const result = parseAmount(t, settings);
  return result.ok ? { cents: result.cents, negative: result.negative } : { problem: `"${t}" ${result.problem}` };
}

/**
 * A hint for an amount typed with a comma as the decimal point, as phones
 * set to many European languages offer on their number pad: `1,5` reads as
 * 15 in US amounts. Never changes the amount (decision 95).
 */
export function decimalCommaHint(text: string): string | undefined {
  const m = /^(.*\d),(\d{1,2})$/.exec(text.trim());
  if (!m) return undefined;
  // A European amount such as 1.234,56 also groups thousands with periods: those become commas.
  const whole = m[1]!.replace(/\./g, ",");
  return `Amounts use a period for cents. Did you mean ${whole}.${m[2]}?`;
}

/**
 * A hint for an amount typed with a minus: amounts are always positive and
 * the side switch sets the side, so the text reads it as `parsing.negativeAmounts`
 * says and flags it. The form says so before it is saved.
 */
export function negativeHint(text: string, side: Side, settings: EntrypadSettings): string | undefined {
  const read = readAmount(text, settings);
  if (!("cents" in read) || !read.negative) return undefined;
  const shown = formatAmount(read.cents);
  const mode = settings.parsing.negativeAmounts;
  const lands = mode === "other-side" ? (side === "dr" ? "credit" : "debit") : side === "dr" ? "debit" : "credit";
  if (mode === "invalid") return `Amounts are always positive. Use the Dr and Cr switch for the side, and write ${shown}.`;
  return `Amounts are always positive, so this is read as ${shown} on the ${lands} side. The Dr and Cr switch sets the side.`;
}

/**
 * The problems that keep a line from being written: an amount with no
 * account, or an amount that can't be read. A row left untouched (no
 * account and no amount) is simply left out.
 */
export function lineProblems(draft: Draft, settings: EntrypadSettings): Map<number, { account?: string; amount?: string }> {
  const out = new Map<number, { account?: string; amount?: string }>();
  for (const l of draft.lines) {
    const amount = readAmount(l.amount, settings);
    const p: { account?: string; amount?: string } = {};
    if (!l.account.trim() && l.amount.trim()) p.account = "Choose an account, or remove this line.";
    if ("problem" in amount) p.amount = `${amount.problem}. Enter an amount like 1,200 or 10k, or leave it blank.`;
    else if ("cents" in amount && amount.negative && settings.parsing.negativeAmounts === "invalid") p.amount = "Amounts are always positive. Use the Dr and Cr switch for the side.";
    if (p.account || p.amount) out.set(l.key, p);
  }
  return out;
}

/**
 * The entry the draft describes. A negative amount follows
 * `parsing.negativeAmounts` as in the text: on the other side when that
 * setting says so, otherwise on the line's own side. Lines without an
 * account are left out (the form asks for one before saving).
 */
export function draftToEntry(draft: Draft, id: string, chart: readonly Account[], settings: EntrypadSettings, book: Book): Entry {
  // A typed date takes a missing year from the entry above it: for an entry in the book, the one above it now.
  const year = book.entries.some((e) => e.id === id) ? yearAbove(book, id) : undefined;
  const date = settings.entryForm.datePicker === "text" ? readDateText(draft.dateText, book, settings, ...(year !== undefined ? [year] : [])) : draft.date || undefined;
  const lines: Line[] = [];
  for (const l of draft.lines) {
    if (!l.account.trim()) continue;
    const account = matchAccount(l.account, chart, settings)?.id ?? l.account.trim().replace(/\s+/g, " ");
    const amount = readAmount(l.amount, settings);
    if ("blank" in amount || "problem" in amount) {
      lines.push({ account, side: l.side, amount: 0, blank: true });
      continue;
    }
    const flip = amount.negative && settings.parsing.negativeAmounts === "other-side";
    lines.push({ account, side: flip ? (l.side === "dr" ? "cr" : "dr") : l.side, amount: amount.cents });
  }
  const memo = draft.memo.trim();
  return {
    id,
    ...(date && { date }),
    ...(memo && { memo }),
    ...(draft.tags.length && { tags: TAGS.filter((t) => draft.tags.includes(t)) }),
    lines,
  };
}

/** Total debits and credits, in cents: amounts written, and one filled in for a blank. */
export function totals(entry: Entry): { debits: number; credits: number } {
  let debits = 0;
  let credits = 0;
  for (const l of entry.lines) {
    if (l.blank && !l.inferred) continue;
    if (l.side === "dr") debits += l.amount;
    else credits += l.amount;
  }
  return { debits, credits };
}

/**
 * The amount core fills in for the one blank amount, worked out by writing
 * the draft as shorthand and reading it back, so the placeholder shows
 * exactly what the text will. Undefined unless exactly one amount is blank
 * and it can be filled in.
 */
export function inferredAmount(entry: Entry, chart: readonly Account[], settings: EntrypadSettings): number | undefined {
  if (entry.lines.filter((l) => l.blank).length !== 1) return undefined;
  const text = formatEntry({ ...entry, date: "2000-01-01" }, { chart, settings });
  const back = parse(`${text}\n`, settings, { chart }).book.entries[0];
  const line = back?.lines.find((l) => l.blank);
  return line?.inferred ? line.amount : undefined;
}

/** The entry with its one blank amount filled in, as the parser fills it in once the entry is written. */
export function withInferred(entry: Entry, cents: number | undefined): Entry {
  if (cents === undefined) return entry;
  return { ...entry, lines: entry.lines.map((l) => (l.blank ? { ...l, amount: cents, inferred: true } : l)) };
}

/**
 * The entry with each line's account given as the chart of the text it is
 * about to be written into knows it: by id where the chart has it, so the
 * text reads back exactly as the entry says (an account the form has just
 * added, say, is a name until its account line is in the text).
 */
export function resolveAccounts(entry: Entry, chart: readonly Account[], settings: EntrypadSettings): Entry {
  const ids = new Set(chart.map((a) => a.id));
  return { ...entry, lines: entry.lines.map((l) => (ids.has(l.account) ? l : { ...l, account: matchAccount(l.account, chart, settings)?.id ?? l.account })) };
}

/** Ids of the accounts used in the last `count` entries, most recent first. */
export function recentAccounts(book: Book, count = 10): string[] {
  const out: string[] = [];
  for (const e of book.entries.slice(-count).reverse()) {
    for (const l of e.lines) if (!out.includes(l.account)) out.push(l.account);
  }
  return out;
}

/** The picker's list before anything is typed (`entryForm.accountOrder`). */
export function orderedAccounts(chart: readonly Account[], order: EntrypadSettings["entryForm"]["accountOrder"], recent: readonly string[]): Account[] {
  if (order === "name") return [...chart].sort((a, b) => a.name.localeCompare(b.name, "en-US"));
  if (order === "chart") return [...chart];
  const byId = new Map(chart.map((a) => [a.id, a]));
  const first = recent.map((id) => byId.get(id)).filter((a): a is Account => a !== undefined);
  return [...first, ...chart.filter((a) => !first.includes(a))];
}

/**
 * The accounts that answer a search, best first: an exact match on a name,
 * alias or id (as the parser would match it), then names and aliases that
 * start with what was typed, then those that contain it, then near misses
 * (`suggestAccounts`). Enter in the picker takes the first. O(n) in the
 * chart's size.
 */
export function searchAccounts(query: string, ordered: readonly Account[], chart: readonly Account[], settings: EntrypadSettings): { matches: Account[]; exact: Account | undefined } {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return { matches: [...ordered], exact: undefined };
  const exact = matchAccount(query, chart, settings);
  const names = (a: Account) => [a.name, ...(a.aliases ?? [])].map((n) => n.toLowerCase().replace(/\s+/g, " "));
  // A name that starts with what was typed ("Rent" for Rent Expense) beats one that only contains it (Prepaid Rent).
  const starts = ordered.filter((a) => names(a).some((n) => n.startsWith(q)));
  const contains = ordered.filter((a) => names(a).some((n) => n.includes(q)));
  const near = suggestAccounts(query, chart, 5);
  const matches: Account[] = [];
  for (const a of [...(exact ? [exact] : []), ...starts, ...contains, ...near]) if (!matches.includes(a)) matches.push(a);
  return { matches, exact };
}

/** The chart with the draft's new accounts added, so findings and matching know them before they are written. */
export function chartWith(chart: readonly Account[], added: readonly NewAccount[]): Account[] {
  const extra = added
    .filter((n) => !chart.some((a) => a.name.toLowerCase() === n.name.toLowerCase()))
    .map(
      (n): Account => ({
        id: `new-${n.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        name: n.name,
        type: n.type,
        normal: n.type === "asset" || n.type === "expense" ? "debit" : "credit",
      }),
    );
  return [...chart, ...extra];
}
