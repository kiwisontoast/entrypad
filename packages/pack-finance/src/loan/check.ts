/**
 * The `loan-mismatch` check: compares each payment of a loan's schedule
 * with what the book records for it.
 *
 * Each entry belongs to exactly one payment's window. Payment k's window
 * ends on its due date plus the grace days (`loan.graceDays`), or on the day
 * before the next payment's due date if that comes first, and starts the
 * day after the previous payment's window ends (the first starts the day
 * after the loan is taken out). Put another way, an entry counts towards the
 * latest payment due on or before it when it is no more than the grace days
 * late, and otherwise towards the next payment due. In a payment's window:
 *
 * - principal recorded is the net debits (debits less credits) to the
 *   loan's account;
 * - interest recorded is the net debits to the loan's interest account (the
 *   account its `interest` part names, or else Interest Expense), so interest
 *   accrued at a month end, reversed and then recorded with the payment
 *   counts once.
 *
 * A payment is compared only once its window has closed by the book's latest
 * entry, and only when its window starts within the book's period. Closing
 * entries are left out. Principal is compared only for a loan that has its
 * account to itself, and interest only for a loan that has its interest
 * account to itself, since one account can't tell two loans apart.
 */
import { getSetting, OPENING_ENTRY_ID } from "@entrypad/core";
import type { Account, Book, Diagnostic, Entry, Line, Rule, RuleFinding } from "@entrypad/core";
import { loansOf } from "./loan.js";
import type { Loan } from "./loan.js";
import { loanSchedule } from "./schedule.js";
import type { LoanRow } from "./schedule.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;

/** The default for `loan.graceDays`. */
export const GRACE_DAYS = 7;

/** Cents as a dollar figure with two decimals: $1,234.50. */
export function dollars(cents: number): string {
  const a = Math.abs(cents);
  const whole = Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0 ? "-" : ""}$${whole}.${String(a % 100).padStart(2, "0")}`;
}

/** An ISO date moved by a number of days. Whole-day arithmetic on UTC dates, so no time zone moves it. */
export function addDays(iso: string, days: number): string {
  const t = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * The last day of each payment's window: its due date plus the grace days,
 * or the day before the next due date if that is sooner.
 */
export function paymentWindows(rows: readonly LoanRow[], graceDays: number): string[] {
  return rows.map((r, i) => {
    const late = addDays(r.date, graceDays);
    const next = rows[i + 1];
    if (!next) return late;
    const before = addDays(next.date, -1);
    return late < before ? late : before;
  });
}

function written(line: Line, amount: number): Line {
  const { blank: _blank, inferred: _inferred, ...rest } = line;
  return { ...rest, amount };
}

/** The net debits to one account in a window, with the lines that make them. */
interface Recorded {
  amount: number;
  debits: { entry: Entry; index: number }[];
  credits: number;
}

function netDebits(entries: readonly Entry[], account: string, after: string, upTo: string): Recorded {
  const out: Recorded = { amount: 0, debits: [], credits: 0 };
  for (const entry of entries) {
    if (entry.date! <= after || entry.date! > upTo) continue;
    entry.lines.forEach((line, index) => {
      if (line.account !== account) return;
      if (line.side === "dr") {
        out.amount += line.amount;
        out.debits.push({ entry, index });
      } else {
        out.amount -= line.amount;
        out.credits++;
      }
    });
  }
  return out;
}

/**
 * The fix that changes the one line recording an amount, when a single
 * debit makes it: that line takes the scheduled amount, and the entry's
 * only credit line moves by the same difference so the entry still balances.
 */
function changeFix(recorded: Recorded, due: number, what: string): Diagnostic["fixes"] {
  if (recorded.debits.length !== 1 || recorded.credits || due <= 0) return [];
  const { entry, index } = recorded.debits[0]!;
  const credits = entry.lines.map((l, i) => [l, i] as const).filter(([l]) => l.side === "cr");
  if (credits.length !== 1) return [];
  const [credit, creditIndex] = credits[0]!;
  const diff = due - entry.lines[index]!.amount;
  if (credit.amount + diff <= 0) return [];
  return [
    {
      label: `Change the ${what} to ${dollars(due)}`,
      apply: (b: Book) => ({
        ...b,
        entries: b.entries.map((e) =>
          e.id === entry.id
            ? { ...e, lines: e.lines.map((l, i) => (i === index ? written(l, due) : i === creditIndex ? written(l, l.amount + diff) : l)) }
            : e,
        ),
      }),
    },
  ];
}

/** The fix that adds an entry paying the scheduled amount in cash on the due date. Only offered when nothing is recorded. */
function addFix(book: Book, loan: Loan, row: LoanRow, debit: Account, amount: number, what: "interest" | "principal"): Diagnostic["fixes"] {
  const cash = book.chart.find((a) => a.id === "cash");
  if (!cash || amount <= 0) return [];
  return [
    {
      label: `Add an entry paying ${dollars(amount)} of ${what} on ${longDate(row.date)}`,
      apply: (b: Book) => {
        const ids = new Set(b.entries.map((e) => e.id));
        let id = `${loan.id}-${what}-${row.number}`;
        for (let n = 2; ids.has(id); n++) id = `${loan.id}-${what}-${row.number}-${n}`;
        const entry: Entry = {
          id,
          date: row.date,
          memo: what === "interest" ? `Pay interest on the ${loan.name}` : `Repay principal on the ${loan.name}`,
          ...(what === "principal" && { tags: ["financing" as const] }),
          lines: [
            { account: debit.id, side: "dr", amount },
            { account: cash.id, side: "cr", amount },
          ],
        };
        return { ...b, entries: [...b.entries, entry] };
      },
    },
  ];
}

export const loanMismatch: Rule<Book> = {
  code: "loan-mismatch",
  severity: "hint",
  check(book, { settings }) {
    const loans = loansOf(book);
    const period = book.period;
    const dated = book.entries.filter(
      (e) =>
        e.id !== OPENING_ENTRY_ID &&
        e.date !== undefined &&
        !e.tags?.includes("closing") &&
        (!period || (e.date >= period.start && e.date <= period.end)),
    );
    if (!loans.length || !dated.length) return [];
    const grace = (getSetting(settings, "loan.graceDays") as number | undefined) ?? GRACE_DAYS;
    const dates = dated.map((e) => e.date!).sort();
    const first = period?.start ?? dates[0]!;
    const last = dates[dates.length - 1]!;
    const interestOf = (l: Loan) => l.interest ?? "interest-expense";
    const out: RuleFinding[] = [];

    for (const loan of loans) {
      const account = book.chart.find((a) => a.id === loan.account);
      const ownAccount = account !== undefined && loans.filter((l) => l.account === loan.account).length === 1;
      const interestAccount = book.chart.find((a) => a.id === interestOf(loan));
      const checkInterest = interestAccount !== undefined && loans.filter((l) => interestOf(l) === interestOf(loan)).length === 1;
      if (!ownAccount && !checkInterest) continue;

      const { rows } = loanSchedule(loan);
      const ends = paymentWindows(rows, grace);
      for (const [i, row] of rows.entries()) {
        const after = i === 0 ? loan.from : ends[i - 1]!;
        const upTo = ends[i]!;
        // Compared once the window has closed, and only when it starts within the book.
        if (upTo > last) break;
        if (addDays(after, 1) < first) continue;
        const when = `the payment due ${longDate(row.date)}`;
        const target = (r: Recorded, accountId: string): Diagnostic["target"] => {
          const one = r.debits.length === 1 && !r.credits ? r.debits[0]! : undefined;
          const line = one ? one.entry.lines[one.index]! : undefined;
          const source = line?.source?.amount ?? line?.source?.line ?? (r.debits.length || r.credits ? undefined : loan.source);
          return { ...(one && { entry: one.entry.id, line: one.index }), account: accountId, ...(source && { source }) };
        };
        const compare = (acct: Account, due: number, what: "interest" | "principal") => {
          const r = netDebits(dated, acct.id, after, upTo);
          if (r.amount === due) return;
          const none = !r.debits.length && !r.credits;
          const recorded = none ? "the book records none of it" : `the book records ${dollars(r.amount)} in ${acct.name} for it`;
          const fixes = none ? addFix(book, loan, row, acct, due, what) : changeFix(r, due, what);
          const lead = what === "principal" ? `repays ${dollars(due)} of principal with` : `has ${dollars(due)} of interest for`;
          out.push({
            message: `The ${loan.name} schedule ${lead} ${when}, and ${recorded}`,
            target: target(r, acct.id),
            ...(fixes?.length && { fixes }),
          });
        };
        if (ownAccount) compare(account, row.principal, "principal");
        if (checkInterest) compare(interestAccount, row.interest, "interest");
      }
    }
    return out;
  },
};
