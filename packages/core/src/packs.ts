/**
 * Packs: how a set of features, such as the corporate finance pack, plugs
 * into core without core knowing about it.
 *
 * A pack is a plain value. Registering it adds its settings and checks to
 * the registry (so `set` lines, `resolveSettings` and the settings screen
 * know them), its block and directive keywords to the parser, its visuals to
 * the names a `show` line accepts, its accounts to the default chart, and
 * its rules to `diagnose` and `diagnoseModels`. Nothing is registered on
 * import: an app calls `registerPack` once, before it reads any text.
 */
import { usGaapIntroChart } from "./charts/usGaapIntro.js";
import type { Diagnostic, Severity } from "./diagnostics.js";
import type { TextChange } from "./edit.js";
import { groupsFor, isGroupFor } from "./groups.js";
import type { AccountGroup } from "./groups.js";
import type { Rule } from "./rules.js";
import type { EntrypadSettings, SettingSpec, SettingValue } from "./settings.js";
import type { Account, AccountType, Book, Model, SourceRange } from "./types.js";

/** A pack's setting: a registry entry with its default. */
export type PackSetting = SettingSpec & { default: SettingValue };

/** A pack's check, which gets a `diagnostics.<code>` setting like core's. */
export interface PackCheck {
  code: string;
  severity: Exclude<Severity, "off">;
  /** Plain-language name for the settings screen. */
  label: string;
}

/** One line of text handed to a pack's reader. */
export interface PackLine {
  /** The whole line, with non-breaking spaces made ordinary when that setting is on. */
  text: string;
  /** Offset of the line's first character in the file. */
  from: number;
  /** Offset within the line of the first character that isn't a space. */
  start: number;
  /** Offset within the line just past the content: trailing spaces and any end-of-line comment excluded. */
  end: number;
  /** Display column of the first character that isn't a space, with tabs expanded. */
  column: number;
}

/**
 * A block's text: its keyword line, then every line below it up to the next
 * blank line or directive. Comment lines are left out.
 */
export interface PackBlock {
  keyword: string;
  header: PackLine;
  body: PackLine[];
  /** From the start of the keyword to the end of the last line's content. */
  source: SourceRange;
}

/** A finding while reading; its severity is looked up in `diagnostics.<code>`. */
export interface ReadFinding {
  code: string;
  message: string;
  target: Diagnostic["target"];
}

export interface ReadContext {
  /** The book as read so far: its name, period, chart and assets, but no entries yet. */
  book: Book;
  settings: EntrypadSettings;
  report: (finding: ReadFinding) => void;
}

/**
 * The keyword a block or directive starts with, and what has to follow it.
 * A keyword is matched at the first column, in any case, so without `named`
 * a posting such as `Model Homes 500` written at the first column would be
 * read as the keyword's line.
 */
export interface KeywordReader {
  keyword: string;
  /**
   * When true, the keyword starts its line only when a double-quoted name
   * follows it, as in `model "Plan" years 2027..2031`; any other line that
   * starts with the word is read as a posting. See `words` for the exception.
   */
  named?: boolean;
  /**
   * With `named`: the words, in lower case, that start the other parts of
   * the keyword's line, such as `years`. A line that leaves out the quotes
   * but has one of these words, written in lower case, after the keyword is
   * still handed to the reader, so that it can say how to write the line,
   * unless the line ends in an amount (then it is a posting).
   */
  words?: readonly string[];
}

export interface BlockReader extends KeywordReader {
  /** Returns the model, or undefined when the block can't be read (after reporting why). */
  read: (block: PackBlock, context: ReadContext) => Omit<Model, "pack" | "kind" | "source"> | undefined;
}

export interface DirectiveReader extends KeywordReader {
  /** Returns what the line says, which goes in `book.directives[keyword]`, or undefined after reporting why not. */
  read: (line: PackLine, context: ReadContext) => unknown;
  /**
   * Optional: writes a changed value back to its line, so that `bookChanges`
   * can carry a visual's edit into the text. `was` is a value this reader
   * returned when reading `text` (so it can carry where its line is), and
   * `next` is that value as a visual changed it; values are matched by their
   * place in `book.directives[keyword]`. Returns the changes to make, ideally
   * to the changed values alone; an empty list leaves the line as it is.
   */
  rewrite?: (text: string, was: unknown, next: unknown, context: { book: Book }) => TextChange[];
}

/** Where a balance sheet stands, for a pack's `balanceSheetParts`. */
export interface BalanceSheetAt {
  /** The balance sheet date (see `statementDate`). Absent when the book has no dates. */
  date?: string;
  /** An account's balance at that point, in integer cents, positive on its normal side; 0 for an account not in the chart. */
  balance: (account: string) => number;
}

/**
 * Part of an account's balance that the balance sheet shows on a line of its
 * own, in another section or under another name: presentation only, so the
 * account, its postings, the trial balance and the cash flow statement are
 * unchanged. What the parts of an account leave stays on its own line.
 */
export interface BalanceSheetPart {
  /** The id of the account the amount is part of. */
  account: string;
  /**
   * Integer cents, more than zero, on the account's normal side. Parts never
   * take more than the account's balance: once it is used up, later parts of
   * the account are shown smaller or not at all.
   */
  amount: number;
  /**
   * The statement group the line goes in: an asset or liability group of the
   * account's own type, such as `long-term-liabilities`, or of the other
   * type, where the part offsets that side's accounts: a deferred tax asset
   * shown with a deferred tax liability as one net figure, say. A part in a
   * group of the other type reduces that side's total.
   */
  group: AccountGroup;
  /** The line's name, e.g. "Current portion of long-term debt". Parts with the same name in the same group are shown as one line. */
  label: string;
}

/** What a model rule checks: one model, with the book and the other models in its file. */
export interface ModelSubject {
  model: Model;
  book: Book;
  models: readonly Model[];
}

export interface Pack {
  /** Short and stable, e.g. "finance". */
  id: string;
  settings?: readonly PackSetting[];
  checks?: readonly PackCheck[];
  blocks?: readonly BlockReader[];
  directives?: readonly DirectiveReader[];
  /** Names a `show` line can use, e.g. "dcf". */
  visuals?: readonly string[];
  /**
   * Accounts the pack adds to the default chart (see `defaultChart`) while
   * it is registered, after core's, each with its type, normal side and
   * usually a statement group. A `contraOf` can name an account in core's
   * chart, this pack or another registered pack, of the same type. Names,
   * aliases and ids can't repeat ones core or another pack already has,
   * ignoring case and spacing.
   */
  accounts?: readonly Account[];
  bookRules?: readonly Rule<Book>[];
  modelRules?: readonly Rule<ModelSubject>[];
  /**
   * Parts of accounts' balances the balance sheet shows apart, at its date:
   * a loan's principal due after the next 12 months under long-term
   * liabilities, for example. Called for each balance sheet unless
   * `balanceSheet.splitBalances` is off.
   */
  balanceSheetParts?: (book: Book, at: BalanceSheetAt) => readonly BalanceSheetPart[];
  /**
   * Names for noncash adjustments in the indirect method. Core lists each
   * adjustment under the account its entry posts it from; a group nets the
   * adjustments of its accounts into one line with its label, such as
   * "Deferred income taxes", in the place of the first. Totals don't change.
   */
  cashFlowAdjustments?: readonly CashFlowAdjustmentGroup[];
  /**
   * Debt whose interest is paid only when it is settled, such as a
   * zero-coupon bond: the amortisation of its discount is interest added to
   * the debt, so the part of a later payment that settles it is interest
   * paid, an operating activity, and the rest repays the principal, a
   * financing activity (ASC 230-10-45-17(d) and 45-15(b)). Name only debt
   * whose accounts no other debt shares: ASC 230 forbids splitting the
   * payment for any other debt issued at a discount.
   */
  cashFlowAccretingDebt?: (book: Book) => readonly AccretingDebt[];
  /**
   * Cash paid in entries without a section tag that a pack knows is an
   * investing activity, though the account it is paid against would put it
   * elsewhere: initial direct costs paid against an operating lease's
   * right-of-use asset, say, in the entry that records the lease's
   * commencement. The amount is set apart as investing before the entry's
   * other lines are matched, so the rest of the entry's cash goes where it
   * would have gone. Ignored in an entry that receives cash.
   */
  cashFlowInvesting?: (book: Book) => readonly InvestingCash[];
  /**
   * What the operating cash against some accounts is for, by the direct
   * method, where an account's name and group don't say: cash paid in
   * operating activities against a finance lease liability is interest, for
   * example. It decides the class of that cash, and of a balance on the
   * accounts that a later entry pays or collects, or puts it on a line of
   * the pack's own. The first group to claim an account takes it.
   */
  cashFlowClasses?: readonly CashFlowClassGroup[];
}

/**
 * What an adjustment by the indirect method is, where its account alone
 * doesn't say: interest added to a debt's balance rather than paid, a
 * noncash expense, or interest paid out of that balance later. Both are
 * listed under the debt. Other adjustments have no kind.
 */
export type CashFlowAdjustmentKind = "interest-added" | "interest-paid";

/** One named line of the indirect method's noncash adjustments (see `Pack.cashFlowAdjustments`). */
export interface CashFlowAdjustmentGroup {
  /** What the line is called, as a statement prints it. */
  label: string;
  /** The ids of the accounts whose adjustments the line nets together, for a book. An account no earlier group claims is this group's. */
  accounts: (book: Book) => readonly string[];
  /** Only the adjustments of this kind. Without one, the group takes every adjustment of its accounts. */
  kind?: CashFlowAdjustmentKind;
}

/** Cash paid in one entry that is an investing activity (see `Pack.cashFlowInvesting`). */
export interface InvestingCash {
  entryId: string;
  /** The id of the account the cash is paid against: the entry's debit to it is set apart, up to `amount`. */
  account: string;
  /** Integer cents, more than zero. */
  amount: number;
}

/** A debt whose interest accretes in its discount until the debt is settled (see `Pack.cashFlowAccretingDebt`). */
export interface AccretingDebt {
  /** The id of the liability a payment settles, such as Bonds Payable. */
  liability: string;
  /** The id of the discount whose amortisation adds interest to the debt. Its lines are read as the liability's. */
  discount: string;
}

/**
 * What operating cash is for, which decides its class by the direct method:
 * received from customers; interest and dividends (received, or interest
 * paid); income taxes paid; paid to employees; paid to suppliers; or other
 * operating cash (received or paid).
 */
export type CashFlowNature = "customers" | "interest-and-dividends" | "income-taxes" | "employees" | "suppliers" | "other";

/**
 * Accounts whose operating cash a pack classes by the direct method (see
 * `Pack.cashFlowClasses`): by its `nature`, into one of US GAAP's classes,
 * or on a `line` of the pack's own. A group with a line ignores its nature.
 */
export interface CashFlowClassGroup {
  nature?: CashFlowNature;
  /** A line of the pack's own. Its accounts are operating: cash paid or received against one is an operating activity, whatever its statement group. */
  line?: CashFlowLine;
  /** The ids of the accounts, for a book. */
  accounts: (book: Book) => readonly string[];
  /**
   * With a line: accounts whose operating cash goes on the line too in an
   * entry that also posts to one of `accounts`, such as an operating lease's
   * cost in an entry that reduces its liability. In other entries they keep
   * their own class.
   */
  alongside?: (book: Book) => readonly string[];
}

/**
 * A line of a pack's own in the direct method's operating section, such as
 * "Cash paid for operating leases": a further breakdown of other operating
 * cash, shown after the other payments and just before other operating cash
 * paid. Lines from several packs keep the order the packs were registered in.
 */
export interface CashFlowLine {
  /** Unique among the lines, and none of `operatingCashClasses`: a group whose line has one of their ids is ignored. */
  id: string;
  /** What the line is called, as a statement prints it. */
  label: string;
}

/** Core's own directive keywords, which no pack can take. How each starts its line is in parse/classify.ts. */
export const CORE_DIRECTIVES = ["book", "open", "account", "asset", "show", "set"] as const;

let packs: readonly Pack[] = [];
let version = 0;

/** Core's own names, which `registerPack` (in register.ts, to keep imports one way) passes in. */
export interface CoreNames {
  settings: readonly string[];
  checks: readonly string[];
  visuals: readonly string[];
}

/**
 * Adds a pack, or replaces the one registered under the same id. Throws if
 * it would take a keyword, visual, setting or check code that core or
 * another pack already uses, since that is a mistake in the pack.
 */
export function addPack(pack: Pack, coreNames: CoreNames) {
  const others = packs.filter((p) => p.id !== pack.id);
  const taken = (kind: string, name: string, core: readonly string[], own: (p: Pack) => readonly string[]) => {
    const owner = core.includes(name) ? "core" : others.find((p) => own(p).includes(name))?.id;
    if (owner) throw new Error(`Pack "${pack.id}" can't use the ${kind} "${name}": ${owner === "core" ? "core" : `pack "${owner}"`} already does`);
  };
  const keywordsOf = (p: Pack) => [...(p.blocks ?? []), ...(p.directives ?? [])].map((r) => r.keyword);
  const settingsOf = (p: Pack) => (p.settings ?? []).map((s) => s.key);
  const checksOf = (p: Pack) => (p.checks ?? []).map((c) => c.code);
  const visualsOf = (p: Pack) => p.visuals ?? [];

  const own = { keywords: keywordsOf(pack), settings: settingsOf(pack), checks: checksOf(pack), visuals: visualsOf(pack) };
  for (const names of Object.values(own)) {
    const dupe = names.find((n, i) => names.indexOf(n) !== i);
    if (dupe) throw new Error(`Pack "${pack.id}" lists "${dupe}" twice`);
  }
  for (const k of own.keywords) {
    if (!/^[a-z][a-z-]*$/.test(k)) throw new Error(`Pack "${pack.id}" has a keyword that isn't lowercase letters: "${k}"`);
    taken("keyword", k, CORE_DIRECTIVES, keywordsOf);
  }
  for (const reader of [...(pack.blocks ?? []), ...(pack.directives ?? [])]) {
    if (!reader.words) continue;
    if (!reader.named) throw new Error(`Pack "${pack.id}" lists words for "${reader.keyword}", which only a named keyword uses`);
    const odd = reader.words.find((w) => !/^[a-z][a-z-]*$/.test(w));
    if (odd !== undefined) throw new Error(`Pack "${pack.id}" has a word for "${reader.keyword}" that isn't lowercase letters: "${odd}"`);
  }
  for (const s of pack.settings ?? []) {
    if (!/^[a-z][A-Za-z]*\.[a-z][A-Za-z]*$/.test(s.key) || s.key.startsWith("diagnostics.")) {
      throw new Error(`Pack "${pack.id}" has a setting key that isn't section.name: "${s.key}"`);
    }
    taken("setting", s.key, coreNames.settings, settingsOf);
  }
  for (const c of own.checks) taken("check code", c, coreNames.checks, checksOf);
  for (const v of own.visuals) taken("visual", v, coreNames.visuals, visualsOf);
  checkAccounts(pack, others);

  packs = [...others, pack];
  version++;
}

const ACCOUNT_TYPES: readonly AccountType[] = ["asset", "liability", "equity", "revenue", "expense"];
/** How account names are compared for clashes: as matching does by default, ignoring case and runs of spaces. */
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Throws if a pack's accounts are malformed or would clash with core's chart or another pack's accounts. */
function checkAccounts(pack: Pack, others: readonly Pack[]) {
  const accounts = pack.accounts ?? [];
  if (!accounts.length) return;
  const fail = (message: string): never => {
    throw new Error(`Pack "${pack.id}" ${message}`);
  };
  // Who already has each id and each name or alias.
  const ids = new Map<string, string>();
  const names = new Map<string, string>();
  const claim = (account: Account, owner: string) => {
    ids.set(account.id, owner);
    for (const n of [account.name, ...(account.aliases ?? [])]) names.set(nameKey(n), owner);
  };
  for (const a of usGaapIntroChart) claim(a, "core");
  for (const p of others) for (const a of p.accounts ?? []) claim(a, `pack "${p.id}"`);

  const self = `pack "${pack.id}"`;
  for (const a of accounts) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(a.id)) fail(`has an account id that isn't lowercase words joined by hyphens: "${a.id}"`);
    for (const n of [a.name, ...(a.aliases ?? [])]) {
      if (!n.trim() || n !== n.trim() || n.includes('"')) fail(`has an account name or alias that is empty, has spaces around it or has a double quote: "${n}"`);
    }
    if (!ACCOUNT_TYPES.includes(a.type)) fail(`has an account of a type core doesn't know: "${a.name}" is "${a.type}"`);
    if (a.normal !== "debit" && a.normal !== "credit") fail(`has an account whose normal side isn't debit or credit: "${a.name}"`);
    if (a.group !== undefined && !isGroupFor(a.type, a.group)) {
      fail(`puts "${a.name}" in "${a.group}", which isn't a group for ${a.type} accounts (${groupsFor(a.type).join(", ")})`);
    }
    const idOwner = ids.get(a.id);
    if (idOwner) fail(`can't use the account id "${a.id}": ${idOwner === self ? "it lists it twice" : `${idOwner} already does`}`);
    for (const n of [a.name, ...(a.aliases ?? [])]) {
      const owner = names.get(nameKey(n));
      if (owner) fail(`can't use the account name "${n}": ${owner === self ? "it lists it twice" : `${owner} already does`}`);
    }
    claim(a, self);
  }
  const all = [...usGaapIntroChart, ...others.flatMap((p) => p.accounts ?? []), ...accounts];
  for (const a of accounts) {
    if (a.contraOf === undefined) continue;
    const base = all.find((b) => b.id === a.contraOf);
    if (!base) fail(`makes "${a.name}" a contra account of "${a.contraOf}", which isn't an account core or a registered pack has`);
    else if (base === a || base.type !== a.type) fail(`makes "${a.name}" a contra account of ${base.name}, which isn't another ${a.type} account`);
  }
}

let chart: { version: number; accounts: readonly Account[] } | undefined;

/**
 * The chart a book starts from when none is given: core's US GAAP intro
 * chart, then each registered pack's accounts. The same array comes back
 * until the registry changes, so account lookups, which are cached per
 * chart array, stay cached.
 */
export function defaultChart(): readonly Account[] {
  if (chart?.version !== version) {
    const added = packs.flatMap((p) => p.accounts ?? []);
    chart = { version, accounts: added.length ? [...usGaapIntroChart, ...added] : usGaapIntroChart };
  }
  return chart.accounts;
}

/** Removes a pack. Mainly for tests. */
export function unregisterPack(id: string) {
  const before = packs.length;
  packs = packs.filter((p) => p.id !== id);
  if (packs.length !== before) version++;
}

/** The registered packs, in the order they were first registered. */
export function registeredPacks(): readonly Pack[] {
  return packs;
}

/** Changes whenever the registry does, so derived tables can be cached. */
export function packsVersion(): number {
  return version;
}

/** Every pack's block keywords, mapped to their readers and packs. */
export function packBlockReaders(): Map<string, { pack: Pack; reader: BlockReader }> {
  return new Map(packs.flatMap((pack) => (pack.blocks ?? []).map((reader) => [reader.keyword, { pack, reader }] as const)));
}

export function packDirectiveReaders(): Map<string, { pack: Pack; reader: DirectiveReader }> {
  return new Map(packs.flatMap((pack) => (pack.directives ?? []).map((reader) => [reader.keyword, { pack, reader }] as const)));
}
