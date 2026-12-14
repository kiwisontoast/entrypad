/**
 * The `deferred-tax` block (decision 51): one jurisdiction over a run of
 * calendar years, read from lines such as
 *
 *     deferred-tax "Copperline Fabrication" years 2026..2029
 *     pretax-income 200,000 200,000 200,000 200,000
 *     rate 21%
 *     rate 25% from 2028 enacted 2026
 *     difference "Depreciation" 90,000 60,000 30,000 0
 *
 * It posts nothing. Its figures are a view (see deferred.ts), and the
 * `deferred-tax-mismatch` check compares the book's year end with them.
 */
import { looksLikeAmount, matchAccount, parseAmount, tokenize } from "@entrypad/core";
import type { Account, BlockReader, PackLine, ReadContext, SourceRange, Token } from "@entrypad/core";
import { parsePercent } from "../rates.js";
import { taxKeyword } from "./keyword.js";
import { MACRS_CLASSES } from "./macrs.js";
import type { MacrsClass } from "./macrs.js";

/** Amounts written one per year of the block, with where each is written. */
export interface YearAmounts {
  /** Integer cents, one per year from the first. */
  values: number[];
  sources: SourceRange[];
}

/** Pretax financial income: an amount per year, or `book` for the year the book in the same file ends in. */
export interface PretaxIncome {
  values: (number | "book")[];
  sources: SourceRange[];
}

/** An enacted rate (decision 53). Without `from` it is the rate for every year; without `enacted` it is known from the start. */
export interface TaxRate {
  /** Basis points: 2100 is 21%. */
  bp: number;
  /** The first year the rate applies to. */
  from?: number;
  /** The year the rate is enacted: known from the end of that year. */
  enacted?: number;
  sources: { line: SourceRange; rate: SourceRange; from?: SourceRange; enacted?: SourceRange };
}

/** How a linked asset is depreciated for tax, by calendar year from the year it is placed in service (decision 59). */
export type TaxMethod =
  | { kind: "macrs"; recovery: MacrsClass }
  | { kind: "straight-line"; years: number }
  | { kind: "double-declining"; years: number }
  | { kind: "listed"; amounts: number[] };

/** A temporary difference given as its balance at each year end (decision 52): positive is taxable, negative deductible. */
export interface ListedDifference {
  kind: "difference";
  name: string;
  balances: YearAmounts;
  /** The balance before the first year; 0 unless written. */
  opening: number;
  sources: { line: SourceRange; name: SourceRange; opening?: SourceRange };
}

/** A temporary difference worked out from a book `asset` and a tax method (decision 59). */
export interface DepreciationDifference {
  kind: "depreciation";
  /** The asset's name, as its asset line writes it. */
  name: string;
  /** The asset's id in the book. */
  asset: string;
  method: TaxMethod;
  sources: { line: SourceRange; name: SourceRange; method: SourceRange };
}

export type TemporaryDifference = ListedDifference | DepreciationDifference;

/** A permanent difference: `nondeductible` adds to taxable income, `tax-exempt` takes from it. */
export interface PermanentDifference {
  kind: "nondeductible" | "tax-exempt";
  name: string;
  amounts: YearAmounts;
  sources: { line: SourceRange; name: SourceRange };
}

/** The accounts the block's figures belong in, as ids when they matched the chart, otherwise as written. */
export interface TaxAccounts {
  liability: string;
  asset: string;
  allowance: string;
  expense: string;
  payable: string;
}

/** What a `deferred-tax` block says. Amounts are integer cents and rates basis points. */
export interface DeferredTaxInputs {
  firstYear: number;
  lastYear: number;
  pretax: PretaxIncome;
  /** In the order written. */
  rates: TaxRate[];
  differences: TemporaryDifference[];
  permanent: PermanentDifference[];
  /** The valuation allowance at each year end (decision 56); absent when the block has no such line. */
  allowance?: { amounts: YearAmounts; opening: number; sources: { line: SourceRange; opening?: SourceRange } };
  accounts: TaxAccounts;
  sources: {
    header: SourceRange;
    years: SourceRange;
    /** The block's last line, after which a new line goes. */
    last: SourceRange;
  };
}

/** The most years a block can span. */
export const MAX_TAX_YEARS = 50;

/** The longest tax life `straight-line` and `double-declining` accept, in years. */
export const MAX_TAX_LIFE = 50;

export const DEFAULT_TAX_ACCOUNTS: TaxAccounts = {
  liability: "deferred-tax-liability",
  asset: "deferred-tax-asset",
  allowance: "valuation-allowance-for-deferred-tax-assets",
  expense: "income-tax-expense",
  payable: "income-taxes-payable",
};

/** The words that start each part of an `accounts` line, matched in lower case only, since every default account's name holds one. */
export const ACCOUNT_PARTS = ["liability", "asset", "allowance", "expense", "payable"] as const;
type AccountPart = (typeof ACCOUNT_PARTS)[number];

/** The account type each part needs. */
const PART_TYPE: Record<AccountPart, Account["type"]> = {
  liability: "liability",
  asset: "asset",
  allowance: "asset",
  expense: "expense",
  payable: "liability",
};

const PART_EXAMPLE: Record<AccountPart, string> = {
  liability: "Deferred Tax Liability",
  asset: "Deferred Tax Asset",
  allowance: "Valuation Allowance for Deferred Tax Assets",
  expense: "Income Tax Expense",
  payable: "Income Taxes Payable",
};

/** The words a line of the block starts with. None is a core directive word, so none ends the block (`depreciation`, not `asset`). */
export const TAX_LINES = ["pretax-income", "rate", "difference", "depreciation", "nondeductible", "tax-exempt", "valuation-allowance", "accounts"] as const;

const HEADER = 'Write the block\'s first line as: deferred-tax "Name" years 2026..2029';
const LINES = "The lines of a deferred-tax block are pretax-income, rate, difference, depreciation, nondeductible, tax-exempt, valuation-allowance and accounts.";

const article = (type: string) => (type === "asset" || type === "expense" || type === "equity" ? "an" : "a");

/** Reads a `deferred-tax` block. Returns undefined, after reporting why, when any line can't be read. */
export const deferredTaxReader: BlockReader = {
  ...taxKeyword,
  read(block, context) {
    const { report, settings, book } = context;
    const lineRange = (line: PackLine): SourceRange => ({ from: line.from + line.start, to: line.from + line.end });
    const at = (line: PackLine, t: Token): SourceRange => ({ from: line.from + t.span.from, to: line.from + t.span.to });
    const across = (line: PackLine, a: Token, b: Token): SourceRange => ({ from: line.from + a.span.from, to: line.from + b.span.to });
    let ok = true;
    const fail = (source: SourceRange, message: string, code = "unreadable-line") => {
      ok = false;
      report({ code, message, target: { source } });
    };

    const header = block.header;
    const head = tokenize(header.text, { from: header.start + taxKeyword.keyword.length, to: header.end });
    const name = head?.[0]?.quoted ? head[0].text.trim() : undefined;
    const yearsToken = head?.[2];
    const years = head && head.length === 3 && !head[1]!.quoted && head[1]!.text.toLowerCase() === "years" && !yearsToken!.quoted ? /^(\d{4})\.\.(\d{4})$/.exec(yearsToken!.text) : null;
    if (!head || !name || !years) {
      fail(lineRange(header), HEADER);
      return undefined;
    }
    const firstYear = Number(years[1]);
    const lastYear = Number(years[2]);
    if (lastYear < firstYear || lastYear - firstYear + 1 > MAX_TAX_YEARS) {
      fail(at(header, yearsToken!), `The years run from the first to the last, at most ${MAX_TAX_YEARS} of them, e.g. 2026..2029`);
      return undefined;
    }
    const count = lastYear - firstYear + 1;
    const span = count === 1 ? `${firstYear}` : `${firstYear} to ${lastYear}`;

    /** Reads `count` amounts from the tokens; `book` is allowed where `allowBook` says. */
    const readAmounts = (
      line: PackLine,
      word: string,
      tokens: Token[],
      options: { negative: boolean; book?: boolean; first: Token },
    ): { values: (number | "book")[]; sources: SourceRange[] } | undefined => {
      const where = tokens.length ? across(line, tokens[0]!, tokens[tokens.length - 1]!) : at(line, options.first);
      if (tokens.length !== count) {
        fail(where, `${word} gives ${tokens.length} amount${tokens.length === 1 ? "" : "s"} for ${count} year${count === 1 ? "" : "s"} (${span}). Give one amount per year.`);
        return undefined;
      }
      const values: (number | "book")[] = [];
      const sources: SourceRange[] = [];
      let good = true;
      tokens.forEach((t, i) => {
        if (options.book && !t.quoted && t.text.toLowerCase() === "book") {
          const period = book.period;
          const year = firstYear + i;
          if (!period) {
            fail(at(line, t), 'The file has no book line with a period, so there is no book to take pretax income from. Add one, e.g. book "Copperline Fabrication" period 2026-01-01..2026-12-31');
            good = false;
          } else if (+period.end.slice(0, 4) !== year) {
            fail(at(line, t), `book can stand only for ${+period.end.slice(0, 4)}, the year the book's period ends in, not ${year}`);
            good = false;
          } else {
            values.push("book");
            sources.push(at(line, t));
          }
          return;
        }
        const r = t.quoted ? undefined : parseAmount(t.text, settings);
        if (!r || !r.ok) {
          fail(at(line, t), `"${t.text}" ${r && !r.ok ? r.problem : "isn't an amount"}`, "invalid-amount");
          good = false;
          return;
        }
        if (r.negative && r.cents !== 0 && !options.negative) {
          fail(at(line, t), `"${t.text}" is negative. ${word} amounts are zero or more.`, "invalid-amount");
          good = false;
          return;
        }
        values.push(r.negative && r.cents !== 0 ? -r.cents : r.cents);
        sources.push(at(line, t));
      });
      return good ? { values, sources } : undefined;
    };

    /** Takes `opening <amount>` out of the tokens, if it is there. */
    const takeOpening = (line: PackLine, tokens: Token[], negative: boolean): { tokens: Token[]; opening?: { cents: number; source: SourceRange } } | undefined => {
      const i = tokens.findIndex((t) => !t.quoted && t.text === "opening");
      if (i < 0) return { tokens };
      const value = tokens[i + 1];
      const rest = [...tokens.slice(0, i), ...tokens.slice(i + 2)];
      const r = value && !value.quoted ? parseAmount(value.text, settings) : undefined;
      if (!value || !r || !r.ok || (r.negative && r.cents !== 0 && !negative)) {
        const problem = !value ? "needs an amount after it, e.g. opening 12,000" : !r ? "isn't an amount" : !r.ok ? r.problem : "is negative";
        fail(value ? at(line, value) : at(line, tokens[i]!), `opening ${value ? `"${value.text}" ${problem}` : problem}`, "invalid-amount");
        return undefined;
      }
      return { tokens: rest, opening: { cents: r.negative && r.cents !== 0 ? -r.cents : r.cents, source: at(line, value) } };
    };

    let pretax: PretaxIncome | undefined;
    let pretaxSeen = false;
    const rates: TaxRate[] = [];
    const differences: TemporaryDifference[] = [];
    const permanent: PermanentDifference[] = [];
    let allowance: DeferredTaxInputs["allowance"];
    let allowanceSeen = false;
    let accountsSeen = false;
    const accounts: TaxAccounts = { ...DEFAULT_TAX_ACCOUNTS };
    const names = new Set<string>();
    const assetsLinked = new Set<string>();
    let last: SourceRange = lineRange(header);

    for (const line of block.body) {
      last = lineRange(line);
      const tokens = tokenize(line.text, { from: line.start, to: line.end });
      if (!tokens?.length) {
        fail(lineRange(line), tokens ? LINES : "This line has a double quote with no closing quote");
        continue;
      }
      const lead = tokens[0]!;
      const word = lead.quoted ? "" : lead.text.toLowerCase();
      const rest = tokens.slice(1);

      switch (word) {
        case "pretax-income": {
          if (pretaxSeen) {
            fail(lineRange(line), "The block gives pretax-income more than once");
            break;
          }
          pretaxSeen = true;
          const read = readAmounts(line, "pretax-income", rest, { negative: true, book: true, first: lead });
          if (read) pretax = read;
          break;
        }

        case "rate": {
          const pct = rest[0];
          const r = pct && !pct.quoted ? parsePercent(pct.text) : undefined;
          if (!pct || !r || !r.ok) {
            fail(pct ? at(line, pct) : lineRange(line), `${pct ? `"${pct.text}" ${r && !r.ok ? r.problem : "isn't a percentage"}` : "Write the rate after rate"}, e.g. rate 21% or rate 25% from 2028 enacted 2026`);
            break;
          }
          if (r.bp < 0 || r.bp > 10_000) {
            fail(at(line, pct), "A tax rate runs from 0% to 100%", "invalid-amount");
            break;
          }
          const rate: TaxRate = { bp: r.bp, sources: { line: lineRange(line), rate: at(line, pct) } };
          let good = true;
          for (let i = 1; i < rest.length; i += 2) {
            const key = rest[i]!;
            const value = rest[i + 1];
            const k = key.quoted ? "" : key.text.toLowerCase();
            if ((k !== "from" && k !== "enacted") || (k === "from" && rate.from !== undefined) || (k === "enacted" && rate.enacted !== undefined)) {
              fail(at(line, key), `"${key.text}" isn't part of a rate line. Write it as: rate 25% from 2028 enacted 2026`);
              good = false;
              break;
            }
            if (!value || value.quoted || !/^\d{4}$/.test(value.text)) {
              fail(value ? at(line, value) : at(line, key), `Write a year in full after ${k}, e.g. ${k} 2028`);
              good = false;
              break;
            }
            if (k === "from") {
              rate.from = Number(value.text);
              rate.sources.from = at(line, value);
            } else {
              rate.enacted = Number(value.text);
              rate.sources.enacted = at(line, value);
            }
          }
          if (!good) break;
          if (rate.enacted !== undefined && rate.from === undefined) {
            fail(rate.sources.enacted!, "A rate with enacted needs from, the first year it applies to, e.g. rate 25% from 2028 enacted 2026");
            break;
          }
          if (rate.enacted !== undefined && rate.from !== undefined && rate.enacted > rate.from) {
            fail(rate.sources.enacted!, `This rate is enacted in ${rate.enacted}, after ${rate.from}, the year it applies from. Retroactive rate changes aren't modeled.`);
            break;
          }
          rates.push(rate);
          break;
        }

        case "difference":
        case "nondeductible":
        case "tax-exempt": {
          const named = rest[0];
          if (!named?.quoted || !named.text.trim()) {
            fail(lineRange(line), `Write the ${word === "difference" ? "difference" : "item"}'s name in double quotes after ${word}, e.g. ${word} "${word === "difference" ? "Warranty reserve" : word === "nondeductible" ? "Fines" : "Municipal bond interest"}" followed by an amount per year`);
            break;
          }
          const label = named.text.trim();
          if (word === "difference") {
            const taken = takeOpening(line, rest.slice(1), true);
            if (!taken) break;
            if (names.has(label.toLowerCase())) {
              fail(at(line, named), `"${label}" is listed more than once`);
              break;
            }
            names.add(label.toLowerCase());
            const read = readAmounts(line, "difference", taken.tokens, { negative: true, first: named });
            if (!read) break;
            differences.push({
              kind: "difference",
              name: label,
              balances: { values: read.values as number[], sources: read.sources },
              opening: taken.opening?.cents ?? 0,
              sources: { line: lineRange(line), name: at(line, named), ...(taken.opening && { opening: taken.opening.source }) },
            });
          } else {
            const read = readAmounts(line, word, rest.slice(1), { negative: false, first: named });
            if (!read) break;
            permanent.push({
              kind: word,
              name: label,
              amounts: { values: read.values as number[], sources: read.sources },
              sources: { line: lineRange(line), name: at(line, named) },
            });
          }
          break;
        }

        case "depreciation": {
          const assetToken = rest[0];
          const taxWord = rest[1];
          const FORM = 'Write it as: depreciation "Press brake" tax macrs 5-year';
          if (!assetToken?.quoted || !assetToken.text.trim() || !taxWord || taxWord.quoted || taxWord.text.toLowerCase() !== "tax" || rest.length < 3) {
            fail(lineRange(line), FORM);
            break;
          }
          const assetName = assetToken.text.trim();
          const asset = (book.assets ?? []).find((a) => a.name.trim().toLowerCase() === assetName.toLowerCase());
          if (!asset) {
            fail(at(line, assetToken), `"${assetName}" isn't an asset in this file. Add its asset line, e.g. asset "${assetName}" account Equipment cost 50,000 life 5 years from 2026-01-01`);
            break;
          }
          if (assetsLinked.has(asset.id) || names.has(asset.name.toLowerCase())) {
            fail(at(line, assetToken), `"${asset.name}" is listed more than once`);
            break;
          }
          const methodTokens = rest.slice(2);
          const methodSpan = across(line, methodTokens[0]!, methodTokens[methodTokens.length - 1]!);
          const methodWord = methodTokens[0]!.quoted ? "" : methodTokens[0]!.text.toLowerCase();
          let method: TaxMethod | undefined;
          if (methodWord === "macrs") {
            const m = methodTokens.length === 2 && !methodTokens[1]!.quoted ? /^(\d+)-years?$/i.exec(methodTokens[1]!.text) : null;
            const recovery = m ? Number(m[1]) : NaN;
            if ((MACRS_CLASSES as readonly number[]).includes(recovery)) method = { kind: "macrs", recovery: recovery as MacrsClass };
            else if (recovery === 15 || recovery === 20) {
              fail(methodSpan, `MACRS ${recovery}-year property isn't covered. List the tax depreciation by year instead, e.g. tax 5,000 9,500 8,550`);
            } else fail(methodSpan, "MACRS covers 3-year, 5-year, 7-year and 10-year property here, e.g. tax macrs 5-year");
          } else if (methodWord === "straight-line" || methodWord === "double-declining") {
            const n = methodTokens[1];
            const unit = methodTokens[2];
            const years = n && !n.quoted && /^\d+$/.test(n.text) ? Number(n.text) : NaN;
            if (methodTokens.length !== 3 || !unit || unit.quoted || !/^years?$/i.test(unit.text) || !(years >= 1 && years <= MAX_TAX_LIFE)) {
              fail(methodSpan, `Write the tax life in whole years, at most ${MAX_TAX_LIFE}, e.g. tax ${methodWord} 7 years`);
            } else method = { kind: methodWord, years };
          } else {
            const amounts: number[] = [];
            let good = true;
            for (const t of methodTokens) {
              const r = t.quoted || !looksLikeAmount(t.text) ? undefined : parseAmount(t.text, settings);
              if (!r || !r.ok || (r.negative && r.cents !== 0)) {
                const problem = !r ? "isn't a tax method or an amount" : !r.ok ? r.problem : "is negative";
                fail(at(line, t), `"${t.text}" ${problem}. The tax methods are macrs 5-year (or 3-, 7- or 10-year), straight-line 7 years, double-declining 7 years, or the tax depreciation for each year from the year the asset is placed in service.`, r ? "invalid-amount" : "unreadable-line");
                good = false;
                break;
              }
              amounts.push(r.cents);
            }
            if (!good) break;
            const total = amounts.reduce((s, a) => s + a, 0);
            if (total > asset.cost) {
              fail(methodSpan, `The tax depreciation listed adds up to more than the asset's cost`, "invalid-amount");
              break;
            }
            method = { kind: "listed", amounts };
          }
          if (!method) break;
          assetsLinked.add(asset.id);
          names.add(asset.name.toLowerCase());
          differences.push({
            kind: "depreciation",
            name: asset.name,
            asset: asset.id,
            method,
            sources: { line: lineRange(line), name: at(line, assetToken), method: methodSpan },
          });
          break;
        }

        case "valuation-allowance": {
          if (allowanceSeen) {
            fail(lineRange(line), "The block gives valuation-allowance more than once");
            break;
          }
          allowanceSeen = true;
          const taken = takeOpening(line, rest, false);
          if (!taken) break;
          const read = readAmounts(line, "valuation-allowance", taken.tokens, { negative: false, first: lead });
          if (!read) break;
          allowance = {
            amounts: { values: read.values as number[], sources: read.sources },
            opening: taken.opening?.cents ?? 0,
            sources: { line: lineRange(line), ...(taken.opening && { opening: taken.opening.source }) },
          };
          break;
        }

        case "accounts": {
          if (accountsSeen) {
            fail(lineRange(line), "The block gives accounts more than once");
            break;
          }
          accountsSeen = true;
          readAccounts(line, rest, context, accounts, fail, at);
          break;
        }

        default:
          fail(lead.quoted ? lineRange(line) : at(line, lead), lead.quoted ? LINES : `"${lead.text}" isn't a line of a deferred-tax block. ${LINES}`);
      }
    }

    if (ok && !pretaxSeen) fail(lineRange(header), `The block needs a pretax-income line, with an amount for each year (${span})`);
    if (ok && !rates.some((r) => r.from === undefined)) fail(lineRange(header), "The block needs a rate line without from, the rate for every year, e.g. rate 21%");
    if (!ok || !pretax) return undefined;

    const data: DeferredTaxInputs = {
      firstYear,
      lastYear,
      pretax,
      rates,
      differences,
      permanent,
      ...(allowance && { allowance }),
      accounts,
      sources: { header: lineRange(header), years: at(header, yearsToken!), last },
    };
    return { name, data };
  },
};

/** Reads the parts of an `accounts` line into `accounts`, reporting any that can't be used. */
function readAccounts(
  line: PackLine,
  tokens: Token[],
  { book, settings, report }: ReadContext,
  accounts: TaxAccounts,
  fail: (source: SourceRange, message: string, code?: string) => void,
  at: (line: PackLine, t: Token) => SourceRange,
) {
  const FORM = 'Write it as: accounts liability "Deferred Tax Liability" expense "Income Tax Expense", naming any of liability, asset, allowance, expense and payable';
  if (!tokens.length) {
    fail({ from: line.from + line.start, to: line.from + line.end }, FORM);
    return;
  }
  const isPart = (t: Token) => !t.quoted && (ACCOUNT_PARTS as readonly string[]).includes(t.text);
  const seen = new Set<AccountPart>();
  let i = 0;
  while (i < tokens.length) {
    const key = tokens[i]!;
    if (!isPart(key)) {
      fail(at(line, key), `"${key.text}" isn't part of an accounts line. ${FORM}`);
      return;
    }
    const part = key.text as AccountPart;
    let j = i + 1;
    while (j < tokens.length && !isPart(tokens[j]!)) j++;
    const values = tokens.slice(i + 1, j);
    i = j;
    if (seen.has(part)) {
      fail(at(line, key), `This accounts line gives ${part} more than once`);
      return;
    }
    seen.add(part);
    if (!values.length || (values[0]!.quoted && values.length > 1)) {
      fail(at(line, key), `Write one account name after ${part}. A name that holds one of the line's words in lower case goes in double quotes, e.g. ${part} "${PART_EXAMPLE[part]}".`);
      return;
    }
    const source: SourceRange = { from: line.from + values[0]!.span.from, to: line.from + values[values.length - 1]!.span.to };
    const name = values[0]!.quoted ? values[0]!.text.trim() : line.text.slice(values[0]!.span.from, values[values.length - 1]!.span.to);
    const found = matchAccount(name, book.chart, settings);
    if (found && found.type !== PART_TYPE[part]) {
      fail(source, `${found.name} is ${article(found.type)} ${found.type} account. The ${part} part needs ${article(PART_TYPE[part])} ${PART_TYPE[part]} account, such as ${PART_EXAMPLE[part]}.`);
      return;
    }
    if (!found) report({ code: "unknown-account", message: `"${name}" isn't in the chart`, target: { account: name, source } });
    accounts[part] = found?.id ?? name;
  }
}
