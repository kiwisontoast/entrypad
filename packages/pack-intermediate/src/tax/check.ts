/**
 * The deferred tax checks: `deferred-tax-mismatch` compares the book's year
 * end with the block, `deferred-tax-allowance` flags an allowance above the
 * asset it reduces (decision 56), and `deferred-tax-loss` flags negative
 * taxable income, which is shown as a refund since carryforwards aren't
 * modelled (decision 57).
 */
import { formatCents, OPENING_ENTRY_ID } from "@entrypad/core";
import type { Book, Diagnostic, Entry, Line, Model, ModelSubject, Rule, RuleFinding } from "@entrypad/core";
import { deferredTax, deferredTaxModels } from "./deferred.js";
import type { DeferredTaxResult } from "./deferred.js";
import type { DeferredTaxInputs, TaxAccounts } from "./read.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** An ISO date as users read it: December 31, 2026. */
const longDate = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
/** Signed dollars with cents for a message: $1,260.00 or -$84.00. */
export const usd = (cents: number) => `${cents < 0 ? "-" : ""}$${formatCents(Math.abs(cents), 2)}`;

const isTax = (m: Model): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax";

/** The block's figures, worked out once per model, book and settings for all three rules. */
const results = new WeakMap<Model, { book: Book; settings: unknown; result: DeferredTaxResult }>();
function resultOf(model: Model<DeferredTaxInputs>, book: Book, settings: Parameters<typeof deferredTax>[2]): DeferredTaxResult {
  const cached = results.get(model);
  if (cached && cached.book === book && cached.settings === settings) return cached.result;
  const result = deferredTax(model.data, book, settings);
  results.set(model, { book, settings, result });
  return result;
}

/** A figure the mismatch check compares: the block's and the book's, in the account the block names. */
interface Compared {
  part: keyof TaxAccounts;
  label: string;
  block: number;
  book: number;
}

/**
 * For the block year the book's period ends in, the book's balances in the
 * deferred tax liability, asset and allowance accounts at the period end,
 * and its income tax expense for the period, against the block's gross
 * liability, gross asset, allowance and total tax expense. A book that
 * keeps one net account (a balance in at most one of the three), as the
 * balance sheet presents it (ASU 2015-17), is compared on the net figure
 * instead when its gross figures differ. A book with no entries isn't
 * compared, and neither is a book whose year two blocks cover with any
 * account in common. The fix adds one year-end entry that moves each
 * account (or the one net account) to the block's figure, any difference
 * left over going to the income taxes payable account (the current tax not
 * yet recorded).
 */
export const deferredTaxMismatch: Rule<ModelSubject> = {
  code: "deferred-tax-mismatch",
  severity: "hint",
  check({ model, book, models }, { settings }) {
    if (!isTax(model)) return [];
    const period = book.period;
    if (!period || !book.entries.some((e) => e.id !== OPENING_ENTRY_ID)) return [];
    const year = Number(period.end.slice(0, 4));
    const inputs = model.data;
    if (year < inputs.firstYear || year > inputs.lastYear) return [];
    const accounts = inputs.accounts;
    const ids = Object.values(accounts);
    const shared = deferredTaxModels(models).some(
      (m) => m !== model && year >= m.data.firstYear && year <= m.data.lastYear && Object.values(m.data.accounts).some((a) => ids.includes(a)),
    );
    if (shared) return [];

    const figures = resultOf(model, book, settings).years[year - inputs.firstYear]!;
    // Debits less credits by account: balances to the period end, and the period's activity outside closing entries.
    const balances = new Map<string, number>();
    const activity = new Map<string, number>();
    for (const entry of book.entries) {
      const inBalance = entry.date === undefined || entry.date <= period.end;
      const inPeriod = entry.id !== OPENING_ENTRY_ID && entry.date !== undefined && entry.date >= period.start && entry.date <= period.end && !entry.tags?.includes("closing");
      for (const line of entry.lines) {
        const net = line.side === "dr" ? line.amount : -line.amount;
        if (inBalance) balances.set(line.account, (balances.get(line.account) ?? 0) + net);
        if (inPeriod) activity.set(line.account, (activity.get(line.account) ?? 0) + net);
      }
    }
    const credit = (id: string) => -(balances.get(id) ?? 0);
    const debit = (id: string) => balances.get(id) ?? 0;
    const name = (id: string) => book.chart.find((a) => a.id === id)?.name ?? id;

    const deferred: Compared[] = [
      { part: "liability", label: "the deferred tax liability", block: figures.liability, book: credit(accounts.liability) },
      { part: "asset", label: "the deferred tax asset", block: figures.asset, book: debit(accounts.asset) },
      { part: "allowance", label: "the valuation allowance", block: figures.allowance, book: credit(accounts.allowance) },
    ];
    const expense: Compared = { part: "expense", label: `income tax expense for ${year}`, block: figures.total, book: activity.get(accounts.expense) ?? 0 };
    const grossDiffer = deferred.filter((c) => c.block !== c.book);
    // A book with a balance in at most one of the deferred tax accounts may keep one net account (ASU 2015-17).
    const used = deferred.filter((c) => (balances.get(accounts[c.part]) ?? 0) !== 0);
    const oneAccount = used.length <= 1;
    const bookNet = credit(accounts.liability) - debit(accounts.asset) + credit(accounts.allowance);
    const deferredOk = !grossDiffer.length || (oneAccount && bookNet === figures.net);
    // Read the book as keeping one net account, and report the net figure, only when that account's balance isn't
    // its own gross figure (then the book looks gross, with the other accounts not yet recorded) and the block has
    // more than one gross figure (otherwise net and gross say the same).
    const single = used.length === 1 ? used[0]! : undefined;
    const netMode = !deferredOk && single !== undefined && single.book !== single.block && deferred.filter((c) => c.block !== 0).length > 1;
    const expenseDiffers = expense.block !== expense.book;
    if (deferredOk && !expenseDiffers) return [];

    const date = longDate(period.end);
    const said = (c: Compared) => `${c.label} is ${usd(c.block)}, and the book's ${name(accounts[c.part])} shows ${usd(c.book)}`;
    const netSaid = () => {
      const what = figures.net >= 0 ? `the net deferred tax liability is ${usd(figures.net)}` : `the net deferred tax asset is ${usd(-figures.net)}`;
      return `${what}, and the book's ${name(accounts[single!.part])} shows ${usd(single!.book)}`;
    };
    const parts = [...(deferredOk ? [] : netMode ? [netSaid()] : grossDiffer.map(said)), ...(expenseDiffers ? [said(expense)] : [])];
    // Debits positive: the expense and the asset are debited, the liability, the allowance and the payable credited.
    const moves: [string, number][] = [[accounts.expense, expense.block - expense.book]];
    if (netMode) moves.push([accounts[single!.part], -(figures.net - bookNet)]);
    else if (!deferredOk) {
      const delta = (part: keyof TaxAccounts) => {
        const c = deferred.find((x) => x.part === part)!;
        return c.block - c.book;
      };
      moves.push([accounts.asset, delta("asset")], [accounts.liability, -delta("liability")], [accounts.allowance, -delta("allowance")]);
    }
    const payable = -moves.reduce((s, [, m]) => s + m, 0);
    moves.push([accounts.payable, payable]);
    const lines: Line[] = moves.filter(([, m]) => m !== 0).map(([account, m]) => ({ account, side: m > 0 ? "dr" : "cr", amount: Math.abs(m) }));
    const fixes: Diagnostic["fixes"] =
      lines.length >= 2
        ? [
            {
              label: `Add an entry on ${date} for the difference`,
              apply: (b: Book) => {
                const taken = new Set(b.entries.map((e) => e.id));
                const base = `deferred-tax-${period.end.slice(0, 7)}`;
                let id = base;
                for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
                const entry: Entry = { id, date: period.end, memo: `Record income taxes for ${year}`, tags: ["adjusting"], lines };
                return { ...b, entries: [...b.entries, entry] };
              },
            },
          ]
        : [];
    const finding: RuleFinding = {
      message: `At ${date}, ${parts.join("; ")}`,
      target: { account: accounts[deferredOk ? "expense" : netMode ? single!.part : grossDiffer[0]!.part], source: inputs.sources.header },
      ...(fixes.length && { fixes }),
    };
    return [finding];
  },
};

/** An allowance above the gross deferred tax asset it reduces, in any year. */
export const deferredTaxAllowance: Rule<ModelSubject> = {
  code: "deferred-tax-allowance",
  severity: "warning",
  check({ model, book }, { settings }) {
    if (!isTax(model) || !model.data.allowance) return [];
    const allowance = model.data.allowance;
    return resultOf(model, book, settings).years.flatMap((y, i) =>
      y.allowance > y.asset
        ? [
            {
              message: `The valuation allowance at the end of ${y.year} (${usd(y.allowance)}) is more than the gross deferred tax asset it reduces (${usd(y.asset)})`,
              target: { source: allowance.amounts.sources[i]! },
            },
          ]
        : [],
    );
  },
};

/** Negative taxable income in a year: shown as a refund, since loss carryforwards aren't modelled. */
export const deferredTaxLoss: Rule<ModelSubject> = {
  code: "deferred-tax-loss",
  severity: "warning",
  check({ model, book }, { settings }) {
    if (!isTax(model)) return [];
    const pretax = model.data.pretax;
    return resultOf(model, book, settings).years.flatMap((y, i) =>
      y.taxableIncome < 0
        ? [
            {
              message: `Taxable income for ${y.year} is ${usd(y.taxableIncome)}, so current tax is shown as a refund of ${usd(-y.current)}. Loss carryforwards and carrybacks aren't modeled.`,
              target: { source: pretax.sources[i]! },
            },
          ]
        : [],
    );
  },
};

export const taxRules: readonly Rule<ModelSubject>[] = [deferredTaxMismatch, deferredTaxAllowance, deferredTaxLoss];
