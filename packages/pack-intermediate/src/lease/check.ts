/**
 * The lease checks.
 *
 * `lease-classification` says when a lease's stated `type`
 * disagrees with the classification tests, and when a lease gives no facts
 * to test and no type.
 *
 * `lease-mismatch` compares a lease's schedule with what the
 * book records for it, as `loan-mismatch` does for loans. Every entry falls
 * in exactly one window:
 *
 * - commencement's window runs from the commencement date to the grace days
 *   after it (`lease.graceDays`), or to the day before the first period
 *   ends if that is sooner;
 * - each period's window ends on the period's end date (when its payment
 *   falls due) plus the grace days, or on the day before the next period
 *   ends if that is sooner, and starts the day after the previous window.
 *
 * In each window, by net movements:
 *
 * - at commencement, the right-of-use asset's net debits are the asset at
 *   commencement and the liability's net credits are the liability;
 * - in a period, the liability's net debits are the payment less interest
 *   (or accretion); a finance lease's interest account has the interest,
 *   counting only entries that also post to the lease's liability (interest
 *   accreted to it or paid with it), so a loan's interest in the same
 *   Interest Expense is left alone; an operating lease's cost account has
 *   the single lease cost; and the asset's net credits are the amortization.
 *
 * A window is compared once it has closed by the book's latest entry. When
 * the book's entries reach its period's last day, the period running past
 * that day is compared too, as accrued by it: its interest, amortization
 * and cost pro rata by days (all of them when the period ends the next day),
 * and its payment only if due by then. A window that began before the book's
 * period is compared for what falls due from the period's first day, so
 * next year's book checks the payment that settles this year's accrual.
 * Closing entries are left out. An account is compared only when no other
 * lease in the book uses it, since one account can't tell two leases apart.
 * A short-term lease has only its cost compared.
 */
import { OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Diagnostic, Entry, Line, Rule, RuleFinding } from "@entrypad/core";
import { classifyLease, describeTest, TEST_PARAGRAPH } from "./classify.js";
import type { LeaseClassification } from "./classify.js";
import { leasesOf } from "./read.js";
import type { Lease, LeaseType } from "./read.js";
import { accrued, commencementFigures, fitsLease, leaseSchedule } from "./schedule.js";
import type { LeaseRow, LeaseSchedule } from "./schedule.js";
import { leaseSettings } from "./settings.js";
import type { LeaseSettings } from "./settings.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const longDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;

/** Cents as a dollar figure with two decimals: $1,234.50. */
export function dollars(cents: number): string {
  const a = Math.abs(cents);
  const whole = Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0 ? "-" : ""}$${whole}.${String(a % 100).padStart(2, "0")}`;
}

/** An ISO date moved by a number of days, on UTC dates so no time zone moves it. */
export function addDays(iso: string, days: number): string {
  const t = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** The accounts a lease posts to: those its line names, or the pack's defaults for its classification. */
export interface LeaseAccountIds {
  liability: string;
  asset: string;
  interest: string;
  /** Amortization expense for a finance lease; the single lease cost for an operating or short-term one. */
  expense: string;
}

export function leaseAccountIds(lease: Lease, type: LeaseType, shortTerm = false): LeaseAccountIds {
  const finance = type === "finance" && !shortTerm;
  return {
    liability: lease.account ?? (finance ? "finance-lease-liability" : "operating-lease-liability"),
    asset: lease.asset ?? (finance ? "finance-lease-right-of-use-asset" : "operating-lease-right-of-use-asset"),
    interest: lease.interest ?? "interest-expense",
    expense: lease.expense ?? (finance ? "amortization-expense" : "operating-lease-cost"),
  };
}

/**
 * The dates a lease's entries gather around: commencement, then the end of
 * each period, when its payment falls due. A short-term lease has no
 * commencement entry, and its cost is recorded as each payment is made, so
 * its dates are the payment dates: each period's start, in advance.
 */
export function leaseEventDates(s: Pick<LeaseSchedule, "lease" | "rows" | "shortTerm">): string[] {
  if (s.shortTerm) return s.rows.map((r) => (s.lease.timing === "advance" ? r.start : r.date));
  return [s.lease.from, ...s.rows.map((r) => r.date)];
}

/**
 * The last day of each date's window. Each ends on its date plus the grace
 * days, or on the day before the next date if that is sooner.
 */
export function leaseWindows(dates: readonly string[], graceDays: number): string[] {
  return dates.map((date, i) => {
    const late = addDays(date, graceDays);
    const next = dates[i + 1];
    if (next === undefined) return late;
    const before = addDays(next, -1);
    return late < before ? late : before;
  });
}

/** A paragraph letter as the hint cites it. */
const cite = (k: keyof typeof TEST_PARAGRAPH) => `ASC 842-10-25-2(${TEST_PARAGRAPH[k]})`;

/** The tests a lease meets, as clauses that complete "This lease is stated as operating, but ...". */
function metClauses(c: LeaseClassification): { text: string; cite: string }[] {
  const out: { text: string; cite: string }[] = [];
  const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);
  if (c.transfersOwnership) out.push({ text: "ownership transfers to the lessee", cite: cite("transfersOwnership") });
  if (c.purchaseOption) out.push({ text: "the lessee is reasonably certain to exercise a purchase option", cite: cite("purchaseOption") });
  if (c.term?.met) out.push({ text: lower(describeTest("term", c.term)), cite: cite("term") });
  if (c.presentValue?.met) out.push({ text: lower(describeTest("presentValue", c.presentValue)), cite: cite("presentValue") });
  if (c.specialized) out.push({ text: "the asset is specialized, with no alternative use to the lessor", cite: cite("specialized") });
  return out;
}

/** The classification hint's message for a lease, or undefined when the classification raises nothing. */
export function classificationMessage(c: LeaseClassification): string | undefined {
  if (!c.stated && !c.tested) {
    return "There are no facts to test this lease's classification, so it is treated as an operating lease. Add fair-value and life (or transfers-ownership, purchase-option or specialized), or state type finance or type operating.";
  }
  if (!c.stated || c.stated === c.classifiedAs || !c.tested) return undefined;
  if (c.stated === "operating") {
    const met = metClauses(c);
    if (met.length === 1) return `This lease is stated as operating, but ${met[0]!.text}, which points to a finance lease (${met[0]!.cite}).`;
    const list = met.map((m) => `${m.text} (${m.cite})`);
    return `This lease is stated as operating, but ${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}, each of which points to a finance lease.`;
  }
  const unmet = [c.term && describeTest("term", c.term), c.presentValue && describeTest("presentValue", c.presentValue)].filter((s): s is string => !!s);
  const detail = unmet.length ? `: ${unmet.map((s) => s[0]!.toLowerCase() + s.slice(1)).join(", and ")}` : "";
  return `This lease is stated as finance, but it meets none of the classification tests${detail} (ASC 842-10-25-2).`;
}

export const leaseClassificationRule: Rule<Book> = {
  code: "lease-classification",
  severity: "hint",
  check(book, { settings }) {
    const ls = leaseSettings(settings);
    const out: RuleFinding[] = [];
    // A lease too large to show is reported by the reader and checked no further.
    for (const lease of leasesOf(book).filter(fitsLease)) {
      const c = classifyLease(lease, commencementFigures(lease).presentValue, ls);
      const message = classificationMessage(c);
      if (message) out.push({ message: `${lease.name}: ${message}`, target: { ...(lease.source && { source: lease.source }) } });
    }
    return out;
  },
};

function written(line: Line, amount: number): Line {
  const { blank: _blank, inferred: _inferred, ...rest } = line;
  return { ...rest, amount };
}

/** What a window records in one account: net debits, and the lines that make them. */
interface Recorded {
  net: number;
  lines: { entry: Entry; index: number }[];
}

/**
 * The net debits a window records in one account. With `alongside`, only
 * entries that also post to that account count: a lease's interest is the
 * interest recorded with its liability (accreted to it, or paid with it), so
 * other interest in a shared Interest Expense, such as a loan's, is left out.
 */
function recorded(entries: readonly Entry[], account: string, after: string, upTo: string, alongside?: string): Recorded {
  const out: Recorded = { net: 0, lines: [] };
  for (const entry of entries) {
    if (entry.date! <= after || entry.date! > upTo) continue;
    if (alongside !== undefined && !entry.lines.some((l) => l.account === alongside)) continue;
    entry.lines.forEach((line, index) => {
      if (line.account !== account) return;
      out.net += line.side === "dr" ? line.amount : -line.amount;
      out.lines.push({ entry, index });
    });
  }
  return out;
}

/**
 * The fix that changes the one line recording an amount: it takes the
 * scheduled amount, and a line on the other side moves by the same
 * difference so the entry still balances. Offered only when that side has a
 * single line, so there is no guessing which should move.
 */
function changeFix(r: Recorded, due: number, side: "dr" | "cr", what: string): Diagnostic["fixes"] {
  if (r.lines.length !== 1 || due <= 0) return [];
  const { entry, index } = r.lines[0]!;
  const line = entry.lines[index]!;
  if (line.side !== side) return [];
  const others = entry.lines.map((l, i) => [l, i] as const).filter(([l]) => l.side !== side);
  // With more than one line on the other side there is no telling which should move.
  if (others.length !== 1) return [];
  const partner = others[0]!;
  const diff = due - line.amount;
  if (partner[0].amount + diff <= 0) return [];
  return [
    {
      label: `Change the ${what} to ${dollars(due)}`,
      apply: (b: Book) => ({
        ...b,
        entries: b.entries.map((e) =>
          e.id === entry.id ? { ...e, lines: e.lines.map((l, i) => (i === index ? written(l, due) : i === partner[1] ? written(l, l.amount + diff) : l)) } : e,
        ),
      }),
    },
  ];
}

/** A line for an amount that may come out on either side: positive amounts go on `side`, negative ones on the other. */
const lineFor = (account: string, side: "dr" | "cr", amount: number): Line[] =>
  amount === 0 ? [] : [{ account, side: amount > 0 ? side : side === "dr" ? "cr" : "dr", amount: Math.abs(amount) }];

/** What a period asks of the book in a window: interest (or accretion), the payment, amortization and the period's expense or cost. */
interface Due {
  interest: number;
  payment: number;
  amortization: number;
  expense: number;
}

const fullDue = (row: LeaseRow): Due => ({ interest: row.interest, payment: row.payment, amortization: row.amortization, expense: row.expense });

/**
 * What a period asks of the book by the end of a date: the part of its
 * interest, amortization and cost accrued by then (pro rata by days, all of
 * it on the period's last day), and its payment if it falls due by then. An
 * operating lease's amortization is its cost less its accretion, so the
 * accrued amounts still balance.
 */
function dueThrough(s: LeaseSchedule, row: LeaseRow, date: string): Due {
  const interest = accrued(row, row.interest, date);
  const expense = accrued(row, row.expense, date);
  const finance = s.type === "finance" && !s.shortTerm;
  return { interest, payment: row.date <= date ? row.payment : 0, amortization: finance ? accrued(row, row.amortization, date) : expense - interest, expense };
}

const minus = (a: Due, b: Due): Due => ({ interest: a.interest - b.interest, payment: a.payment - b.payment, amortization: a.amortization - b.amortization, expense: a.expense - b.expense });

/**
 * The entries a window should hold, for the fix that adds them when the
 * book records none. At commencement, initial direct costs are paid in an
 * entry of their own, an investing activity. A finance lease's interest accrues on its liability
 * and its amortization is recorded on `accrual` (the period's last day, or
 * the book's); the payment settles the interest (operating cash) and the
 * principal (financing cash) on its due date. An operating lease's cost,
 * accretion, payment and plug go in one entry.
 */
function scheduledEntries(
  s: LeaseSchedule,
  ids: LeaseAccountIds,
  row: LeaseRow | undefined,
  due: Due | undefined,
  accrual: string,
  commencementPayment: LeaseSettings["commencementPayment"],
): Omit<Entry, "id">[] {
  const { lease } = s;
  if (!row || !due) {
    const costs = lease.initialDirectCosts ?? 0;
    const cash = s.rightOfUse - s.liability - costs;
    return [
      {
        date: lease.from,
        memo: `Commence the ${lease.name} lease`,
        // A payment at commencement on an operating lease is an operating cash flow, as its other payments are.
        // On a finance lease it goes where lease.commencementPayment says: investing by default, or financing.
        ...(cash > 0 && { tags: [s.type === "operating" ? ("operating" as const) : commencementPayment] }),
        lines: [...lineFor(ids.asset, "dr", s.rightOfUse - costs), ...lineFor(ids.liability, "cr", s.liability), ...lineFor("cash", "cr", cash)],
      },
      // Initial direct costs are part of the right-of-use asset's cost, so paying them is an investing activity
      // whatever the lease's type (ASC 842-20-30-5, ASC 230-10-45-13(c)): an entry of their own, tagged so.
      ...(costs > 0
        ? [
            {
              date: lease.from,
              memo: `Pay initial direct costs for the ${lease.name} lease`,
              tags: ["investing" as const],
              lines: [...lineFor(ids.asset, "dr", costs), ...lineFor("cash", "cr", costs)],
            },
          ]
        : []),
    ];
  }
  const out: Omit<Entry, "id">[] = [];
  if (s.type === "finance") {
    if (due.interest)
      out.push({ date: accrual, memo: `Interest on the ${lease.name} lease`, tags: ["adjusting"], lines: [...lineFor(ids.interest, "dr", due.interest), ...lineFor(ids.liability, "cr", due.interest)] });
    if (due.amortization)
      out.push({
        date: accrual,
        memo: `Amortize the ${lease.name} right-of-use asset`,
        tags: ["adjusting"],
        lines: [...lineFor(ids.expense, "dr", due.amortization), ...lineFor(ids.asset, "cr", due.amortization)],
      });
    if (due.payment) {
      const interest = Math.min(due.payment, row.interest);
      if (interest) out.push({ date: row.date, memo: `Pay interest on the ${lease.name} lease`, tags: ["operating"], lines: [...lineFor(ids.liability, "dr", interest), ...lineFor("cash", "cr", interest)] });
      if (due.payment - interest)
        out.push({
          date: row.date,
          memo: `Pay the ${lease.name} lease liability`,
          tags: ["financing"],
          lines: [...lineFor(ids.liability, "dr", due.payment - interest), ...lineFor("cash", "cr", due.payment - interest)],
        });
    }
  } else {
    const lines = [
      ...lineFor(ids.expense, "dr", due.expense),
      ...lineFor(ids.liability, "dr", due.payment - due.interest),
      ...lineFor("cash", "cr", due.payment),
      ...lineFor(ids.asset, "cr", due.amortization),
    ];
    // An operating lease's payments are operating cash flows; the tag keeps the liability line from making them financing.
    out.push({ date: due.payment ? row.date : accrual, memo: `Record the ${lease.name} lease cost`, tags: [due.payment ? ("operating" as const) : ("adjusting" as const)], lines });
  }
  return out.filter((e) => e.lines.length >= 2);
}

function addFix(book: Book, s: LeaseSchedule, ids: LeaseAccountIds, entries: Omit<Entry, "id">[], t: number, when: string): Diagnostic["fixes"] {
  if (s.shortTerm) return [];
  const known = new Set(book.chart.map((a) => a.id));
  if (!entries.length || entries.some((e) => e.lines.some((l) => !known.has(l.account)))) return [];
  return [
    {
      label: `Add the ${s.lease.name} lease's ${entries.length === 1 ? "entry" : "entries"} for ${when}`,
      apply: (b: Book) => {
        const taken = new Set(b.entries.map((e) => e.id));
        const added = entries.map((e, k) => {
          let id = `${s.lease.id}-${t}-${k + 1}`;
          for (let n = 2; taken.has(id); n++) id = `${s.lease.id}-${t}-${k + 1}-${n}`;
          taken.add(id);
          return { id, ...e } as Entry;
        });
        return { ...b, entries: [...b.entries, ...added] };
      },
    },
  ];
}

type Part = "liability" | "asset" | "interest" | "expense";

export const leaseMismatch: Rule<Book> = {
  code: "lease-mismatch",
  severity: "hint",
  check(book, { settings }) {
    // A lease too large to show draws nothing (the reader reports it), so there is nothing to compare.
    const leases = leasesOf(book).filter(fitsLease);
    const period = book.period;
    const dated = book.entries.filter(
      (e) =>
        e.id !== OPENING_ENTRY_ID && e.date !== undefined && !e.tags?.includes("closing") && (!period || (e.date >= period.start && e.date <= period.end)),
    );
    if (!leases.length || !dated.length) return [];
    const ls = leaseSettings(settings);
    const grace = ls.graceDays;
    const dates = dated.map((e) => e.date!).sort();
    const first = period?.start ?? dates[0]!;
    const last = dates[dates.length - 1]!;
    // A book whose entries reach its period's last day is closed out, so a period running past that day is compared as accrued by it.
    const yearEnd = period && last === period.end ? period.end : undefined;
    const schedules = leases.map((l) => leaseSchedule(l, ls));
    const idsOf = schedules.map((s) => leaseAccountIds(s.lease, s.type, s.shortTerm));
    const inChart = new Map(book.chart.map((a) => [a.id, a] as const));
    const out: RuleFinding[] = [];

    schedules.forEach((s, i) => {
      const { lease } = s;
      const ids = idsOf[i]!;
      const own = (part: Part) => inChart.has(ids[part]) && idsOf.filter((x) => x[part] === ids[part]).length === 1;
      const compared: Part[] = s.shortTerm
        ? (["expense"] as Part[]).filter(own)
        : ([s.type === "finance" ? "interest" : "expense", "liability", "asset"] as Part[]).filter(own);
      if (!compared.length) return;
      const events = leaseEventDates(s);
      const ends = leaseWindows(events, grace);
      // Short-term leases have no commencement event, so their events are the rows from the first.
      const offset = s.shortTerm ? 1 : 0;

      for (let e = 0; e < events.length; e++) {
        const t = e + offset;
        const row = t === 0 ? undefined : s.rows[t - 1]!;
        // The first window starts on the earlier of commencement and its own date.
        const after = e === 0 ? addDays(events[0]! < lease.from ? events[0]! : lease.from, -1) : ends[e - 1]!;
        const upTo = ends[e]!;
        // A window still open at the book's latest entry is compared only as accrued by a closed-out book's last day.
        let through: string | undefined;
        if (upTo > last) {
          if (!yearEnd || after >= yearEnd) break;
          // Commencement, and a short-term lease's payment, are wholly due on their date or not at all.
          if (!row || s.shortTerm) {
            if (events[e]! > yearEnd) break;
          } else through = yearEnd;
        }
        // A window that began before the book is compared for what falls due from the book's first day.
        let since: string | undefined;
        if (addDays(after, 1) < first) {
          if (!period || !row || s.shortTerm || upTo < period.start) continue;
          since = period.start;
        }
        const partial = row !== undefined && through !== undefined && row.date > through;
        const when = !row
          ? `commencement on ${longDate(lease.from)}`
          : s.shortTerm && lease.timing === "advance"
            ? `the period starting ${longDate(row.start)}`
            : `the period ending ${longDate(row.date)}${partial ? `, as accrued by ${longDate(through!)}` : ""}`;

        let due: Due | undefined;
        if (row) {
          due = through ? dueThrough(s, row, through) : fullDue(row);
          if (since) due = minus(due, dueThrough(s, row, addDays(since, -1)));
        }
        // What each compared account should show, as net debits.
        const want: Record<Part, number> = due
          ? { liability: due.payment - due.interest, asset: -due.amortization, interest: due.interest, expense: due.expense }
          : { liability: -s.liability, asset: s.rightOfUse, interest: 0, expense: 0 };
        // At commencement the asset comes first, as it does in the entry.
        const parts = row ? compared : (["asset", "liability"] as Part[]).filter((p) => compared.includes(p));
        const found = new Map(parts.map((p) => [p, recorded(dated, ids[p], after, upTo, p === "interest" ? ids.liability : undefined)] as const));
        const none = parts.every((p) => !found.get(p)!.lines.length);
        const costWord = s.type === "finance" && !s.shortTerm ? "amortization expense" : "lease cost";
        if (none) {
          const owed = parts.filter((p) => want[p] !== 0);
          if (!owed.length) continue;
          const phrase: Record<Part, (n: number) => string> = row
            ? {
                interest: (n) => `${dollars(n)} of interest`,
                expense: (n) => `${dollars(n)} of ${costWord}`,
                liability: (n) => (n > 0 ? `${dollars(n)} off the lease liability` : `${dollars(-n)} added to the lease liability`),
                asset: (n) => (n < 0 ? `${dollars(-n)} of amortization` : `${dollars(n)} added to the right-of-use asset`),
              }
            : {
                interest: () => "",
                expense: () => "",
                asset: (n) => `a right-of-use asset of ${dollars(n)}`,
                liability: (n) => `a lease liability of ${dollars(-n)}`,
              };
          const list = owed.map((p) => phrase[p](want[p]));
          const joined = list.length === 1 ? list[0]! : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
          const accrual = partial ? through! : row ? [addDays(row.date, -1), addDays(after, 1)].sort()[1]! : lease.from;
          const fixes = addFix(book, s, ids, scheduledEntries(s, ids, row, due, accrual, ls.commencementPayment), t, row ? when : "its commencement");
          out.push({
            message: `The ${lease.name} lease schedule has ${joined} for ${when}, and the book records none of it`,
            target: { ...(lease.source && { source: lease.source }) },
            ...(fixes?.length && { fixes }),
          });
          continue;
        }

        for (const p of parts) {
          const r = found.get(p)!;
          if (r.net === want[p]) continue;
          const account = inChart.get(ids[p])!;
          // Shown in the direction the schedule expects: credits for the liability at commencement, for accretion, and for amortization.
          const credit = want[p] < 0 || (want[p] === 0 && ((p === "liability" && !row) || (p === "asset" && !!row)));
          const shownDue = credit ? -want[p] : want[p];
          const shownNet = credit ? -r.net : r.net;
          const what: Record<Part, string> = row
            ? {
                interest: `has ${dollars(shownDue)} of interest for`,
                expense: `has ${dollars(shownDue)} of ${costWord} for`,
                liability: credit ? `adds ${dollars(shownDue)} to the lease liability in` : `takes ${dollars(shownDue)} off the lease liability in`,
                asset: credit ? `amortizes ${dollars(shownDue)} of the right-of-use asset in` : `adds ${dollars(shownDue)} to the right-of-use asset in`,
              }
            : {
                interest: "",
                expense: "",
                liability: `records a lease liability of ${dollars(shownDue)} at`,
                asset: `records a right-of-use asset of ${dollars(shownDue)} at`,
              };
          const one = r.lines.length === 1 ? r.lines[0]! : undefined;
          const line = one ? one.entry.lines[one.index]! : undefined;
          const source = line?.source?.amount ?? line?.source?.line;
          const fixWhat: Record<Part, string> = { interest: "interest", expense: "lease cost", liability: "lease liability", asset: "right-of-use asset" };
          const fixes = changeFix(r, shownDue, credit ? "cr" : "dr", fixWhat[p]);
          out.push({
            message: `The ${lease.name} lease schedule ${what[p]} ${when}, and the book records ${dollars(shownNet)} in ${account.name} for it`,
            target: { ...(one && { entry: one.entry.id, line: one.index }), account: account.id, ...(source && { source }) },
            ...(fixes?.length && { fixes }),
          });
        }
      }
    });
    return out;
  },
};
