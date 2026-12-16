import { formatCents, OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Entry } from "@entrypad/core";

/**
 * The entries list on touch layouts (decision 108): one row per entry, with
 * its date, memo, the larger of its total debits and credits, and its tags.
 * A plain HTML list, not a drawing, so it scrolls natively and costs
 * nothing on long books. Tapping a row opens the entry.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const shortDate = (iso?: string) => (iso ? `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : "No date");

/** The larger of an entry's total debits and total credits, in cents. O(lines). */
export function entryTotal(entry: Entry): number {
  let dr = 0;
  let cr = 0;
  for (const l of entry.lines) {
    if (l.side === "dr") dr += l.amount;
    else cr += l.amount;
  }
  return Math.max(dr, cr);
}

interface Props {
  book: Book;
  onOpen: (entryId: string) => void;
}

export function EntriesList({ book, onOpen }: Props) {
  const entries = book.entries;
  if (!entries.length) {
    return <p className="entries-empty">No entries yet. Tap New entry to add one.</p>;
  }
  return (
    <ol className="entries-list" aria-label="Entries">
      {entries.map((e) => (
        <li key={e.id}>
          <button type="button" className="entry-row" data-entry={e.id} onClick={() => onOpen(e.id)}>
            <span className="entry-date">{e.id === OPENING_ENTRY_ID ? "Opening" : shortDate(e.date)}</span>
            <span className="entry-memo">{e.id === OPENING_ENTRY_ID ? "Opening balances" : e.memo || "No memo"}</span>
            <span className="entry-amount">{formatCents(entryTotal(e), book.settings.decimals)}</span>
            {e.tags?.length ? <span className="entry-tags">{e.tags.join(", ")}</span> : null}
          </button>
        </li>
      ))}
    </ol>
  );
}
