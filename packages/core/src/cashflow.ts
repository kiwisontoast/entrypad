import type { AccountGroup } from "./groups.js";
import { packsVersion, registeredPacks } from "./packs.js";
import type { CashFlowAdjustmentKind, CashFlowLine, CashFlowNature } from "./packs.js";
import { OPENING_ENTRY_ID } from "./parse/parse.js";
import { defaultSettings } from "./settings.js";
import type { EntrypadSettings } from "./settings.js";
import { groupsOf, incomeStatement, isClosing } from "./statements.js";
import type { StatementLine } from "./statements.js";
import type { Account, Book, Entry, EntryTag } from "./types.js";
import { entriesUpTo, memo } from "./views.js";
import type { At } from "./views.js";

export type CashFlowSection = "operating" | "investing" | "financing";
export type CashFlowMethod = "direct" | "indirect";

export const cashFlowSections: readonly CashFlowSection[] = ["operating", "investing", "financing"];

/** One section's part of an entry's cash. */
export interface CashShare {
  section: CashFlowSection;
  /** Integer cents: positive for cash received, negative for cash paid. */
  amount: number;
  /** For an inferred investing or financing share, the account that decided it. */
  basis?: Account;
  /**
   * When the basis comes from the earlier entry that created a current
   * balance this entry settles, the current account: Accounts Payable, say,
   * for equipment bought on account and paid for here.
   */
  via?: Account;
}

/** How an entry that moves cash is placed on the cash flow statement. */
export interface CashSection {
  /** The section with the largest share of the entry's cash: all of it, unless `shares` has more than one. */
  section: CashFlowSection;
  /** False when a tag on the entry chose the section. */
  inferred: boolean;
  /** The largest share's basis, as in `shares`. */
  basis?: Account;
  /** The largest share's via, as in `shares`. */
  via?: Account;
  /** The entry's cash by section, in statement order. One share, unless the entry's lines split it. */
  shares: CashShare[];
}

/**
 * A class of operating cash receipts or payments, as the direct method
 * presents operating activities (ASC 230-10-45-25). Cash paid to suppliers
 * and employees is one class, or two with `cashFlow.suppliersAndEmployees`
 * set to `separate`.
 */
export type OperatingCashClass =
  | "customers"
  | "interest-and-dividends-received"
  | "other-receipts"
  | "suppliers-and-employees"
  | "suppliers"
  | "employees"
  | "interest-paid"
  | "income-taxes-paid"
  | "other-payments";

/** The classes in the order the statement lists them: receipts, then payments, in the order ASC 230-10-45-25 gives them. */
export const operatingCashClasses: readonly OperatingCashClass[] = [
  "customers",
  "interest-and-dividends-received",
  "other-receipts",
  "suppliers-and-employees",
  "suppliers",
  "employees",
  "interest-paid",
  "income-taxes-paid",
  "other-payments",
];

/** Each class's line on the statement. */
export const operatingCashClassLabels: Record<OperatingCashClass, string> = {
  customers: "Cash received from customers",
  "interest-and-dividends-received": "Interest and dividends received",
  "other-receipts": "Other operating cash received",
  "suppliers-and-employees": "Cash paid to suppliers and employees",
  suppliers: "Cash paid to suppliers",
  employees: "Cash paid to employees",
  "interest-paid": "Interest paid",
  "income-taxes-paid": "Income taxes paid",
  "other-payments": "Other operating cash paid",
};

/** One section's part of one entry's cash, as the direct method shows it. */
export interface CashFlowItem extends CashShare {
  entryId: string;
  date?: string;
  memo?: string;
  /** False when a tag on the entry chose the section. */
  inferred: boolean;
  /** True when the entry's cash is split between sections, so the entry has an item in each. */
  split?: boolean;
  /**
   * For operating cash, the class it is in: one of `operatingCashClasses`,
   * or the id of a pack's own line (`Pack.cashFlowClasses`). An entry whose
   * operating cash was for more than one class, such as wages and the
   * interest on a loan paid together, has an item in each.
   */
  class?: string;
}

export interface CashActivity {
  items: CashFlowItem[];
  total: number;
}

/** One class of operating cash on the direct method's statement, with the entries' cash in it. */
export interface CashClass {
  /** One of `operatingCashClasses`, or the id of a pack's own line. */
  class: string;
  /** What the statement calls it: `operatingCashClassLabels`, or the pack line's label. */
  label: string;
  /** Integer cents: positive for cash received, negative for cash paid. */
  total: number;
  /** The entries' cash in this class, in the book's order. */
  items: CashFlowItem[];
}

/** The operating section by the direct method: the entries' cash, and the same cash by class. */
export interface DirectOperating extends CashActivity {
  /**
   * The classes with cash in them, in statement order: `operatingCashClasses`,
   * with any packs' own lines just before other operating cash paid. Their
   * totals add up to `total`.
   */
  classes: CashClass[];
}

/** The operating section by the indirect method: net income adjusted to the cash it brought in. */
export interface IndirectOperating {
  netIncome: number;
  /**
   * Items in net income that didn't move cash, such as depreciation (added
   * back) or the amortisation of a bond discount, and income that belongs
   * to investing or financing, such as a gain on a sale (taken off). Each
   * is signed by its effect on cash. Interest added to a debt's balance, and
   * interest paid out of it later, are listed under the debt, each keyed
   * (`key`) and named (`label`) apart from the debt's other adjustments.
   */
  adjustments: StatementLine[];
  /** Changes in current assets other than cash, from operating activities: an increase is negative. */
  currentAssets: StatementLine[];
  /**
   * Changes in current liabilities other than short-term debt, from
   * operating activities, and in notes given to suppliers for inventory or
   * other current assets: an increase is positive.
   */
  currentLiabilities: StatementLine[];
  /** Equal to the operating total by the direct method. */
  total: number;
  /**
   * The depreciation and amortisation among the adjustments: expenses
   * charged against accumulated depreciation or amortisation, or written
   * off an asset in an entry that moves no cash, and depreciation charged
   * to a current balance such as manufacturing overhead. Integer cents.
   */
  depreciationAndAmortization: number;
}

/**
 * Interest paid and income taxes paid in the period, which US GAAP asks a
 * statement by the indirect method to disclose (ASC 230-10-50-2). Positive
 * for cash paid; negative when refunds came to more than payments.
 */
export interface SupplementalCashFlow {
  /** Cash paid for interest: the direct method's interest paid, made positive. */
  interestPaid: number;
  /** Cash paid for income taxes, net of refunds: the direct method's income taxes paid, made positive. */
  incomeTaxesPaid: number;
}

/**
 * An entry with an investing or financing activity that was settled without
 * cash, in whole or in part: equipment bought with a note, land for stock,
 * bonds converted to stock, or equipment bought on account and not yet paid for.
 */
export interface NonCashActivity {
  entryId: string;
  date?: string;
  memo?: string;
  /** The part settled without cash, in integer cents. */
  amount: number;
}

interface CashFlowBase {
  investing: CashActivity;
  financing: CashActivity;
  /** Operating, investing and financing together. */
  netChange: number;
  /** Cash from the opening balances. */
  beginningCash: number;
  endingCash: number;
  nonCashActivities: NonCashActivity[];
}

export interface DirectCashFlow extends CashFlowBase {
  method: "direct";
  operating: DirectOperating;
  /**
   * The reconciliation of net income to net cash from operating activities,
   * which US GAAP asks for with the direct method in a separate schedule
   * (ASC 230-10-45-30): the indirect method's operating section.
   */
  reconciliation: IndirectOperating;
}

export interface IndirectCashFlow extends CashFlowBase {
  method: "indirect";
  operating: IndirectOperating;
  /** Interest and income taxes paid, disclosed with a statement by the indirect method. */
  supplemental: SupplementalCashFlow;
}

export type CashFlow = DirectCashFlow | IndirectCashFlow;

/** What a line's account means for the cash flow statement. */
type Role = "cash" | "income" | "current" | "investing" | "financing" | "other";

const ROLES: Partial<Record<AccountGroup, Role>> = {
  cash: "cash",
  "current-assets": "current",
  "current-liabilities": "current",
  investments: "investing",
  "property-plant-equipment": "investing",
  "intangible-assets": "investing",
  "short-term-debt": "financing",
  "long-term-liabilities": "financing",
  "contributed-capital": "financing",
  // Outside closing entries, a debit to retained earnings is a dividend.
  "retained-earnings": "financing",
  dividends: "financing",
};

/** Revenue and expense accounts named for a gain or a loss. */
const GAIN_OR_LOSS = /\b(gains?|loss(es)?)\b/i;
/** Liabilities named for a discount or a premium on debt. */
const DISCOUNT_OR_PREMIUM = /\b(discounts?|premiums?)\b/i;
/** Liabilities named for dividends, such as Dividends Payable. */
const DIVIDENDS = /\bdividends?\b/i;

/**
 * What an account's operating cash is for, which decides its class on the
 * direct method's statement: received from or paid to customers, interest
 * and dividends, income taxes, employees, suppliers, or anything else.
 */
type Nature = CashFlowNature | `line:${string}`;

const INTEREST = /\binterest\b/i;
const INTEREST_OR_DIVIDENDS = /\b(interest|dividends?)\b/i;
/** Revenue from lessees and licensees, whom US GAAP counts among customers. */
const RENT_OR_LICENCE = /\b(rents?|rental|leases?|leasing|licen[cs]es?|licensing|royalt(y|ies))\b/i;
const INCOME_TAX = /\bincome[ -]?tax(es)?\b/i;
const TAX = /\btax(es)?\b/i;
const EMPLOYEES = /\b(wages?|salar(y|ies)|payroll|employees?|compensation|withholdings?)\b/i;
/** Current assets that customers owe. */
const FROM_CUSTOMERS = /\b(receivables?|unbilled|contract assets?)\b/i;
/** Current liabilities for cash customers paid ahead. */
const TO_CUSTOMERS = /\b(unearned|deferred revenues?|customers?|contract liabilit(y|ies))\b/i;

/**
 * An account's nature from its role, its statement group and its name (or,
 * for a contra account, its name and its base's). Revenue is from customers,
 * apart from interest and dividends and other revenue, though rent, lease,
 * licence and royalty income is from customers wherever it is; expenses are paid to
 * suppliers, apart from interest, wages and salaries, income taxes, other
 * taxes and other expenses. Receivables and customers' deposits are
 * customers', payables and prepaid amounts suppliers', unless named for
 * interest, wages or income taxes.
 */
function natureOf(account: Account, role: Role, group: AccountGroup | undefined, gainOrLoss: boolean, discountOrPremium: boolean, base?: Account): Nature {
  const name = base ? `${account.name} ${base.name}` : account.name;
  if (role === "income") {
    if (gainOrLoss) return "other";
    if (account.type === "revenue") {
      if (INTEREST_OR_DIVIDENDS.test(name)) return "interest-and-dividends";
      return group === "revenue" || RENT_OR_LICENCE.test(name) ? "customers" : "other";
    }
    if (INTEREST.test(name)) return "interest-and-dividends";
    if (EMPLOYEES.test(name)) return "employees";
    if (group === "income-taxes" || INCOME_TAX.test(name)) return "income-taxes";
    if (TAX.test(name)) return "other";
    return group === "other-expenses" ? "other" : "suppliers";
  }
  if (role === "current") {
    const asset = account.type === "asset";
    if ((asset ? INTEREST_OR_DIVIDENDS : INTEREST).test(name)) return "interest-and-dividends";
    if (EMPLOYEES.test(name)) return "employees";
    if (INCOME_TAX.test(name)) return "income-taxes";
    if ((asset ? FROM_CUSTOMERS : TO_CUSTOMERS).test(name)) return "customers";
    if (TAX.test(name) || DIVIDENDS.test(name)) return "other";
    return "suppliers";
  }
  return discountOrPremium ? "interest-and-dividends" : "other";
}

/** The class of an amount of operating cash of this nature: received when positive, paid when negative. */
function classOf(nature: Nature, amount: number, separate: boolean): string {
  if (nature.startsWith("line:")) return nature.slice("line:".length);
  switch (nature as CashFlowNature) {
    case "customers":
      return "customers";
    case "interest-and-dividends":
      return amount > 0 ? "interest-and-dividends-received" : "interest-paid";
    case "income-taxes":
      return "income-taxes-paid";
    case "employees":
      return separate ? "employees" : "suppliers-and-employees";
    case "suppliers":
      return separate ? "suppliers" : "suppliers-and-employees";
    case "other":
      return amount > 0 ? "other-receipts" : "other-payments";
  }
}

interface AccountInfo {
  account: Account;
  role: Role;
  /** A revenue or expense account named for a gain or a loss, which goes with the investing or financing lines of its entry. */
  gainOrLoss: boolean;
  /** A financing liability that is a discount or premium on debt, whose amortisation goes with the interest in its entry. */
  discountOrPremium: boolean;
  /** A contra account of property, plant and equipment or of an intangible asset: accumulated depreciation or amortisation. */
  accumulated: boolean;
  /** For a current account, the section of a balance with no entry behind it, such as an opening balance. */
  fallback: CashFlowSection;
  /** What its operating cash is for, from its name and group, unless a pack says or it is traced to the entry that created a balance. */
  nature: Nature;
}

const infoCache = new WeakMap<readonly Account[], Map<string, AccountInfo>>();
function accountInfo(chart: readonly Account[]): Map<string, AccountInfo> {
  let out = infoCache.get(chart);
  if (out) return out;
  out = new Map();
  const groupOf = groupsOf(chart);
  for (const account of chart) {
    const income = account.type === "revenue" || account.type === "expense";
    const role: Role = income ? "income" : (ROLES[groupOf.get(account.id)!] ?? "other");
    const base = account.contraOf === undefined ? undefined : chart.find((a) => a.id === account.contraOf);
    const gainOrLoss = income && GAIN_OR_LOSS.test(account.name);
    const discountOrPremium = role === "financing" && account.type === "liability" && (base?.type === "liability" || DISCOUNT_OR_PREMIUM.test(account.name));
    const group = groupOf.get(account.id);
    out.set(account.id, {
      account,
      role,
      gainOrLoss,
      discountOrPremium,
      accumulated: account.type === "asset" && base?.type === "asset" && (group === "property-plant-equipment" || group === "intangible-assets"),
      fallback: role === "current" && account.type === "liability" && DIVIDENDS.test(account.name) ? "financing" : "operating",
      nature: natureOf(account, role, groupOf.get(account.id), gainOrLoss, discountOrPremium, base),
    });
  }
  infoCache.set(chart, out);
  return out;
}

/** A liability that finances the business, such as a note, bonds or a lease liability, other than a discount or premium on one. */
const isDebt = (i: AccountInfo) => i.role === "financing" && i.account.type === "liability" && !i.discountOrPremium;

/**
 * Stands in for the lines the indirect method can't see: an entry that
 * doesn't balance, or a line on an account outside the chart, which the
 * ledger and net income leave out, so the cash its other lines don't
 * account for is listed as an adjustment of its own. Its key can't be an
 * account id, which never holds a colon.
 */
const UNEXPLAINED_CASH: Account = { id: "unexplained-cash", name: "Cash not explained by the entries' other lines", type: "asset", normal: "debit" };
const UNEXPLAINED_CASH_KEY = "cash:unexplained";

const signed = (line: Entry["lines"][number]) => (line.side === "dr" ? line.amount : -line.amount);

/** An amount that makes up part of a current account's balance, and where it came from. */
interface Lot {
  /** Integer cents, positive. */
  amount: number;
  /** 1 for part of a debit balance, -1 for part of a credit balance. */
  side: 1 | -1;
  section: CashFlowSection;
  /** For an investing or financing lot, the account that decided it, such as the Equipment bought on account. */
  basis?: Account;
  /** The entry that added it to the balance. */
  entryId: string;
  /** Part of an investing or financing activity, so disclosed as noncash while it stays unpaid. */
  noncash?: boolean;
  /** For an operating lot, what it was for: wages owed in Accrued Liabilities, say. */
  nature?: Nature;
  /** Part of a debt's balance that is interest added to it, which a payment settles first. */
  interest?: boolean;
  /** Part of a debt's balance that is a note given to a supplier for inventory or another current asset, an operating item. */
  working?: boolean;
}

/** An amount paired with another part of its entry, in the section it ends up in. */
interface Paired {
  section: CashFlowSection;
  /** Signed as the part's `n`. */
  amount: number;
  basis?: Account;
  /** For interest expense, the debt it was added to; for a debt, set when what it was paired with is that interest. */
  interest?: Account;
  /** For a debt, set when what it was paired with is a current asset bought with it from a supplier. */
  working?: Nature;
  /** For an expense, true when what it was paired with makes it depreciation or amortisation. */
  depreciation?: boolean;
}

/**
 * Part of one line of an entry, or of one current account's net movement in
 * the entry, for working out where the entry's cash goes.
 */
interface Part {
  info: AccountInfo;
  /** The cash this part accounts for: its credit, or minus its debit. Integer cents. */
  n: number;
  /** Its section. A flexible part takes the section of whatever it is paired with, or operating. */
  section: CashFlowSection;
  /** An addition to a current balance, such as a payable taken on: it goes with what it pays for. */
  flexible: boolean;
  basis?: Account;
  via?: Account;
  /** What is still to be paired: at the end, this is cash. Always the same sign as `n`, or zero. */
  left: number;
  /** The amounts paired with other parts, each in the section it ends up in. */
  paired: Paired[];
  /** For a part that settles a balance, the nature of the amounts it settles. */
  nature?: Nature;
  /** A payment of a debt that settles interest added to it: interest paid. */
  interest?: boolean;
  /** A debt that is a note to a supplier, given or repaid: its change is an operating item, like a payable's. */
  working?: boolean;
  /** Cash a pack set apart in its section (`Pack.cashFlowInvesting`): it is paired with nothing. */
  paid?: boolean;
}

/** Part of an entry's operating cash flows, for working out what its operating cash was for. */
interface Piece {
  nature: Nature;
  /** Signed as a part's `n`, in integer cents. What is still to be paired. */
  left: number;
  /** Revenue or an expense. */
  income: boolean;
}

interface Options {
  infer: boolean;
  split: boolean;
  trace: boolean;
  /** Cash paid to suppliers and to employees as two classes. */
  separate: boolean;
}

interface Analysis {
  direct: DirectCashFlow;
  indirect: IndirectCashFlow;
  placed: Map<string, CashSection>;
}

const isSection = (tag: EntryTag): tag is CashFlowSection => (cashFlowSections as readonly string[]).includes(tag);

/** An adjustment line with its kind, until the packs' names are applied. */
type Adjustment = StatementLine & { kind?: CashFlowAdjustmentKind };

const KINDS: readonly (CashFlowAdjustmentKind | undefined)[] = [undefined, "interest-added", "interest-paid"];

/** What core calls an adjustment of a kind, under its debt, until a pack names it. */
const kindLabels: Record<CashFlowAdjustmentKind, (debt: Account) => string> = {
  "interest-added": (debt) => `Interest added to ${debt.name}`,
  "interest-paid": (debt) => `Interest paid on ${debt.name}`,
};

/** Adds an amount to an account's line (one line for each kind of amount), keeping lines in chart order. */
function adder(book: Book) {
  const order = new Map(book.chart.map((a, i) => [a.id, i]));
  const byId = new Map(book.chart.map((a) => [a.id, a]));
  const totals = new Map<string, { account: string; kind?: CashFlowAdjustmentKind; amount: number }>();
  return {
    add: (account: string, amount: number, kind?: CashFlowAdjustmentKind) => {
      const key = kind ? `${account}:${kind}` : account;
      const line = totals.get(key) ?? { account, ...(kind && { kind }), amount: 0 };
      line.amount += amount;
      totals.set(key, line);
    },
    lines: (): Adjustment[] =>
      [...totals.values()]
        .filter((l) => l.amount !== 0)
        .sort((a, b) => order.get(a.account)! - order.get(b.account)! || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
        .map((l) => {
          const account = byId.get(l.account)!;
          return { account, amount: l.amount, ...(l.kind && { kind: l.kind, key: `${l.account}:${l.kind}`, label: kindLabels[l.kind](account) }) };
        }),
  };
}

const total = (lines: { amount: number }[]) => lines.reduce((sum, l) => sum + l.amount, 0);

/**
 * The indirect method's name for depreciation or amortisation added back
 * under its accumulated account, as when it was charged to manufacturing
 * overhead rather than an expense: "Depreciation, Equipment" for
 * "Accumulated Depreciation, Equipment".
 */
const chargedLabel = (account: Account) => account.name.replace(/^accumulated\s+(\S)/i, (_, c: string) => c.toUpperCase());

/**
 * The indirect method's adjustments with each registered pack's groups
 * (`Pack.cashFlowAdjustments`) netted into one line with the group's label,
 * in the place of its first account. The first group to claim an account
 * (and, for a group with a kind, adjustments of that kind) takes it; a line
 * that nets to nothing is left out.
 */
function named(book: Book, lines: Adjustment[]): StatementLine[] {
  const plain = (l: Adjustment): StatementLine => {
    const { kind: _kind, ...line } = l;
    return line;
  };
  const groups = registeredPacks().flatMap((p) => p.cashFlowAdjustments ?? []);
  if (!groups.length) return lines.map(plain);
  // The first group to claim each account, for every kind and for each kind.
  const groupOf = new Map<string, number>();
  groups.forEach((g, i) => {
    for (const id of g.accounts(book)) {
      const key = g.kind ? `${id}:${g.kind}` : id;
      if (!groupOf.has(key)) groupOf.set(key, i);
    }
  });
  const claimOf = (line: Adjustment) => {
    const any = groupOf.get(line.account.id);
    const own = line.kind ? groupOf.get(`${line.account.id}:${line.kind}`) : undefined;
    return any === undefined ? own : own === undefined ? any : Math.min(any, own);
  };
  const out: StatementLine[] = [];
  const placed = new Map<number, StatementLine & { accounts: Account[] }>();
  for (const adjustment of lines) {
    const line = plain(adjustment);
    const g = claimOf(adjustment);
    if (g === undefined) {
      out.push(line);
      continue;
    }
    const at = placed.get(g);
    if (at) {
      at.amount += line.amount;
      if (!at.accounts.includes(line.account)) at.accounts.push(line.account);
      if (line.depreciation) at.depreciation = true;
    } else {
      // A kind's line keeps its key, so it stays apart from another line under the same account.
      const first: StatementLine & { accounts: Account[] } = {
        account: line.account,
        amount: line.amount,
        label: groups[g]!.label,
        ...(line.key && { key: line.key }),
        ...(line.depreciation && { depreciation: true }),
        accounts: [line.account],
      };
      placed.set(g, first);
      out.push(first);
    }
  }
  return out
    .filter((l) => l.amount !== 0)
    .map((l) => {
      if (!l.accounts || l.accounts.length > 1) return l;
      const { accounts: _accounts, ...one } = l;
      return one;
    });
}

/**
 * Pairs the parts of `xs` with the parts of `ys` that go the other way, in
 * order, until one side runs out. `record` hears of each pair.
 */
function pairUp(xs: readonly Part[], ys: readonly Part[], record: (x: Part, y: Part, amount: number) => void) {
  for (const x of xs) {
    for (const y of ys) {
      if (x.left === 0) break;
      if (y.left === 0 || Math.sign(x.left) === Math.sign(y.left)) continue;
      const amount = Math.min(Math.abs(x.left), Math.abs(y.left));
      x.left -= Math.sign(x.left) * amount;
      y.left -= Math.sign(y.left) * amount;
      record(x, y, amount);
    }
  }
}

function compute(book: Book, at: At, o: Options): Analysis {
  const info = accountInfo(book.chart);
  // What the registered packs say operating cash against their accounts is for (`Pack.cashFlowClasses`); the first to claim an account takes it.
  const claimed = new Map<string, Nature>();
  const lines = new Map<string, CashFlowLine>();
  /** Accounts whose cash goes on a line in an entry that posts to one of the line's own accounts (`CashFlowClassGroup.alongside`). */
  const alongside = new Map<string, Nature>();
  for (const group of registeredPacks().flatMap((p) => p.cashFlowClasses ?? [])) {
    const line = group.line && !(operatingCashClasses as readonly string[]).includes(group.line.id) ? group.line : undefined;
    // A line named like one of US GAAP's classes is ignored, and so is the rest of its group.
    if (group.line && !line) continue;
    if (line && !lines.has(line.id)) lines.set(line.id, line);
    const nature: Nature | undefined = line ? `line:${line.id}` : group.nature;
    if (nature) for (const id of group.accounts(book)) if (!claimed.has(id)) claimed.set(id, nature);
    if (line) for (const id of group.alongside?.(book) ?? []) if (!alongside.has(id)) alongside.set(id, `line:${line.id}`);
  }
  /** The accounts of the packs' own lines, whose cash is operating whatever their statement group. */
  const onLine = (i: AccountInfo) => claimed.get(i.account.id)?.startsWith("line:") === true;
  // The statement's order: US GAAP's classes, with the packs' own lines just before other operating cash paid.
  const order = [...operatingCashClasses.filter((c) => c !== "other-payments"), ...lines.keys(), "other-payments"];
  const labelOf = (c: string) => lines.get(c)?.label ?? operatingCashClassLabels[c as OperatingCashClass];
  const natureFor = (i: AccountInfo): Nature => claimed.get(i.account.id) ?? i.nature;
  // The discounts of debt whose interest accretes until it is settled (`Pack.cashFlowAccretingDebt`), each read as its debt.
  const accreting = new Map<string, string>();
  for (const pack of registeredPacks()) {
    for (const d of pack.cashFlowAccretingDebt?.(book) ?? []) {
      const debt = info.get(d.liability);
      if (debt && isDebt(debt) && info.has(d.discount) && d.discount !== d.liability && !accreting.has(d.discount)) accreting.set(d.discount, d.liability);
    }
  }
  // Cash the packs say is investing in untagged entries (`Pack.cashFlowInvesting`), by entry id.
  const investingCash = new Map<string, { account: string; amount: number }[]>();
  for (const pack of registeredPacks()) {
    for (const c of pack.cashFlowInvesting?.(book) ?? []) {
      if (c.amount > 0 && info.has(c.account)) investingCash.set(c.entryId, [...(investingCash.get(c.entryId) ?? []), { account: c.account, amount: c.amount }]);
    }
  }
  const activities: Record<CashFlowSection, CashFlowItem[]> = { operating: [], investing: [], financing: [] };
  const placed = new Map<string, CashSection>();
  const nonCashActivities: NonCashActivity[] = [];
  const adjustments = adder(book);
  const currentAssets = adder(book);
  const currentLiabilities = adder(book);
  const lots = new Map<string, Lot[]>();
  /** The part of each entry settled without cash, by entry id. */
  const noncash = new Map<string, number>();
  const refs = new Map<string, NonCashActivity>();
  let beginningCash = 0;
  /** Of the adjustments, depreciation and amortisation, and the accounts it is listed under. */
  let depreciation = 0;
  const depreciated = new Set<string>();
  /** Operating cash that no line accounts for, which the indirect method lists as an adjustment of its own. */
  let unexplainedOperating = 0;

  /** Adds to a current account's balance, first using up any lots on the other side. */
  const addLot = (account: string, lot: Lot) => {
    const queue = lots.get(account) ?? [];
    lots.set(account, queue);
    while (lot.amount > 0 && queue.length && queue[0]!.side !== lot.side) {
      const used = Math.min(lot.amount, queue[0]!.amount);
      lot.amount -= used;
      queue[0]!.amount -= used;
      if (queue[0]!.amount === 0) queue.shift();
    }
    if (lot.amount > 0) queue.push(lot);
  };

  for (const entry of entriesUpTo(book, at)) {
    if (isClosing(entry)) continue;
    const ref = { entryId: entry.id, ...(entry.date !== undefined && { date: entry.date }), ...(entry.memo !== undefined && { memo: entry.memo }) };
    refs.set(entry.id, { ...ref, amount: 0 });
    let exchanged = 0;
    // Lines on accounts outside the chart are left out, as the ledger leaves them out. An accreting debt's discount is read as the debt.
    const known = entry.lines.filter((l) => info.has(l.account)).map((l) => (accreting.has(l.account) ? { ...l, account: accreting.get(l.account)! } : l));
    const cash = known.reduce((sum, l) => (info.get(l.account)!.role === "cash" ? sum + signed(l) : sum), 0);

    if (entry.id === OPENING_ENTRY_ID) {
      beginningCash += cash;
      for (const line of known) {
        const i = info.get(line.account)!;
        // Revenue in the opening balances is in net income but brought in no cash this period.
        if (i.role === "income") adjustments.add(line.account, signed(line));
        else if (i.role === "current" && line.amount) {
          addLot(line.account, {
            amount: line.amount,
            side: line.side === "dr" ? 1 : -1,
            section: i.fallback,
            ...(i.fallback !== "operating" && { basis: i.account }),
            entryId: entry.id,
          });
        }
      }
      continue;
    }

    // Each line other than cash becomes a part with a section.
    const others = known.filter((l) => info.get(l.account)!.role !== "cash");
    const hasRole = (role: Role) => others.some((l) => info.get(l.account)!.role === role);
    const investing = hasRole("investing");
    const financing = hasRole("financing");
    const incomeSection = (i: AccountInfo): CashFlowSection =>
      i.gainOrLoss && investing ? "investing" : i.gainOrLoss && financing ? "financing" : "operating";
    const operatingIncome = others.some((l) => info.get(l.account)!.role === "income" && incomeSection(info.get(l.account)!) === "operating");
    const parts: Part[] = [];
    const part = (i: AccountInfo, n: number, section: CashFlowSection, extra: Partial<Part> = {}) =>
      parts.push({ info: i, n, section, flexible: false, left: n, paired: [], ...extra });
    // An entry's lines on one current account, or on one debt, are taken together.
    const currentNet = new Map<string, number>();
    const debtNet = new Map<string, number>();
    // Debt retired or repaid, and the interest in the entry: a discount or premium written off with the debt is more than the interest it could adjust.
    const debtDebited = others.some((l) => l.side === "dr" && isDebt(info.get(l.account)!));
    const interestIn = others.reduce((sum, l) => {
      const i = info.get(l.account)!;
      return i.role === "income" && natureFor(i) === "interest-and-dividends" ? sum + l.amount : sum;
    }, 0);
    for (const line of others) {
      const i = info.get(line.account)!;
      const n = -signed(line);
      if (n === 0) continue;
      if (i.role === "current") currentNet.set(line.account, (currentNet.get(line.account) ?? 0) + n);
      else if (isDebt(i)) debtNet.set(line.account, (debtNet.get(line.account) ?? 0) + n);
      else if (i.role === "income") part(i, n, incomeSection(i));
      else if (i.role === "investing") part(i, n, "investing", { basis: i.account });
      // The amortisation of a discount or premium goes with the interest it adjusts; what is written off with the debt it belongs to goes with the debt.
      else if (i.role === "financing") {
        const amortises = i.discountOrPremium && operatingIncome && !(debtDebited && Math.abs(n) > interestIn);
        part(i, n, amortises ? "operating" : "financing", { basis: i.account });
      } else part(i, n, "operating");
    }
    // A movement against a current balance settles it: the amounts one entry
    // added, when they match exactly, otherwise the oldest first. Each amount
    // settled keeps the section it came from. Anything beyond the balance adds to it.
    for (const [account, n] of currentNet) {
      if (n === 0) continue;
      const i = info.get(account)!;
      const side: 1 | -1 = n < 0 ? 1 : -1;
      const queue = lots.get(account) ?? [];
      let rest = Math.abs(n);
      const settle = (lot: Lot, amount: number) => {
        const section = o.trace ? lot.section : "operating";
        const basis = section === "operating" ? undefined : (lot.basis ?? i.account);
        part(i, -side * amount, section, {
          ...(basis && { basis }),
          ...(basis && basis.id !== i.account.id && { via: i.account }),
          ...(o.trace && lot.nature && { nature: lot.nature }),
        });
        lot.amount -= amount;
        rest -= amount;
      };
      if (queue.length && queue[0]!.side !== side) {
        const added = new Map<string, Lot[]>();
        for (const lot of queue) added.set(lot.entryId, [...(added.get(lot.entryId) ?? []), lot]);
        const match = [...added.values()].find((group) => group.reduce((sum, l) => sum + l.amount, 0) === rest);
        for (const lot of match ?? queue) {
          if (rest === 0) break;
          settle(lot, Math.min(lot.amount, rest));
        }
        lots.set(
          account,
          queue.filter((l) => l.amount > 0),
        );
      }
      if (rest > 0) parts.push({ info: i, n: -side * rest, section: "operating", flexible: true, left: -side * rest, paired: [] });
    }
    // A debt borrowed is financing. A repayment settles the interest added to
    // the debt first, which is interest paid, then the amounts one entry
    // added when they match exactly, otherwise the oldest first: a note given
    // to a supplier for inventory is repaid as an operating item. The rest,
    // such as an opening balance, is financing.
    for (const [account, n] of debtNet) {
      if (n === 0) continue;
      const i = info.get(account)!;
      if (n > 0 || !o.trace) {
        part(i, n, "financing", { basis: i.account });
        continue;
      }
      const queue = lots.get(account) ?? [];
      let rest = -n;
      const settle = (lot: Lot, amount: number) => {
        if (lot.interest) part(i, -amount, "operating", { nature: "interest-and-dividends", interest: true });
        else if (lot.working) part(i, -amount, "operating", { nature: lot.nature ?? "suppliers", working: true });
        else part(i, -amount, "financing", { basis: i.account });
        lot.amount -= amount;
        rest -= amount;
      };
      for (const lot of queue) if (lot.interest && rest > 0) settle(lot, Math.min(lot.amount, rest));
      const owed = queue.filter((l) => !l.interest && l.amount > 0);
      const added = new Map<string, Lot[]>();
      for (const lot of owed) added.set(lot.entryId, [...(added.get(lot.entryId) ?? []), lot]);
      const match = [...added.values()].find((group) => group.reduce((sum, l) => sum + l.amount, 0) === rest);
      for (const lot of match ?? owed) {
        if (rest === 0) break;
        settle(lot, Math.min(lot.amount, rest));
      }
      lots.set(
        account,
        queue.filter((l) => l.amount > 0),
      );
      if (rest > 0) part(i, -rest, "financing", { basis: i.account });
    }

    // Cash a pack says is investing, such as a lease's initial direct costs, is set apart from its line first, as paid.
    const tagged = entry.tags?.some(isSection) === true;
    let room = -cash;
    for (const c of tagged || cash >= 0 ? [] : (investingCash.get(entry.id) ?? [])) {
      let want = Math.min(c.amount, room);
      for (const p of [...parts]) {
        if (want <= 0) break;
        if (p.info.account.id !== c.account || p.flexible || p.n >= 0) continue;
        const a = Math.min(want, -p.n);
        p.n += a;
        p.left += a;
        parts.push({ info: p.info, n: -a, section: "investing", flexible: false, left: -a, paired: [], basis: p.info.account, paid: true });
        want -= a;
        room -= a;
      }
    }

    // Pair the parts that go one way with those that go the other. What is
    // left over is the entry's cash, in the sections of the parts it is left in.
    const anchored = (s: CashFlowSection) => parts.filter((p) => !p.flexible && !p.paid && p.section === s);
    const flexible = parts.filter((p) => p.flexible);
    const note = (p: Part, section: CashFlowSection, amount: number, basis?: Account, extra: Partial<Paired> = {}) =>
      p.paired.push({ section, amount: Math.sign(p.n) * amount, ...(basis && { basis }), ...extra });
    /** Interest expense: an expense whose cash would be interest paid. */
    const interestExpense = (p: Part) => p.info.role === "income" && p.info.account.type === "expense" && p.n < 0 && natureFor(p.info) === "interest-and-dividends";
    // Within a section, such as accumulated depreciation and the equipment it belongs to.
    for (const s of cashFlowSections) {
      pairUp(anchored(s), anchored(s), (x, y, a) => {
        note(x, s, a);
        note(y, s, a);
      });
    }
    // Investing with financing: equipment bought with a note.
    pairUp(anchored("investing"), anchored("financing"), (x, y, a) => {
      note(x, "investing", a);
      note(y, "financing", a);
      exchanged += a;
    });
    // Additions to current balances with what they pay for or come from:
    // equipment bought on account, a dividend declared, wages owed. A current
    // asset doesn't come from financing: see below.
    const owed = flexible.filter((p) => p.info.account.type !== "asset");
    // Depreciation or amortisation charged: a credit to accumulated depreciation or amortisation.
    const charge = (p: Part) => p.info.accumulated && p.n > 0;
    for (const s of ["investing", "financing", "operating"] as const) {
      pairUp(s === "financing" ? owed : flexible, anchored(s).filter((p) => !charge(p)), (x, y, a) => {
        note(x, s, a, y.basis);
        note(y, s, a);
      });
    }
    // Depreciation charged to a current balance, such as manufacturing
    // overhead or work in process, is a noncash operating item: the balance
    // grows without cash, and the indirect method adds the depreciation back.
    pairUp(flexible, anchored("investing").filter(charge), (x, y, a) => {
      note(x, "operating", a);
      note(y, "operating", a);
    });
    // Other operating lines with investing or financing lines go with them:
    // depreciation with the accumulated depreciation, a selling cost with the sale.
    // Revenue and expenses set against them are non-cash charges or credits;
    // anything else, such as a payable settled with a note, is an exchange.
    for (const s of ["investing", "financing"] as const) {
      pairUp(anchored("operating"), anchored(s), (x, y, a) => {
        // Depreciation charged to a current balance that settles part of it, as above.
        const charged = charge(y) && x.info.role !== "income";
        // Interest added to a debt's balance, such as a finance lease's, which a later payment settles first.
        const accrues = isDebt(y.info) && y.n > 0 && interestExpense(x);
        // An expense charged against accumulated depreciation, or written off an asset in an entry that moves no cash: depreciation or amortisation.
        const depreciates =
          x.info.role === "income" && x.info.account.type === "expense" && !x.info.gainOrLoss && x.n < 0 && y.n > 0 && (y.info.accumulated || (s === "investing" && cash === 0 && y.info.account.type === "asset"));
        note(x, charged ? "operating" : s, a, undefined, { ...(accrues && { interest: y.info.account }), ...(depreciates && { depreciation: true }) });
        note(y, charged ? "operating" : s, a, undefined, accrues ? { interest: x.info.account } : {});
        if (!charged && x.info.role !== "income") exchanged += a;
      });
    }
    // Debt settled with stock, or stock with debt: bonds converted to stock.
    const debt = total(anchored("financing").filter((p) => p.info.account.type === "liability").map((p) => ({ amount: p.n })));
    const equity = total(anchored("financing").filter((p) => p.info.account.type === "equity").map((p) => ({ amount: p.n })));
    if (Math.sign(debt) === -Math.sign(equity)) exchanged += Math.min(Math.abs(debt), Math.abs(equity));
    if (exchanged) noncash.set(entry.id, exchanged);
    // A current asset bought with a financing item, such as inventory bought
    // with a note to the supplier, stays operating, and so does the note's
    // part in it: under US GAAP a supplier's credit for goods is operating,
    // and the inventory is later sold in the ordinary way.
    // Repaying the note is operating too (ASC 230-10-45-17(a)), so the note's balance remembers it.
    pairUp(flexible, anchored("financing"), (x, y, a) => {
      note(x, "operating", a);
      const supplier = isDebt(y.info) && y.n > 0;
      if (supplier) y.working = true;
      note(y, "operating", a, undefined, supplier ? { working: natureFor(x.info) } : {});
    });
    // Additions to current balances with each other: supplies bought on account.
    pairUp(flexible, flexible, (x, y, a) => {
      note(x, "operating", a);
      note(y, "operating", a);
    });

    // Cash against a pack line's account is operating, whatever the account's statement group.
    const home = (p: Part): CashFlowSection => (p.paid ? p.section : p.flexible || onLine(p.info) ? "operating" : p.section);
    // Cash that no line accounts for, in an entry that doesn't balance or
    // names an account outside the chart, is operating.
    const unexplained = cash - total(parts.map((p) => ({ amount: p.left })));
    const natural: CashShare[] = [];
    for (const s of cashFlowSections) {
      const left = parts.filter((p) => p.left !== 0 && home(p) === s);
      const amount = total(left.map((p) => ({ amount: p.left }))) + (s === "operating" ? unexplained : 0);
      if (!amount) continue;
      const decided = s === "operating" ? undefined : left.find((p) => p.basis && p.info.role !== "income");
      natural.push({ section: s, amount, ...(decided && { basis: decided.basis }), ...(decided?.via && { via: decided.via }) });
    }

    // A tag puts all of the cash in one section; so does turning inference or splitting off.
    const tag = entry.tags?.find(isSection);
    const largest = natural.reduce<CashShare | undefined>((a, b) => (a && Math.abs(a.amount) >= Math.abs(b.amount) ? a : b), undefined);
    const forced: CashFlowSection | undefined =
      cash === 0 ? undefined : (tag ?? (!o.infer ? "operating" : !o.split && natural.length > 1 ? largest!.section : undefined));
    // What the operating cash was for. Each part's operating amount has a
    // nature; an addition to a current balance, such as wages owed, takes the
    // nature of the revenue or expense it goes with, and remembers it for
    // when the balance is paid. Then the amounts that go against the cash are
    // set against those that go with it, of the same nature first, then
    // current balances, then anything; what is left is the cash, by nature.
    const operatingAmount = (p: Part): number =>
      forced
        ? forced === "operating"
          ? p.n
          : 0
        : p.paired.reduce((sum, c) => (c.section === "operating" ? sum + c.amount : sum), 0) + (home(p) === "operating" ? p.left : 0);
    // The lines whose own accounts the entry posts to, which take the cash of their `alongside` accounts in it.
    const touched = new Set(parts.map((p) => natureFor(p.info)).filter((n) => n.startsWith("line:")));
    const natureIn = (i: AccountInfo): Nature => {
      const along = alongside.get(i.account.id);
      return claimed.get(i.account.id) ?? (along && touched.has(along) ? along : i.nature);
    };
    const pieces: Piece[] = [];
    const accrued = new Map<Part, Piece[]>();
    for (const p of parts) {
      const amount = operatingAmount(p);
      if (amount && !p.flexible) pieces.push({ nature: p.nature ?? natureIn(p.info), left: amount, income: p.info.role === "income" });
    }
    const goesWith = pieces.filter((x) => x.income).map((x) => ({ ...x }));
    for (const p of parts) {
      const amount = operatingAmount(p);
      if (!amount || !p.flexible) continue;
      const own = natureIn(p.info);
      const chunks: Piece[] = [];
      let left = amount;
      for (const same of [true, false]) {
        for (const x of goesWith) {
          if (left === 0) break;
          if (x.left === 0 || Math.sign(x.left) === Math.sign(left) || (x.nature === own) !== same) continue;
          const a = Math.min(Math.abs(x.left), Math.abs(left));
          x.left -= Math.sign(x.left) * a;
          left -= Math.sign(left) * a;
          chunks.push({ nature: x.nature, left: Math.sign(amount) * a, income: false });
        }
      }
      if (left) chunks.push({ nature: own, left, income: false });
      accrued.set(p, chunks);
      pieces.push(...chunks.map((c) => ({ ...c })));
    }
    if (unexplained && (forced === undefined || forced === "operating")) pieces.push({ nature: "other", left: unexplained, income: false });
    const classes = new Map<string, number>();
    const operatingCash = total(pieces.map((x) => ({ amount: x.left })));
    if (operatingCash !== 0) {
      const sign = Math.sign(operatingCash);
      const sources = pieces.filter((x) => Math.sign(x.left) === sign);
      const against = pieces.filter((x) => x.left !== 0 && Math.sign(x.left) !== sign);
      const tiers: ((x: Piece, y: Piece) => boolean)[] = [(x, y) => x.nature === y.nature, (_, y) => !y.income, () => true];
      for (const fits of tiers) {
        for (const x of against) {
          for (const y of sources) {
            if (x.left === 0) break;
            if (y.left === 0 || !fits(x, y)) continue;
            const a = Math.min(Math.abs(x.left), Math.abs(y.left));
            x.left -= Math.sign(x.left) * a;
            y.left -= Math.sign(y.left) * a;
          }
        }
      }
      for (const y of sources) {
        if (y.left === 0) continue;
        const c = classOf(y.nature, y.left, o.separate);
        classes.set(c, (classes.get(c) ?? 0) + y.left);
      }
    }

    if (cash !== 0) {
      const shares: CashShare[] = !forced
        ? natural
        : [{ section: forced, amount: cash, ...(!tag && o.infer && largest?.basis && { basis: largest.basis }), ...(!tag && o.infer && largest?.via && { via: largest.via }) }];
      const primary = shares.reduce((a, b) => (Math.abs(b.amount) > Math.abs(a.amount) ? b : a));
      placed.set(entry.id, {
        section: primary.section,
        inferred: !tag,
        ...(primary.basis && { basis: primary.basis }),
        ...(primary.via && { via: primary.via }),
        shares,
      });
      for (const share of shares) {
        const item = { ...ref, ...share, inferred: !tag, ...(shares.length > 1 && { split: true }) };
        if (share.section !== "operating") activities[share.section].push(item);
        else for (const c of order) if (classes.has(c)) activities.operating.push({ ...item, amount: classes.get(c)!, class: c });
      }
    }

    // The indirect method: each part's amounts, in the sections they end up in.
    if (cash !== 0 && unexplained && (forced === undefined || forced === "operating")) unexplainedOperating += unexplained;
    for (const p of parts) {
      const chunks: Paired[] = forced ? [{ section: forced, amount: p.n }] : [...p.paired, { section: home(p), amount: p.left }];
      const id = p.info.account.id;
      const debt = isDebt(p.info);
      for (const c of chunks) {
        if (c.amount === 0) continue;
        if (p.info.role === "income") {
          // Income that belongs to investing or financing, such as a gain on a sale, comes off net income. Interest
          // added to a debt is listed under the debt, so the payment that settles it can be listed beside it.
          if (c.section !== "operating") adjustments.add(c.interest?.id ?? id, -c.amount, c.interest && "interest-added");
          if (c.section !== "operating" && c.depreciation) {
            depreciation -= c.amount;
            depreciated.add(id);
          }
        } else if (c.section === "operating") {
          if (debt && p.n < 0 && (p.interest || natureIn(p.info) === "interest-and-dividends")) adjustments.add(id, c.amount, "interest-paid");
          else if (debt && (c.working || p.working)) currentLiabilities.add(id, c.amount);
          else if (p.info.role !== "current") adjustments.add(id, c.amount);
          else (p.info.account.type === "asset" ? currentAssets : currentLiabilities).add(id, c.amount);
          // Depreciation charged to a current balance, added back under its accumulated depreciation.
          if (p.info.accumulated && p.n > 0) {
            depreciation += c.amount;
            depreciated.add(id);
          }
        }
      }
      // A debt's balance remembers what it was borrowed for, so a repayment can settle the interest added to it, or a note given to a supplier, apart.
      if (debt && p.n > 0 && o.trace) {
        for (const c of [...p.paired, { section: home(p), amount: p.left } as Paired]) {
          if (c.amount <= 0) continue;
          addLot(id, {
            amount: c.amount,
            side: -1,
            section: c.interest || c.working ? "operating" : "financing",
            entryId: entry.id,
            ...(c.interest && { interest: true, nature: "interest-and-dividends" as const }),
            ...(c.working && { working: true, nature: c.working }),
          });
        }
      }
      // An addition to a current balance is remembered with the section it came from.
      if (p.flexible) {
        const side: 1 | -1 = p.n < 0 ? 1 : -1;
        const from = [...p.paired, { section: home(p), amount: p.left }];
        // The natures of its operating amounts, in order.
        const natures = (accrued.get(p) ?? []).map((c) => ({ nature: c.nature, amount: Math.abs(c.left) }));
        for (const c of from) {
          if (c.amount === 0) continue;
          const section = forced ?? c.section;
          const basis = "basis" in c && section === c.section ? c.basis : undefined;
          let rest = Math.abs(c.amount);
          while (rest > 0) {
            const head = section === "operating" ? natures[0] : undefined;
            const amount = head ? Math.min(rest, head.amount) : rest;
            addLot(id, {
              amount,
              side,
              section,
              ...(basis && { basis }),
              entryId: entry.id,
              ...(c.section !== "operating" && { noncash: true }),
              ...(head && { nature: head.nature }),
            });
            rest -= amount;
            if (head && (head.amount -= amount) === 0) natures.shift();
          }
        }
      }
    }
  }

  // Investing and financing amounts still owed or due at the end, such as
  // equipment bought on account and not yet paid for, were settled without cash so far.
  for (const queue of lots.values()) {
    for (const lot of queue) if (lot.noncash) noncash.set(lot.entryId, (noncash.get(lot.entryId) ?? 0) + lot.amount);
  }
  for (const [id, ref] of refs) {
    const amount = noncash.get(id);
    if (amount) nonCashActivities.push({ ...ref, amount });
  }

  const activity = (section: CashFlowSection): CashActivity => ({ items: activities[section], total: total(activities[section]) });
  const operating: DirectOperating = {
    ...activity("operating"),
    classes: order.flatMap((c) => {
      const items = activities.operating.filter((i) => i.class === c);
      return items.length ? [{ class: c, label: labelOf(c), total: total(items), items }] : [];
    }),
  };
  const investing = activity("investing");
  const financing = activity("financing");
  const netChange = operating.total + investing.total + financing.total;
  const base = { investing, financing, netChange, beginningCash, endingCash: beginningCash + netChange, nonCashActivities };

  const { netIncome } = incomeStatement(book, at);
  // Core's own names for adjustments whose account alone doesn't say what they are.
  const describe = (l: Adjustment): Adjustment => {
    if (l.kind) return l;
    const i = info.get(l.account.id);
    const marked: Adjustment = depreciated.has(l.account.id) ? { ...l, depreciation: true } : l;
    if (i?.accumulated) return { ...marked, label: chargedLabel(l.account) };
    if (i?.discountOrPremium) return { ...marked, label: `Amortization of ${l.account.name}` };
    return marked;
  };
  const listed: Adjustment[] = adjustments.lines().map(describe);
  // Cash in an entry that doesn't balance, or on an account outside the chart, so the indirect method reaches the direct method's total.
  if (unexplainedOperating) listed.push({ account: UNEXPLAINED_CASH, amount: unexplainedOperating, key: UNEXPLAINED_CASH_KEY, label: UNEXPLAINED_CASH.name });
  const indirect: IndirectOperating = {
    netIncome,
    adjustments: named(book, listed),
    currentAssets: currentAssets.lines(),
    currentLiabilities: currentLiabilities.lines(),
    total: 0,
    depreciationAndAmortization: depreciation,
  };
  indirect.total = netIncome + total(indirect.adjustments) + total(indirect.currentAssets) + total(indirect.currentLiabilities);
  const paid = (c: string) => operating.classes.reduce((sum, k) => (k.class === c ? sum - k.total : sum), 0);
  const supplemental: SupplementalCashFlow = { interestPaid: paid("interest-paid"), incomeTaxesPaid: paid("income-taxes-paid") };
  return { direct: { method: "direct", operating, reconciliation: indirect, ...base }, indirect: { method: "indirect", operating: indirect, supplemental, ...base }, placed };
}

const analyses = new Map<string, (book: Book, at?: number) => Analysis>();

function analysed(book: Book, at: number | undefined, settings: EntrypadSettings): Analysis {
  // Settings saved before a setting existed leave it out: it takes its default.
  const o: Options = {
    infer: settings.cashFlow?.inferSections !== false,
    split: settings.cashFlow?.splitEntries !== false,
    trace: settings.cashFlow?.traceBalances !== false,
    separate: settings.cashFlow?.suppliersAndEmployees === "separate",
  };
  // A pack registered or removed can rename the adjustments, so its version is part of the key.
  const key = `${+o.infer}${+o.split}${+o.trace}${+o.separate}:${packsVersion()}`;
  let analyse = analyses.get(key);
  if (!analyse) analyses.set(key, (analyse = memo((b: Book, a: At) => compute(b, a, o))));
  return analyse(book, at);
}

/**
 * Where each entry that moves cash goes on the statement of cash flows, by
 * entry id. The opening balances and closing entries are left out, as are
 * entries whose cash lines net to zero, such as a transfer between bank accounts.
 *
 * A section tag puts all of an entry's cash in that section. Otherwise, with
 * `cashFlow.inferSections` on, each of the entry's other lines has a section
 * and the cash is split between them, so a loan payment's interest is
 * operating and its principal financing (see `docs/shorthand.md`). With
 * `cashFlow.splitEntries` off, all of the cash goes to the section with the
 * largest share; with `cashFlow.inferSections` off, untagged entries are operating.
 */
export function cashSections(book: Book, settings: EntrypadSettings = defaultSettings(), at?: number): Map<string, CashSection> {
  return analysed(book, at, settings).placed;
}

/**
 * The statement of cash flows after the first `at` entries, by the direct
 * method (operating cash by class of receipts and payments, each with the
 * entries in it, and the investing and financing cash entry by entry) or
 * the indirect method (net income adjusted for non-cash items and changes
 * in working capital). Both give the same operating total and net change in
 * cash, and the direct method carries the indirect method's operating
 * section as its reconciliation. Closing entries are left out, and the
 * opening balances give the beginning cash.
 *
 * An operating class comes from what the cash was for: the revenue or
 * expense on the entry's other side, or, for a payment or collection of a
 * current balance, the revenue or expense that created it (with
 * `cashFlow.traceBalances` on), and otherwise the account's own name and
 * group (see `docs/shorthand.md`).
 */
export function cashFlow(book: Book, method: "direct", at?: number, settings?: EntrypadSettings): DirectCashFlow;
export function cashFlow(book: Book, method: "indirect", at?: number, settings?: EntrypadSettings): IndirectCashFlow;
export function cashFlow(book: Book, method: CashFlowMethod, at?: number, settings?: EntrypadSettings): CashFlow;
export function cashFlow(book: Book, method: CashFlowMethod, at?: number, settings: EntrypadSettings = defaultSettings()): CashFlow {
  const both = analysed(book, at, settings);
  return method === "direct" ? both.direct : both.indirect;
}
