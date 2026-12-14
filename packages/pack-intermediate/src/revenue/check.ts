/**
 * The revenue checks.
 *
 * `contract-mismatch` compares a contract with the book at the book's latest
 * month end (proposed decision 243, as revised by 253): the period's end
 * when the latest dated entry falls in the period's last month; otherwise
 * the latest entry's date when it is a month's last day, or else the last
 * day of the month before it. Two things are compared:
 *
 * - the balances of the contract asset and contract liability accounts at
 *   that date (every entry dated on or before it, the opening balances
 *   included) against the contract's net position, which is a contract
 *   asset when positive and a contract liability when negative. Each
 *   account is compared only when no other contract in the file uses it,
 *   since one account can't tell two contracts apart;
 * - for an obligation that names its own revenue account, used by no other
 *   obligation in the file, the net credits to that account in each month
 *   the book covers, up to that date, against the revenue the obligation
 *   recognises in the month. Closing entries are left out.
 *
 * `contract-variable-method` points out a variable line whose `method`
 * differs from the one `auto` would pick.
 */
import { OPENING_ENTRY_ID } from "@entrypad/core";
import type { Account, Book, Diagnostic, Entry, Line, Model, ModelSubject, Rule, RuleFinding } from "@entrypad/core";
import { daysInMonth } from "../dates.js";
import { autoMethod, outcomesOf } from "./price.js";
import { contractFigures, monthEnds } from "./balances.js";
import type { ContractPosition } from "./balances.js";
import type { ContractInputs, Obligation } from "./read.js";
import { recognizedBy } from "./recognize.js";
import { revenueSettings } from "./settings.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A date as users read it: December 31, 2026. */
export const longDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
const monthName = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;

/** Cents as a dollar figure with two decimals: $1,234.50. */
export function dollars(cents: number): string {
  const a = Math.abs(cents);
  const whole = Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0 ? "-" : ""}$${whole}.${String(a % 100).padStart(2, "0")}`;
}

export const isContract = (m: Model): m is Model<ContractInputs> => m.kind === "contract";

const endOfMonth = (iso: string) => `${iso.slice(0, 8)}${String(daysInMonth(+iso.slice(0, 4), +iso.slice(5, 7))).padStart(2, "0")}`;
const dayBefore = (iso: string) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) - 1)).toISOString().slice(0, 10);

/**
 * The book's latest month end. When the latest dated entry falls in the
 * same month as the end of the book's period (and not after it), the
 * period's end: a book that closes on 31 December is compared at 31
 * December even if its last entry is dated the 28th. Otherwise the latest
 * entry's date when it is a month's last day, or else the last day of the
 * month before it. The opening entry doesn't count. Undefined for a book
 * with no dated entries.
 */
export function latestMonthEnd(book: Book): string | undefined {
  const dates = book.entries.filter((e) => e.id !== OPENING_ENTRY_ID && e.date !== undefined).map((e) => e.date!);
  if (!dates.length) return undefined;
  const last = dates.reduce((a, b) => (a > b ? a : b));
  const end = book.period?.end;
  if (end && last <= end && last.slice(0, 7) === end.slice(0, 7)) return end;
  return endOfMonth(last) === last ? last : dayBefore(`${last.slice(0, 8)}01`);
}

/** An account's balance on its normal side from the entries dated on or before a date (and the opening entry). */
function balanceAt(book: Book, account: Account, date: string): number {
  let balance = 0;
  for (const e of book.entries) {
    if (e.id !== OPENING_ENTRY_ID && (e.date === undefined || e.date > date)) continue;
    for (const l of e.lines) if (l.account === account.id) balance += (l.side === "dr") === (account.normal === "debit") ? l.amount : -l.amount;
  }
  return balance;
}

function written(line: Line, amount: number, side: Line["side"] = line.side): Line {
  const { blank: _blank, inferred: _inferred, ...rest } = line;
  return { ...rest, side, amount };
}

/** An id for an added entry that no entry in the book has. */
function freshId(book: Book, base: string): string {
  const ids = new Set(book.entries.map((e) => e.id));
  let id = base;
  for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
  return id;
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "contract";

/** A line on an account, on the side that moves its balance by `change` (on its normal side). */
const lineFor = (account: Account, change: number): Line => ({
  account: account.id,
  side: (change > 0) === (account.normal === "debit") ? "dr" : "cr",
  amount: Math.abs(change),
});

/** Compares the contract's balances at the book's latest month end, and each obligation's revenue month by month. */
const contractMismatch: Rule<ModelSubject> = {
  code: "contract-mismatch",
  severity: "hint",
  check({ model, book, models }, { settings }) {
    if (!isContract(model)) return [];
    const inputs = model.data;
    const end = latestMonthEnd(book);
    if (!end || end < inputs.inception) return [];
    const options = revenueSettings(settings);
    const figures = contractFigures(inputs, options);
    const contracts = models.filter(isContract);
    const out: RuleFinding[] = [];
    const find = (id: string) => book.chart.find((a) => a.id === id);
    const header = inputs.sources.header;

    // The balances at the book's latest month end.
    const position = figures.at(end);
    const own = (key: "contractAsset" | "contractLiability") => contracts.filter((c) => c.data.accounts[key] === inputs.accounts[key]).length === 1;
    const assetAccount = own("contractAsset") ? find(inputs.accounts.contractAsset) : undefined;
    const liabilityAccount = own("contractLiability") ? find(inputs.accounts.contractLiability) : undefined;
    const compared = [
      assetAccount && { account: assetAccount, due: position.contractAsset, recorded: balanceAt(book, assetAccount, end) },
      liabilityAccount && { account: liabilityAccount, due: position.contractLiability, recorded: balanceAt(book, liabilityAccount, end) },
    ].filter((c): c is { account: Account; due: number; recorded: number } => !!c);
    const off = compared.filter((c) => c.due !== c.recorded);
    if (off.length) {
      const fixes = balanceFixes(book, inputs, model.name ?? "contract", end, compared, find);
      const stands =
        position.net > 0 ? `is a contract asset of ${dollars(position.net)}` : position.net < 0 ? `is a contract liability of ${dollars(-position.net)}` : "has no contract asset or liability";
      for (const c of off) {
        out.push({
          message: `At ${longDate(end)} the ${model.name} contract ${stands}, and the book shows ${dollars(c.recorded)} in ${c.account.name}`,
          target: { account: c.account.id, source: header },
          ...(fixes.length && { fixes }),
        });
      }
    }

    // Each obligation with a revenue account of its own, month by month.
    const start = book.period?.start ?? firstOfMonth(earliestEntry(book) ?? end);
    for (const [i, o] of inputs.obligations.entries()) {
      if (!o.ownAccount) continue;
      const users = contracts.flatMap((c) => c.data.obligations).filter((x) => x.account === o.account);
      const account = find(o.account);
      if (users.length !== 1 || !account) continue;
      const allocated = figures.allocation[i]!.allocated;
      for (const monthEnd of monthEnds(inputs.inception, end)) {
        const monthStart = firstOfMonth(monthEnd);
        if (monthStart < start) continue;
        const due = recognizedBy(o, allocated, monthEnd, options.overTimeBasis) - recognizedBy(o, allocated, dayBefore(monthStart), options.overTimeBasis);
        const r = netCredits(book, account.id, monthStart, monthEnd);
        if (r.amount === due) continue;
        const none = !r.credits.length && !r.debits;
        const recorded = none ? "the book records none of it" : `the book records ${dollars(r.amount)} in ${account.name} for it`;
        const fixes = none ? addRevenueFix(book, model.name ?? "contract", o, account, monthEnd, due, figures.at(monthEnd), inputs, find) : changeFix(r, due);
        const one = r.credits.length === 1 && !r.debits ? r.credits[0]! : undefined;
        const source = one ? (one.entry.lines[one.index]!.source?.amount ?? one.entry.lines[one.index]!.source?.line) : o.sources.line;
        out.push({
          message: `The ${model.name} contract recognizes ${dollars(due)} of ${o.name} revenue in ${monthName(monthEnd)}, and ${recorded}`,
          target: { ...(one && { entry: one.entry.id, line: one.index }), account: account.id, ...(source && { source }) },
          ...(fixes.length && { fixes }),
        });
      }
    }
    return out;
  },
};

const firstOfMonth = (iso: string) => `${iso.slice(0, 8)}01`;

function earliestEntry(book: Book): string | undefined {
  const dates = book.entries.filter((e) => e.id !== OPENING_ENTRY_ID && e.date !== undefined).map((e) => e.date!);
  return dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : undefined;
}

/** The net credits to one account between two dates, both included, with the lines that make them. Closing entries are left out. */
interface Recorded {
  amount: number;
  credits: { entry: Entry; index: number }[];
  debits: number;
}

function netCredits(book: Book, account: string, from: string, to: string): Recorded {
  const out: Recorded = { amount: 0, credits: [], debits: 0 };
  for (const entry of book.entries) {
    if (entry.id === OPENING_ENTRY_ID || entry.date === undefined || entry.date < from || entry.date > to || entry.tags?.includes("closing")) continue;
    entry.lines.forEach((line, index) => {
      if (line.account !== account) return;
      if (line.side === "cr") {
        out.amount += line.amount;
        out.credits.push({ entry, index });
      } else {
        out.amount -= line.amount;
        out.debits++;
      }
    });
  }
  return out;
}

/**
 * The fix that changes the one line recording a month's revenue, when a
 * single credit makes it: that line takes the scheduled amount, and the
 * entry's only debit line moves by the same difference so it still balances.
 */
function changeFix(recorded: Recorded, due: number): NonNullable<Diagnostic["fixes"]> {
  if (recorded.credits.length !== 1 || recorded.debits || due <= 0) return [];
  const { entry, index } = recorded.credits[0]!;
  const debits = entry.lines.map((l, i) => [l, i] as const).filter(([l]) => l.side === "dr");
  if (debits.length !== 1) return [];
  const [debit, debitIndex] = debits[0]!;
  const diff = due - entry.lines[index]!.amount;
  if (debit.amount + diff <= 0) return [];
  return [
    {
      label: `Change the revenue to ${dollars(due)}`,
      apply: (b: Book) => ({
        ...b,
        entries: b.entries.map((e) =>
          e.id === entry.id ? { ...e, lines: e.lines.map((l, i) => (i === index ? written(l, due) : i === debitIndex ? written(l, l.amount + diff) : l)) } : e,
        ),
      }),
    },
  ];
}

/**
 * The fix that adds a month's revenue when the book records none of it: a
 * month-end entry debiting the contract asset, or the contract liability
 * when the contract's position at the month end isn't an asset.
 */
function addRevenueFix(
  book: Book,
  name: string,
  o: Obligation,
  revenue: Account,
  monthEnd: string,
  due: number,
  position: ContractPosition,
  inputs: ContractInputs,
  find: (id: string) => Account | undefined,
): NonNullable<Diagnostic["fixes"]> {
  const debit = find(position.net > 0 ? inputs.accounts.contractAsset : inputs.accounts.contractLiability);
  if (!debit || due <= 0) return [];
  return [
    {
      label: `Add an entry recognizing ${dollars(due)} of ${o.name} revenue on ${longDate(monthEnd)}`,
      apply: (b: Book) => {
        const entry: Entry = {
          id: freshId(b, `${slug(name)}-${slug(o.name)}-${monthEnd}`),
          date: monthEnd,
          memo: `Recognize ${o.name} revenue on the ${name} contract`,
          tags: ["adjusting"],
          lines: [
            { account: debit.id, side: "dr", amount: due },
            { account: revenue.id, side: "cr", amount: due },
          ],
        };
        return { ...b, entries: [...b.entries, entry] };
      },
    },
  ];
}

/**
 * The fixes for balances that differ at the month end. When one entry on
 * that date posts to exactly one of the contract's balance accounts and to
 * its revenue account, and nothing else differs, the fix changes that entry;
 * otherwise it adds an adjusting entry that brings each balance to the
 * contract's position, the difference going to revenue. Neither is offered
 * when the contract's obligations use more than one revenue account, since
 * the difference couldn't be placed.
 */
function balanceFixes(
  book: Book,
  inputs: ContractInputs,
  name: string,
  date: string,
  compared: { account: Account; due: number; recorded: number }[],
  find: (id: string) => Account | undefined,
): NonNullable<Diagnostic["fixes"]> {
  const revenueIds = [...new Set(inputs.obligations.map((o) => o.account))];
  const revenue = revenueIds.length === 1 ? find(revenueIds[0]!) : undefined;
  if (!revenue) return [];
  const off = compared.filter((c) => c.due !== c.recorded);

  if (off.length === 1) {
    const c = off[0]!;
    const candidates = book.entries.filter(
      (e) =>
        e.date === date &&
        !e.tags?.includes("closing") &&
        e.lines.length === 2 &&
        e.lines.some((l) => l.account === c.account.id) &&
        e.lines.some((l) => l.account === revenue.id),
    );
    if (candidates.length === 1) {
      const entry = candidates[0]!;
      const index = entry.lines.findIndex((l) => l.account === c.account.id);
      const line = entry.lines[index]!;
      const now = (line.side === "dr") === (c.account.normal === "debit") ? line.amount : -line.amount;
      const next = now + c.due - c.recorded;
      if (next !== 0) {
        const moved = lineFor(c.account, next);
        return [
          {
            label: `Change the ${longDate(date)} entry so ${c.account.name} is ${dollars(c.due)}`,
            apply: (b: Book) => ({
              ...b,
              entries: b.entries.map((e) =>
                e.id === entry.id
                  ? { ...e, lines: e.lines.map((l, i) => (i === index ? written(l, moved.amount, moved.side) : written(l, moved.amount, moved.side === "dr" ? "cr" : "dr"))) }
                  : e,
              ),
            }),
          },
        ];
      }
    }
  }

  const lines = off.map((c) => lineFor(c.account, c.due - c.recorded));
  const net = lines.reduce((t, l) => t + (l.side === "dr" ? l.amount : -l.amount), 0);
  if (net !== 0) lines.push({ account: revenue.id, side: net > 0 ? "cr" : "dr", amount: Math.abs(net) });
  const what = off.map((c) => `${c.account.name} to ${dollars(c.due)}`).join(" and ");
  return [
    {
      label: `Add an adjusting entry on ${longDate(date)} that brings ${what}`,
      apply: (b: Book) => {
        const entry: Entry = {
          id: freshId(b, `${slug(name)}-balance-${date}`),
          date,
          memo: `Adjust the ${name} contract balance`,
          tags: ["adjusting"],
          lines,
        };
        return { ...b, entries: [...b.entries, entry] };
      },
    },
  ];
}

/** A variable line whose own method isn't the one its number of outcomes suggests (ASC 606-10-32-8). */
const variableMethod: Rule<ModelSubject> = {
  code: "contract-variable-method",
  severity: "hint",
  check({ model }) {
    if (!isContract(model)) return [];
    const out: RuleFinding[] = [];
    for (const v of model.data.variables) {
      if (!v.method || !v.sources.method) continue;
      const suggested = autoMethod(v);
      if (v.method === suggested) continue;
      const n = outcomesOf(v).length;
      const has = v.outcomes.length === 1 ? "has two outcomes, the amount or nothing" : `has ${n} outcomes`;
      const label = (m: string) => (m === "expected-value" ? "the expected value" : "the most likely amount");
      out.push({
        message: `"${v.name}" ${has}, where ${label(suggested)} usually predicts the amount better than ${label(v.method)}. Use the method that better predicts the consideration (ASC 606-10-32-8); it isn't a policy choice.`,
        target: { source: v.sources.method },
      });
    }
    return out;
  },
};

export const revenueRules: readonly Rule<ModelSubject>[] = [contractMismatch, variableMethod];
