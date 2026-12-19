import { formatCents, parseAmount, tokenize } from "@entrypad/core";
import { MAX_CENTS, withinMaxCents } from "@entrypad/core/exact";
import type { BlockReader, PackBlock, PackLine, ReadContext, SourceRange, Token } from "@entrypad/core";
import { parseBp, parsePercent, RATE_SCALE, toRate } from "../exact.js";
import type { Rate } from "../exact.js";
import type { Fraction } from "../exact.js";
import { parseQuantity, parseUnitAmount, parseWhole } from "../quantity.js";
import { masterBudget } from "./master.js";
import { budgetSettings } from "./settings.js";
import type { BudgetSettings } from "./settings.js";

/** A master budget runs for one calendar year by quarter or by month. */
export type BudgetGrain = "quarter" | "month";

/** One direct material in a `budget` block. */
export interface MaterialInputs {
  name: string;
  /** Quantity of the material in each unit produced. */
  perUnit: Fraction;
  /** The unit word as written, such as "lb", for labels; empty when left out. */
  unitWord: string;
  /** Price per unit of material, in cents (exact). */
  price: Fraction;
  /** Ending inventory: a share of the next period's needs in basis points, or quantities by period as written. Absent: none kept. */
  ending?: { rate: number } | { quantities: Fraction[] };
  opening: Fraction;
  /** The last period's ending quantity, needed when the ending is a share of next needs. */
  closing?: Fraction;
}

/** Variable and fixed parts of overhead or of selling and administrative expenses. */
export interface CostLine {
  /** Fixed amount per period, integer cents, as written (a short list repeats its last value). */
  fixed: number[];
  /** The non-cash part of the fixed amount, per period, as written. */
  depreciation: number[];
}

/**
 * What a `budget` block says. Money totals are integer cents, amounts per
 * unit exact fractions of cents, quantities exact fractions, rates basis
 * points. Per-period lists are kept as written: a list shorter than the
 * number of periods repeats its last value (see `expand`), so a visual's
 * change can be written back token by token.
 */
export interface BudgetInputs {
  year: number;
  grain: BudgetGrain;
  /** Units sold per period, as written. */
  sales: number[];
  /** Units sold in the first period after the budget. */
  next?: number;
  /** Selling price per unit, in cents, per period as written. */
  price: Fraction[];
  finishedGoods: {
    /** A share of the next period's sales in basis points, or whole units by period as written. Absent: none kept. */
    ending?: { rate: number } | { units: number[] };
    opening: number;
    /** What the opening units cost, in integer cents, when it differs from the budget's unit cost (absorption costing only). */
    cost?: number;
    /** The last period's ending units, when there's no `next` sales figure to take a share of. */
    closing?: number;
  };
  materials: MaterialInputs[];
  labor?: { hours: Fraction; rate: Fraction };
  /** Variable overhead per direct labor hour or per unit produced, in cents, plus its fixed part. */
  overhead?: CostLine & { rate: Fraction; per: "labor-hour" | "unit" };
  /** Variable selling and administrative cost per unit sold (cents) or as a share of sales (basis points), plus its fixed part. */
  selling?: CostLine & ({ perUnit: Fraction } | { ofSales: number });
  /** Shares of a period's sales collected in that period, the next and so on. Absent: all in the period of sale. */
  collections?: number[];
  /** Shares of a period's materials purchases paid in that period, the next and so on. Absent: all in the period bought. */
  purchasesPaid?: number[];
  opening: { cash: number; receivables: number; payables: number; equipment: number; loan: number; taxPayable: number };
  minimumCash?: number;
  /** A line of credit: the annual rate, and the multiple it is drawn and repaid in (cents). */
  borrow?: { rate: Rate; multiple?: number };
  capex: number[];
  dividends: number[];
  taxPayments: number[];
  /** Income tax rate on the year's income before taxes. */
  tax: Rate;
  /**
   * Where things are written: `header`, `sales.0` and on for each sales
   * figure, `next`, `minimum-cash`, and `line:<keyword>` (or
   * `line:material.<i>`) for each whole line, for squiggles.
   */
  sources: Record<string, SourceRange>;
}

/** The number of periods in a budget's year. */
export const periodCount = (grain: BudgetGrain): number => (grain === "quarter" ? 4 : 12);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The period labels users see: Q1 to Q4, or Jan to Dec. */
export const periodLabels = (grain: BudgetGrain): string[] => (grain === "quarter" ? ["Q1", "Q2", "Q3", "Q4"] : [...MONTHS]);

/** A per-period list expanded to every period, a short list repeating its last value; an empty list is `empty` throughout. */
export function expand<T>(list: readonly T[], periods: number, empty: T): T[] {
  if (!list.length) return Array.from({ length: periods }, () => empty);
  return Array.from({ length: periods }, (_, k) => list[Math.min(k, list.length - 1)]!);
}

/** Shared by the budget readers: ranges, findings and value readers for one block. */
export function readerTools(context: ReadContext) {
  const { report } = context;
  const state = { ok: true };
  const lineRange = (line: PackLine): SourceRange => ({ from: line.from + line.start, to: line.from + line.end });
  const at = (line: PackLine, t: Token): SourceRange => ({ from: line.from + t.span.from, to: line.from + t.span.to });
  const fail = (source: SourceRange, message: string, code = "unreadable-line") => {
    report({ code, message, target: { source } });
    state.ok = false;
  };
  const bad = (line: PackLine, t: Token, message: string) => fail(at(line, t), message, "invalid-amount");

  /** Money total into integer cents; never negative. */
  const amount = (line: PackLine, t: Token): number | undefined => {
    if (t.quoted) return void fail(at(line, t), `"${t.text}" isn't an amount`);
    const read = parseAmount(t.text, context.settings);
    if (!read.ok) return void bad(line, t, `"${t.text}" ${read.problem}`);
    if (read.negative && read.cents !== 0) return void bad(line, t, `"${t.text}" can't be negative here`);
    return read.cents;
  };
  const unitAmount = (line: PackLine, t: Token): Fraction | undefined => {
    if (t.quoted) return void fail(at(line, t), `"${t.text}" isn't an amount per unit`);
    const read = parseUnitAmount(t.text);
    if (!read.ok) return void bad(line, t, `"${t.text}" ${read.problem}`);
    return read.value;
  };
  const quantity = (line: PackLine, t: Token): Fraction | undefined => {
    if (t.quoted) return void fail(at(line, t), `"${t.text}" isn't a quantity`);
    const read = parseQuantity(t.text);
    if (!read.ok) return void bad(line, t, `"${t.text}" ${read.problem}`);
    return read.value;
  };
  const whole = (line: PackLine, t: Token): number | undefined => {
    if (t.quoted) return void fail(at(line, t), `"${t.text}" isn't a number of units`);
    const read = parseWhole(t.text);
    if (!read.ok) return void bad(line, t, `"${t.text}" ${read.problem}`);
    return read.value;
  };
  /** A share into whole basis points (to a hundredth of a percent); never negative. */
  const percent = (line: PackLine, t: Token, what = "A rate"): number | undefined => {
    if (t.quoted) return void fail(at(line, t), `"${t.text}" isn't a percentage`);
    const read = parseBp(t.text);
    if (!read.ok) return void bad(line, t, `"${t.text}" ${read.problem}`);
    if (read.bp < 0) return void bad(line, t, `${what} can't be negative`);
    return read.bp;
  };
  /** An interest or tax rate (to a ten-thousandth of a percent); never negative, and below `below` (in millionths) when given. */
  const ratePercent = (line: PackLine, t: Token, below?: number, what = "A rate"): Rate | undefined => {
    if (t.quoted) return void fail(at(line, t), `"${t.text}" isn't a percentage`);
    const read = parsePercent(t.text);
    if (!read.ok) return void bad(line, t, `"${t.text}" ${read.problem}`);
    if (read.rate < 0) return void bad(line, t, `${what} can't be negative`);
    if (below !== undefined && read.rate >= below) return void bad(line, t, `${what} must be below ${below / 10_000}%`);
    return read.rate;
  };
  /** Reads every token with `one`; undefined if any fails (each failure reported). */
  const all = <T>(line: PackLine, tokens: readonly Token[], one: (line: PackLine, t: Token) => T | undefined): T[] | undefined => {
    const out = tokens.map((t) => one(line, t));
    return out.every((v) => v !== undefined) ? (out as T[]) : undefined;
  };
  const isWord = (t: Token | undefined, ...words: string[]) => t !== undefined && !t.quoted && words.includes(t.text.toLowerCase());
  return { state, lineRange, at, fail, bad, amount, unitAmount, quantity, whole, percent, ratePercent, all, isWord };
}

/**
 * Splits a line's tokens at its option words: the tokens before the first
 * option, then each option with the tokens up to the next one. Returns the
 * repeated option's token when an option is given twice.
 */
export function options(tokens: readonly Token[], words: readonly string[]): { lead: Token[]; opts: Map<string, { word: Token; values: Token[] }>; repeated?: Token } {
  const lead: Token[] = [];
  const opts = new Map<string, { word: Token; values: Token[] }>();
  let current: Token[] = lead;
  let repeated: Token | undefined;
  for (const t of tokens) {
    const w = t.quoted ? undefined : t.text.toLowerCase();
    if (w !== undefined && words.includes(w)) {
      if (opts.has(w)) repeated ??= t;
      const entry = { word: t, values: [] as Token[] };
      opts.set(w, entry);
      current = entry.values;
    } else current.push(t);
  }
  return { lead, opts, ...(repeated && { repeated }) };
}

const HEADER = 'Write the budget line as: budget "Hilltop Trainers 2027" 2027 by quarter (or by month)';

/** How each line is written, for messages. `{p}` is the period word. */
const FORMS: Record<string, string> = {
  sales: "sales 1,000 1,200 1,800 1,400 next 1,100, the units sold each {p} (a short list repeats its last figure)",
  price: "price 80, or one price per {p}",
  "finished-goods": "finished-goods ending 20% of next sales opening 200, or ending with units for each {p}",
  material: 'material "Steel" 4 lb per unit at 2.50 ending 10% of next needs opening 440 closing 460',
  labor: "labor 0.5 hours per unit at 24",
  overhead: "overhead 6 per labor-hour fixed 15,000 depreciation 4,000 (or per unit)",
  selling: "selling 3 per unit fixed 12,000 depreciation 1,000, or selling 5% of sales",
  collections: "collections 60% 40%, the shares of each {p}'s sales collected in that {p}, the next and so on",
  "purchases-paid": "purchases-paid 50% 50%, the shares of each {p}'s purchases paid in that {p}, the next and so on",
  opening: "opening cash 20,000 receivables 30,000 payables 6,000 equipment 150,000 (also loan and tax-payable)",
  "minimum-cash": "minimum-cash 15,000",
  borrow: "borrow 12% multiple 1,000",
  capex: "capex 0 70,000 0 0, one amount per {p}",
  dividends: "dividends 0 0 0 10,000, one amount per {p}",
  "tax-payments": "tax-payments 0 0 0 40,000, one amount per {p}",
  tax: "tax 25%",
};
const LINE_WORDS = Object.keys(FORMS);

/** Reads a `budget` block: the master budget. */
export const budgetReader: BlockReader = {
  keyword: "budget",
  // So that a posting such as `Budget Reserve 1,000` at the first column stays a posting.
  named: true,
  words: ["by"],
  read: readBudget,
};

function readBudget(block: PackBlock, context: ReadContext) {
  const tools = readerTools(context);
  const { state, lineRange, at, fail, bad, amount, unitAmount, quantity, whole, percent, ratePercent, all, isWord } = tools;

  const header = block.header;
  const head = tokenize(header.text, { from: header.start + "budget".length, to: header.end });
  const name = head?.[0]?.quoted ? head[0].text.trim() : undefined;
  if (!head || !name || head.length !== 4 || head[1]!.quoted || !/^\d{4}$/.test(head[1]!.text) || !isWord(head[2], "by") || !isWord(head[3], "quarter", "month")) {
    fail(lineRange(header), HEADER);
    return undefined;
  }
  const year = Number(head[1]!.text);
  const grain: BudgetGrain = head[3]!.text.toLowerCase() === "quarter" ? "quarter" : "month";
  const m = periodCount(grain);
  const p = grain;
  const form = (word: string) => FORMS[word]!.replaceAll("{p}", p);
  const sources: Record<string, SourceRange> = { header: lineRange(header), year: at(header, head[1]!) };

  const inputs: Partial<BudgetInputs> & { materials: MaterialInputs[] } = { materials: [] };
  const seen = new Set<string>();

  for (const line of block.body) {
    const tokens = tokenize(line.text, { from: line.start, to: line.end });
    const word = tokens?.[0] && !tokens[0].quoted ? tokens[0].text.toLowerCase() : undefined;
    if (!tokens || word === undefined || !LINE_WORDS.includes(word)) {
      fail(lineRange(line), `This line isn't part of a budget. Its lines are ${LINE_WORDS.join(", ")}.`);
      continue;
    }
    if (word !== "material" && seen.has(word)) {
      fail(lineRange(line), `The budget already has a ${word} line above`);
      continue;
    }
    seen.add(word);
    const rest = tokens.slice(1);
    const key = word === "material" ? `line:material.${inputs.materials.length}` : `line:${word}`;
    sources[key] = lineRange(line);
    const shape = () => fail(lineRange(line), `Write it as: ${form(word)}`);
    /** A per-period list: at least one value, at most one per period. */
    const list = <T>(tokens: readonly Token[], one: (line: PackLine, t: Token) => T | undefined): T[] | undefined => {
      if (!tokens.length) return void shape();
      if (tokens.length > m) return void fail(at(line, tokens[m]!), `The budget has ${m} ${p}s, so give at most ${m} figures`);
      return all(line, tokens, one);
    };

    switch (word) {
      case "sales": {
        const o = options(rest, ["next"]);
        if (o.repeated) {
          shape();
          break;
        }
        const values = list(o.lead, whole);
        if (values) {
          inputs.sales = values;
          o.lead.forEach((t, i) => (sources[`sales.${i}`] = at(line, t)));
        }
        const next = o.opts.get("next");
        if (next) {
          if (next.values.length !== 1) shape();
          else {
            const n = whole(line, next.values[0]!);
            if (n !== undefined) {
              inputs.next = n;
              sources.next = at(line, next.values[0]!);
            }
          }
        }
        break;
      }
      case "price": {
        const values = list(rest, unitAmount);
        if (values) inputs.price = values;
        break;
      }
      case "finished-goods": {
        const o = options(rest, ["ending", "opening", "cost", "closing"]);
        if (o.lead.length || o.repeated || !o.opts.size) {
          shape();
          break;
        }
        const fg: BudgetInputs["finishedGoods"] = { opening: 0 };
        const ending = o.opts.get("ending");
        if (ending) {
          const v = ending.values;
          if (v[0]?.text.endsWith("%")) {
            if (v.length !== 4 || !isWord(v[1], "of") || !isWord(v[2], "next") || !isWord(v[3], "sales")) shape();
            else {
              const bp = percent(line, v[0]!);
              if (bp !== undefined) fg.ending = { rate: bp };
            }
          } else {
            const units = list(v, whole);
            if (units) fg.ending = { units };
          }
        }
        const single = (opt: string, read: (line: PackLine, t: Token) => number | undefined): number | undefined => {
          const o2 = o.opts.get(opt);
          if (!o2) return undefined;
          if (o2.values.length !== 1) return void shape();
          return read(line, o2.values[0]!);
        };
        fg.opening = single("opening", whole) ?? 0;
        const cost = single("cost", amount);
        if (cost !== undefined) fg.cost = cost;
        const closing = single("closing", whole);
        if (closing !== undefined) fg.closing = closing;
        if (o.opts.has("closing") && !(fg.ending && "rate" in fg.ending)) {
          fail(lineRange(line), "A closing quantity is for an ending given as a share of next sales, such as ending 20% of next sales");
        }
        if (o.opts.has("cost") && !fg.opening) fail(lineRange(line), "A cost for opening finished goods needs an opening quantity, such as opening 200 cost 7,000");
        inputs.finishedGoods = fg;
        break;
      }
      case "material": {
        const o = options(rest, ["ending", "opening", "closing"]);
        const lead = o.lead;
        const name = lead[0]?.quoted ? lead[0].text.trim() : undefined;
        // The unit word is optional: `4 lb per unit` or `4 per unit`.
        const hasWord = lead.length === 7;
        const per = hasWord ? 3 : 2;
        if (!name || o.repeated || (lead.length !== 6 && lead.length !== 7) || (hasWord && lead[2]!.quoted) || !isWord(lead[per], "per") || !isWord(lead[per + 1], "unit") || !isWord(lead[per + 2], "at")) {
          shape();
          break;
        }
        if (inputs.materials.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
          fail(at(line, lead[0]!), `The budget already has a material named "${name}"`);
          break;
        }
        const perUnit = quantity(line, lead[1]!);
        const price = unitAmount(line, lead[per + 3]!);
        const material: Partial<MaterialInputs> = { name, unitWord: hasWord ? lead[2]!.text : "", opening: { num: 0n, den: 1n } };
        const ending = o.opts.get("ending");
        if (ending) {
          const v = ending.values;
          if (v[0]?.text.endsWith("%")) {
            if (v.length !== 4 || !isWord(v[1], "of") || !isWord(v[2], "next") || !isWord(v[3], "needs")) shape();
            else {
              const bp = percent(line, v[0]!);
              if (bp !== undefined) material.ending = { rate: bp };
            }
          } else {
            const quantities = list(v, quantity);
            if (quantities) material.ending = { quantities };
          }
        }
        for (const opt of ["opening", "closing"] as const) {
          const o2 = o.opts.get(opt);
          if (!o2) continue;
          if (o2.values.length !== 1) shape();
          else {
            const q = quantity(line, o2.values[0]!);
            if (q) material[opt] = q;
          }
        }
        if (material.ending && "rate" in material.ending && !o.opts.has("closing")) {
          fail(lineRange(line), `The last ${p}'s ending needs a closing quantity, since there's no later ${p} to take a share of, such as closing 460`);
        }
        if (o.opts.has("closing") && !(material.ending && "rate" in material.ending)) {
          fail(lineRange(line), "A closing quantity is for an ending given as a share of next needs, such as ending 10% of next needs");
        }
        if (perUnit && price) inputs.materials.push({ ...(material as MaterialInputs), perUnit, price });
        break;
      }
      case "labor": {
        if (rest.length !== 6 || !isWord(rest[1], "hours", "hour") || !isWord(rest[2], "per") || !isWord(rest[3], "unit") || !isWord(rest[4], "at")) {
          shape();
          break;
        }
        const hours = quantity(line, rest[0]!);
        const rate = unitAmount(line, rest[5]!);
        if (hours && rate) inputs.labor = { hours, rate };
        break;
      }
      case "overhead":
      case "selling": {
        const o = options(rest, ["fixed", "depreciation"]);
        const lead = o.lead;
        if (o.repeated || lead.length !== 3) {
          shape();
          break;
        }
        const fixed = o.opts.get("fixed") ? list(o.opts.get("fixed")!.values, amount) : [];
        const depreciation = o.opts.get("depreciation") ? list(o.opts.get("depreciation")!.values, amount) : [];
        if (!fixed || !depreciation) break;
        const fixedAll = expand(fixed, m, 0);
        if (expand(depreciation, m, 0).some((d, k) => d > fixedAll[k]!)) {
          fail(lineRange(line), `Depreciation is part of the fixed amount, so it can't be more than the fixed amount in any ${p}`);
          break;
        }
        if (word === "overhead") {
          if (!isWord(lead[1], "per") || !isWord(lead[2], "labor-hour", "unit")) {
            shape();
            break;
          }
          const rate = unitAmount(line, lead[0]!);
          if (rate) inputs.overhead = { rate, per: lead[2]!.text.toLowerCase() === "unit" ? "unit" : "labor-hour", fixed, depreciation };
        } else if (isWord(lead[1], "per") && isWord(lead[2], "unit")) {
          const perUnit = unitAmount(line, lead[0]!);
          if (perUnit) inputs.selling = { perUnit, fixed, depreciation };
        } else if (isWord(lead[1], "of") && isWord(lead[2], "sales")) {
          const bp = percent(line, lead[0]!);
          if (bp !== undefined) inputs.selling = { ofSales: bp, fixed, depreciation };
        } else shape();
        break;
      }
      case "collections":
      case "purchases-paid": {
        const rates = list(rest, (l, t) => percent(l, t));
        if (rates) inputs[word === "collections" ? "collections" : "purchasesPaid"] = rates;
        break;
      }
      case "opening": {
        const o = options(rest, ["cash", "receivables", "payables", "equipment", "loan", "tax-payable"]);
        if (o.lead.length || o.repeated || !o.opts.size || [...o.opts.values()].some((v) => v.values.length !== 1)) {
          shape();
          break;
        }
        const read = (k: string) => {
          const v = o.opts.get(k);
          return v ? amount(line, v.values[0]!) : 0;
        };
        inputs.opening = {
          cash: read("cash") ?? 0,
          receivables: read("receivables") ?? 0,
          payables: read("payables") ?? 0,
          equipment: read("equipment") ?? 0,
          loan: read("loan") ?? 0,
          taxPayable: read("tax-payable") ?? 0,
        };
        break;
      }
      case "minimum-cash": {
        if (rest.length !== 1) {
          shape();
          break;
        }
        const cents = amount(line, rest[0]!);
        if (cents !== undefined) {
          inputs.minimumCash = cents;
          sources["minimum-cash"] = at(line, rest[0]!);
        }
        break;
      }
      case "borrow": {
        const o = options(rest, ["multiple"]);
        if (o.repeated || o.lead.length !== 1 || (o.opts.has("multiple") && o.opts.get("multiple")!.values.length !== 1)) {
          shape();
          break;
        }
        let bp = ratePercent(line, o.lead[0]!, undefined, "An interest rate");
        // A period's interest must be less than what is borrowed, or no borrowing can ever cover it.
        if (bp !== undefined && bp >= RATE_SCALE * m) {
          bad(line, o.lead[0]!, `A line of credit's rate must be below ${m * 100}% a year in a budget by ${p}, so that a ${p}'s interest is less than what is borrowed`);
          bp = undefined;
        }
        const multipleToken = o.opts.get("multiple")?.values[0];
        const multiple = multipleToken ? amount(line, multipleToken) : undefined;
        if (multipleToken && multiple === 0) bad(line, multipleToken, "The multiple must be more than zero");
        if (bp !== undefined && (!multipleToken || multiple)) inputs.borrow = { rate: bp, ...(multiple && { multiple }) };
        break;
      }
      case "capex":
      case "dividends":
      case "tax-payments": {
        const values = list(rest, amount);
        if (values) inputs[word === "capex" ? "capex" : word === "dividends" ? "dividends" : "taxPayments"] = values;
        break;
      }
      case "tax": {
        if (rest.length !== 1) {
          shape();
          break;
        }
        const r = ratePercent(line, rest[0]!, RATE_SCALE, "A tax rate");
        if (r !== undefined) inputs.tax = r;
        break;
      }
    }
  }

  const missing = (["sales", "price"] as const).filter((w) => !seen.has(w));
  if (missing.length) fail(lineRange(header), `This budget needs ${missing.map((w) => `a ${w} line`).join(" and ")}`);
  if (!state.ok || !inputs.sales || !inputs.price) return undefined;

  const fg = inputs.finishedGoods ?? { opening: 0 };
  if (fg.ending && "rate" in fg.ending && inputs.next === undefined && fg.closing === undefined) {
    fail(sources["line:finished-goods"]!, `The last ${p}'s ending finished goods need next sales (such as sales ... next 1,100) or a closing quantity`);
  }
  if (inputs.overhead?.per === "labor-hour" && !inputs.labor) {
    fail(sources["line:overhead"]!, "Overhead per labor-hour needs a labor line, such as labor 0.5 hours per unit at 24");
  }
  const opening = inputs.opening ?? { cash: 0, receivables: 0, payables: 0, equipment: 0, loan: 0, taxPayable: 0 };
  if (opening.loan && !inputs.borrow) {
    fail(sources["line:opening"]!, "An opening loan needs a borrow line, which gives its rate, such as borrow 12% multiple 1,000");
  }
  if (!state.ok) return undefined;

  const data: BudgetInputs = {
    year,
    grain,
    sales: inputs.sales,
    ...(inputs.next !== undefined && { next: inputs.next }),
    price: inputs.price,
    finishedGoods: fg,
    materials: inputs.materials,
    ...(inputs.labor && { labor: inputs.labor }),
    ...(inputs.overhead && { overhead: inputs.overhead }),
    ...(inputs.selling && { selling: inputs.selling }),
    ...(inputs.collections && { collections: inputs.collections }),
    ...(inputs.purchasesPaid && { purchasesPaid: inputs.purchasesPaid }),
    opening,
    ...(inputs.minimumCash !== undefined && { minimumCash: inputs.minimumCash }),
    ...(inputs.borrow && { borrow: inputs.borrow }),
    capex: inputs.capex ?? [],
    dividends: inputs.dividends ?? [],
    taxPayments: inputs.taxPayments ?? [],
    tax: inputs.tax ?? toRate(0),
    sources,
  };
  // Every figure must be one Entrypad can show exactly; otherwise nothing is worked out from the block.
  if (!fitsBudget(data, budgetSettings(context.settings))) {
    fail(lineRange(header), `This budget's figures come to more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show, so it isn't worked out`, "budget-too-large");
    return undefined;
  }
  return { name, data };
}

/**
 * True when the master budget works out with every figure one Entrypad can
 * show exactly. A budget with larger figures would throw or lose cents.
 */
export function fitsBudget(data: BudgetInputs, settings: BudgetSettings): boolean {
  try {
    return withinMaxCents(masterBudget(data, settings));
  } catch (e) {
    if (e instanceof RangeError) return false;
    throw e;
  }
}
