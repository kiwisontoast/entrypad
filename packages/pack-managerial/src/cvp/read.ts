/**
 * Reads a `cvp` block:
 *
 *     cvp "Ridgeline Snowshoes"
 *       price 120
 *       variable-cost 78
 *       fixed-costs 210,000
 *       sales 7,000 units
 *       target-profit 45,000 after-tax
 *       tax 25%
 *       capacity 9,000 units
 *
 * or, for several products, `product "Pillar" price 18 variable-cost 7.50 mix 4`
 * lines in place of `price` and `variable-cost`. Prices and variable costs
 * are amounts per unit, read exactly to four decimal places; fixed costs,
 * sales dollars and the target are money totals, read by core's
 * `parseAmount`; units are whole.
 */
import { getSetting, parseAmount, tokenize } from "@entrypad/core";
import type { BlockReader, EntrypadSettings, PackLine, SourceRange, Token } from "@entrypad/core";
import { compare, fraction, parsePercent, RATE_SCALE, ZERO } from "../exact.js";
import type { Fraction, Rate } from "../exact.js";
import { parseQuantity, parseUnitAmount, parseWhole } from "../quantity.js";

/** How mix weights are read (`cvp.mixBasis`): whole units of a composite unit, or shares of sales dollars. */
export type MixBasis = "units" | "sales";

/** One product: the block's only product, or one `product` line of several. */
export interface CvpProduct {
  /** The product line's name; for a block with one product, the block's own name. */
  name: string;
  /** Selling price per unit, exactly, in cents: 7.50 is 750. */
  price: Fraction;
  /** Variable cost per unit, exactly, in cents. */
  variableCost: Fraction;
  /**
   * The product's weight in the mix (several products only), exactly: whole
   * units with the units basis; with the sales basis a share written as a
   * percentage (60% is 3/5) or a plain weight. Used in proportion.
   */
  mix?: Fraction;
  /** Each value as written, so a rewrite keeps its form (a dollar sign, a percentage, its decimal places). */
  written: { price: string; variableCost: string; mix?: string };
  /** Where each value is written, for squiggles and write-back. `line` is the product's line (or the price line for one product). */
  sources: { line: SourceRange; price: SourceRange; variableCost: SourceRange; mix?: SourceRange };
}

/** The sales level: whole units, or sales dollars in integer cents. */
export type CvpSales = { kind: "units"; units: number } | { kind: "dollars"; cents: number };

/** What a `cvp` block says. */
export interface CvpInputs {
  /** One product (from the price and variable-cost lines), or two or more product lines in the order written. */
  products: CvpProduct[];
  /** True when the block has price and variable-cost lines rather than product lines. */
  single: boolean;
  /** `cvp.mixBasis` as it stood when the block was read, which decides how the mix weights were read. */
  mixBasis: MixBasis;
  /** True when the mix weights are written as percentages (the sales basis only). */
  mixPercent: boolean;
  /** Total fixed costs for the period, in integer cents. */
  fixedCosts: number;
  sales?: CvpSales;
  /** The target profit in integer cents, and whether it is after tax. */
  target?: { cents: number; afterTax: boolean };
  /** The income tax rate in basis points, below 10,000. */
  tax?: Rate;
  /** The most units the business can make and sell in the period, all products together. */
  capacity?: number;
  sources: {
    header: SourceRange;
    fixedCosts: SourceRange;
    /** The sales line, and the value on it. */
    salesLine?: SourceRange;
    sales?: SourceRange;
    targetLine?: SourceRange;
    taxLine?: SourceRange;
    capacityLine?: SourceRange;
  };
}

const HEADER = 'Write the cvp line as: cvp "Name"';
const PRODUCT = 'Write each product as: product "Name" price 18 variable-cost 7.50 mix 4';
const KINDS = ["price", "variable-cost", "product", "fixed-costs", "sales", "target-profit", "tax", "capacity"] as const;
type Kind = (typeof KINDS)[number];
const SHAPES: Record<Exclude<Kind, "product">, string> = {
  price: "Write the price line as: price 120",
  "variable-cost": "Write the variable cost line as: variable-cost 78",
  "fixed-costs": "Write the fixed costs line as: fixed-costs 210,000",
  sales: "Write the sales line as: sales 7,000 units, or sales 840,000 for sales dollars",
  "target-profit": "Write the target line as: target-profit 45,000, or target-profit 45,000 after-tax",
  tax: "Write the tax line as: tax 25%",
  capacity: "Write the capacity line as: capacity 9,000 units",
};

/** `cvp.mixBasis` from the settings the block is read with. */
export function mixBasisOf(settings: EntrypadSettings): MixBasis {
  return getSetting(settings, "cvp.mixBasis") === "sales" ? "sales" : "units";
}

/** Reads a `cvp` block. Returns undefined, after reporting why, when any line can't be read. */
export const cvpReader: BlockReader = {
  keyword: "cvp",
  // So that a posting such as `CVP Study Costs 500` at the first column stays a posting. No other words follow the name.
  named: true,
  read(block, context) {
    const { report } = context;
    const lineRange = (line: PackLine): SourceRange => ({ from: line.from + line.start, to: line.from + line.end });
    const at = (line: PackLine, t: Token): SourceRange => ({ from: line.from + t.span.from, to: line.from + t.span.to });
    const fail = (source: SourceRange, message: string, code = "unreadable-line") => report({ code, message, target: { source } });
    const basis = mixBasisOf(context.settings);

    const header = block.header;
    const head = tokenize(header.text, { from: header.start + "cvp".length, to: header.end });
    const name = head?.[0]?.quoted ? head[0].text.trim() : undefined;
    if (!head || !name || head.length !== 1) {
      fail(lineRange(header), HEADER);
      return undefined;
    }

    let ok = true;
    const seen = new Set<Kind>();
    let price: { value: Fraction; text: string; source: SourceRange; line: SourceRange } | undefined;
    let variableCost: { value: Fraction; text: string; source: SourceRange } | undefined;
    const products: CvpProduct[] = [];
    let fixed: { cents: number; source: SourceRange } | undefined;
    let sales: { value: CvpSales; source: SourceRange; line: SourceRange } | undefined;
    let target: { cents: number; afterTax: boolean; line: SourceRange } | undefined;
    let tax: { rate: Rate; line: SourceRange } | undefined;
    let capacity: { units: number; line: SourceRange } | undefined;
    let percents = 0;
    let plains = 0;

    /** A money total: core's amount, never negative. */
    const money = (line: PackLine, t: Token, what: string): number | undefined => {
      const read = parseAmount(t.text, context.settings);
      if (!read.ok) {
        fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
        return undefined;
      }
      if (read.negative && read.cents !== 0) {
        fail(at(line, t), `${what} can't be negative`, "invalid-amount");
        return undefined;
      }
      return read.cents;
    };
    /** An amount per unit, read exactly. */
    const perUnit = (line: PackLine, t: Token): Fraction | undefined => {
      const read = parseUnitAmount(t.text);
      if (!read.ok) {
        fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
        return undefined;
      }
      return read.value;
    };
    /** A whole, positive number of units. */
    const units = (line: PackLine, t: Token, what: string): number | undefined => {
      const read = parseWhole(t.text);
      if (!read.ok) {
        fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
        return undefined;
      }
      if (read.value === 0) {
        fail(at(line, t), `${what} must be above zero`, "invalid-amount");
        return undefined;
      }
      return read.value;
    };
    const positivePrice = (line: PackLine, t: Token, value: Fraction | undefined): Fraction | undefined => {
      if (value && compare(value, ZERO) <= 0) {
        fail(at(line, t), "A price must be above zero", "invalid-amount");
        return undefined;
      }
      return value;
    };
    /** A mix weight, read by the basis: whole units, or a percentage or plain weight of sales. */
    const weight = (line: PackLine, t: Token): Fraction | undefined => {
      if (basis === "units") {
        if (t.text.endsWith("%")) {
          fail(at(line, t), `"${t.text}" is a share of sales dollars. Write the mix in whole units, or add set cvp.mixBasis sales.`, "invalid-amount");
          return undefined;
        }
        const n = units(line, t, "A mix weight");
        return n === undefined ? undefined : fraction(n);
      }
      if (t.text.endsWith("%")) {
        percents++;
        const read = parsePercent(t.text);
        if (!read.ok) {
          fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
          return undefined;
        }
        if (read.rate <= 0) {
          fail(at(line, t), "A mix weight must be above zero", "invalid-amount");
          return undefined;
        }
        return fraction(read.rate, RATE_SCALE);
      }
      plains++;
      const read = parseQuantity(t.text);
      if (!read.ok) {
        fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
        return undefined;
      }
      if (compare(read.value, ZERO) <= 0) {
        fail(at(line, t), "A mix weight must be above zero", "invalid-amount");
        return undefined;
      }
      return read.value;
    };

    for (const line of block.body) {
      const tokens = tokenize(line.text, { from: line.start, to: line.end });
      const first = tokens?.[0];
      const kind = first && !first.quoted ? (KINDS as readonly string[]).find((k) => k === first.text.toLowerCase()) : undefined;
      if (!tokens || !first || !kind) {
        fail(lineRange(line), `A cvp block's lines start with ${KINDS.slice(0, -1).join(", ")} or ${KINDS[KINDS.length - 1]}`);
        ok = false;
        continue;
      }
      const k = kind as Kind;
      if (k !== "product" && seen.has(k)) {
        fail(at(line, first), `A cvp block has only one ${k} line`);
        ok = false;
        continue;
      }
      seen.add(k);
      const rest = tokens.slice(1);
      const plain = rest.every((t) => !t.quoted);

      switch (k) {
        case "price":
        case "variable-cost": {
          if (rest.length !== 1 || !plain) {
            fail(lineRange(line), SHAPES[k]);
            ok = false;
            break;
          }
          const t = rest[0]!;
          const value = k === "price" ? positivePrice(line, t, perUnit(line, t)) : perUnit(line, t);
          if (!value) ok = false;
          else if (k === "price") price = { value, text: t.text, source: at(line, t), line: lineRange(line) };
          else variableCost = { value, text: t.text, source: at(line, t) };
          break;
        }
        case "product": {
          const productName = rest[0]?.quoted ? rest[0].text.trim() : undefined;
          const pairs = rest.slice(1);
          if (!productName || pairs.length !== 6 || pairs.some((t) => t.quoted)) {
            fail(lineRange(line), PRODUCT);
            ok = false;
            break;
          }
          const values = new Map<string, Token>();
          for (let i = 0; i < pairs.length; i += 2) {
            const key = pairs[i]!.text.toLowerCase();
            if (!["price", "variable-cost", "mix"].includes(key) || values.has(key)) values.set("?", pairs[i]!);
            else values.set(key, pairs[i + 1]!);
          }
          if (values.has("?") || values.size !== 3) {
            fail(lineRange(line), PRODUCT);
            ok = false;
            break;
          }
          if (products.some((p) => p.name.toLowerCase() === productName.toLowerCase())) {
            fail(at(line, rest[0]!), `"${productName}" is listed more than once`);
            ok = false;
            break;
          }
          const pt = values.get("price")!;
          const vt = values.get("variable-cost")!;
          const mt = values.get("mix")!;
          const p = positivePrice(line, pt, perUnit(line, pt));
          const v = perUnit(line, vt);
          const m = weight(line, mt);
          if (!p || !v || !m) {
            ok = false;
            break;
          }
          products.push({
            name: productName,
            price: p,
            variableCost: v,
            mix: m,
            written: { price: pt.text, variableCost: vt.text, mix: mt.text },
            sources: { line: lineRange(line), price: at(line, pt), variableCost: at(line, vt), mix: at(line, mt) },
          });
          break;
        }
        case "fixed-costs": {
          if (rest.length !== 1 || !plain) {
            fail(lineRange(line), SHAPES[k]);
            ok = false;
            break;
          }
          const cents = money(line, rest[0]!, "Fixed costs");
          if (cents === undefined) ok = false;
          else fixed = { cents, source: at(line, rest[0]!) };
          break;
        }
        case "sales": {
          const inUnits = rest.length === 2 && ["units", "unit"].includes(rest[1]!.text.toLowerCase());
          if (!plain || !(rest.length === 1 || inUnits)) {
            fail(lineRange(line), SHAPES[k]);
            ok = false;
            break;
          }
          const t = rest[0]!;
          if (inUnits) {
            const n = units(line, t, "Sales");
            if (n === undefined) ok = false;
            else sales = { value: { kind: "units", units: n }, source: at(line, t), line: lineRange(line) };
          } else {
            const cents = money(line, t, "Sales");
            if (cents === undefined) ok = false;
            else if (cents === 0) {
              fail(at(line, t), "Sales must be above zero", "invalid-amount");
              ok = false;
            } else sales = { value: { kind: "dollars", cents }, source: at(line, t), line: lineRange(line) };
          }
          break;
        }
        case "target-profit": {
          const afterTax = rest.length === 2 && rest[1]!.text.toLowerCase() === "after-tax";
          if (!plain || !(rest.length === 1 || afterTax)) {
            fail(lineRange(line), SHAPES[k]);
            ok = false;
            break;
          }
          const cents = money(line, rest[0]!, "A target profit");
          if (cents === undefined) ok = false;
          else target = { cents, afterTax, line: lineRange(line) };
          break;
        }
        case "tax": {
          if (rest.length !== 1 || !plain) {
            fail(lineRange(line), SHAPES[k]);
            ok = false;
            break;
          }
          const t = rest[0]!;
          const read = parsePercent(t.text);
          if (!read.ok) {
            fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
            ok = false;
          } else if (read.rate < 0 || read.rate >= RATE_SCALE) {
            fail(at(line, t), "A tax rate must be at least 0% and below 100%", "invalid-amount");
            ok = false;
          } else tax = { rate: read.rate, line: lineRange(line) };
          break;
        }
        case "capacity": {
          if (rest.length !== 2 || !plain || !["units", "unit"].includes(rest[1]!.text.toLowerCase())) {
            fail(lineRange(line), SHAPES[k]);
            ok = false;
            break;
          }
          const n = units(line, rest[0]!, "Capacity");
          if (n === undefined) ok = false;
          else capacity = { units: n, line: lineRange(line) };
          break;
        }
      }
    }

    // A line that couldn't be read may be the one the checks below look for, so stop at its finding.
    if (!ok) return undefined;
    const headerRange = lineRange(header);
    const singleLines = seen.has("price") || seen.has("variable-cost");
    if (singleLines && seen.has("product")) {
      fail(headerRange, "A cvp block has either price and variable-cost lines for one product, or product lines for several, not both");
      return undefined;
    }
    if (!singleLines && !seen.has("product")) {
      fail(headerRange, "A cvp block needs price and variable-cost lines, or a product line for each of two or more products");
      return undefined;
    }
    if (singleLines && (!seen.has("price") || !seen.has("variable-cost"))) {
      fail(headerRange, `A cvp block with one product needs a ${seen.has("price") ? "variable-cost" : "price"} line`);
      ok = false;
    }
    if (seen.has("product") && ok && products.length < 2) {
      fail(headerRange, "List at least two products, or write one product with price and variable-cost lines");
      ok = false;
    }
    if (percents && plains) {
      fail(headerRange, "Write every product's mix as a percentage, or every one as a plain weight");
      ok = false;
    }
    if (!seen.has("fixed-costs") && ok) {
      fail(headerRange, "A cvp block needs a fixed-costs line");
      ok = false;
    }
    if (target?.afterTax && !seen.has("tax") && ok) {
      fail(target.line, "An after-tax target needs a tax line, such as tax 25%");
      ok = false;
    }
    if (!ok || !fixed) return undefined;

    const all: CvpProduct[] = singleLines
      ? [
          {
            name,
            price: price!.value,
            variableCost: variableCost!.value,
            written: { price: price!.text, variableCost: variableCost!.text },
            sources: { line: price!.line, price: price!.source, variableCost: variableCost!.source },
          },
        ]
      : products;
    const data: CvpInputs = {
      products: all,
      single: singleLines,
      mixBasis: basis,
      mixPercent: percents > 0,
      fixedCosts: fixed.cents,
      ...(sales && { sales: sales.value }),
      ...(target && { target: { cents: target.cents, afterTax: target.afterTax } }),
      ...(tax && { tax: tax.rate }),
      ...(capacity && { capacity: capacity.units }),
      sources: {
        header: headerRange,
        fixedCosts: fixed.source,
        ...(sales && { salesLine: sales.line, sales: sales.source }),
        ...(target && { targetLine: target.line }),
        ...(tax && { taxLine: tax.line }),
        ...(capacity && { capacityLine: capacity.line }),
      },
    };
    return { name, data };
  },
};
