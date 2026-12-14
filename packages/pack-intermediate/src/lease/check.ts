/**
 * The lease checks.
 *
 * `lease-classification` (decision 35) says when a lease's stated `type`
 * disagrees with the classification tests, and when a lease gives no facts
 * to test and no type.
 *
 * `lease-mismatch` (decision 66) compares a lease's schedule with what the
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
 *   (or accretion); a finance lease's interest account has the interest; an
 *   operating lease's cost account has the single lease cost; and the
 *   asset's net credits are the amortization.
 *
 * A window is compared only once it has closed by the book's latest entry,
 * and only when it starts within the book's period; closing entries are
 * left out. An account is compared only when no other lease in the book uses
 * it, since one account can't tell two leases apart. A short-term lease has
 * only its cost compared.
 */
import { OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Diagnostic, Entry, Line, Rule, RuleFinding } from "@entrypad/core";
import { classifyLease, describeTest, TEST_PARAGRAPH } from "./classify.js";
import type { LeaseClassification } from "./classify.js";
import { leasesOf } from "./read.js";
import type { Lease, LeaseType } from "./read.js";
import { commencementFigures, leaseSchedule } from "./schedule.js";
import type { LeaseSchedule } from "./schedule.js";
import { leaseSettings } from "./settings.js";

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

/** The accounts a lease posts to: those its line names, or the pack's defaults for its classification (decision 33). */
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
    for (const lease of leasesOf(book)) {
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

function recorded(entries: readonly Entry[], account: string, after: string, upTo: string): Recorded {
  const out: Recorded = { net: 0, lines: [] };
  for (const entry of entries) {
    if (entry.date! <= after || entry.date! > upTo) continue;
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

/** The entries a window should hold, for the fix that adds them when the book records none. */
function scheduledEntries(s: LeaseSchedule, ids: LeaseAccountIds, t: number): Omit<Entry, "id">[] {
  const { lease } = s;
  if (t === 0) {
    const cash = s.rightOfUse - s.liability;
    return [
      {
        date: lease.from,
        memo: `Commence the ${lease.name} lease`,
        lines: [...lineFor(ids.asset, "dr", s.rightOfUse), ...lineFor(ids.liability, "cr", s.liability), ...lineFor("cash", "cr", cash)],
      },
    ];
  }
  const row = s.rows[t - 1]!;
  const out: Omit<Entry, "id">[] = [];
  if (s.type === "finance") {
    if (row.interest) out.push({ date: row.date, memo: `Pay interest on the ${lease.name} lease`, lines: [...lineFor(ids.interest, "dr", row.interest), ...lineFor("cash", "cr", row.interest)] });
    if (row.principal)
      out.push({
        date: row.date,
        memo: `Pay the ${lease.name} lease liability`,
        tags: ["financing"],
        lines: [...lineFor(ids.liability, "dr", row.principal), ...lineFor("cash", "cr", row.principal)],
      });
    if (row.amortization) out.push({ date: row.date, memo: `Amortize the ${lease.name} right-of-use asset`, lines: [...lineFor(ids.expense, "dr", row.amortization), ...lineFor(ids.asset, "cr", row.amortization)] });
  } else {
    const lines = [...lineFor(ids.expense, "dr", row.expense), ...lineFor(ids.liability, "dr", row.principal), ...lineFor("cash", "cr", row.payment), ...lineFor(ids.asset, "cr", row.amortization)];
    if (lines.length) out.push({ date: row.date, memo: `Record the ${lease.name} lease cost`, lines });
  }
  return out.filter((e) => e.lines.length >= 2);
}

function addFix(book: Book, s: LeaseSchedule, ids: LeaseAccountIds, t: number, when: string): Diagnostic["fixes"] {
  if (s.shortTerm) return [];
  const entries = scheduledEntries(s, ids, t);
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
    const leases = leasesOf(book);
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
        // The first window starts on the earlier of commencement and its own date.
        const after = e === 0 ? addDays(events[0]! < lease.from ? events[0]! : lease.from, -1) : ends[e - 1]!;
        const upTo = ends[e]!;
        // Compared once the window has closed, and only when it starts within the book.
        if (upTo > last) break;
        if (addDays(after, 1) < first) continue;
        const row = t === 0 ? undefined : s.rows[t - 1]!;
        const when = !row
          ? `commencement on ${longDate(lease.from)}`
          : s.shortTerm && lease.timing === "advance"
            ? `the period starting ${longDate(row.start)}`
            : `the period ending ${longDate(row.date)}`;

        // What each compared account should show, as net debits.
        const due: Record<Part, number> = row
          ? { liability: row.principal, asset: -row.amortization, interest: row.interest, expense: row.expense }
          : { liability: -s.liability, asset: s.rightOfUse, interest: 0, expense: 0 };
        // At commencement the asset comes first, as it does in the entry.
        const parts = row ? compared : (["asset", "liability"] as Part[]).filter((p) => compared.includes(p));
        const found = new Map(parts.map((p) => [p, recorded(dated, ids[p], after, upTo)] as const));
        const none = parts.every((p) => !found.get(p)!.lines.length);
        if (none) {
          const owed = parts.filter((p) => due[p] !== 0);
          if (!owed.length) continue;
          const phrase: Record<Part, (n: number) => string> = row
            ? {
                interest: (n) => `${dollars(n)} of interest`,
                expense: (n) => `${dollars(n)} of ${s.type === "finance" && !s.shortTerm ? "amortization expense" : "lease cost"}`,
                liability: (n) => `${dollars(n)} off the lease liability`,
                asset: (n) => `${dollars(-n)} of amortization`,
              }
            : {
                interest: () => "",
                expense: () => "",
                asset: (n) => `a right-of-use asset of ${dollars(n)}`,
                liability: (n) => `a lease liability of ${dollars(-n)}`,
              };
          const list = owed.map((p) => phrase[p](due[p]));
          const joined = list.length === 1 ? list[0]! : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
          const fixes = addFix(book, s, ids, t, row ? when : "its commencement");
          out.push({
            message: `The ${lease.name} lease schedule has ${joined} for ${when}, and the book records none of it`,
            target: { ...(lease.source && { source: lease.source }) },
            ...(fixes?.length && { fixes }),
          });
          continue;
        }

        for (const p of parts) {
          const r = found.get(p)!;
          if (r.net === due[p]) continue;
          const account = inChart.get(ids[p])!;
          // Shown in the direction the schedule expects: credits for the liability at commencement and the asset in a period.
          const credit = due[p] < 0 || (due[p] === 0 && ((p === "liability" && !row) || (p === "asset" && !!row)));
          const shownDue = credit ? -due[p] : due[p];
          const shownNet = credit ? -r.net : r.net;
          const what: Record<Part, string> = row
            ? {
                interest: `has ${dollars(shownDue)} of interest for`,
                expense: `has ${dollars(shownDue)} of ${s.type === "finance" && !s.shortTerm ? "amortization expense" : "lease cost"} for`,
                liability: `takes ${dollars(shownDue)} off the lease liability in`,
                asset: `amortizes ${dollars(shownDue)} of the right-of-use asset in`,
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
