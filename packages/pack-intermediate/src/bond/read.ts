/**
 * The `bond` directive: bonds a book has issued, read from one
 * line such as
 *
 *     bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01
 *
 * It posts nothing. The schedule is a view (schedule.ts), and the
 * `bond-mismatch` check compares the book's entries with it.
 */
import { formatAmount, formatCents, formatTerm, isRealDate, matchAccount, parseAmount, quoted, readFullDate, tokenize } from "@entrypad/core";
import type { Account, Book, DirectiveReader, PackLine, ReadContext, SourceRange, Span, TextChange, Token } from "@entrypad/core";
import { formatPercent, parsePercent } from "../rates.js";
import type { Rate } from "../rates.js";
import { bondKeyword } from "./keyword.js";
import { couponPayment } from "./rate.js";
import { bondRate, bondPrice, bondSchedule, couponDate, MAX_CENTS, maturityOf, periodsOf, perYearOf } from "./schedule.js";
import { bondSettings } from "./settings.js";

export type BondPayments = "semiannually" | "annually";

/** A retirement before maturity: face retired and the price paid for it (excluding accrued interest), in cents, on an ISO date. */
export interface BondRetire {
  face: number;
  on: string;
  price: number;
}

/** A bond issue, from a `bond` line. Amounts are integer cents and rates basis points. */
export interface Bond {
  /** Stable identifier made from the name, e.g. "series-a-notes". */
  id: string;
  name: string;
  face: number;
  /** The stated annual rate: 800 is 8%. */
  coupon: Rate;
  /** The market rate at issue, a year. Exactly one of `yield` and `price` is given. */
  yield?: Rate;
  /** The issue price, excluding accrued interest. */
  price?: number;
  /** Issue costs, which come off the carrying amount. */
  costs?: number;
  /** Months to maturity from the bond's date, a whole number of coupon periods. */
  term: number;
  payments: BondPayments;
  /** ISO date of the bond: interest accrues from it and coupon dates follow it. */
  from: string;
  /** ISO sale date, after `from` and before the first coupon, at par only. */
  issued?: string;
  /** Retirements before maturity, in the order the line writes them. */
  retire?: BondRetire[];
  /**
   * Accounts the line names: ids when they matched the
   * chart, otherwise the names as written. Each is absent when the line
   * leaves it out, and the default applies (see `bondAccountIds`).
   */
  account?: string;
  discount?: string;
  premium?: string;
  interest?: string;
  /** The line, from the word `bond` to the end of its content. */
  source?: SourceRange;
}

/** The accounts a bond posts to, with the defaults filled in. */
export function bondAccountIds(bond: Pick<Bond, "account" | "discount" | "premium" | "interest">) {
  return {
    account: bond.account ?? "bonds-payable",
    discount: bond.discount ?? "discount-on-bonds-payable",
    premium: bond.premium ?? "premium-on-bonds-payable",
    interest: bond.interest ?? "interest-expense",
  };
}

/** The words that start each part of a bond line. An account name holding one goes in double quotes. */
export const bondWords = bondKeyword.words;
type Keyword = (typeof bondWords)[number];
const ACCOUNT_PARTS = ["account", "discount", "premium", "interest"] as const;
type AccountPart = (typeof ACCOUNT_PARTS)[number];
const isAccountPart = (k: Keyword): k is AccountPart => (ACCOUNT_PARTS as readonly string[]).includes(k);

/** The longest term a bond line accepts, in months. */
export const MAX_TERM = 50 * 12;

const FORM = 'Write it as: bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01';
const RETIRE_FORM = "Write a retirement as: retire 100,000 on 2028-07-01 for 98,000";

const isKeyword = (t: Token) => !t.quoted && (bondWords as readonly string[]).includes(t.text.toLowerCase());

interface Part {
  key: Keyword;
  keyToken: Token;
  values: Token[];
}

function splitParts(tokens: readonly Token[]): { parts: Part[]; stray?: Token } {
  const parts: Part[] = [];
  for (const t of tokens) {
    const current = parts[parts.length - 1];
    if (isKeyword(t)) parts.push({ key: t.text.toLowerCase() as Keyword, keyToken: t, values: [] });
    else if (current) current.values.push(t);
    else return { parts, stray: t };
  }
  return { parts };
}

/**
 * `5 years` or `60 months` as a whole number of months, read exactly so a
 * term that isn't a whole number of months is refused rather than rounded
 * (as the loan line reads its term). Beyond any bond it is Infinity.
 */
function readTerm(count: string, unit: string): number | undefined {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(count);
  const perUnit = /^years?$/i.test(unit) ? 12n : /^months?$/i.test(unit) ? 1n : 0n;
  if (!m || !perUnit) return undefined;
  const scale = 10n ** BigInt(m[2]?.length ?? 0);
  const scaled = BigInt(m[1]! + (m[2] ?? "")) * perUnit;
  if (scaled % scale !== 0n || scaled === 0n) return undefined;
  const months = scaled / scale;
  return months > 1_000_000n ? Infinity : Number(months);
}

const isoOf = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** An ISO date as people in the US write it: July 1, 2026. */
export const longDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;

function slug(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "bond";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** Ids already given out in each book, so two bonds with one name get different ids. */
const idsByBook = new WeakMap<Book, Set<string>>();

const article = (type: string) => (type === "asset" || type === "expense" || type === "equity" ? "an" : "a");

/** What each account part must be, and an example of it. */
const ACCOUNT_RULES: Record<AccountPart, { type: Account["type"]; example: string; what: string }> = {
  account: { type: "liability", example: "Bonds Payable", what: "the liability account the bonds are carried in" },
  discount: { type: "liability", example: '"Discount on Bonds Payable"', what: "the contra liability account a discount is carried in" },
  premium: { type: "liability", example: '"Premium on Bonds Payable"', what: "the liability account a premium is carried in" },
  interest: { type: "expense", example: '"Interest Expense"', what: "the expense account the bond's interest is recorded in" },
};

/**
 * Reads one `bond` line. A part that can't be read is reported with its
 * exact range and the bond is left out, so no schedule is drawn from a
 * guess; an account that isn't in the chart is kept as written and
 * flagged, as in a posting.
 */
export function readBond(line: PackLine, { book, settings, report }: ReadContext): Bond | undefined {
  const abs = (span: Span): SourceRange => ({ from: line.from + span.from, to: line.from + span.to });
  const source = abs({ from: line.start, to: line.end });
  let ok = true;
  const flag = (code: string, message: string, span?: Span) => {
    ok = false;
    report({ code, message, target: { source: span ? abs(span) : source } });
  };

  const tokens = tokenize(line.text, { from: line.start + "bond".length, to: line.end });
  if (!tokens?.length || !tokens[0]!.quoted || !tokens[0]!.text.trim()) {
    flag("unreadable-line", `A bond line starts with the bond's name in double quotes. ${FORM}`);
    return undefined;
  }
  const name = tokens[0]!.text.trim();
  const { parts, stray } = splitParts(tokens.slice(1));
  if (stray) {
    flag("unreadable-line", `"${stray.text}" isn't part of a bond line. ${FORM}`, stray.span);
    return undefined;
  }

  // An unquoted account name that holds one of the line's words, as in
  // `discount Discount on Bonds Payable`, splits into parts that repeat.
  // Say what is wrong once, rather than the confusing findings that follow.
  for (const [i, part] of parts.entries()) {
    if (!isAccountPart(part.key)) continue;
    const next = parts[i + 1];
    if (!next || (part.values.length && next.key !== part.key) || (!part.values.length && next.key !== part.key && parts.filter((p) => p.key === next.key).length < 2)) continue;
    const words = [...part.values, next.keyToken, ...next.values];
    const name = line.text.slice(words[0]!.span.from, words[words.length - 1]!.span.to);
    flag(
      "unreadable-line",
      `The account name "${name}" contains "${next.keyToken.text}", one of the bond line's words, so it needs double quotes: ${part.key} "${name}"`,
      { from: part.keyToken.span.from, to: words[words.length - 1]!.span.to },
    );
    return undefined;
  }

  const seen = new Set<Keyword>();
  const spans: Partial<Record<Keyword, Span>> = {};
  const accounts: Partial<Record<AccountPart, { name: string; span: Span }>> = {};
  const retire: (BondRetire & { span: Span })[] = [];
  let face: number | undefined;
  let coupon: Rate | undefined;
  let yieldBp: Rate | undefined;
  let price: number | undefined;
  let costs: number | undefined;
  let term: number | undefined;
  let payments: BondPayments | undefined;
  let from: string | undefined;
  let issued: string | undefined;

  const amountOf = (text: string | undefined, what: string, valueText: string, span: Span, allowZero = false): number | undefined => {
    const r = text === undefined ? undefined : parseAmount(text, settings);
    if (!r || !r.ok || r.negative || (!allowZero && r.cents === 0)) {
      const problem = !r ? "isn't a single amount" : !r.ok ? r.problem : r.negative ? "is negative" : "is zero";
      flag("invalid-amount", `The ${what} "${valueText}" ${problem}`, span);
      return undefined;
    }
    return r.cents;
  };
  const percentOf = (text: string | undefined, what: string, valueText: string, span: Span): Rate | undefined => {
    const r = text === undefined ? undefined : parsePercent(text);
    if (!r || !r.ok) flag("invalid-amount", `The ${what} "${valueText}" ${r && !r.ok ? r.problem : `should be one percentage, e.g. ${what} 8%`}`, span);
    else if (r.rate < 0) flag("invalid-amount", `The ${what} "${valueText}" is negative`, span);
    else return r.rate;
    return undefined;
  };
  const dateOf = (text: string, example: string, span: Span): string | undefined => {
    const d = readFullDate(text, settings);
    if (!d || !isRealDate(d.year, d.month, d.day)) {
      flag("invalid-date", `"${text}" isn't a real date with a year, e.g. ${example}`, span);
      return undefined;
    }
    return isoOf(d.year, d.month, d.day);
  };

  for (const part of parts) {
    const span: Span = { from: part.keyToken.span.from, to: part.values[part.values.length - 1]?.span.to ?? part.keyToken.span.to };
    if (seen.has(part.key) && part.key !== "retire") {
      flag("unreadable-line", `This bond line gives ${part.key} more than once`, span);
      continue;
    }
    seen.add(part.key);
    if (!part.values.length) {
      const help = isAccountPart(part.key)
        ? ` An account name that contains one of the bond line's words goes in double quotes, e.g. ${part.key} ${ACCOUNT_RULES[part.key].example}.`
        : part.key === "retire"
          ? ` ${RETIRE_FORM}`
          : ` ${FORM}`;
      flag("unreadable-line", `Write a value after ${part.key}.${help}`, span);
      continue;
    }
    const valueSpan: Span = { from: part.values[0]!.span.from, to: part.values[part.values.length - 1]!.span.to };
    const valueText = line.text.slice(valueSpan.from, valueSpan.to);
    const one = part.values.length === 1 ? part.values[0]!.text : undefined;
    spans[part.key] = valueSpan;

    switch (part.key) {
      case "account":
      case "discount":
      case "premium":
      case "interest": {
        const first = part.values[0]!;
        if (first.quoted && part.values.length > 1) flag("unreadable-line", `Only one account name can follow ${part.key}`, span);
        else accounts[part.key] = { name: first.quoted ? first.text.trim() : valueText, span: valueSpan };
        break;
      }
      case "face":
        face = amountOf(one, "face amount", valueText, valueSpan);
        break;
      case "coupon":
        coupon = percentOf(one, "coupon", valueText, valueSpan);
        break;
      case "yield":
        yieldBp = percentOf(one, "yield", valueText, valueSpan);
        break;
      case "price":
        price = amountOf(one, "price", valueText, valueSpan);
        break;
      case "costs":
        costs = amountOf(one, "issue costs", valueText, valueSpan, true);
        break;
      case "term": {
        const months = part.values.length === 2 ? readTerm(part.values[0]!.text, part.values[1]!.text) : undefined;
        if (months === undefined) flag("unreadable-line", "Write the term as a number of years or months, e.g. term 5 years or term 60 months", span);
        else if (months > MAX_TERM) flag("unreadable-line", "A bond's term can be 50 years at most", valueSpan);
        else term = months;
        break;
      }
      case "payments": {
        const p = one?.toLowerCase();
        if (p !== "semiannually" && p !== "annually") flag("unreadable-line", `"${valueText}" isn't a coupon frequency. Write payments semiannually or payments annually.`, valueSpan);
        else payments = p;
        break;
      }
      case "from":
        from = dateOf(valueText, "from 2026-01-01", valueSpan);
        break;
      case "issued":
        issued = dateOf(valueText, "issued 2026-04-01", valueSpan);
        break;
      case "retire": {
        const v = part.values;
        if (v.length !== 5 || v[1]!.quoted || v[1]!.text.toLowerCase() !== "on" || v[3]!.quoted || v[3]!.text.toLowerCase() !== "for") {
          flag("unreadable-line", `"retire ${valueText}" can't be read. ${RETIRE_FORM}`, span);
          break;
        }
        const retired = amountOf(v[0]!.text, "face retired", v[0]!.text, v[0]!.span);
        const on = dateOf(v[2]!.text, "retire 100,000 on 2028-07-01 for 98,000", v[2]!.span);
        const paid = amountOf(v[4]!.text, "retirement price", v[4]!.text, v[4]!.span);
        if (retired !== undefined && on !== undefined && paid !== undefined) retire.push({ face: retired, on, price: paid, span });
        break;
      }
    }
  }
  if (!ok) return undefined;

  const missing = (["face", "coupon", "term", "payments", "from"] as const).filter((k) => !seen.has(k));
  if (missing.length) {
    flag("unreadable-line", `This bond line has no ${missing.join(" or ")}. ${FORM}`);
    return undefined;
  }
  if (seen.has("yield") === seen.has("price")) {
    const both = seen.has("yield");
    flag(
      "unreadable-line",
      both
        ? "This bond line gives both a yield and a price. Give one: the market rate at issue (yield 10%) or the issue price (price 92,278.27)."
        : `This bond line has no yield or price. Give the market rate at issue (yield 10%) or the issue price (price 92,278.27). ${FORM}`,
      both ? spans.price : undefined,
    );
    return undefined;
  }
  const perYear = payments === "semiannually" ? 2 : 1;
  if (term! % (12 / perYear) !== 0) {
    flag("unreadable-line", `With ${payments} coupons, the term must be a whole number of ${perYear === 2 ? "half years (6 months each)" : "years"}`, spans.term);
    return undefined;
  }

  const draft: Bond = {
    id: "",
    name,
    face: face!,
    coupon: coupon!,
    ...(yieldBp !== undefined && { yield: yieldBp }),
    ...(price !== undefined && { price }),
    ...(costs !== undefined && { costs }),
    term: term!,
    payments: payments!,
    from: from!,
  };
  const pricing = spans.price ?? spans.yield;
  // A face, coupon or yield can make a price, an interest charge or a total too large to hold exactly: say so rather than fail.
  const tooLarge = (): undefined => {
    flag("bond-too-large", `This bond's price, interest or carrying amount comes to more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show`);
    return undefined;
  };
  const priceOf = (b: Bond): number | undefined => {
    try {
      return bondPrice(b);
    } catch (e) {
      if (e instanceof RangeError) return undefined;
      throw e;
    }
  };

  if (issued !== undefined) {
    const first = couponDate(draft, 1);
    if (issued <= from! || issued >= first) {
      flag(
        "invalid-date",
        issued === from
          ? "The bonds are sold on their own date, so leave issued out"
          : `Bonds sold between interest dates must be sold after their date (${longDate(from!)}) and before the first coupon (${longDate(first)})`,
        spans.issued,
      );
      return undefined;
    }
    if (costs !== undefined && costs > 0) {
      flag("unreadable-line", "Issue costs on bonds sold between interest dates aren't supported: the carrying amount would start below face, as for a discount", spans.costs);
      return undefined;
    }
    const atPar = priceOf(draft);
    if (atPar === undefined) return tooLarge();
    if (atPar !== face) {
      flag(
        "invalid-amount",
        `Bonds sold between interest dates are read at par only: write price ${formatAmount(face!)}${yieldBp !== undefined ? ` or a yield equal to the coupon rate, ${formatPercent(coupon!)}` : ""}. A premium or discount between interest dates isn't supported.`,
        pricing,
      );
      return undefined;
    }
    draft.issued = issued;
  }

  const issuePrice = priceOf(draft);
  if (issuePrice === undefined) return tooLarge();
  if (costs !== undefined && costs >= issuePrice) {
    flag("invalid-amount", `The issue costs (${formatAmount(costs)}) must be less than the price (${formatAmount(issuePrice)})`, spans.costs);
    return undefined;
  }
  const rate = bondRate(draft);
  if (!rate.ok && rate.problem === "too-large") return tooLarge();
  if (!rate.ok) {
    const undiscounted = formatAmount(couponPayment(face!, coupon!, perYear) * periodsOf(draft) + face!);
    flag(
      "invalid-amount",
      rate.problem === "negative"
        ? `The carrying amount at issue (${formatAmount(issuePrice - (costs ?? 0))}) is more than the bond's coupons and face add up to (${undiscounted}), which would need a negative effective rate`
        : "The carrying amount at issue is too small: the effective rate would be over 100% a period",
      costs !== undefined && rate.problem === "too-high" ? spans.costs : pricing,
    );
    return undefined;
  }

  // Retirements in date order: each after issue, before maturity, and of no more face than is left.
  const maturity = maturityOf(draft);
  const issueDate = issued ?? from!;
  let left = face!;
  const byDate = retire.map((r, i) => ({ r, i })).sort((a, b) => (a.r.on < b.r.on ? -1 : a.r.on > b.r.on ? 1 : a.i - b.i));
  for (const { r } of byDate) {
    if (r.on <= issueDate) {
      flag("invalid-date", `A retirement must come after the bonds are issued on ${longDate(issueDate)}`, r.span);
      return undefined;
    }
    if (r.on >= maturity) {
      flag("invalid-date", `A retirement must come before the bonds mature on ${longDate(maturity)}; at maturity they are repaid at face`, r.span);
      return undefined;
    }
    if (r.face > left) {
      flag("invalid-amount", `This retirement is of ${formatAmount(r.face)} of face, but only ${formatAmount(left)} is outstanding on ${longDate(r.on)}`, r.span);
      return undefined;
    }
    left -= r.face;
  }

  // Every figure of the schedule, by either method, must be one Entrypad can show.
  const kept = retire.map(({ face: f, on, price: p }) => ({ face: f, on, price: p }));
  const whole: Bond = { ...draft, ...(kept.length && { retire: kept }) };
  const { dayCount } = bondSettings(settings);
  if (!bondSchedule(whole, { method: "effective-interest", dayCount }) || !bondSchedule(whole, { method: "straight-line", dayCount })) return tooLarge();

  const ids: Partial<Record<AccountPart, string>> = {};
  for (const key of ACCOUNT_PARTS) {
    const named = accounts[key];
    if (!named) continue;
    const found = matchAccount(named.name, book.chart, settings);
    const rule = ACCOUNT_RULES[key];
    if (found && found.type !== rule.type) {
      flag("unreadable-line", `${found.name} is ${article(found.type)} ${found.type} account. The ${key} part needs ${rule.what}, such as ${rule.example.replace(/"/g, "")}.`, named.span);
      return undefined;
    }
    ids[key] = found?.id ?? named.name;
    if (!found) report({ code: "unknown-account", message: `"${named.name}" isn't in the chart`, target: { account: named.name, source: abs(named.span) } });
  }

  let taken = idsByBook.get(book);
  if (!taken) idsByBook.set(book, (taken = new Set()));
  return { ...whole, id: slug(name, taken), ...ids, source };
}

/** Where each part's value sits in a bond line's text (from the word `bond`), so one part can be rewritten in place. */
export interface BondSpans {
  single: Partial<Record<Exclude<Keyword, "retire">, Span>>;
  /** Each `retire` part as written: the whole part from its keyword, and its value. */
  retire: { part: Span; value: Span }[];
}

/** The spans of a `bond` line's parts, or undefined for a line that can't be read this far. */
export function bondValueSpans(lineText: string): BondSpans | undefined {
  if (!/^bond\b/i.test(lineText)) return undefined;
  const tokens = tokenize(lineText, { from: "bond".length, to: lineText.length });
  if (!tokens?.length || !tokens[0]!.quoted) return undefined;
  const { parts, stray } = splitParts(tokens.slice(1));
  if (stray) return undefined;
  const out: BondSpans = { single: {}, retire: [] };
  for (const part of parts) {
    if (!part.values.length) return undefined;
    const value = { from: part.values[0]!.span.from, to: part.values[part.values.length - 1]!.span.to };
    if (part.key === "retire") out.retire.push({ part: { from: part.keyToken.span.from, to: value.to }, value });
    else if (out.single[part.key]) return undefined;
    else out.single[part.key] = value;
  }
  return out;
}

const nameOf = (account: string, chart: readonly Account[]) => chart.find((a) => a.id === account)?.name ?? account;

/** An account name as a bond line writes it: quoted when it holds one of the line's words or a double quote, with each double quote inside written twice. */
function shownName(account: string, chart: readonly Account[]): string {
  const name = nameOf(account, chart);
  const clashes = name.split(/\s+/).some((w) => (bondWords as readonly string[]).includes(w.toLowerCase()));
  return clashes || name !== name.trim() || name.includes('"') ? quoted(name) : name;
}

const retireText = (r: BondRetire) => `${formatAmount(r.face)} on ${r.on} for ${formatAmount(r.price)}`;

/** Writes a `bond` line with every part spelled out, in a fixed order; account parts only when the bond names them. */
export function formatBond(bond: Bond, chart: readonly Account[]): string {
  const pricing = bond.yield !== undefined ? `yield ${formatPercent(bond.yield)}` : `price ${formatAmount(bond.price ?? bond.face)}`;
  const costs = bond.costs !== undefined ? ` costs ${formatAmount(bond.costs)}` : "";
  const issued = bond.issued ? ` issued ${bond.issued}` : "";
  const retire = (bond.retire ?? []).map((r) => ` retire ${retireText(r)}`).join("");
  const accounts = ACCOUNT_PARTS.map((k) => (bond[k] !== undefined ? ` ${k} ${shownName(bond[k]!, chart)}` : "")).join("");
  return `bond ${quoted(bond.name)} face ${formatAmount(bond.face)} coupon ${formatPercent(bond.coupon)} ${pricing}${costs} term ${formatTerm(bond.term)} payments ${bond.payments} from ${bond.from}${issued}${retire}${accounts}`;
}

/**
 * The changes that rewrite a `bond` line. When only the face, coupon,
 * yield, price, costs, term or retirements changed, just those values are
 * rewritten (a term written in months stays in months), a retirement added
 * last is appended and one removed is cut out; any other change writes the
 * whole line afresh.
 */
export function bondLineChanges(text: string, was: Bond, next: Bond, chart: readonly Account[]): TextChange[] {
  if (!was.source) return [];
  const { from, to } = was.source;
  const whole: TextChange[] = [{ from, to, insert: formatBond(next, chart) }];
  const fixed = ["name", "payments", "from", "issued", "account", "discount", "premium", "interest"] as const;
  if (fixed.some((k) => was[k] !== next[k])) return whole;
  if ((was.yield === undefined) !== (next.yield === undefined) || (was.costs === undefined) !== (next.costs === undefined)) return whole;
  const lineText = text.slice(from, to);
  const spans = bondValueSpans(lineText);
  const wasRetire = was.retire ?? [];
  const nextRetire = next.retire ?? [];
  if (!spans || spans.retire.length !== wasRetire.length) return whole;
  const out: TextChange[] = [];
  const at = (span: Span, insert: string) => out.push({ from: from + span.from, to: from + span.to, insert });
  const single = (key: "face" | "coupon" | "yield" | "price" | "costs" | "term", changed: boolean, insert: () => string) => {
    if (!changed) return true;
    const span = spans.single[key];
    if (!span) return false;
    at(span, insert());
    return true;
  };
  const termUnit = () => {
    const span = spans.single.term;
    return span && /months?$/i.test(lineText.slice(span.from, span.to)) ? "months" : "years";
  };
  const fine =
    single("face", was.face !== next.face, () => formatAmount(next.face)) &&
    single("coupon", was.coupon !== next.coupon, () => formatPercent(next.coupon)) &&
    single("yield", was.yield !== next.yield, () => formatPercent(next.yield!)) &&
    single("price", was.price !== next.price, () => formatAmount(next.price!)) &&
    single("costs", was.costs !== next.costs, () => formatAmount(next.costs!)) &&
    single("term", was.term !== next.term, () => formatTerm(next.term, termUnit()));
  if (!fine) return whole;
  const kept = Math.min(wasRetire.length, nextRetire.length);
  for (let i = 0; i < kept; i++) {
    const a = wasRetire[i]!;
    const b = nextRetire[i]!;
    if (a.face !== b.face || a.on !== b.on || a.price !== b.price) at(spans.retire[i]!.value, retireText(b));
  }
  if (nextRetire.length > wasRetire.length) {
    // New retirements go after the last retire part, or at the end of the line.
    const after = spans.retire.length ? spans.retire[spans.retire.length - 1]!.part.to : lineText.length;
    const insert = nextRetire.slice(kept).map((r) => ` retire ${retireText(r)}`).join("");
    out.push({ from: from + after, to: from + after, insert });
  } else {
    for (let i = kept; i < wasRetire.length; i++) {
      const part = spans.retire[i]!.part;
      let start = part.from;
      while (start > 0 && /[ \t ]/.test(lineText[start - 1]!)) start--;
      out.push({ from: from + start, to: from + part.to, insert: "" });
    }
  }
  return out;
}

/** The bonds in a book, from its `bond` lines, in file order. */
export function bondsOf(book: Book): Bond[] {
  return (book.directives?.bond ?? []) as Bond[];
}

/** A copy of the book with one bond replaced. */
export function withBond(book: Book, bond: Bond): Book {
  return { ...book, directives: { ...book.directives, bond: bondsOf(book).map((b) => (b.id === bond.id ? bond : b)) } };
}

/** The bond's coupons a year, as a word for captions. */
export const frequencyWord = (bond: Pick<Bond, "payments">) => (perYearOf(bond) === 2 ? "semiannual" : "annual");

export const bondReader: DirectiveReader = {
  ...bondKeyword,
  read: readBond,
  rewrite: (text, was, next, { book }) => bondLineChanges(text, was as Bond, next as Bond, book.chart),
};
