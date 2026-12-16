/**
 * What job costing reads from the book: control account balances by date,
 * actual overhead, and the overhead the book has applied. A thin layer over
 * the book's entries, which are summed by date rather than by their place in
 * the file.
 *
 * The disposal of under- or overapplied overhead is left out wherever the
 * book is compared with the jobs, since the jobs don't carry it (proposed
 * decision 284); `isDisposal` says which entry that is (proposed decision
 * 332).
 */
import { OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Entry } from "@entrypad/core";
import type { JobAccounts } from "./rate.js";

const disposalCache = new WeakMap<Book, Map<string, Set<Entry>>>();

/**
 * The entries that close or prorate under- or overapplied overhead
 * (proposed decision 332). Each posts to the overhead account and otherwise
 * only to Work in Process, Finished Goods or Cost of Goods Sold, and either
 * touches Finished Goods or Cost of Goods Sold, which applying overhead
 * never does, or is dated the last day and clears the overhead account: its
 * overhead line equals the balance before it (opening balances, earlier
 * days, and the entries above it that day). A tag doesn't decide it, since
 * a month-end entry applying overhead may well be tagged `[adjusting]`.
 */
function disposals(book: Book, accounts: JobAccounts): Set<Entry> {
  const key = [accounts.overhead, accounts["work-in-process"], accounts["finished-goods"], accounts["cost-of-goods-sold"]].join("|");
  let byAccounts = disposalCache.get(book);
  if (!byAccounts) disposalCache.set(book, (byAccounts = new Map()));
  const cached = byAccounts.get(key);
  if (cached) return cached;

  const out = new Set<Entry>();
  const others = new Set([accounts["cost-of-goods-sold"], accounts["work-in-process"], accounts["finished-goods"]]);
  const last = bookEnd(book);
  book.entries.forEach((entry, index) => {
    if (entry.id === OPENING_ENTRY_ID || entry.date === undefined) return;
    const shape = entry.lines.some((l) => l.account === accounts.overhead) && entry.lines.every((l) => l.account === accounts.overhead || others.has(l.account));
    if (!shape) return;
    if (entry.lines.some((l) => l.account === accounts["cost-of-goods-sold"] || l.account === accounts["finished-goods"])) {
      out.add(entry);
      return;
    }
    if (entry.date !== last) return;
    const before = balanceOf(
      book,
      book.entries.filter((e, i) => e.id === OPENING_ENTRY_ID || (e.date !== undefined && (e.date < entry.date! || (e.date === entry.date && i < index)))),
      accounts.overhead,
    );
    if (before !== 0 && balanceOf(book, [entry], accounts.overhead) === -before) out.add(entry);
  });
  byAccounts.set(key, out);
  return out;
}

/** True for an entry that closes or prorates under- or overapplied overhead (see `disposals`). */
export function isDisposal(entry: Entry, book: Book, accounts: JobAccounts): boolean {
  return disposals(book, accounts).has(entry);
}

/** The book's dated entries within its period (or all of them without one), opening balances and closing entries left out. */
export function periodEntries(book: Book): Entry[] {
  const p = book.period;
  return book.entries.filter(
    (e) => e.id !== OPENING_ENTRY_ID && e.date !== undefined && !e.tags?.includes("closing") && (!p || (e.date >= p.start && e.date <= p.end)),
  );
}

/** The last day job costing looks at: the book's period end, or else its latest entry date. Undefined for a book with neither. */
export function bookEnd(book: Book): string | undefined {
  if (book.period) return book.period.end;
  const dates = book.entries.filter((e) => e.id !== OPENING_ENTRY_ID && e.date !== undefined).map((e) => e.date!);
  return dates.length ? dates.sort()[dates.length - 1] : undefined;
}

/** The latest date of any dated entry in the book (opening balances aside). */
export function latestEntryDate(book: Book): string | undefined {
  let latest: string | undefined;
  for (const e of book.entries) if (e.id !== OPENING_ENTRY_ID && e.date !== undefined && (!latest || e.date > latest)) latest = e.date;
  return latest;
}

/** An account's balance on its normal side, from the given entries. */
function balanceOf(book: Book, entries: Iterable<Entry>, account: string): number {
  const normal = book.chart.find((a) => a.id === account)?.normal ?? "debit";
  let total = 0;
  for (const e of entries) {
    for (const l of e.lines) {
      if (l.account !== account) continue;
      total += (l.side === "dr") === (normal === "debit") ? l.amount : -l.amount;
    }
  }
  return total;
}

/**
 * A control account's balance after the entries of a date: opening
 * balances, then every entry dated on or before it, the disposal entry
 * left out. `before` gives the balance before the date's entries instead.
 */
export function controlBalance(book: Book, account: string, accounts: JobAccounts, date: string, before = false): number {
  const kept = book.entries.filter(
    (e) => e.id === OPENING_ENTRY_ID || (e.date !== undefined && (before ? e.date < date : e.date <= date) && !isDisposal(e, book, accounts)),
  );
  return balanceOf(book, kept, account);
}

/** An account's balance at the end of a date, every entry included. */
export function balanceAt(book: Book, account: string, date: string): number {
  return balanceOf(
    book,
    book.entries.filter((e) => e.id === OPENING_ENTRY_ID || (e.date !== undefined && e.date <= date)),
    account,
  );
}

/** Debits (actual overhead) or credits (applied overhead) to the overhead account in the period up to a date, the disposal left out. */
function overheadSide(book: Book, accounts: JobAccounts, side: "dr" | "cr", upTo?: string): number {
  let total = 0;
  for (const e of periodEntries(book)) {
    if ((upTo && e.date! > upTo) || isDisposal(e, book, accounts)) continue;
    for (const l of e.lines) if (l.account === accounts.overhead && l.side === side) total += l.amount;
  }
  return total;
}

/** Actual overhead for the period: debits to the overhead account, the disposal and closing entries left out. */
export const actualOverhead = (book: Book, accounts: JobAccounts) => overheadSide(book, accounts, "dr");

/** Overhead the book has applied up to a date: credits to the overhead account in the period, the disposal left out. */
export const bookApplied = (book: Book, accounts: JobAccounts, upTo: string) => overheadSide(book, accounts, "cr", upTo);

/** True when the book has an entry on the date posting to the account, on either side or only the one given (the disposal aside). */
export function postsOn(book: Book, account: string, accounts: JobAccounts, date: string, side?: "dr" | "cr"): boolean {
  return book.entries.some(
    (e) => e.date === date && e.id !== OPENING_ENTRY_ID && !isDisposal(e, book, accounts) && e.lines.some((l) => l.account === account && (!side || l.side === side)),
  );
}
