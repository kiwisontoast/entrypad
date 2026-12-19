import { entryMonths, formatCents, OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Diagnostic, Entry } from "@entrypad/core";
import { useState } from "react";
import type { KeyboardEvent } from "react";

/**
 * The entries list on touch layouts: one row per entry, with
 * its date, memo, the larger of its total debits and credits, its tags and
 * a dot for its worst finding. A plain HTML list, not a drawing, so it
 * scrolls natively and costs nothing on long books. A book that spans
 * several months shows one month at a time, with the same previous, month
 * and next controls as the entry cards, and the left and right arrow keys
 * (or Page Up and Page Down) to change month. Tapping a row opens the entry
 * in the form; the opening balances are one row.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const shortDate = (iso?: string) => (iso ? `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : "No date");
const monthName = (key: string) => `${MONTH_NAMES[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}`;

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

const RANK: Record<Diagnostic["severity"], number> = { error: 3, warning: 2, hint: 1 };

/** Each entry's worst finding, by entry id. O(findings). */
export function worstFindings(findings: readonly Diagnostic[]): Map<string, { severity: Diagnostic["severity"]; count: number }> {
  const out = new Map<string, { severity: Diagnostic["severity"]; count: number }>();
  for (const f of findings) {
    if (!f.target.entry) continue;
    const was = out.get(f.target.entry);
    if (!was) out.set(f.target.entry, { severity: f.severity, count: 1 });
    else out.set(f.target.entry, { severity: RANK[f.severity] > RANK[was.severity] ? f.severity : was.severity, count: was.count + 1 });
  }
  return out;
}

const DOT_TEXT: Record<Diagnostic["severity"], string> = { error: "Has an error", warning: "Has a warning", hint: "Has a note" };

interface Props {
  book: Book;
  /** Findings to mark with dots; empty when squiggles are off. */
  findings: readonly Diagnostic[];
  onOpen: (entryId: string) => void;
  /** A month to show (`YYYY-MM`), such as that of the entry just saved; it takes over from the reader's pick until they pick again. */
  follow?: string;
}

export function EntriesList({ book, findings, onOpen, follow }: Props) {
  const entries = book.entries;
  const opening = entries.find((e) => e.id === OPENING_ENTRY_ID);
  const dated = entries.filter((e) => e.id !== OPENING_ENTRY_ID);
  const months = entryMonths(dated);
  const [own, setOwn] = useState<{ month: string; follow: string | undefined } | undefined>(undefined);
  const has = (key: string | undefined) => key !== undefined && months.some((m) => m.key === key);
  // The month picked, unless a month to follow has arrived since; otherwise the latest month, where new entries usually go.
  const month = own && own.follow === follow && has(own.month) ? own.month : has(follow) ? follow : months[months.length - 1]?.key;
  const index = months.findIndex((m) => m.key === month);
  const shown = months.length > 1 && index !== -1 ? months[index]!.entries : dated;
  const worst = worstFindings(findings);
  const pick = (key: string) => setOwn({ month: key, follow });

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (months.length < 2 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if ((e.target as HTMLElement).tagName === "SELECT") return;
    const by = e.key === "ArrowLeft" || e.key === "PageUp" ? -1 : e.key === "ArrowRight" || e.key === "PageDown" ? 1 : 0;
    const next = months[index + by];
    if (!by || !next) return;
    e.preventDefault();
    pick(next.key);
  };

  if (!entries.length) {
    return <p className="entries-empty">No entries yet. Tap New entry to add one.</p>;
  }
  const prev = months[index - 1];
  const next = months[index + 1];
  const row = (e: Entry, label: { date: string; memo: string }) => {
    const dot = worst.get(e.id);
    return (
      <li key={e.id}>
        <button type="button" className="entry-row" data-entry={e.id} onClick={() => onOpen(e.id)}>
          <span className="entry-date">{label.date}</span>
          <span className="entry-memo">
            {label.memo}
            {dot && (
              <span className="entry-dot" data-severity={dot.severity}>
                <span className="visually-hidden">{`. ${DOT_TEXT[dot.severity]}`}</span>
              </span>
            )}
          </span>
          <span className="entry-amount">{formatCents(entryTotal(e), book.settings.decimals)}</span>
          {e.tags?.length ? <span className="entry-tags">{e.tags.join(", ")}</span> : null}
        </button>
      </li>
    );
  };

  return (
    <div className="entries" onKeyDown={onKeyDown}>
      {months.length > 1 && index !== -1 && (
        <div className="entries-months" role="group" aria-label="Month">
          {/* aria-disabled rather than disabled at the first or last month: a disabled button would drop the focus to the page. */}
          <button type="button" id="entries-prev-month" aria-label="Previous month" aria-disabled={!prev || undefined} onClick={() => prev && pick(prev.key)}>
            ←
          </button>
          <select id="entries-month" aria-label="Month to show" value={month} onChange={(e) => pick(e.target.value)}>
            {months.map((m) => (
              <option key={m.key} value={m.key}>
                {`${monthName(m.key)} (${m.entries.length})`}
              </option>
            ))}
          </select>
          <button type="button" id="entries-next-month" aria-label="Next month" aria-disabled={!next || undefined} onClick={() => next && pick(next.key)}>
            →
          </button>
        </div>
      )}
      <ol className="entries-list" aria-label={month && months.length > 1 ? `Entries, ${monthName(month)}` : "Entries"}>
        {opening && (index <= 0 || months.length < 2) && row(opening, { date: "Opening", memo: "Opening balances" })}
        {shown.map((e) => row(e, { date: shortDate(e.date), memo: e.memo || "No memo" }))}
      </ol>
    </div>
  );
}
