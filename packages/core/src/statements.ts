import { accountGroups, effectiveGroup, isGroupFor } from "./groups.js";
import type { AccountGroup } from "./groups.js";
import { registeredPacks } from "./packs.js";
import type { BalanceSheetAt } from "./packs.js";
import { OPENING_ENTRY_ID } from "./parse/parse.js";
import type { Account, AccountType, Book, Entry } from "./types.js";
import { entriesUpTo, ledger, memo } from "./views.js";
import type { At } from "./views.js";

/** One account on the trial balance. Exactly one of `debit` and `credit` is non-zero. */
export interface TrialBalanceRow {
  account: Account;
  /** Integer cents. */
  debit: number;
  credit: number;
}

export interface TrialBalance {
  /**
   * Every account with a balance: assets, liabilities, equity, revenue and
   * expenses, each contra account straight after the account it offsets,
   * and otherwise in chart order. Accounts that net to zero are left out.
   */
  rows: TrialBalanceRow[];
  debits: number;
  credits: number;
  balanced: boolean;
}

/** One account on a statement. */
export interface StatementLine {
  account: Account;
  /**
   * Integer cents, signed so that it adds to the section total: a contra
   * account such as accumulated depreciation is negative.
   */
  amount: number;
  /** What the line is called when it isn't the account's name: "Bank overdraft" for overdrawn cash shown as a liability. */
  label?: string;
  /** Every account the line nets together, when there are several; `account` is the first of them. */
  accounts?: Account[];
  /**
   * Set on a line that shows part of an account's balance (see
   * `Pack.balanceSheetParts`): a key unique among the statement's lines,
   * since such an account can have several. Other lines are keyed by
   * `account.id`.
   */
  key?: string;
  /** Among the indirect method's adjustments, set on a line of depreciation or amortisation (see `IndirectOperating.depreciationAndAmortization`). */
  depreciation?: true;
}

export interface StatementSection {
  /** The group the section is named after. */
  id: AccountGroup;
  /** Accounts with a non-zero amount, by group and then in chart order. */
  lines: StatementLine[];
  total: number;
}

/**
 * A multi-step income statement. Closing entries are left out, so the
 * statement shows the period's activity whether or not the books are closed.
 */
export interface IncomeStatement {
  revenue: StatementSection;
  costOfSales: StatementSection;
  /** Revenue less cost of sales. */
  grossProfit: number;
  operatingExpenses: StatementSection;
  /** Gross profit less operating expenses. */
  operatingIncome: number;
  otherRevenue: StatementSection;
  otherExpenses: StatementSection;
  incomeBeforeTaxes: number;
  incomeTaxes: StatementSection;
  netIncome: number;
  /** Revenue and other revenue together. */
  revenues: number;
  /** Every expense section together. */
  expenses: number;
}

export interface RetainedEarningsStatement {
  /**
   * The retained earnings accounts' opening balance, from `open` lines, plus
   * any credit to them outside closing entries, such as a correction of an
   * earlier year.
   */
  beginning: number;
  netIncome: number;
  /**
   * Dividends declared in the period, outside closing entries: the dividends
   * accounts' activity, and debits straight to retained earnings.
   */
  dividends: number;
  /** Beginning plus net income less dividends. */
  ending: number;
}

/**
 * A classified balance sheet. Registered packs can show part of an
 * account's balance on a line of its own in another section, such as a
 * loan's long-term portion under long-term liabilities (see
 * `Pack.balanceSheetParts` and the `balanceSheet.splitBalances` setting).
 */
export interface BalanceSheet {
  /** Current assets (cash first), investments, property, plant, and equipment, and so on. Empty sections are left out. */
  assets: StatementSection[];
  totalAssets: number;
  /** Current liabilities (bank overdrafts first, short-term debt included), then long-term liabilities. Empty sections are left out. */
  liabilities: StatementSection[];
  totalLiabilities: number;
  contributedCapital: StatementSection;
  /** Ending retained earnings from the statement of retained earnings, so income not yet closed is included. */
  retainedEarnings: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
  /** True when total assets equal total liabilities and equity. */
  balanced: boolean;
}

const groupOrder = new Map<string, number>(accountGroups.map((g, i) => [g.id, i]));

/** The statement group of every account, worked out once per chart. */
const groupCache = new WeakMap<readonly Account[], Map<string, AccountGroup>>();
export function groupsOf(chart: readonly Account[]): Map<string, AccountGroup> {
  let groups = groupCache.get(chart);
  if (!groups) groupCache.set(chart, (groups = new Map(chart.map((a) => [a.id, effectiveGroup(a, chart)]))));
  return groups;
}

export const isClosing = (entry: Entry) => entry.tags?.includes("closing") ?? false;

/** Debits less credits for each account, over the given entries. */
function netByAccount(entries: readonly Entry[]): Map<string, number> {
  const net = new Map<string, number>();
  for (const entry of entries) {
    for (const line of entry.lines) net.set(line.account, (net.get(line.account) ?? 0) + (line.side === "dr" ? line.amount : -line.amount));
  }
  return net;
}

/**
 * The accounts in the given groups as one section. `sign` is 1 for
 * debit-balance sections (assets, expenses) and -1 for the others.
 */
function section(book: Book, net: Map<string, number>, id: AccountGroup, groups: readonly AccountGroup[], sign: 1 | -1): StatementSection {
  const groupOf = groupsOf(book.chart);
  const lines: StatementLine[] = [];
  for (const account of book.chart) {
    if (!groups.includes(groupOf.get(account.id)!)) continue;
    const amount = sign * (net.get(account.id) ?? 0);
    if (amount !== 0) lines.push({ account, amount });
  }
  // Array sort is stable, so chart order holds within each group.
  lines.sort((a, b) => groupOrder.get(groupOf.get(a.account.id)!)! - groupOrder.get(groupOf.get(b.account.id)!)!);
  return { id, lines, total: lines.reduce((sum, l) => sum + l.amount, 0) };
}

const typeOrder: readonly AccountType[] = ["asset", "liability", "equity", "revenue", "expense"];

/** The trial balance order of every account, worked out once per chart. */
const trialBalanceOrderCache = new WeakMap<readonly Account[], Account[]>();

/**
 * The chart in trial balance order: by type (assets, liabilities, equity,
 * revenue, expenses), each contra account straight after the account it
 * offsets, and otherwise in chart order. Accounts declared with `account`
 * lines are added to the end of the chart, so this puts them in their type's
 * place, as an account number would.
 */
function trialBalanceOrder(chart: readonly Account[]): Account[] {
  let order = trialBalanceOrderCache.get(chart);
  if (order) return order;
  const byId = new Map(chart.map((a) => [a.id, a]));
  // A contra account goes after the account it offsets when that is of the same type.
  const baseOf = (a: Account) => {
    const base = a.contraOf === undefined ? undefined : byId.get(a.contraOf);
    return base && base !== a && base.type === a.type ? base : undefined;
  };
  const contras = new Map<string, Account[]>();
  for (const a of chart) {
    const base = baseOf(a);
    if (base) contras.set(base.id, [...(contras.get(base.id) ?? []), a]);
  }
  order = [];
  const placed = new Set<string>();
  const place = (a: Account) => {
    if (placed.has(a.id)) return;
    placed.add(a.id);
    order!.push(a);
    for (const c of contras.get(a.id) ?? []) place(c);
  };
  for (const type of typeOrder) {
    for (const a of chart) if (a.type === type && !baseOf(a)) place(a);
    // Contra accounts that offset each other in a circle have no base to follow: they keep their chart place.
    for (const a of chart) if (a.type === type) place(a);
  }
  trialBalanceOrderCache.set(chart, order);
  return order;
}

/**
 * Every account's balance in a debit or a credit column, after the first
 * `at` entries, in trial balance order (see `trialBalanceOrder`). Closing
 * entries count, so after closing this is the post-closing trial balance.
 */
export const trialBalance = memo((book: Book, at: At): TrialBalance => {
  const rows: TrialBalanceRow[] = [];
  let debits = 0;
  let credits = 0;
  const ledgers = ledger(book, at);
  for (const { account, debits: dr, credits: cr } of trialBalanceOrder(book.chart).map((a) => ledgers.get(a.id)!)) {
    const net = dr - cr;
    if (net === 0) continue;
    rows.push({ account, debit: Math.max(net, 0), credit: Math.max(-net, 0) });
    if (net > 0) debits += net;
    else credits -= net;
  }
  return { rows, debits, credits, balanced: debits === credits };
});

/** The income statement for the first `at` entries, leaving out closing entries. */
export const incomeStatement = memo((book: Book, at: At): IncomeStatement => {
  const net = netByAccount(entriesUpTo(book, at).filter((e) => !isClosing(e)));
  const revenue = section(book, net, "revenue", ["revenue"], -1);
  const costOfSales = section(book, net, "cost-of-sales", ["cost-of-sales"], 1);
  const operatingExpenses = section(book, net, "operating-expenses", ["operating-expenses"], 1);
  const otherRevenue = section(book, net, "other-revenue", ["other-revenue"], -1);
  const otherExpenses = section(book, net, "other-expenses", ["other-expenses"], 1);
  const incomeTaxes = section(book, net, "income-taxes", ["income-taxes"], 1);
  const grossProfit = revenue.total - costOfSales.total;
  const operatingIncome = grossProfit - operatingExpenses.total;
  const incomeBeforeTaxes = operatingIncome + otherRevenue.total - otherExpenses.total;
  return {
    revenue,
    costOfSales,
    grossProfit,
    operatingExpenses,
    operatingIncome,
    otherRevenue,
    otherExpenses,
    incomeBeforeTaxes,
    incomeTaxes,
    netIncome: incomeBeforeTaxes - incomeTaxes.total,
    revenues: revenue.total + otherRevenue.total,
    expenses: costOfSales.total + operatingExpenses.total + otherExpenses.total + incomeTaxes.total,
  };
});

/**
 * Beginning retained earnings, plus net income, less dividends. Closing
 * entries are left out throughout: they only move net income and dividends
 * into retained earnings, which this statement already does.
 *
 * Outside closing entries, a debit to a retained earnings account is a
 * dividend declared straight against it, so it counts with dividends; a
 * credit, such as a correction of an earlier year, counts towards the
 * beginning balance, as a restated opening balance would.
 */
export const retainedEarnings = memo((book: Book, at: At): RetainedEarningsStatement => {
  const groupOf = groupsOf(book.chart);
  let beginning = 0;
  let dividends = 0;
  for (const entry of entriesUpTo(book, at)) {
    if (isClosing(entry)) continue;
    for (const line of entry.lines) {
      const group = groupOf.get(line.account);
      const debit = line.side === "dr" ? line.amount : -line.amount;
      if (group === "dividends") dividends += debit;
      else if (group === "retained-earnings") {
        if (line.side === "cr" || entry.id === OPENING_ENTRY_ID) beginning -= debit;
        else dividends += debit;
      }
    }
  }
  const { netIncome } = incomeStatement(book, at);
  return { beginning, netIncome, dividends, ending: beginning + netIncome - dividends };
});

/**
 * The date a balance sheet is drawn up at: the end of the book's period, or
 * of its last dated entry when it has no period. While stepping through, the
 * date of the latest dated entry shown, or the start of the period (or the
 * first dated entry) before there is one. Undefined when nothing is dated.
 */
export function statementDate(book: Book, at?: number): string | undefined {
  const dated = (entries: readonly Entry[]) => entries.map((e) => e.date).filter((d): d is string => d !== undefined);
  if (at === undefined || at >= book.entries.length) return book.period?.end ?? dated(book.entries).at(-1);
  return dated(book.entries.slice(0, Math.max(0, Math.floor(at)))).at(-1) ?? book.period?.start ?? dated(book.entries)[0];
}

/** A balance sheet line and the group that places it. */
interface Placed {
  line: StatementLine;
  group: AccountGroup;
  /** For a part shown in a group of the other type, what it takes off its own account's line, signed as that line is. */
  own?: number;
}

/** Debit-balance types add to their sections as debits, the rest as credits. */
const sheetSign = (type: AccountType): 1 | -1 => (type === "asset" ? 1 : -1);

/**
 * Every account on the balance sheet as a line, in chart order, with the
 * parts registered packs show apart (see `Pack.balanceSheetParts`). A part
 * is left out unless its account is an asset or liability in the chart, its
 * group is an asset or liability group, and its amount is a whole number of
 * cents above zero; parts never take more than the account's balance on its
 * normal side, and what they leave stays on the account's own line. A part
 * in a group of the other type, such as a deferred tax asset offset against
 * a deferred tax liability, reduces that side: it is taken off the asset's
 * side and off the liability's side alike, so the sheet still balances.
 */
function placedLines(book: Book, at: At, net: ReadonlyMap<string, number>): Placed[] {
  const groupOf = groupsOf(book.chart);
  const byId = new Map(book.chart.map((a) => [a.id, a]));
  const balance = (id: string) => {
    const account = byId.get(id);
    const n = net.get(id) ?? 0;
    return account ? (account.normal === "debit" ? n : -n) : 0;
  };
  const parts = new Map<string, Placed[]>();
  const packs = book.settings.splitBalances === false ? [] : registeredPacks().filter((p) => p.balanceSheetParts);
  if (packs.length) {
    const date = statementDate(book, at);
    const where: BalanceSheetAt = { ...(date !== undefined && { date }), balance };
    const left = new Map<string, number>();
    for (const part of packs.flatMap((p) => p.balanceSheetParts!(book, where))) {
      const account = byId.get(part.account);
      if (!account || (account.type !== "asset" && account.type !== "liability")) continue;
      const side: AccountType | undefined = isGroupFor("asset", part.group) ? "asset" : isGroupFor("liability", part.group) ? "liability" : undefined;
      if (!side || !Number.isInteger(part.amount) || part.amount <= 0) continue;
      const room = left.get(account.id) ?? Math.max(0, balance(account.id));
      const amount = Math.min(part.amount, room);
      if (amount <= 0) continue;
      left.set(account.id, room - amount);
      const slug = part.label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const debit = account.normal === "debit" ? amount : -amount;
      const line: StatementLine = { account, amount: sheetSign(side) * debit, label: part.label, key: `${account.id}#${part.group}#${slug}` };
      parts.set(account.id, [...(parts.get(account.id) ?? []), { line, group: part.group, own: sheetSign(account.type) * debit }]);
    }
  }
  const out: Placed[] = [];
  for (const account of book.chart) {
    const own = parts.get(account.id) ?? [];
    const amount = sheetSign(account.type) * (net.get(account.id) ?? 0) - own.reduce((sum, p) => sum + (p.own ?? p.line.amount), 0);
    if (amount !== 0) out.push({ line: { account, amount }, group: groupOf.get(account.id)! });
    out.push(...own);
  }
  return out;
}

/**
 * The placed lines in the given groups as one section, by group and then in
 * chart order. Parts with the same name in the same group are shown as one
 * line, which lists their accounts.
 */
function sheetSection(placed: readonly Placed[], id: AccountGroup, groups: readonly AccountGroup[]): StatementSection {
  const lines: StatementLine[] = [];
  const joined = new Map<string, number>();
  const inSection = placed.filter((p) => groups.includes(p.group));
  // Array sort is stable, so chart order holds within each group.
  inSection.sort((a, b) => groupOrder.get(a.group)! - groupOrder.get(b.group)!);
  for (const { line, group } of inSection) {
    if (!line.key) {
      lines.push(line);
      continue;
    }
    const name = `${group}#${line.label}`;
    const at = joined.get(name);
    if (at === undefined) {
      joined.set(name, lines.length);
      lines.push(line);
      continue;
    }
    const first = lines[at]!;
    const accounts = [...(first.accounts ?? [first.account])];
    if (!accounts.includes(line.account)) accounts.push(line.account);
    lines[at] = { ...first, amount: first.amount + line.amount, ...(accounts.length > 1 && { accounts }) };
  }
  const shown = lines.filter((l) => l.amount !== 0);
  return { id, lines: shown, total: shown.reduce((sum, l) => sum + l.amount, 0) };
}

/**
 * The classified balance sheet after the first `at` entries. Retained
 * earnings come from the statement of retained earnings, so the sheet
 * balances before closing as well as after, as the equation does.
 * Overdrawn cash is a current liability (see `withOverdrafts`), and packs
 * can show parts of a balance apart (see `placedLines`).
 */
export const balanceSheet = memo((book: Book, at: At): BalanceSheet => {
  const net = new Map<string, number>();
  for (const [id, row] of ledger(book, at)) net.set(id, row.debits - row.credits);
  const placed = placedLines(book, at, net);
  const [currentAssets, currentLiabilities] = withOverdrafts(
    book,
    sheetSection(placed, "current-assets", ["cash", "current-assets"]),
    sheetSection(placed, "current-liabilities", ["current-liabilities", "short-term-debt"]),
  );
  const assets = [
    currentAssets,
    sheetSection(placed, "investments", ["investments"]),
    sheetSection(placed, "property-plant-equipment", ["property-plant-equipment"]),
    sheetSection(placed, "intangible-assets", ["intangible-assets"]),
    sheetSection(placed, "other-assets", ["other-assets"]),
  ].filter((s) => s.lines.length);
  const liabilities = [currentLiabilities, sheetSection(placed, "long-term-liabilities", ["long-term-liabilities"])].filter((s) => s.lines.length);
  const contributedCapital = section(book, net, "contributed-capital", ["contributed-capital"], -1);
  const re = retainedEarnings(book, at).ending;
  const totalAssets = assets.reduce((sum, s) => sum + s.total, 0);
  const totalLiabilities = liabilities.reduce((sum, s) => sum + s.total, 0);
  const totalEquity = contributedCapital.total + re;
  const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;
  return {
    assets,
    totalAssets,
    liabilities,
    totalLiabilities,
    contributedCapital,
    retainedEarnings: re,
    totalEquity,
    totalLiabilitiesAndEquity,
    balanced: totalAssets === totalLiabilitiesAndEquity,
  };
});

const OVERDRAFT = "Bank overdraft";

/**
 * Takes overdrawn cash out of current assets and shows it as a bank
 * overdraft, first among the current liabilities: under US GAAP, cash
 * overdrawn at the bank is a liability, not negative cash. With the
 * `balanceSheet.overdrafts` setting at `per-account` (the default), each
 * cash account with a credit balance is taken out on its own, since accounts
 * at different banks can't be offset; when several are, each line names its
 * account. With `net`, the cash accounts are offset against each other, as
 * accounts at one bank with a right of offset can be, and only a negative
 * total is shown, as one overdraft.
 */
function withOverdrafts(book: Book, current: StatementSection, owed: StatementSection): [StatementSection, StatementSection] {
  const groupOf = groupsOf(book.chart);
  // A part of a cash account's balance shown apart (see `Pack.balanceSheetParts`) stays where it is.
  const cash = current.lines.filter((l) => groupOf.get(l.account.id) === "cash" && !l.key);
  const net = book.settings.overdrafts === "net";
  const cashTotal = cash.reduce((sum, l) => sum + l.amount, 0);
  const overdrawn = net ? (cashTotal < 0 ? cash : []) : cash.filter((l) => l.amount < 0);
  if (!overdrawn.length) return [current, owed];
  const several = overdrawn.length > 1;
  const overdrafts: StatementLine[] = net
    ? [{ account: overdrawn[0]!.account, amount: -cashTotal, label: OVERDRAFT, ...(several && { accounts: overdrawn.map((l) => l.account) }) }]
    : overdrawn.map((l) => ({ account: l.account, amount: -l.amount, label: several ? `${OVERDRAFT}, ${l.account.name}` : OVERDRAFT }));
  const assets = current.lines.filter((l) => !overdrawn.includes(l));
  const liabilities = [...overdrafts, ...owed.lines];
  const total = (lines: readonly StatementLine[]) => lines.reduce((sum, l) => sum + l.amount, 0);
  return [
    { ...current, lines: assets, total: total(assets) },
    { ...owed, lines: liabilities, total: total(liabilities) },
  ];
}
