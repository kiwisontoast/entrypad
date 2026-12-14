import { accountSuggester } from "./accounts.js";
import { balances } from "./balances.js";
import { cashFlowSections, cashSections } from "./cashflow.js";
import type { Diagnostic } from "./diagnostics.js";
import { formatAmount } from "./format.js";
import { effectiveGroup } from "./groups.js";
import { registeredPacks } from "./packs.js";
import { runRules } from "./rules.js";
import { depreciationMismatch } from "./schedules.js";
import type { Rule, RuleFinding } from "./rules.js";
import { defaultSettings } from "./settings.js";
import type { EntrypadSettings } from "./settings.js";
import type { Account, Book, Entry, Line, Model } from "./types.js";

const dollars = (cents: number) => `$${formatAmount(cents)}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const showDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;

const accountsById = (book: Book) => new Map(book.chart.map((a) => [a.id, a]));
const nameOf = (line: Line, chart: Map<string, Account>) => chart.get(line.account)?.name ?? line.account;

/** A copy of the book with one line changed. Fixes never touch the book they're given. */
function withLine(book: Book, entryId: string, index: number, patch: (line: Line) => Line): Book {
  return {
    ...book,
    entries: book.entries.map((e) =>
      e.id === entryId ? { ...e, lines: e.lines.map((l, i) => (i === index ? patch(l) : l)) } : e,
    ),
  };
}

/** A line as if its amount had always been written: no blank or inferred marks. */
function written(line: Line, amount = line.amount): Line {
  const { blank: _blank, inferred: _inferred, ...rest } = line;
  return { ...rest, amount };
}

function totals(entry: Entry) {
  let debits = 0;
  let credits = 0;
  for (const l of entry.lines) {
    if (l.side === "dr") debits += l.amount;
    else credits += l.amount;
  }
  return { debits, credits };
}

const lineTarget = (entry: Entry, index: number, source = entry.lines[index]?.source?.line) => ({
  entry: entry.id,
  line: index,
  account: entry.lines[index]!.account,
  ...(source && { source }),
});
const entryTarget = (entry: Entry) => ({ entry: entry.id, ...(entry.source && { source: entry.source }) });

const unbalancedEntry: Rule<Book> = {
  code: "unbalanced-entry",
  severity: "error",
  check(book, { settings }) {
    const chart = accountsById(book);
    const out: RuleFinding[] = [];
    for (const entry of book.entries) {
      const blanks = entry.lines.filter((l) => l.blank && !l.inferred);
      // Fewer than two lines, or several blanks, have rules of their own.
      if (entry.lines.length < 2 || entry.lines.filter((l) => l.blank).length > 1) continue;
      const { debits, credits } = totals(entry);
      if (debits === credits && !blanks.length) continue;

      let message = `Debits (${dollars(debits)}) don't equal credits (${dollars(credits)})`;
      if (blanks.length && debits === credits) {
        // The other lines already balance, so the blank would be $0: saying the totals differ would contradict itself.
        message = settings.autofix.inferBlankAmount
          ? `Debits and credits already balance at ${dollars(debits)}, so the blank amount would be $0.`
          : `Debits and credits balance at ${dollars(debits)} without the blank line. Filling in a blank amount is turned off.`;
      } else if (blanks.length) {
        message += settings.autofix.inferBlankAmount
          ? ". The blank amount can't be filled in, because it would have to be negative."
          : ". Filling in a blank amount is turned off.";
      }

      // Offer to put the difference on a side's only line, when that keeps it positive.
      const fixes: Diagnostic["fixes"] = [];
      const difference = debits - credits;
      for (const side of ["dr", "cr"] as const) {
        const onSide = entry.lines.map((l, i) => [l, i] as const).filter(([l]) => l.side === side);
        if (onSide.length !== 1 || blanks.length) continue;
        const [line, index] = onSide[0]!;
        const amount = side === "dr" ? line.amount - difference : line.amount + difference;
        if (amount <= 0) continue;
        fixes.push({
          label: `Put the difference on line ${index + 1}: ${nameOf(line, chart)} ${dollars(amount)}`,
          apply: (b) => withLine(b, entry.id, index, (l) => written(l, amount)),
        });
      }
      out.push({ message, target: entryTarget(entry), ...(fixes.length && { fixes }) });
    }
    return out;
  },
};

const unknownAccount: Rule<Book> = {
  code: "unknown-account",
  severity: "error",
  check(book, { settings }) {
    const chart = accountsById(book);
    const out: RuleFinding[] = [];
    const suggest = accountSuggester(book.chart);
    for (const entry of book.entries) {
      entry.lines.forEach((line, index) => {
        if (chart.has(line.account)) return;
        const suggestions = settings.autofix.suggestNearestAccount ? suggest(line.account) : [];
        out.push({
          message: `"${line.account}" isn't in the chart of accounts`,
          target: lineTarget(entry, index, line.source?.account),
          ...(suggestions.length && {
            fixes: suggestions.map((a) => ({
              label: `Change to ${a.name}`,
              apply: (b: Book) => withLine(b, entry.id, index, (l) => ({ ...l, account: a.id })),
            })),
          }),
        });
      });
    }
    return out;
  },
};

const singleLineEntry: Rule<Book> = {
  code: "single-line-entry",
  severity: "error",
  check(book) {
    return book.entries
      .filter((e) => e.lines.length < 2)
      .map((entry) => ({
        message: entry.lines.length
          ? "An entry needs at least two lines: a debit and a credit"
          : "This entry has no lines. Add a debit and a credit below it.",
        target: entryTarget(entry),
      }));
  },
};

const ambiguousBlank: Rule<Book> = {
  code: "ambiguous-blank",
  severity: "error",
  check(book) {
    const out: RuleFinding[] = [];
    for (const entry of book.entries) {
      const blanks = entry.lines.map((l, i) => [l, i] as const).filter(([l]) => l.blank);
      if (blanks.length < 2) continue;
      for (const [, index] of blanks) {
        out.push({
          message: `Only one amount in an entry can be left blank, and this entry has ${blanks.length}`,
          target: lineTarget(entry, index),
        });
      }
    }
    return out;
  },
};

const abnormalBalance: Rule<Book> = {
  code: "abnormal-balance",
  severity: "warning",
  check(book) {
    const out: RuleFinding[] = [];
    const byEntry = new Map(book.entries.map((e) => [e.id, e]));
    for (const row of balances(book).values()) {
      if (row.balance >= 0 || row.account.eitherSide) continue;
      // A debit balance in retained earnings after losses is an accumulated deficit, which the
      // statements present as such; Income Summary holds a net loss the same way while it is closed.
      if (effectiveGroup(row.account, book.chart) === "retained-earnings") continue;
      // Point at the posting after which the balance turned abnormal for good.
      let running = 0;
      let culprit = row.postings[0];
      for (const p of row.postings) {
        const before = running;
        running += (p.side === "dr") === (row.account.normal === "debit") ? p.amount : -p.amount;
        if (before >= 0 && running < 0) culprit = p;
      }
      const other = row.account.normal === "debit" ? "credit" : "debit";
      const entry = culprit && byEntry.get(culprit.entryId);
      const line = entry?.lines[culprit!.lineIndex];
      out.push({
        message: `${row.account.name} has a ${other} balance of ${dollars(-row.balance)}, but its normal balance is a ${row.account.normal}`,
        target: {
          account: row.account.id,
          ...(entry && { entry: entry.id, line: culprit!.lineIndex }),
          ...(line?.source && { source: line.source.account }),
        },
      });
    }
    return out;
  },
};

/** An entry's lines as one string, the same whatever their order; `flip` swaps every side. */
const linesKey = (entry: Entry, flip = false) =>
  entry.lines
    .map((l) => `${flip === (l.side === "dr") ? "cr" : "dr"} ${l.amount} ${l.account}`)
    .sort()
    .join("\n");

/**
 * The ids of the reversing entries in a book: each has exactly the lines of
 * an earlier adjusting entry with the sides swapped, as reversing an accrual
 * at the start of the next period does, and isn't itself an adjusting or a
 * closing entry. Earlier means dated on or before it, or above it in the
 * file when either is undated.
 */
function reversingEntries(book: Book): Set<string> {
  const reversed = new Map<string, { date?: string; index: number }[]>();
  book.entries.forEach((entry, index) => {
    if (!entry.tags?.includes("adjusting")) return;
    const key = linesKey(entry, true);
    reversed.set(key, [...(reversed.get(key) ?? []), { ...(entry.date !== undefined && { date: entry.date }), index }]);
  });
  const out = new Set<string>();
  if (!reversed.size) return out;
  book.entries.forEach((entry, index) => {
    if (entry.tags?.includes("adjusting") || entry.tags?.includes("closing")) return;
    const earlier = reversed.get(linesKey(entry))?.some((a) => (a.date !== undefined && entry.date !== undefined ? a.date <= entry.date : a.index < index));
    if (earlier) out.add(entry.id);
  });
  return out;
}

const oddSide: Rule<Book> = {
  code: "odd-side",
  severity: "warning",
  check(book) {
    const chart = accountsById(book);
    const out: RuleFinding[] = [];
    // Reversing an accrual debits the revenue or credits the expense it recorded, as it should.
    const reversing = reversingEntries(book);
    for (const entry of book.entries) {
      if (entry.tags?.includes("closing") || reversing.has(entry.id)) continue;
      entry.lines.forEach((line, index) => {
        const account = chart.get(line.account);
        if (!account || account.eitherSide || (account.type !== "revenue" && account.type !== "expense")) return;
        const normal = account.normal === "debit" ? "dr" : "cr";
        if (line.side === normal) return;
        // Clearing an account that can fall on either side into the income statement, as when
        // overapplied overhead or a favourable variance is closed to Cost of Goods Sold.
        const other = line.side === "dr" ? "cr" : "dr";
        if (entry.lines.some((l) => l.side === other && chart.get(l.account)?.eitherSide)) return;
        const verb = line.side === "dr" ? "debited" : "credited";
        const kind = account.type === "revenue" ? "Revenue accounts are" : "Expense accounts are";
        out.push({
          message: `${account.name} is ${verb} here. ${kind} usually only ${verb} when closing the books.`,
          target: lineTarget(entry, index, line.source?.account),
        });
      });
    }
    return out;
  },
};

const zeroAmount: Rule<Book> = {
  code: "zero-amount",
  severity: "warning",
  check(book) {
    const out: RuleFinding[] = [];
    for (const entry of book.entries) {
      entry.lines.forEach((line, index) => {
        if (line.amount !== 0 || line.blank) return;
        out.push({ message: "This amount is zero", target: lineTarget(entry, index, line.source?.amount ?? line.source?.line) });
      });
    }
    return out;
  },
};

const inferredAmount: Rule<Book> = {
  code: "inferred-amount",
  severity: "hint",
  check(book) {
    const out: RuleFinding[] = [];
    for (const entry of book.entries) {
      entry.lines.forEach((line, index) => {
        if (!line.inferred) return;
        out.push({
          message: `Filled in as ${dollars(line.amount)} to balance the entry`,
          target: lineTarget(entry, index),
          fixes: [{ label: "Write the amount in", apply: (b) => withLine(b, entry.id, index, (l) => written(l)) }],
        });
      });
    }
    return out;
  },
};

const outsidePeriod: Rule<Book> = {
  code: "outside-period",
  severity: "hint",
  check(book) {
    const period = book.period;
    if (!period) return [];
    return book.entries
      .filter((e) => e.date && (e.date < period.start || e.date > period.end))
      .map((entry) => ({
        message: `This entry is dated ${showDate(entry.date!)}, outside the book's period (${showDate(period.start)} to ${showDate(period.end)})`,
        target: entryTarget(entry),
      }));
  },
};

const inferredCashSection: Rule<Book> = {
  code: "inferred-cash-section",
  severity: "hint",
  check(book, { settings }) {
    const out: RuleFinding[] = [];
    const byId = new Map(book.entries.map((e) => [e.id, e]));
    for (const [id, placed] of cashSections(book, settings)) {
      if (!placed.inferred) continue;
      const entry = byId.get(id)!;
      const because = !placed.basis
        ? ""
        : placed.via
          ? ` because the ${placed.via.name} it settles was for ${placed.basis.name}`
          : ` because of ${placed.basis.name}`;
      const shares = placed.shares.map((s) => `${dollars(Math.abs(s.amount))} under ${s.section} activities`);
      const order = [placed.section, ...cashFlowSections.filter((s) => s !== placed.section)];
      out.push({
        message:
          shares.length > 1
            ? `This entry has no cash flow tag, so its cash is split by its lines: ${shares.slice(0, -1).join(", ")} and ${shares.at(-1)}`
            : `This entry has no cash flow tag, so it's shown under ${placed.section} activities${because}`,
        target: entryTarget(entry),
        fixes: order.map((section) => ({
          label: `Tag it [${section}]`,
          apply: (b: Book) => ({
            ...b,
            entries: b.entries.map((e) => (e.id === id ? { ...e, tags: [...(e.tags ?? []), section] } : e)),
          }),
        })),
      });
    }
    return out;
  },
};

/** The book rules, in the order the plan lists them. Packs add theirs by passing a longer array. */
export const bookRules: readonly Rule<Book>[] = [
  unbalancedEntry,
  unknownAccount,
  singleLineEntry,
  ambiguousBlank,
  abnormalBalance,
  oddSide,
  zeroAmount,
  inferredAmount,
  outsidePeriod,
  inferredCashSection,
  depreciationMismatch,
];

/** Core's book rules, then those of every registered pack. */
export function allBookRules(): readonly Rule<Book>[] {
  const packs = registeredPacks();
  return packs.length ? [...bookRules, ...packs.flatMap((p) => p.bookRules ?? [])] : bookRules;
}

/**
 * Checks a book and returns its findings, in text order. Never changes the
 * book and never refuses one. Severities come from `diagnostics.*`.
 */
export function diagnose(
  book: Book,
  settings: EntrypadSettings = defaultSettings(),
  rules: readonly Rule<Book>[] = allBookRules(),
): Diagnostic[] {
  return runRules(book, rules, settings);
}

/**
 * Checks the models a file holds (a pack's blocks), each with the book and
 * the other models beside it, using the rules of the pack that read it.
 * Findings come back in text order.
 */
export function diagnoseModels(
  models: readonly Model[],
  book: Book,
  settings: EntrypadSettings = defaultSettings(),
): Diagnostic[] {
  const packs = registeredPacks();
  const out: Diagnostic[] = [];
  for (const model of models) {
    const rules = packs.find((p) => p.id === model.pack)?.modelRules ?? [];
    out.push(...runRules({ model, book, models }, rules, settings));
  }
  const at = (d: Diagnostic) => d.target.source?.from ?? Infinity;
  return out.map((d, i) => [d, i] as const).sort(([a, i], [b, j]) => at(a) - at(b) || i - j).map(([d]) => d);
}
