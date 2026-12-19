import { parseAmount, tokenize } from "@entrypad/core";
import type { BlockReader, PackLine, ReadContext, SourceRange, Token } from "@entrypad/core";
import { parsePercent, RATE_SCALE, toRate } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";

/**
 * What a `model` block says. Rates are `Rate`s (millionths of one), amounts
 * integer cents and the exit multiple hundredths of a times (8.5x is 850).
 * Lists hold one value per projected year; a shorter list repeats its last
 * value.
 */
export interface DcfInputs {
  /** The first and last projected years. */
  firstYear: number;
  lastYear: number;
  /** Revenue in the base year, the year before the first projected one. Absent when the base year comes from the book. */
  revenue?: number;
  growth: Rate[];
  /** Below zero in a year with an operating loss. */
  margin: Rate[];
  tax: Rate;
  /** Shares of revenue. */
  da: Rate;
  capex: Rate;
  /** Below zero for a business that collects from its customers before it pays its suppliers. */
  workingCapital: Rate;
  wacc: Rate;
  terminalGrowth?: Rate;
  multiple?: number;
  /** Net debt in cents; negative for net cash. */
  netDebt: number;
  shares?: number;
  /** The name of the book whose statements give the base year, from `base-year from book`. */
  baseYearBook?: string;
  /**
   * Where each value is written, so squiggles can underline it and drags can
   * rewrite it: `wacc`, `growth.0`, `margin.2`, `revenue`, `terminal-growth`
   * and so on.
   */
  sources: Record<string, SourceRange>;
}

/** The value keys a model can carry, in the order they are written back. */
export type DcfValueKey =
  | "years"
  | "revenue"
  | `growth.${number}`
  | `margin.${number}`
  | "tax"
  | "da"
  | "capex"
  | "working-capital"
  | "wacc"
  | "terminal-growth"
  | "multiple"
  | "net-debt"
  | "shares";

const MULTIPLE = /^(\d+)(?:\.(\d{1,2}))?x$/i;

/** Reads an exit multiple such as 8x or 8.5x into hundredths. */
export function parseMultiple(text: string): number | undefined {
  const m = MULTIPLE.exec(text.trim());
  if (!m) return undefined;
  const hundredths = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(hundredths) ? hundredths : undefined;
}

/** Writes hundredths of a times as a multiple: 850 is "8.5x". */
export function formatMultiple(hundredths: number): string {
  const frac = String(hundredths % 100).padStart(2, "0").replace(/0+$/, "");
  return `${Math.floor(hundredths / 100)}${frac ? `.${frac}` : ""}x`;
}

const SHARES = /^\d{1,3}(,\d{3})*$|^\d+$/;

/** Each model line's first word and how it is written. A Map, since the words come from the book: a plain object would also take constructor and __proto__ lines. */
const FORMS = new Map<string, string>([
  ["revenue", "revenue 1,200,000 growth 8%, or revenue growth 8% with a linked book; growth can list one rate per year"],
  ["operating-margin", "operating-margin 15%, or one rate per year"],
  ["tax", "tax 25%"],
  ["d&a", "d&a 4% of revenue"],
  ["capex", "capex 5% of revenue"],
  ["working-capital", "working-capital 10% of revenue"],
  ["wacc", "wacc 9%"],
  ["terminal", "terminal growth 2.5% or terminal multiple 8x"],
  ["net-debt", "net-debt 300,000"],
  ["shares", "shares 100,000"],
  ["base-year", 'base-year from book "Sunrise Bakery"'],
]);

const HEADER = 'Write the model line as: model "Name" years 2027..2031';

/** The assumptions that can be below zero, by the name the reader gives them. */
const SIGNED = new Set(["growth", "An operating margin", "Working capital"]);

/** Reads a `model` block. */
export const modelReader: BlockReader = {
  keyword: "model",
  // So that a posting such as `Model Homes 500` at the first column stays a posting.
  named: true,
  words: ["years"],
  read(block, context) {
    const { report } = context;
    const lineRange = (line: PackLine): SourceRange => ({ from: line.from + line.start, to: line.from + line.end });
    const at = (line: PackLine, t: Token): SourceRange => ({ from: line.from + t.span.from, to: line.from + t.span.to });
    const fail = (source: SourceRange, message: string) => report({ code: "unreadable-line", message, target: { source } });

    const header = block.header;
    const headTokens = tokenize(header.text, { from: header.start + "model".length, to: header.end });
    const name = headTokens?.[0]?.quoted ? headTokens[0].text.trim() : undefined;
    const yearsAt = headTokens?.findIndex((t) => !t.quoted && t.text.toLowerCase() === "years") ?? -1;
    const span = yearsAt >= 0 ? headTokens![yearsAt + 1] : undefined;
    const years = span && /^(\d{4})\.\.(\d{4})$/.exec(span.text);
    if (!headTokens || !name || !years || headTokens.length !== 3) {
      fail(lineRange(header), HEADER);
      return undefined;
    }
    const firstYear = Number(years[1]);
    const lastYear = Number(years[2]);
    if (lastYear < firstYear || lastYear - firstYear >= 50) {
      fail(at(header, span!), "The projected years run from the first to the last, at most 50 of them, e.g. 2027..2031");
      return undefined;
    }
    const count = lastYear - firstYear + 1;
    const sources: Record<string, SourceRange> = { years: at(header, span!) };
    const seen = new Set<string>();
    const values: Partial<DcfInputs> = {};
    let ok = true;

    /**
     * Reads a percentage token, reporting a problem with it. Growth, an
     * operating margin (an operating loss) and working capital (collected
     * from customers before suppliers are paid) can be negative; the other
     * rates can't.
     */
    const percent = (line: PackLine, t: Token | undefined, key: string, what: string): Rate | undefined => {
      if (!t) return undefined;
      const read = parsePercent(t.text);
      if (!read.ok) {
        report({ code: "invalid-amount", message: `"${t.text}" ${read.problem}`, target: { source: at(line, t) } });
        ok = false;
        return undefined;
      }
      if (read.rate < 0 && !SIGNED.has(what)) {
        report({ code: "invalid-amount", message: `${what} can't be negative`, target: { source: at(line, t) } });
        ok = false;
        return undefined;
      }
      // Growth of -100% or less leaves nothing to grow, and tax above 100% takes more than the profit.
      const limit = what === "growth" && read.rate <= -RATE_SCALE ? "Growth must be above -100%" : what === "A tax rate" && read.rate > RATE_SCALE ? "A tax rate can't be above 100%" : undefined;
      if (limit) {
        report({ code: "invalid-amount", message: limit, target: { source: at(line, t) } });
        ok = false;
        return undefined;
      }
      sources[key] = at(line, t);
      return read.rate;
    };
    /** Reads one or more rates, one per projected year. */
    const percentList = (line: PackLine, tokens: Token[], key: "growth" | "margin", what: string): Rate[] | undefined => {
      if (!tokens.length) return undefined;
      if (tokens.length > count) {
        fail(at(line, tokens[count]!), `The model projects ${count} year${count === 1 ? "" : "s"}, so give at most ${count} rates`);
        ok = false;
        return undefined;
      }
      const out: Rate[] = [];
      tokens.forEach((t, i) => {
        const r = percent(line, t, `${key}.${i}`, what);
        if (r !== undefined) out.push(r);
      });
      return out.length === tokens.length ? out : undefined;
    };
    const amount = (line: PackLine, t: Token, key: string, allowNegative: boolean): number | undefined => {
      const read = parseAmount(t.text, context.settings);
      if (!read.ok) {
        report({ code: "invalid-amount", message: `"${t.text}" ${read.problem}`, target: { source: at(line, t) } });
        ok = false;
        return undefined;
      }
      if (read.negative && !allowNegative) {
        report({ code: "invalid-amount", message: `"${t.text}" can't be negative here`, target: { source: at(line, t) } });
        ok = false;
        return undefined;
      }
      sources[key] = at(line, t);
      return read.negative ? -read.cents : read.cents;
    };

    for (const line of block.body) {
      const tokens = tokenize(line.text, { from: line.start, to: line.end });
      const word = tokens?.[0]?.quoted ? undefined : tokens?.[0]?.text.toLowerCase();
      const form = word !== undefined ? FORMS.get(word) : undefined;
      if (!tokens || !form) {
        fail(lineRange(line), `This line isn't part of a model. The lines are revenue, operating-margin, tax, d&a, capex, working-capital, wacc, terminal, net-debt, shares and base-year.`);
        ok = false;
        continue;
      }
      // "terminal growth" and "terminal multiple" are separate assumptions.
      const id = word === "terminal" ? `terminal ${tokens[1]?.text.toLowerCase()}` : word!;
      if (seen.has(id)) {
        fail(lineRange(line), `The model already gives ${id} above`);
        ok = false;
        continue;
      }
      seen.add(id);
      const rest = tokens.slice(1);
      const bad = () => {
        fail(lineRange(line), `Write it as: ${form}`);
        ok = false;
      };
      const words = (...expected: string[]): boolean => expected.every((w, i) => rest[i] !== undefined && !rest[i]!.quoted && rest[i]!.text.toLowerCase() === w);

      switch (word) {
        case "revenue": {
          let i = 0;
          if (rest[0] && rest[0].text.toLowerCase() !== "growth") {
            const cents = amount(line, rest[0], "revenue", false);
            if (cents !== undefined) values.revenue = cents;
            i = 1;
          }
          if (rest[i]?.text.toLowerCase() !== "growth" || rest.length < i + 2) {
            bad();
            break;
          }
          const growth = percentList(line, rest.slice(i + 1), "growth", "growth");
          if (growth) values.growth = growth;
          break;
        }
        case "operating-margin": {
          const margin = percentList(line, rest, "margin", "An operating margin");
          if (margin) values.margin = margin;
          else if (!rest.length) bad();
          break;
        }
        case "tax":
        case "wacc": {
          if (rest.length !== 1) bad();
          else {
            const bp = percent(line, rest[0], word, word === "tax" ? "A tax rate" : "The WACC");
            if (bp !== undefined) values[word] = bp;
          }
          break;
        }
        case "d&a":
        case "capex":
        case "working-capital": {
          const ofRevenue = rest.length === 3 && rest[1]!.text.toLowerCase() === "of" && rest[2]!.text.toLowerCase() === "revenue";
          if (rest.length !== 1 && !ofRevenue) {
            bad();
            break;
          }
          const key = word === "d&a" ? "da" : word === "capex" ? "capex" : "workingCapital";
          const bp = percent(line, rest[0], word, word === "d&a" ? "D&A" : word === "capex" ? "Capital spending" : "Working capital");
          if (bp !== undefined) values[key] = bp;
          break;
        }
        case "terminal": {
          const kind = rest[0]?.text.toLowerCase();
          if (rest.length !== 2 || (kind !== "growth" && kind !== "multiple")) {
            bad();
            break;
          }
          if (kind === "growth") {
            const bp = percent(line, rest[1], "terminal-growth", "growth");
            if (bp !== undefined) values.terminalGrowth = bp;
          } else {
            const hundredths = parseMultiple(rest[1]!.text);
            if (hundredths === undefined || hundredths === 0) {
              report({ code: "invalid-amount", message: `"${rest[1]!.text}" isn't a multiple, e.g. 8x or 8.5x`, target: { source: at(line, rest[1]!) } });
              ok = false;
            } else {
              values.multiple = hundredths;
              sources.multiple = at(line, rest[1]!);
            }
          }
          break;
        }
        case "net-debt": {
          if (rest.length !== 1) bad();
          else {
            const cents = amount(line, rest[0]!, "net-debt", true);
            if (cents !== undefined) values.netDebt = cents;
          }
          break;
        }
        case "shares": {
          const t = rest[0];
          if (rest.length !== 1 || !SHARES.test(t!.text) || Number(t!.text.replace(/,/g, "")) === 0 || !Number.isSafeInteger(Number(t!.text.replace(/,/g, "")))) {
            bad();
            break;
          }
          values.shares = Number(t!.text.replace(/,/g, ""));
          sources.shares = at(line, t!);
          break;
        }
        case "base-year": {
          if (!words("from", "book") || rest.length > 3 || (rest[2] !== undefined && !rest[2].quoted)) {
            bad();
            break;
          }
          const named = rest[2]?.text.trim();
          const bookName = context.book.name;
          if (bookName === undefined) {
            fail(lineRange(line), 'The file has no book line to link to. Add one, e.g. book "Sunrise Bakery" period 2026-01-01..2026-12-31');
            ok = false;
          } else if (named !== undefined && named.toLowerCase() !== bookName.toLowerCase()) {
            fail(at(line, rest[2]!), `The book in this file is "${bookName}". A model can link only to the book in its own file.`);
            ok = false;
          } else {
            values.baseYearBook = bookName;
            sources["base-year"] = lineRange(line);
          }
          break;
        }
      }
    }

    const missing: string[] = [];
    if (!seen.has("revenue")) missing.push("a revenue line");
    else if (values.revenue === undefined && values.baseYearBook === undefined && ok) missing.push("a base-year revenue amount or a base-year line");
    if (!seen.has("operating-margin")) missing.push("operating-margin");
    if (!seen.has("tax")) missing.push("tax");
    if (!seen.has("wacc")) missing.push("wacc");
    if (!seen.has("terminal growth") && !seen.has("terminal multiple")) missing.push("terminal growth or terminal multiple");
    if (missing.length) fail(lineRange(header), `This model needs ${listOf(missing)}`);
    if (values.revenue !== undefined && values.baseYearBook !== undefined) {
      fail(sources.revenue!, "The base year's revenue comes from the linked book. Write the line as: revenue growth 8%");
      ok = false;
    }
    if (!ok || missing.length) return undefined;

    const inputs: DcfInputs = {
      firstYear,
      lastYear,
      ...(values.revenue !== undefined && { revenue: values.revenue }),
      growth: values.growth!,
      margin: values.margin!,
      tax: values.tax!,
      da: values.da ?? toRate(0),
      capex: values.capex ?? toRate(0),
      workingCapital: values.workingCapital ?? toRate(0),
      wacc: values.wacc!,
      ...(values.terminalGrowth !== undefined && { terminalGrowth: values.terminalGrowth }),
      ...(values.multiple !== undefined && { multiple: values.multiple }),
      netDebt: values.netDebt ?? 0,
      ...(values.shares !== undefined && { shares: values.shares }),
      ...(values.baseYearBook !== undefined && { baseYearBook: values.baseYearBook }),
      sources,
    };
    return { name, data: inputs };
  },
};

function listOf(items: string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The rate for projected year i (from 0), repeating a short list's last value. */
export const yearValue = <T extends number>(list: readonly T[], i: number): T => list[Math.min(i, list.length - 1)]!;

/** For tests and tools: the reader's context type. */
export type { ReadContext };
