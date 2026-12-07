/**
 * The `loan-mismatch` check: compares each payment period of a loan's
 * schedule with what the book records for it.
 *
 * A payment's period runs from the day after the previous payment (or
 * after the loan was taken out) to the payment's own date. In it:
 *
 * - principal recorded is the debits to the loan's account;
 * - interest recorded is the debits to the loan's interest account (the
 *   account its `interest` part names, or else Interest Expense), whether
 *   the interest is accrued at a month end before the payment or recorded
 *   with the payment itself.
 *
 * Closing entries are left out. Only periods that end within the book (on
 * or before its latest entry, and starting within its period) are checked.
 * Principal is compared only for a loan that has its account to itself, and
 * interest only for a loan that has its interest account to itself, since
 * one account can't tell two loans apart.
 */
import { OPENING_ENTRY_ID } from "@entrypad/core";
import type { Account, Book, Diagnostic, Entry, Line, Rule, RuleFinding } from "@entrypad/core";
import { loansOf } from "./loan.js";
import type { Loan } from "./loan.js";
import { loanSchedule, paymentDate } from "./schedule.js";
import type { LoanRow } from "./schedule.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;

/** Cents as a dollar figure with two decimals: $1,234.50. */
export function dollars(cents: number): string {
  const a = Math.abs(cents);
  const whole = Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0 ? "-" : ""}$${whole}.${String(a % 100).padStart(2, "0")}`;
}

function written(line: Line, amount: number): Line {
  const { blank: _blank, inferred: _inferred, ...rest } = line;
  return { ...rest, amount };
}

/** The debits to one account in a period, with the lines that make them. */
interface Recorded {
  amount: number;
  lines: { entry: Entry; index: number }[];
}

function debitsTo(entries: readonly Entry[], account: string, after: string, upTo: string): Recorded {
  const out: Recorded = { amount: 0, lines: [] };
  for (const entry of entries) {
    if (entry.date! <= after || entry.date! > upTo) continue;
    entry.lines.forEach((line, index) => {
      if (line.account !== account || line.side !== "dr") return;
      out.amount += line.amount;
      out.lines.push({ entry, index });
    });
  }
  return out;
}

/**
 * The fix that changes the one line recording an amount, when one entry
 * holds it: that line takes the scheduled amount, and the entry's only
 * credit line moves by the same difference so the entry still balances.
 */
function changeFix(recorded: Recorded, due: number, what: string): Diagnostic["fixes"] {
  if (recorded.lines.length !== 1 || due <= 0) return [];
  const { entry, index } = recorded.lines[0]!;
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

/** The fix that adds an entry paying the scheduled amount in cash on the payment date. */
function addFix(book: Book, loan: Loan, row: LoanRow, debit: Account | undefined, amount: number, what: "interest" | "principal"): Diagnostic["fixes"] {
  const cash = book.chart.find((a) => a.id === "cash");
  if (!cash || !debit || amount <= 0) return [];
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
  check(book) {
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

      for (const row of loanSchedule(loan).rows) {
        const after = row.number === 1 ? loan.from : paymentDate(loan.from, row.number - 1, loan.payments);
        if (row.date > last) break;
        if (after < first) continue;
        const when = `the payment on ${longDate(row.date)}`;
        const target = (r: Recorded, accountId: string): Diagnostic["target"] => {
          const one = r.lines.length === 1 ? r.lines[0]! : undefined;
          const line = one ? one.entry.lines[one.index]! : undefined;
          const source = line?.source?.amount ?? line?.source?.line ?? (r.lines.length ? undefined : loan.source);
          return { ...(one && { entry: one.entry.id, line: one.index }), account: accountId, ...(source && { source }) };
        };

        if (ownAccount) {
          const r = debitsTo(dated, account.id, after, row.date);
          if (r.amount !== row.principal) {
            const recorded = r.amount ? `the book debits ${account.name} with ${dollars(r.amount)} for that period` : "the book records none of it";
            const fixes = r.amount ? changeFix(r, row.principal, "principal") : addFix(book, loan, row, account, row.principal, "principal");
            out.push({
              message: `The ${loan.name} schedule repays ${dollars(row.principal)} of principal with ${when}, and ${recorded}`,
              target: target(r, account.id),
              ...(fixes?.length && { fixes }),
            });
          }
        }
        if (checkInterest) {
          const r = debitsTo(dated, interestAccount.id, after, row.date);
          if (r.amount !== row.interest) {
            const recorded = r.amount ? `the book debits ${interestAccount.name} with ${dollars(r.amount)} for that period` : "the book records none of it";
            const fixes = r.amount ? changeFix(r, row.interest, "interest") : addFix(book, loan, row, interestAccount, row.interest, "interest");
            out.push({
              message: `The ${loan.name} schedule has ${dollars(row.interest)} of interest for ${when}, and ${recorded}`,
              target: target(r, interestAccount.id),
              ...(fixes?.length && { fixes }),
            });
          }
        }
      }
    }
    return out;
  },
};
