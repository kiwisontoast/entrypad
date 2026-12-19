import { quoted } from "@entrypad/core";
import type { Account, AccountType, EntrypadSettings } from "@entrypad/core";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { orderedAccounts, searchAccounts } from "./entryDraft.js";
import type { NewAccount } from "./entryDraft.js";

/**
 * The account picker: a search field over the chart, each
 * row showing the account's type so Supplies and Supplies Expense can't be
 * confused. Matching uses core (`matchAccount`, then `suggestAccounts`), so
 * the picker and the parser never disagree. A name that matches nothing can
 * be used as written (the text then squiggles it) or added to the chart as
 * a new account of a chosen type.
 *
 * A modal dialog above the entry form: full screen on a phone, a smaller
 * panel elsewhere.
 */

const TYPES: readonly AccountType[] = ["asset", "liability", "equity", "revenue", "expense"];
const TYPE_LABELS: Record<AccountType, string> = { asset: "Asset", liability: "Liability", equity: "Equity", revenue: "Revenue", expense: "Expense" };

interface Props {
  /** The book's chart, with any accounts already added in this form. */
  chart: readonly Account[];
  /** Ids of recently used accounts, most recent first. */
  recent: readonly string[];
  settings: EntrypadSettings;
  /** What the line has now, which starts the search. */
  initial: string;
  /** Called with the chosen name, and the new account when one was added. */
  onPick: (name: string, added?: NewAccount) => void;
  onClose: () => void;
}

export function AccountPicker({ chart, recent, settings, initial, onPick, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initial);
  const [adding, setAdding] = useState(false);
  // The type chosen for a new account, waiting for the person to confirm the line it adds.
  const [confirming, setConfirming] = useState<AccountType | undefined>(undefined);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    search.current?.select();
  }, []);

  const ordered = useMemo(() => orderedAccounts(chart, settings.entryForm.accountOrder, recent), [chart, settings.entryForm.accountOrder, recent]);
  const { matches, exact } = useMemo(() => searchAccounts(query, ordered, chart, settings), [query, ordered, chart, settings]);
  const typed = query.trim().replace(/\s+/g, " ");
  const canAdd = typed.length > 0 && !exact;

  const close = () => {
    dialog.current?.close();
    onClose();
  };
  const pick = (name: string, added?: NewAccount) => {
    dialog.current?.close();
    onPick(name, added);
  };

  /** Enter picks the first result (or the name as typed); the down arrow moves into the list. */
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (matches[0]) pick(matches[0].name);
      else if (typed) pick(typed);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      dialog.current?.querySelector<HTMLButtonElement>(".picker-list button")?.focus();
    }
  };
  /** The arrow keys move through the list; up from the first row goes back to the search. */
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons = [...(dialog.current?.querySelectorAll<HTMLButtonElement>(".picker-list button") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = at + (e.key === "ArrowDown" ? 1 : -1);
    if (next < 0) search.current?.focus();
    else buttons[Math.min(next, buttons.length - 1)]?.focus();
  };

  return (
    <dialog
      ref={dialog}
      className="account-picker"
      aria-labelledby="picker-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="picker-head">
        <h2 id="picker-title">Account</h2>
        <button type="button" className="picker-close" onClick={close}>
          Cancel
        </button>
      </div>
      <label className="picker-search">
        <span className="visually-hidden">Search accounts</span>
        <input
          ref={search}
          id="picker-search"
          type="search"
          placeholder="Search accounts"
          value={query}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => {
            setQuery(e.target.value);
            setAdding(false);
            setConfirming(undefined);
          }}
          onKeyDown={onSearchKey}
        />
      </label>
      <ul className="picker-list" aria-label="Accounts" onKeyDown={onListKey}>
        {matches.map((a) => (
          <li key={a.id}>
            <button type="button" data-account={a.id} onClick={() => pick(a.name)}>
              <span className="picker-name">{a.name}</span>
              <span className="picker-type">{TYPE_LABELS[a.type]}</span>
            </button>
          </li>
        ))}
      </ul>
      {typed && !exact && (
        <div className="picker-new">
          <button type="button" id="picker-as-written" onClick={() => pick(typed)}>
            Use &ldquo;{typed}&rdquo; as written
          </button>
          {canAdd && !adding && (
            <button type="button" id="picker-add" onClick={() => setAdding(true)}>
              Add &ldquo;{typed}&rdquo; as a new account
            </button>
          )}
          {canAdd && adding && !confirming && (
            <div role="group" aria-label={`Type of ${typed}`} className="picker-types">
              <span>{`What kind of account is ${typed}?`}</span>
              {/* Focus moves to the first type, as the button that showed them goes away (WCAG 2.4.3). */}
              {TYPES.map((t, i) => (
                <button key={t} type="button" data-type={t} autoFocus={i === 0} onClick={() => setConfirming(t)}>
                  {TYPE_LABELS[t]}
                </button>
              ))}
            </div>
          )}
          {/* Asks before changing the chart, naming the line it will write; Cancel adds nothing. */}
          {canAdd && confirming && (
            <div role="group" aria-label="Add a new account" className="picker-confirm">
              <span id="picker-confirm-line">
                This adds the line <code>{`account ${quoted(typed)} ${confirming}`}</code> to the book.
              </span>
              {/* Focus moves here, as the type buttons it replaces go away; a screen reader reads the line with it. */}
              <button
                type="button"
                id="picker-confirm-add"
                autoFocus
                aria-describedby="picker-confirm-line"
                onClick={() => pick(typed, { name: typed, type: confirming })}
              >
                Add account
              </button>
              <button
                type="button"
                id="picker-confirm-cancel"
                onClick={() => {
                  setConfirming(undefined);
                  setAdding(false);
                  search.current?.focus();
                }}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}
