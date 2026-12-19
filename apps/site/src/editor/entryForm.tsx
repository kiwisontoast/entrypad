import { isolateHistory } from "@codemirror/commands";
import { ChangeSet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { accountChanges, applyChanges, diagnose, entryChanges, formatAmount, OPENING_ENTRY_ID, parse } from "@entrypad/core";
import type { Book, Diagnostic, Entry, EntrypadSettings, TextChange } from "@entrypad/core";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent } from "react";
import { track } from "../metrics.js";
import { analyse } from "./analyse.js";
import type { Analysis } from "./analyse.js";
import { AccountPicker } from "./accountPicker.js";
import {
  blankDraft,
  chartWith,
  decimalCommaHint,
  negativeHint,
  draftFromEntry,
  draftToEntry,
  inferredAmount,
  lineKey,
  lineProblems,
  newEntryDate,
  readAmount,
  readDateText,
  recentAccounts,
  dateAbove,
  resolveAccounts,
  TAGS,
  totals,
  withInferred,
} from "./entryDraft.js";
import type { Draft, DraftLine, NewAccount } from "./entryDraft.js";
import type { TouchLayout } from "./layout.js";
import { Toast } from "./toast.js";
import type { ToastMessage } from "./toast.js";
import "./entryForm.css";

/**
 * The entry form: the main way to add and
 * change entries on a phone, and a keyboard-driven one on the desktop.
 *
 * It is only an input, like a pasted spreadsheet: saving turns the draft
 * into an `Entry`, core's `entryChanges` turns that into text changes, and
 * they are dispatched into CodeMirror as one undoable transaction. The
 * form never stores the book and never edits the text itself.
 *
 * It is modal, so the text can't change under it: entry ids are positional
 * and shift when an entry is inserted above another. The text is captured
 * when the form opens and checked again before anything is written.
 */

export interface FormRequest {
  /** The entry to change; a new entry when absent. */
  entryId?: string;
  /** A line to focus, by index. */
  line?: number;
  /** What to focus on that line. */
  focus?: "amount" | "account";
}

interface Props {
  request: FormRequest;
  view: EditorView;
  /** The book as it stands when the form opens. */
  analysis: Analysis;
  /** The editor's settings, as `analyse` and core's edits take them. */
  settings: EntrypadSettings;
  layout: TouchLayout | undefined;
  onClose: () => void;
  /** Called after a save or a delete, with a note for the toast and the date of the entry saved. */
  onSaved: (note: string, date?: string) => void;
  /**
   * The note after a save, shown inside the form while it stays open (with
   * `entryForm.afterSave` set to `new-entry`): outside a modal dialog its
   * Undo could be neither seen nor reached.
   */
  toast?: ToastMessage | undefined;
  onToastDone?: () => void;
}

const NEW_ID = "new-entry";
const SEVERITY: Record<Diagnostic["severity"], string> = { error: "Error", warning: "Warning", hint: "Note" };
/** Findings the form leaves out: the blank amount's value is shown in its field instead. */
const QUIET = new Set(["inferred-amount"]);

/** A change set for changes made one after another, each relative to the text the previous ones left. */
function compose(text: string, steps: ((text: string) => TextChange[])[]): { set: ChangeSet; text: string } {
  let set = ChangeSet.empty(text.length);
  let current = text;
  for (const step of steps) {
    const changes = step(current);
    set = set.compose(ChangeSet.of(changes, current.length));
    current = applyChanges(current, changes);
  }
  return { set, text: current };
}

export function EntryForm({ request, view, analysis, settings, layout, onClose, onSaved, toast, onToastDone }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(analysis);
  const book: Book = opened.book;
  // The file's own set lines apply when reading what was typed, as they do in the text.
  const rs = opened.resolved;
  const [entryId, setEntryId] = useState(request.entryId);
  const existing = entryId === undefined ? undefined : book.entries.find((e) => e.id === entryId);
  const opening = entryId === OPENING_ENTRY_ID;
  const [draft, setDraft] = useState<Draft>(() =>
    existing ? draftFromEntry(existing, book.chart) : blankDraft(newEntryDate(book, settings.entryForm.newEntryDate)),
  );
  // A new entry's draft as it opened: until it changes, or Save is pressed, the form shows no findings,
  // since an empty entry has no lines yet and saying so before anything is typed helps nobody.
  const fresh = useRef(draft);
  // Only a note from a save made in this form shows in it: an older one's Undo would change the text under it.
  const openedAt = useRef(Date.now());
  const note = toast && toast.id >= openedAt.current ? toast : undefined;
  const [added, setAdded] = useState<NewAccount[]>([]);
  const [picking, setPicking] = useState<number | undefined>(undefined);
  const [menu, setMenu] = useState<number | undefined>(undefined);
  const [focusedLine, setFocusedLine] = useState<number | undefined>(undefined);
  const [showProblems, setShowProblems] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [stale, setStale] = useState(false);
  const recent = useMemo(() => recentAccounts(book), [book]);

  const chart = useMemo(() => chartWith(book.chart, added), [book.chart, added]);
  const draftId = existing?.id ?? NEW_ID;
  const entry = useMemo(() => draftToEntry(draft, draftId, chart, rs, book), [draft, draftId, chart, rs, book]);
  const inferred = useMemo(() => inferredAmount(entry, chart, rs), [entry, chart, rs]);
  // The entry as it will read once written, with a blank amount filled in.
  const filled = useMemo(() => withInferred(entry, inferred), [entry, inferred]);
  const { debits, credits } = totals(filled);
  const problems = lineProblems(draft, rs);
  const dateProblem =
    !opening && rs.entryForm.datePicker === "text" && draft.dateText.trim() && !readDateText(draft.dateText, book, rs, ...(existing ? [dateAbove(book, existing.id)] : []))
      ? "Enter a date like 1/3 or Jan 3."
      : undefined;

  // The draft's findings, as the text will show them once it is saved.
  const deferred = useDeferredValue(filled);
  const preview = useMemo((): Book => {
    const entries = existing ? book.entries.map((e) => (e.id === existing.id ? deferred : e)) : [...book.entries, deferred];
    return { ...book, chart, entries };
  }, [book, chart, existing, deferred]);
  const pristine = !existing && draft === fresh.current;
  const untouched = pristine && !showProblems;
  const findings = useMemo(
    () => (settings.display.showDiagnostics && !untouched ? diagnose(preview, rs).filter((f) => f.target.entry === draftId && !QUIET.has(f.code)) : []),
    [preview, rs, draftId, settings.display.showDiagnostics, untouched],
  );

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    const line = request.line ?? 0;
    const target =
      request.focus === "amount"
        ? el?.querySelector<HTMLElement>(`[data-line="${line}"] .line-amount`)
        : request.focus === "account"
          ? el?.querySelector<HTMLElement>(`[data-line="${line}"] .line-account`)
          : request.entryId === undefined
            ? el?.querySelector<HTMLElement>("#entry-memo")
            : el?.querySelector<HTMLElement>("#entry-form-title");
    target?.focus();
    // Only when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    dialog.current?.close();
    onClose();
  };

  const setLine = (key: number, change: Partial<DraftLine>) => setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }));
  const addLine = () => {
    const key = lineKey();
    // The new line takes the side the entry is short of.
    const side = debits >= credits ? "cr" : "dr";
    setDraft((d) => ({ ...d, lines: [...d.lines, { key, account: "", amount: "", side }] }));
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(`[data-key="${key}"] .line-account`)?.focus());
  };
  const removeLine = (key: number) => {
    setMenu(undefined);
    setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.key !== key) }));
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>("#add-line")?.focus());
  };

  /** Writes an amount the way the shorthand does once the field is left: 1200 becomes 1,200. */
  const tidyAmount = (line: DraftLine) => {
    const read = readAmount(line.amount, rs);
    if (!("cents" in read)) return;
    // A minus is kept, so the line says what the text would flag (parsing.negativeAmounts), unless that setting moves the line to the other side.
    const flip = read.negative && rs.parsing.negativeAmounts === "other-side";
    const sign = read.negative && !flip ? "-" : "";
    setLine(line.key, { amount: sign + formatAmount(read.cents), ...(flip && { side: line.side === "dr" ? "cr" : "dr" }) });
  };

  /** Puts the difference on the focused line (or the last one), so the entry balances. */
  const balance = () => {
    const line = draft.lines.find((l) => l.key === focusedLine) ?? draft.lines[draft.lines.length - 1];
    if (!line) return;
    const read = readAmount(line.amount, rs);
    const own = "cents" in read ? read.cents : !line.amount.trim() && inferred !== undefined ? inferred : 0;
    const next = line.side === "dr" ? credits - (debits - own) : debits - (credits - own);
    if (next > 0) setLine(line.key, { amount: formatAmount(next) });
  };

  /** A fix applied in the form changes the draft, not the text, until Save. */
  const applyFix = (fix: NonNullable<Diagnostic["fixes"]>[number]) => {
    const fixed = fix.apply(preview).entries.find((e) => e.id === draftId);
    if (!fixed) return;
    const next = draftFromEntry(fixed, chart);
    // Keep the rows' keys, so focus and the open menu stay on the same rows.
    setDraft({ ...next, dateText: draft.dateText && fixed.date === entry.date ? draft.dateText : next.dateText, lines: next.lines.map((l, i) => ({ ...l, key: draft.lines[i]?.key ?? l.key })) });
  };

  /** The changes that write the draft: any accounts it added, then the entry itself. */
  const write = (text: string, written: Entry | null, id: string) => {
    const used = added.filter((a) => written?.lines.some((l) => l.account.toLowerCase() === a.name.toLowerCase()));
    return compose(text, [
      ...used.map((a) => (t: string) => accountChanges(t, a, settings)),
      (t: string) =>
        entryChanges(t, id, written && resolveAccounts(written, parse(t, settings).book.chart, rs), settings, {
          position: settings.entryForm.newEntryPosition,
          moveOnDateChange: settings.entryForm.moveOnDateChange,
        }),
    ]);
  };

  const dispatch = (set: ChangeSet) => view.dispatch({ changes: set, userEvent: "input.entrypad.form", annotations: isolateHistory.of("full") });

  const save = () => {
    // Nothing entered yet: say what the entry needs, rather than writing an empty one.
    if (pristine) {
      setShowProblems(true);
      requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(".line-account")?.focus());
      return;
    }
    if (problems.size || dateProblem) {
      setShowProblems(true);
      requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    if (view.state.doc.toString() !== opened.text) return setStale(true);
    // Accounts the draft added are written as names: they match once their account lines are in.
    const written = draftToEntry(draft, draftId, book.chart, rs, book);
    const { set } = write(opened.text, written, draftId);
    if (!set.empty) dispatch(set);
    onSaved(existing ? (set.empty ? "No changes" : "Entry saved") : "Entry added", written.date);
    track("entry-form:save");
    if (!existing && settings.entryForm.afterSave === "new-entry") {
      // A fresh entry dated like the one just saved, for entering a batch.
      const next = analyse(view.state.doc.toString(), settings);
      setOpened(next);
      setEntryId(undefined);
      setAdded([]);
      setShowProblems(false);
      const blank = blankDraft(written.date ?? newEntryDate(next.book, settings.entryForm.newEntryDate));
      fresh.current = blank;
      setDraft(blank);
      requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>("#entry-memo")?.focus());
      return;
    }
    close();
  };

  const remove = () => {
    if (!existing) return close();
    if (settings.entryForm.confirmDelete && !confirming) return setConfirming(true);
    if (view.state.doc.toString() !== opened.text) return setStale(true);
    dispatch(write(opened.text, null, existing.id).set);
    onSaved("Entry deleted");
    track("entry-form:delete");
    close();
  };

  /** Enter moves to the next field; Ctrl+Enter or Cmd+Enter saves. */
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== "Enter") return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      save();
      return;
    }
    const target = e.target as HTMLElement;
    if (!(target instanceof HTMLInputElement) || target.type === "search") return;
    e.preventDefault();
    const fields = [...(dialog.current?.querySelectorAll<HTMLElement>("[data-field]") ?? [])];
    const next = fields[fields.indexOf(target) + 1];
    (next ?? dialog.current?.querySelector<HTMLElement>("#entry-save"))?.focus();
  };

  /** Keeps the field being typed in visible above the on-screen keyboard. */
  const onFocus = (e: FocusEvent<HTMLDialogElement>) => {
    const target = e.target as HTMLElement;
    if (target.matches("input")) setTimeout(() => target.scrollIntoView({ block: "nearest" }), 250);
  };

  const sheet = layout === "phone" ? "bottom" : layout ? "side" : "center";
  // Exact, cents and all, as typed: a whole-dollar book still records cents.
  const money = formatAmount;
  const title = opening ? "Opening balances" : existing ? "Edit entry" : "New entry";
  const pickingLine = draft.lines.find((l) => l.key === picking);

  return (
    <dialog
      ref={dialog}
      className="entry-form"
      data-sheet={sheet}
      aria-labelledby="entry-form-title"
      onCancel={(e) => {
        e.preventDefault();
        if (picking === undefined) close();
      }}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="form-head">
          <h2 id="entry-form-title" tabIndex={-1}>
            {title}
          </h2>
        </div>

        {stale && (
          <p className="form-stale" role="alert">
            The book changed while this form was open, so nothing was written. Cancel, then open the entry again.
          </p>
        )}

        {!opening && (
          <div className="form-fields">
            <label className="field field-date">
              <span>Date</span>
              {rs.entryForm.datePicker === "text" ? (
                <input
                  id="entry-date"
                  data-field
                  type="text"
                  value={draft.dateText}
                  placeholder="1/3"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  aria-invalid={showProblems && !!dateProblem}
                  aria-describedby={showProblems && dateProblem ? "entry-date-problem" : undefined}
                  onChange={(e) => setDraft((d) => ({ ...d, dateText: e.target.value }))}
                />
              ) : (
                <input
                  id="entry-date"
                  data-field
                  type="date"
                  value={draft.date}
                  enterKeyHint="next"
                  {...(book.period && { min: book.period.start, max: book.period.end })}
                  onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))}
                />
              )}
              {showProblems && dateProblem && (
                <span className="field-problem" id="entry-date-problem">
                  {dateProblem}
                </span>
              )}
            </label>
            <label className="field field-memo">
              <span>Memo</span>
              <input
                id="entry-memo"
                data-field
                type="text"
                value={draft.memo}
                autoComplete="off"
                autoCapitalize="sentences"
                autoCorrect={settings.entryForm.memoAutocorrect ? "on" : "off"}
                spellCheck={settings.entryForm.memoAutocorrect}
                enterKeyHint="next"
                onChange={(e) => setDraft((d) => ({ ...d, memo: e.target.value }))}
              />
            </label>
            <div className="field field-tags" role="group" aria-labelledby="entry-tags-label">
              <span id="entry-tags-label">Tags</span>
              <div className="tag-list">
                {TAGS.map((t) => {
                  const on = draft.tags.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      className="tag"
                      data-tag={t}
                      aria-pressed={on}
                      onClick={() => setDraft((d) => ({ ...d, tags: on ? d.tags.filter((x) => x !== t) : [...d.tags, t] }))}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {findings.length > 0 && (
          <ul className="form-findings" aria-label="Findings">
            {findings.map((f, i) => (
              <li key={`${f.code}-${i}`} data-severity={f.severity} data-code={f.code}>
                <span className="finding-text">
                  <span className="finding-severity">{SEVERITY[f.severity]}:</span> {f.message}
                </span>
                {f.fixes?.map((fix) => (
                  <button key={fix.label} type="button" className="finding-fix" onClick={() => applyFix(fix)}>
                    {fix.label}
                  </button>
                ))}
              </li>
            ))}
          </ul>
        )}

        <div className="form-lines">
          {draft.lines.map((line, index) => {
            const problem = showProblems ? problems.get(line.key) : undefined;
            const hint = decimalCommaHint(line.amount) ?? negativeHint(line.amount, line.side, rs);
            const describedBy = problem?.account || problem?.amount || hint ? `line-problem-${line.key}` : undefined;
            const blank = !line.amount.trim();
            const placeholder = blank && inferred !== undefined && entry.lines.filter((l) => l.blank).length === 1 ? formatAmount(inferred) : "Amount";
            const n = index + 1;
            return (
              <fieldset key={line.key} className="form-line" data-line={index} data-key={line.key}>
                <legend className="visually-hidden">{`Line ${n}`}</legend>
                <button
                  type="button"
                  className="line-account"
                  // A field Enter moves to from the one before, as it does to the amount; Enter on it opens the picker.
                  data-field
                  // The visible text starts the name (WCAG 2.5.3).
                  aria-label={`${line.account || "Choose account"}, account for line ${n}`}
                  aria-invalid={!!problem?.account}
                  aria-describedby={problem?.account ? describedBy : undefined}
                  onClick={() => setPicking(line.key)}
                  onFocus={() => setFocusedLine(line.key)}
                >
                  {line.account || <span className="placeholder">Choose account</span>}
                </button>
                <input
                  className="line-amount"
                  data-field
                  type="text"
                  inputMode="decimal"
                  enterKeyHint={index === draft.lines.length - 1 ? "done" : "next"}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  aria-label={`Amount, line ${n}`}
                  aria-invalid={!!problem?.amount}
                  aria-describedby={describedBy}
                  value={line.amount}
                  placeholder={placeholder}
                  onChange={(e) => setLine(line.key, { amount: e.target.value })}
                  onFocus={() => setFocusedLine(line.key)}
                  onBlur={() => tidyAmount(line)}
                />
                <div className="side-switch" role="group" aria-label={`Side, line ${n}`}>
                  {(["dr", "cr"] as const).map((side) => (
                    <button key={side} type="button" data-side={side} aria-pressed={line.side === side} onClick={() => setLine(line.key, { side })}>
                      {side === "dr" ? "Dr" : "Cr"}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="line-menu"
                  aria-label={`Options, line ${n}`}
                  aria-expanded={menu === line.key}
                  onClick={() => setMenu((m) => (m === line.key ? undefined : line.key))}
                >
                  ⋯
                </button>
                {menu === line.key && (
                  <div className="line-options">
                    <button type="button" className="remove-line" onClick={() => removeLine(line.key)}>
                      Remove line
                    </button>
                  </div>
                )}
                {(problem?.account || problem?.amount || hint) && (
                  <p className="line-problem" id={describedBy}>
                    {[problem?.account, problem?.amount, hint].filter(Boolean).join(" ")}
                  </p>
                )}
              </fieldset>
            );
          })}
          <button type="button" id="add-line" onClick={addLine}>
            Add line
          </button>
        </div>

        <div className="form-totals" aria-live="polite">
          <span id="total-debits">{`Debits ${money(debits)}`}</span>
          <span id="total-credits">{`Credits ${money(credits)}`}</span>
          {debits !== credits && (
            <>
              <span id="total-difference" className="difference">{`Difference ${money(Math.abs(debits - credits))}`}</span>
              <button type="button" id="balance" onClick={balance}>
                Balance
              </button>
            </>
          )}
        </div>

        <div className="form-actions">
          {existing &&
            (confirming ? (
              <span className="confirm-delete" role="group" aria-label="Delete this entry?">
                <span>Delete this entry?</span>
                <button type="button" id="entry-delete-confirm" className="danger" onClick={remove}>
                  Delete
                </button>
                <button type="button" onClick={() => setConfirming(false)}>
                  Keep
                </button>
              </span>
            ) : (
              <button type="button" id="entry-delete" className="danger" onClick={remove}>
                Delete entry
              </button>
            ))}
          <span className="spacer" />
          <button type="button" id="entry-cancel" onClick={close}>
            Cancel
          </button>
          <button type="submit" id="entry-save" className="primary">
            Save
          </button>
        </div>
      </form>

      {/* On the page from the moment the form opens, so a screen reader hears the note when it comes. */}
      {onToastDone && (
        <Toast
          toast={
            note?.undo
              ? {
                  ...note,
                  // The form is open on a new entry, so it reads the text again after the undo; nothing it holds came from the old text.
                  undo: () => {
                    note.undo!();
                    setOpened(analyse(view.state.doc.toString(), settings));
                  },
                }
              : note
          }
          seconds={settings.entryForm.toastSeconds}
          onDone={onToastDone}
          fallbackFocus={() => dialog.current?.querySelector("#entry-memo")}
        />
      )}
      {pickingLine && (
        <AccountPicker
          chart={chart}
          recent={recent}
          settings={rs}
          initial={pickingLine.account}
          onPick={(name, account) => {
            if (account) setAdded((a) => [...a.filter((x) => x.name.toLowerCase() !== account.name.toLowerCase()), account]);
            setLine(pickingLine.key, { account: name });
            const key = pickingLine.key;
            setPicking(undefined);
            requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(`[data-key="${key}"] .line-amount`)?.focus());
          }}
          onClose={() => {
            const key = pickingLine.key;
            setPicking(undefined);
            requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(`[data-key="${key}"] .line-account`)?.focus());
          }}
        />
      )}
    </dialog>
  );
}
