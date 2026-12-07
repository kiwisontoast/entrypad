import type { Entry } from "./types.js";

/** One calendar month of a book's entries. */
export interface EntryMonth {
  /** The month as `YYYY-MM`, e.g. "2026-03". */
  key: string;
  /** The month's entries, in book order. */
  entries: Entry[];
}

/** The `YYYY-MM` of an ISO date, or undefined when there is none. */
const monthOf = (date?: string): string | undefined => (date && /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : undefined);

/**
 * A book's entries grouped by calendar month, earliest month first, each
 * month's entries in book order.
 *
 * An entry with no date (one still being typed, say) goes with the nearest
 * dated entry above it, or below it when there is none above, so it stays
 * beside its neighbours and doesn't make a month of its own. When no entry
 * has a date, the result is empty: there are no months to choose from.
 *
 * Runs in O(n log m) for n entries in m months.
 */
export function entryMonths(entries: readonly Entry[]): EntryMonth[] {
  const keys = monthKeys(entries);
  const byKey = new Map<string, Entry[]>();
  entries.forEach((entry, i) => {
    const key = keys[i];
    if (key === undefined) return;
    const list = byKey.get(key);
    if (list) list.push(entry);
    else byKey.set(key, [entry]);
  });
  return [...byKey.keys()].sort().map((key) => ({ key, entries: byKey.get(key)! }));
}

/** The month each entry belongs to, by position, with undated entries placed as `entryMonths` describes. */
function monthKeys(entries: readonly Entry[]): (string | undefined)[] {
  const keys = entries.map((e) => monthOf(e.date));
  let above: string | undefined;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] === undefined) keys[i] = above;
    else above = keys[i];
  }
  // Undated entries before the first dated one take the first dated entry's month.
  const first = keys.find((k) => k !== undefined);
  for (let i = 0; i < keys.length && keys[i] === undefined; i++) keys[i] = first;
  return keys;
}

/** The month (`YYYY-MM`) an entry is grouped under by `entryMonths`, or undefined when it isn't in `entries` or no entry has a date. */
export function monthOfEntry(entries: readonly Entry[], entryId: string): string | undefined {
  const i = entries.findIndex((e) => e.id === entryId);
  return i === -1 ? undefined : monthKeys(entries)[i];
}
