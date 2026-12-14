/**
 * The bond checks.
 *
 * `bond-mismatch` compares what the book records with the
 * bond's schedule. The schedule's events (the issue, each coupon, each
 * retirement) each get a window of entries, as loan payments do: an event's
 * window ends on its date plus the grace days (`bond.graceDays`), or on the
 * day before the next event's date if that comes first, and starts the day
 * after the previous event's window ends; the issue's window starts on the
 * issue date. Events on one date share a window. In each window:
 *
 * - at issue, the bond account's net credits are the face, the discount
 *   and premium accounts' net credits are the carrying amount less the face
 *   (negative for a discount), and the cash in the entries that record the
 *   issue is the price less issue costs plus any accrued interest;
 * - interest expense recorded is the net debits to the bond's interest
 *   account, so an accrual at a month end counts once (see below for
 *   which lines count);
 * - the change in carrying amount is the net credits to the bond, discount
 *   and premium accounts together;
 * - at a retirement, the gain is the net credits to Gain on Extinguishment
 *   of Debt less the net debits to Loss on Extinguishment of Debt.
 *
 * A window is compared once it has closed by the book's latest entry, and
 * only when it starts within the book's period; closing entries are left
 * out. One account can't tell two instruments apart, so the carrying amount
 * is compared only for a bond whose three accounts no other bond uses, and
 * the gain or loss only when no other bond retires any.
 *
 * Interest is the bond's in one of two ways. When the bond names an
 * interest account of its own (an `interest` part other than Interest
 * Expense that no other bond, loan or finance lease names), every line in
 * it is the bond's. Otherwise only the interest lines of the bond's own
 * entries count, those that also post to its carrying accounts (so a bank
 * loan's interest in Interest Expense is left out), and interest is compared
 * only at issue and in windows with amortisation to record, since an entry
 * recording the coupon of bonds at par posts to nothing but cash or Interest
 * Payable. An operating lease records a single lease cost and no interest,
 * so it doesn't share an account, and neither does a short-term lease kept
 * off the balance sheet. A lease's type is the one the lease pack gives it:
 * the type its line states, or else the classification tests. A lease too
 * large to show has no schedule to classify it by, so it counts as sharing.
 *
 * `bond-straight-line` fires when straight-line amortisation
 * is chosen and a period's interest expense differs from the effective
 * interest figure by more than `bond.straightLineTolerance`.
 */
import { OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Diagnostic, Entry, Line, Rule, RuleFinding } from "@entrypad/core";
import { classifyLease } from "../lease/classify.js";
import { leasesOf } from "../lease/read.js";
import type { Lease } from "../lease/read.js";
import { commencementFigures, fitsLease, isShortTerm } from "../lease/schedule.js";
import { leaseSettings } from "../lease/settings.js";
import type { LeaseSettings } from "../lease/settings.js";
import { formatDecimal, fraction } from "../rates.js";
import { bondAccountIds, bondsOf, longDate } from "./read.js";
import type { Bond } from "./read.js";
import { bondSchedule } from "./schedule.js";
import type { BondEvent, BondSchedule } from "./schedule.js";
import { bondSettings } from "./settings.js";

/** The account a bond's interest goes to when its line names none, which loans and leases also default to. */
const DEFAULT_INTEREST = "interest-expense";

/** Cents as a dollar figure with two decimals: $1,234.50, or -$5.00. */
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

/** The schedule's events grouped by date, each group with its window: after the day `after`, up to and including `upTo`. */
export interface BondWindow {
  date: string;
  events: BondEvent[];
  after: string;
  upTo: string;
}

export function bondWindows(schedule: BondSchedule, graceDays: number): BondWindow[] {
  const groups: { date: string; events: BondEvent[] }[] = [];
  for (const e of schedule.events) {
    const last = groups[groups.length - 1];
    if (last && last.date === e.date) last.events.push(e);
    else groups.push({ date: e.date, events: [e] });
  }
  const out: BondWindow[] = [];
  groups.forEach((g, i) => {
    const late = addDays(g.date, graceDays);
    const next = groups[i + 1];
    const before = next ? addDays(next.date, -1) : late;
    const upTo = late < before ? late : before;
    out.push({ date: g.date, events: g.events, after: i === 0 ? addDays(g.date, -1) : out[i - 1]!.upTo, upTo });
  });
  return out;
}

interface At {
  entry: Entry;
  index: number;
}

/** Net amounts in a window to a set of accounts: credits less debits (or the reverse), with the lines that make them. */
interface Recorded {
  amount: number;
  lines: At[];
}

function recorded(entries: readonly Entry[], accounts: ReadonlySet<string>, after: string, upTo: string, side: "dr" | "cr"): Recorded {
  const out: Recorded = { amount: 0, lines: [] };
  for (const entry of entries) {
    if (entry.date! <= after || entry.date! > upTo) continue;
    entry.lines.forEach((line, index) => {
      if (!accounts.has(line.account)) return;
      out.amount += line.side === side ? line.amount : -line.amount;
      out.lines.push({ entry, index });
    });
  }
  return out;
}

function written(line: Line, amount: number): Line {
  const { blank: _blank, inferred: _inferred, ...rest } = line;
  return { ...rest, amount };
}

/** A fix that replaces one entry's lines. */
function replaceFix(label: string, entry: Entry, lines: Line[]): Diagnostic["fixes"] {
  return [{ label, apply: (b: Book) => ({ ...b, entries: b.entries.map((e) => (e.id === entry.id ? { ...e, lines } : e)) }) }];
}

/** A fix that adds an entry. */
function addFix(label: string, bond: Bond, what: string, date: string, memo: string, lines: Line[], tags?: Entry["tags"]): Diagnostic["fixes"] {
  return [
    {
      label,
      apply: (b: Book) => {
        const ids = new Set(b.entries.map((e) => e.id));
        let id = `${bond.id}-${what}`;
        for (let n = 2; ids.has(id); n++) id = `${bond.id}-${what}-${n}`;
        return { ...b, entries: [...b.entries, { id, date, memo, ...(tags && { tags }), lines }] };
      },
    },
  ];
}

const line = (account: string, side: "dr" | "cr", amount: number): Line[] => (amount > 0 ? [{ account, side, amount }] : amount < 0 ? [{ account, side: side === "dr" ? "cr" : "dr", amount: -amount }] : []);

/** What a window's events are, for messages: "the coupon due July 1, 2026", "the retirement on September 1, 2028". */
function describe(w: BondWindow): string {
  const kinds = new Set(w.events.map((e) => e.kind));
  const when = longDate(w.date);
  if (kinds.has("coupon") && kinds.has("retirement")) return `the coupon and retirement on ${when}`;
  if (kinds.has("retirement")) return `the retirement on ${when}`;
  if (kinds.has("issue")) return `the issue on ${when}`;
  return `the coupon due ${when}`;
}

/** Whether a lease records interest: a finance lease on the balance sheet, or one too large to classify. */
function recordsInterest(lease: Lease, ls: LeaseSettings): boolean {
  if (!fitsLease(lease)) return true;
  if (isShortTerm(lease, ls.shortTerm)) return false;
  return classifyLease(lease, commencementFigures(lease).presentValue, ls).type === "finance";
}

const sumOf = (events: readonly BondEvent[], key: "interest" | "carryingChange") => events.reduce((s, e) => s + e[key], 0);

export const bondMismatch: Rule<Book> = {
  code: "bond-mismatch",
  severity: "hint",
  check(book, { settings }) {
    const bonds = bondsOf(book);
    const period = book.period;
    const dated = book.entries.filter(
      (e) =>
        e.id !== OPENING_ENTRY_ID &&
        e.date !== undefined &&
        !e.tags?.includes("closing") &&
        (!period || (e.date >= period.start && e.date <= period.end)),
    );
    if (!bonds.length || !dated.length) return [];
    const s = bondSettings(settings);
    const dates = dated.map((e) => e.date!).sort();
    const first = period?.start ?? dates[0]!;
    const last = dates[dates.length - 1]!;
    const chart = new Map(book.chart.map((a) => [a.id, a]));
    const name = (id: string) => chart.get(id)?.name ?? id;
    // The accounts loans and finance leases record interest in; an operating or short-term lease records none.
    const ls = leaseSettings(settings);
    const interestOfOthers = [
      ...((book.directives?.loan ?? []) as { interest?: string }[]).map((l) => l.interest ?? DEFAULT_INTEREST),
      ...leasesOf(book)
        .filter((l) => recordsInterest(l, ls))
        .map((l) => l.interest ?? DEFAULT_INTEREST),
    ];
    const out: RuleFinding[] = [];

    for (const bond of bonds) {
      const acc = bondAccountIds(bond);
      const others = bonds.filter((b) => b !== bond).map((b) => ({ bond: b, acc: bondAccountIds(b) }));
      const carryingIds = [acc.account, acc.discount, acc.premium];
      const ownCarrying =
        carryingIds.every((id) => chart.has(id)) && others.every((o) => ![o.acc.account, o.acc.discount, o.acc.premium].some((id) => carryingIds.includes(id)));
      // Every line in an interest account the bond has to itself is its interest; in a shared one, only the lines of its own entries.
      const dedicated =
        acc.interest !== DEFAULT_INTEREST && chart.has(acc.interest) && others.every((o) => o.acc.interest !== acc.interest) && !interestOfOthers.includes(acc.interest);
      const byEntries = !dedicated && chart.has(acc.interest) && ownCarrying;
      const ownInterest = dedicated || byEntries;
      const gainId = "gain-on-extinguishment-of-debt";
      const lossId = "loss-on-extinguishment-of-debt";
      const ownGain = chart.has(gainId) && chart.has(lossId) && others.every((o) => !o.bond.retire?.length);
      if (!ownCarrying && !ownInterest && !ownGain) continue;
      const schedule = bondSchedule(bond, { method: s.amortization, dayCount: s.dayCount });
      if (!schedule) continue;
      const carryingSet = new Set(carryingIds);
      const interestEntries = byEntries ? dated.filter((e) => e.lines.some((l) => carryingSet.has(l.account))) : dated;
      const premiumSet = new Set([acc.discount, acc.premium]);
      const interestSet = new Set([acc.interest]);
      const gainSet = new Set([gainId, lossId]);
      const cash = chart.get("cash");
      const accrued = schedule.accrued;
      const accruedToExpense = accrued > 0 && s.accruedInterest === "interest-expense";
      const accruedAccount = s.accruedInterest === "interest-expense" ? acc.interest : "interest-payable";

      /** The single line making a recorded figure, or else where to point. */
      const target = (r: Recorded, account: string): Diagnostic["target"] => {
        const one = r.lines.length === 1 ? r.lines[0]! : undefined;
        const l = one ? one.entry.lines[one.index]! : undefined;
        const source = l?.source?.amount ?? l?.source?.line ?? (r.lines.length ? undefined : bond.source);
        return { ...(one && { entry: one.entry.id, line: one.index }), account, ...(source && { source }) };
      };
      const report = (message: string, r: Recorded, account: string, fixes?: Diagnostic["fixes"]) =>
        out.push({ message, target: target(r, account), ...(fixes?.length && { fixes }) });

      const windows = bondWindows(schedule, s.graceDays);
      const firstAfterIssue = windows.findIndex((w) => w.events.some((e) => e.kind !== "issue"));
      for (const [i, w] of windows.entries()) {
        if (w.upTo > last) break;
        if (addDays(w.after, 1) < first) continue;
        const onlyIssue = w.events.every((e) => e.kind === "issue");
        const what = describe(w);

        if (onlyIssue && ownCarrying) {
          const issueEntries = dated.filter((e) => e.date! > w.after && e.date! <= w.upTo && e.lines.some((l) => carryingSet.has(l.account)));
          const face = recorded(dated, new Set([acc.account]), w.after, w.upTo, "cr");
          const premium = recorded(dated, premiumSet, w.after, w.upTo, "cr");
          const cashIn = cash ? recorded(issueEntries, new Set([cash.id]), w.after, w.upTo, "dr") : undefined;
          const premiumDue = schedule.carrying - bond.face;
          const cashDue = schedule.carrying + accrued;
          const nothing = !issueEntries.length;
          const issueLines = (): Line[] => [
            ...(cash ? line(cash.id, "dr", cashDue) : []),
            ...line(premiumDue < 0 ? acc.discount : acc.premium, premiumDue < 0 ? "dr" : "cr", Math.abs(premiumDue)),
            ...line(acc.account, "cr", bond.face),
            ...line(accruedAccount, "cr", accrued),
          ];
          const fixes = (): Diagnostic["fixes"] => {
            if (!cash) return [];
            if (nothing) return addFix(`Add an entry issuing the ${bond.name} on ${longDate(w.date)}`, bond, "issue", w.date, `Issue the ${bond.name}`, issueLines(), ["financing"]);
            const allowed = new Set([...carryingIds, cash.id, accruedAccount]);
            if (issueEntries.length !== 1 || !issueEntries[0]!.lines.every((l) => allowed.has(l.account))) return [];
            return replaceFix(`Change the entry to the scheduled issue of the ${bond.name}`, issueEntries[0]!, issueLines());
          };
          const priceWords = (cents: number) => (cents < 0 ? `a discount of ${dollars(-cents)}` : cents > 0 ? `a premium of ${dollars(cents)}` : "no discount or premium");
          if (face.amount !== bond.face) {
            report(
              `The ${bond.name} schedule records ${dollars(bond.face)} of face in ${name(acc.account)} at issue on ${longDate(w.date)}, and the book records ${nothing ? "none of it" : dollars(face.amount)}`,
              face,
              acc.account,
              fixes(),
            );
          } else if (premium.amount !== premiumDue) {
            const costs = bond.costs ? `, after issue costs of ${dollars(bond.costs)},` : "";
            report(
              `The ${bond.name} schedule records ${priceWords(premiumDue)}${costs} at issue on ${longDate(w.date)}, and the book records ${priceWords(premium.amount)} in ${name(acc.discount)} and ${name(acc.premium)}`,
              premium,
              premiumDue < 0 ? acc.discount : acc.premium,
              fixes(),
            );
          } else if (cashIn && cashIn.amount !== cashDue) {
            const parts = [`the price of ${dollars(schedule.price)}`, ...(bond.costs ? [`less issue costs of ${dollars(bond.costs)}`] : []), ...(accrued ? [`plus accrued interest of ${dollars(accrued)}`] : [])];
            report(
              `The ${bond.name} schedule receives ${dollars(cashDue)} in cash at issue on ${longDate(w.date)} (${parts.join(" ")}), and the book's entries for the issue record ${dollars(cashIn.amount)}`,
              cashIn,
              cash!.id,
              fixes(),
            );
          }
        }

        // Interest: what the events recognise, with accrued interest received at issue moved to the issue window when it goes to Interest Expense.
        let interestDue = sumOf(w.events, "interest");
        if (accruedToExpense && onlyIssue) interestDue -= accrued;
        if (accruedToExpense && i === firstAfterIssue) interestDue += accrued;
        // In a shared account, only windows with amortisation to record (and the issue) have entries that must post to the carrying accounts.
        const withAmortization = w.events.some((e) => e.amortization !== 0);
        const interest = ownInterest && (onlyIssue || dedicated || withAmortization) ? recorded(interestEntries, interestSet, w.after, w.upTo, "dr") : undefined;
        const interestWrong = interest !== undefined && interest.amount !== interestDue;
        if (interest && interestWrong) {
          const none = !interest.lines.length;
          let fixes: Diagnostic["fixes"] = [];
          const coupon = w.events.find((e) => e.kind === "coupon");
          const row = coupon ? schedule.rows[coupon.period - 1] : undefined;
          if (none && coupon && row && !row.retired && cash && ownCarrying) {
            const fromPayable = coupon.period === 1 && accrued > 0 && !accruedToExpense ? accrued : 0;
            const lines = [
              ...line(acc.interest, "dr", interestDue),
              ...line(accruedAccount, "dr", fromPayable),
              ...line(coupon.amortization >= 0 ? acc.discount : acc.premium, coupon.amortization >= 0 ? "cr" : "dr", Math.abs(coupon.amortization)),
              ...line(cash.id, "cr", row.coupon),
            ];
            fixes = addFix(`Add an entry recording the coupon due ${longDate(w.date)}`, bond, `coupon-${coupon.period}`, w.date, `Pay the coupon on the ${bond.name}`, lines, ["operating"]);
          } else if (interest.lines.length === 1) {
            fixes = moveFix(interest.lines[0]!, interestDue, "interest expense", premiumSet);
          }
          const scheduled = interestDue > 0 ? `${dollars(interestDue)} of interest expense` : interestDue < 0 ? `a credit of ${dollars(-interestDue)} to interest expense` : "no interest expense";
          const booked = interest.amount >= 0 ? dollars(interest.amount) : `a credit of ${dollars(-interest.amount)}`;
          report(
            `The ${bond.name} schedule has ${scheduled} for ${what}, and the book records ${none ? "none of it" : `${booked} in ${name(acc.interest)}${interestDue === 0 ? "" : " for it"}`}`,
            interest,
            acc.interest,
            fixes,
          );
        }

        if (!onlyIssue && ownCarrying) {
          const due = sumOf(w.events, "carryingChange");
          const r = recorded(dated, carryingSet, w.after, w.upTo, "cr");
          if (r.amount !== due && !(interestWrong && !r.lines.length && !interest!.lines.length)) {
            const names = `${name(acc.account)}, ${name(acc.discount)} and ${name(acc.premium)}`;
            const change = (c: number, verb: "raises" | "raise") =>
              c === 0 ? (verb === "raises" ? "leaves the carrying amount unchanged" : "don't change it") : `${c > 0 ? verb : verb === "raises" ? "lowers" : "lower"} ${verb === "raises" ? "the carrying amount" : "it"} by ${dollars(Math.abs(c))}`;
            const premiumLines = r.lines.filter((l) => premiumSet.has(l.entry.lines[l.index]!.account));
            const fixes =
              !interestWrong && premiumLines.length === 1 && r.lines.length === 1 && !w.events.some((e) => e.kind === "retirement")
                ? moveFix(premiumLines[0]!, due, "amortization", new Set(cash ? [cash.id] : []), true)
                : [];
            report(`The ${bond.name} schedule ${change(due, "raises")} with ${what}, and the book's entries in ${names} ${change(r.amount, "raise")}`, r, acc.account, fixes);
          }
        }

        const retired = w.events.filter((e) => e.kind === "retirement");
        if (retired.length && ownGain) {
          const due = retired.reduce((sum, e) => sum + schedule.retirements[e.retirement!]!.gain, 0);
          const r = recorded(dated, new Set([gainId]), w.after, w.upTo, "cr");
          const loss = recorded(dated, new Set([lossId]), w.after, w.upTo, "dr");
          const net: Recorded = { amount: r.amount - loss.amount, lines: [...r.lines, ...loss.lines] };
          if (net.amount !== due) {
            const words = (g: number) => (g > 0 ? `a gain of ${dollars(g)}` : g < 0 ? `a loss of ${dollars(-g)}` : "no gain or loss");
            let fixes: Diagnostic["fixes"] = [];
            const entries = new Set(net.lines.map((l) => l.entry));
            if (retired.length === 1 && entries.size === 1 && cash && ownCarrying) {
              const entry = [...entries][0]!;
              const allowed = new Set([...carryingIds, gainId, lossId, cash.id]);
              const ret = schedule.retirements[retired[0]!.retirement!]!;
              if (entry.lines.every((l) => allowed.has(l.account))) {
                const unamortized = ret.face - ret.retiredCarrying;
                fixes = replaceFix(`Change the entry to the scheduled retirement, with ${words(ret.gain)}`, entry, [
                  ...line(acc.account, "dr", ret.face),
                  ...line(unamortized > 0 ? acc.discount : acc.premium, unamortized > 0 ? "cr" : "dr", Math.abs(unamortized)),
                  ...line(ret.gain < 0 ? lossId : gainId, ret.gain < 0 ? "dr" : "cr", Math.abs(ret.gain)),
                  ...line(cash.id, "cr", ret.price),
                ]);
              }
            }
            report(
              `The ${bond.name} schedule has ${words(due)} on the bonds retired ${longDate(w.date)}, and the book records ${words(net.amount)}`,
              net,
              due < 0 ? lossId : gainId,
              fixes,
            );
          }
        }
      }
    }
    return out;
  },
};

/**
 * The fix that changes the one line recording a figure to the scheduled
 * amount, moving one other line of its entry by the same difference so the
 * entry still balances: a discount or premium line when there is one
 * (`partners`), otherwise the entry's only line on the other side.
 */
function moveFix(at: At, due: number, what: string, partners: ReadonlySet<string>, signed = false): Diagnostic["fixes"] {
  const { entry, index } = at;
  const own = entry.lines[index]!;
  // A signed figure (amortisation) is credit-positive: a discount line is a credit, a premium line a debit.
  const amount = signed ? (own.side === "cr" ? due : -due) : due;
  if (amount <= 0) return [];
  const diff = amount - own.amount;
  const candidates = entry.lines.map((l, i) => [l, i] as const).filter(([l, i]) => i !== index && partners.has(l.account));
  const opposite = entry.lines.map((l, i) => [l, i] as const).filter(([l, i]) => i !== index && l.side !== own.side);
  const pick = candidates.length === 1 ? candidates[0]! : !signed && !candidates.length && opposite.length === 1 ? opposite[0]! : undefined;
  if (!pick) return [];
  const [partner, partnerIndex] = pick;
  // Same side moves the other way; the opposite side moves with it.
  const moved = partner.side === own.side ? partner.amount - diff : partner.amount + diff;
  if (moved <= 0) return [];
  return replaceFix(
    `Change the ${what} to ${dollars(due < 0 ? -due : due)}`,
    entry,
    entry.lines.map((l, i) => (i === index ? written(l, amount) : i === partnerIndex ? written(l, moved) : l)),
  );
}

export const bondStraightLine: Rule<Book> = {
  code: "bond-straight-line",
  severity: "hint",
  check(book, { settings }) {
    const s = bondSettings(settings);
    if (s.amortization !== "straight-line") return [];
    const out: RuleFinding[] = [];
    for (const bond of bondsOf(book)) {
      const straight = bondSchedule(bond, { method: "straight-line", dayCount: s.dayCount });
      const effective = bondSchedule(bond, { method: "effective-interest", dayCount: s.dayCount });
      if (!straight || !effective) continue;
      // The period where the two differ most, as a share of the effective interest figure, compared exactly.
      let worst: { row: number; share: ReturnType<typeof fraction> | undefined } | undefined;
      for (const [i, row] of straight.rows.entries()) {
        const ei = effective.rows[i]?.interest;
        if (ei === undefined) continue;
        const diff = Math.abs(row.interest - ei);
        if (!diff) continue;
        const share = ei === 0 ? undefined : fraction(diff, Math.abs(ei));
        const beyond = share === undefined || share.num * 10_000n > BigInt(s.straightLineTolerance) * share.den;
        if (!beyond) continue;
        const bigger = !worst || (worst.share !== undefined && (share === undefined || share.num * worst.share.den > worst.share.num * share.den));
        if (bigger) worst = { row: i, share };
      }
      if (!worst) continue;
      const sl = straight.rows[worst.row]!;
      const ei = effective.rows[worst.row]!;
      const pct = worst.share ? `${formatDecimal({ num: worst.share.num * 100n, den: worst.share.den }, 2)}% ` : "";
      const tolerance = formatDecimal(fraction(s.straightLineTolerance, 100), 2).replace(/\.?0+$/, "");
      out.push({
        message: `With straight-line amortization, interest expense on the ${bond.name} for the coupon due ${longDate(sl.date)} is ${dollars(sl.interest)}, ${pct}away from ${dollars(ei.interest)} by the effective interest method and more than the ${tolerance}% the bond.straightLineTolerance setting allows. Straight-line is acceptable only when the results aren't materially different (ASC 835-30-35-4).`,
        target: { ...(bond.source && { source: bond.source }) },
      });
    }
    return out;
  },
};
