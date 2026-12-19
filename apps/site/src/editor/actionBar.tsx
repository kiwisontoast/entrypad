import { isolateHistory } from "@codemirror/commands";
import { ChangeSet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { accountChanges, applyChanges, entryChanges, formatAmount, lineSideChange, matchAccount, OPENING_ENTRY_ID, parse } from "@entrypad/core";
import type { Book, EntrypadSettings } from "@entrypad/core";
import { reclassify, useHighlight } from "@entrypad/react";
import type { TapTarget } from "@entrypad/react";
import { useEffect, useRef, useState } from "react";
import { track } from "../metrics.js";
import { AccountPicker } from "./accountPicker.js";
import type { Analysis } from "./analyse.js";
import { shortDate } from "./entriesList.js";
import { recentAccounts, resolveAccounts } from "./entryDraft.js";
import type { NewAccount } from "./entryDraft.js";
import type { FormRequest } from "./entryForm.js";

/**
 * The action bar: what a tap on a posting or an entry card
 * line offers, and on the desktop what a click on a card line offers, so every drag has a single-pointer alternative without
 * dragging (WCAG 2.5.7). "Flip side" is the card's drag across columns,
 * "Move to account" the T-account's drag onto another account, and
 * "Change amount" the drag up or down; "Edit entry" opens the form.
 *
 * Every action is a text change through core, dispatched into CodeMirror.
 * Entry ids are positional, so the editor closes the bar on any change to
 * the text, and each action checks the text it was opened on is still there.
 * Escape, Close or a click anywhere outside it puts it away.
 */

/** How the bar closed: after one of its changes, put away by Escape or Close, or by a click elsewhere (which keeps the focus it gave). */
export type BarClose = "changed" | "dismissed" | "outside";

interface Props {
  target: TapTarget;
  analysis: Analysis;
  settings: EntrypadSettings;
  view: EditorView;
  onClose: (how: BarClose) => void;
  onEdit: (request: FormRequest) => void;
  /** After a change the bar made, with a note saying what it did, for the note with Undo. */
  onChanged: (note: string) => void;
  /** On the desktop it floats over the bottom of the window rather than the bottom of the panes. */
  floating?: boolean;
}

/**
 * What the bar says about its line: the entry's date and memo, and the
 * line's account, side and amount. The editor reads it out through a live
 * region of its own, which is on the page before the bar opens.
 */
export function describeTarget(book: Book, target: TapTarget): { where: string; what?: string } | undefined {
  const entry = book.entries.find((e) => e.id === target.entry);
  if (!entry) return undefined;
  const line = target.line === undefined ? undefined : entry.lines[target.line];
  const name = (id: string) => book.chart.find((a) => a.id === id)?.name ?? id;
  const where = `${shortDate(entry.date)}, ${entry.memo || "no memo"}`;
  if (!line) return { where };
  return { where, what: `${name(line.account)}, ${line.side === "dr" ? "debit" : "credit"} ${line.blank && !line.inferred ? "blank" : formatAmount(line.amount)}` };
}

export function ActionBar({ target, analysis, settings, view, onClose, onEdit, onChanged, floating = false }: Props) {
  const { book, resolved } = analysis;
  const store = useHighlight();
  const [moving, setMoving] = useState(false);
  const entry = book.entries.find((e) => e.id === target.entry);
  const line = target.line === undefined ? undefined : entry?.lines[target.line];

  // Keep the tapped entry lit in every visual while the bar is open.
  useEffect(() => {
    store.set({ entry: target.entry, ...(target.line !== undefined && { line: target.line }) });
    // A finger never "leaves" the way a mouse does, so the bar clears the highlight it set when it closes.
    return () => store.set(null);
    // Only when the target changes; the store changes on every highlight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.entry, target.line]);

  // A click on another line reaches the visual's onSelect, which moves the bar there, and stops
  // there, so it never gets this far. A click on anything else closes the bar; a scroll isn't a click.
  const bar = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (moving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current("dismissed");
    };
    const onClick = (e: MouseEvent) => {
      if (!(e.target instanceof Node) || bar.current?.contains(e.target)) return;
      close.current("outside");
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, [moving]);

  if (!entry) return null;
  const said = describeTarget(book, target)!;
  const current = () => view.state.doc.toString() === analysis.text;
  const dispatch = (set: ChangeSet) => {
    if (!set.empty) view.dispatch({ changes: set, userEvent: "input.entrypad.tap", annotations: isolateHistory.of("full") });
  };

  const flip = () => {
    if (!line?.source || !current()) return;
    const changes = lineSideChange(analysis.text, line.source.line.from, line.side === "dr" ? "cr" : "dr", settings);
    dispatch(ChangeSet.of(changes, analysis.text.length));
    track("action-bar:flip");
    onChanged(line.side === "dr" ? "Changed to a credit" : "Changed to a debit");
    onClose("changed");
  };

  /** Moves the line to an account, adding the account to the chart first when it is new. */
  const moveTo = (accountName: string, added?: NewAccount) => {
    setMoving(false);
    if (target.line === undefined || !current()) return;
    let set = ChangeSet.empty(analysis.text.length);
    let text = analysis.text;
    if (added) {
      const changes = accountChanges(text, added, settings);
      set = set.compose(ChangeSet.of(changes, text.length));
      text = applyChanges(text, changes);
    }
    const chart = parse(text, settings).book.chart;
    const id = matchAccount(accountName, chart, resolved)?.id ?? accountName;
    const moved = reclassify(book, entry.id, target.line, id).entries.find((e) => e.id === entry.id)!;
    const changes = entryChanges(text, entry.id, resolveAccounts(moved, chart, resolved), settings);
    dispatch(set.compose(ChangeSet.of(changes, text.length)));
    track("action-bar:move");
    onChanged(`Moved to ${accountName}`);
    onClose("changed");
  };

  return (
    // A group rather than a toolbar: Tab moves through its buttons, as through the page's other controls.
    <div ref={bar} className={floating ? "action-bar floating" : "action-bar"} role="group" aria-label="Selected line">
      <p className="action-what">
        <span>{said.where}</span>
        {said.what && <span className="action-line">{said.what}</span>}
      </p>
      <div className="action-buttons">
        <button
          type="button"
          id="action-edit"
          onClick={() => {
            track("action-bar:edit");
            onEdit({ entryId: entry.id, ...(target.line !== undefined && { line: target.line }) });
          }}
        >
          Edit entry
        </button>
        {line && (
          <>
            {/* An opening balance's side is its account's normal one unless the open line names the other; it isn't flipped here. */}
            {entry.id !== OPENING_ENTRY_ID && (
              <button type="button" id="action-flip" onClick={flip}>
                Flip side
              </button>
            )}
            <button type="button" id="action-move" onClick={() => setMoving(true)}>
              Move to account
            </button>
            <button
              type="button"
              id="action-amount"
              onClick={() => {
                track("action-bar:amount");
                onEdit({ entryId: entry.id, line: target.line!, focus: "amount" });
              }}
            >
              Change amount
            </button>
          </>
        )}
        <button type="button" id="action-close" aria-label="Close" onClick={() => onClose("dismissed")}>
          ✕
        </button>
      </div>
      {moving && line && (
        <AccountPicker
          chart={book.chart}
          recent={recentAccounts(book)}
          settings={resolved}
          initial=""
          onPick={moveTo}
          onClose={() => setMoving(false)}
        />
      )}
    </div>
  );
}
