/**
 * Cost-volume-profit figures for a `cvp` block, worked out exactly (section
 * 5 of the Phase 5 plan): prices and costs are exact fractions of cents,
 * every break-even, target and statement figure is an exact fraction, and
 * each is rounded once when shown. Floating point decides nothing.
 *
 * Notation as in the plan: p price, v variable cost per unit, F fixed costs,
 * t tax rate. For several products, w_i are the mix weights; with the units
 * basis they make a composite unit (price P, contribution margin C), and
 * with the sales basis their shares s_i weight each product's contribution
 * margin ratio.
 */
import { add, compare, div, fraction, mul, neg, ONE, rate, roundHalfUp, sub, sum, ZERO } from "../exact.js";
import type { Fraction } from "../exact.js";
import { footTo, roundTo } from "../footing.js";
import { formatQuantity } from "../quantity.js";
import type { CvpInputs, MixBasis } from "./read.js";
import { cvpSettings } from "./settings.js";
import type { CvpSettings, UnitRounding } from "./settings.js";
import type { EntrypadSettings } from "@entrypad/core";

/** One product's own figures, per unit. */
export interface CvpProductFigures {
  name: string;
  /** Exact, in cents per unit. */
  price: Fraction;
  variableCost: Fraction;
  /** Contribution margin per unit, p - v. */
  margin: Fraction;
  /** Contribution margin ratio, (p - v) / p. */
  marginRatio: Fraction;
  /** The product's share of the mix, as a fraction of one: of units (units basis) or of sales dollars (sales basis); 1 for one product. */
  share: Fraction;
}

/** A sales level worked out from a cost to cover: break-even (fixed costs) or a target (fixed costs plus the before-tax profit). */
export interface CvpPoint {
  /** Total units as shown: the product's own, or the sum of every product's units as shown. */
  units: Fraction;
  /** Total units exactly, where the chart draws the point. */
  exactUnits: Fraction;
  /** Sales dollars, the exact figure rounded once to the cent (integer cents). */
  sales: number;
  /** Sales dollars exactly, in cents. */
  exactSales: Fraction;
  /** Each product's units as shown, and its sales footed to `sales`. One entry for one product. */
  products: { units: Fraction; sales: number }[];
  /** The number of composite units, as shown (several products, units basis). */
  composite?: Fraction;
}

/** One column of the contribution format statement, in integer cents as shown. */
export interface CvpStatementColumn {
  sales: number;
  variableCosts: number;
  margin: number;
}

/** The figures at the block's sales level. */
export interface CvpLevel {
  /** Total units sold, exactly; a level written in dollars can fall between whole units. */
  units: Fraction;
  /** Each product's units, exactly. */
  productUnits: Fraction[];
  /** Exact totals, in cents. */
  exactSales: Fraction;
  exactVariableCosts: Fraction;
  exactMargin: Fraction;
  exactIncome: Fraction;
  /**
   * The contribution format statement as shown. For one product, operating
   * income is rounded once and the lines are footed to it; for several, each
   * product's column is footed to its own contribution margin rounded once,
   * and the total column is the sum of the product columns.
   */
  statement: CvpStatementColumn & { fixedCosts: number; income: number };
  /** Each product's column of the statement (several products). */
  products: CvpStatementColumn[];
}

export interface CvpFigures {
  /** One product, or several by a units mix or a sales mix. */
  basis: "single" | MixBasis;
  products: CvpProductFigures[];
  /**
   * Per unit of all products together, at the mix: what the chart's lines
   * rise by for each unit along the bottom. For one product, its own price,
   * variable cost and margin; for several, the composite unit's divided by
   * the sum of its weights (units basis), or the average over the unit mix
   * that the sales shares imply (sales basis).
   */
  perUnit: { price: Fraction; variableCost: Fraction; margin: Fraction };
  /** The composite unit (several products, units basis): how many units it holds, and its price, variable cost and margin. */
  composite?: { units: Fraction; price: Fraction; variableCost: Fraction; margin: Fraction };
  /** The contribution margin ratio: the product's own, or the mix's weighted one. */
  marginRatio: Fraction;
  /** False when the contribution margin is zero or negative: no sales level breaks even, so there is no break-even, target or margin of safety. */
  breaksEven: boolean;
  /** Integer cents. */
  fixedCosts: number;
  breakEven?: CvpPoint;
  target?: CvpPoint & {
    /** The before-tax profit to reach, exactly: the target itself, or the after-tax target over (1 - t). */
    beforeTax: Fraction;
    /** That profit rounded once to the cent. */
    beforeTaxShown: number;
    afterTax: boolean;
  };
  level?: CvpLevel;
  /** At the sales level: units (sales units less break-even units as shown), dollars (rounded once) and the ratio to sales, exactly. */
  marginOfSafety?: { units: Fraction; dollars: number; ratio: Fraction };
  /** Contribution margin over operating income at the sales level, exactly; absent when operating income is zero or negative. */
  leverage?: Fraction;
  /** How many units the chart spans: the capacity, or a round number past break-even and sales. */
  chartUnits: number;
  /**
   * The parts left out because a figure in them is too large to work out to
   * the cent (beyond 2^53 - 1 cents): break-even, the target, or the
   * statement at the sales level. Empty when everything fits.
   */
  tooLarge: CvpPart[];
}

/** A part of a block's figures that can be too large to show. */
export type CvpPart = "break-even" | "target" | "statement";

/**
 * Runs a calculation whose rounded figures might not fit in a safe integer
 * of cents, as `roundHalfUp` and the footing check. Undefined when one
 * doesn't, so a block with absurd figures is reported, never thrown out of.
 */
function fits<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch (e) {
    if (e instanceof RangeError) return undefined;
    throw e;
  }
}

const HUNDRED = fraction(100);
const toFraction = (cents: number) => fraction(cents);

/** The smallest whole number at or above a fraction. */
function ceil(q: Fraction): bigint {
  const floor = q.num >= 0n ? q.num / q.den : -((-q.num + q.den - 1n) / q.den);
  return floor * q.den === q.num ? floor : floor + 1n;
}

/**
 * Units as shown (decision 124): the first whole unit at or past the exact
 * figure (`up`), the nearest whole unit, half up (`nearest`), or the figure
 * to two decimal places, half up (`exact`).
 */
export function shownUnits(units: Fraction, rounding: UnitRounding): Fraction {
  if (rounding === "exact") return fraction(roundHalfUp(mul(units, HUNDRED)), 100);
  if (rounding === "nearest") return fraction(roundHalfUp(units));
  return fraction(ceil(units));
}

/** Units for display: whole units grouped, or up to two decimal places, as `formatQuantity` writes them. */
export function formatUnits(units: Fraction): string {
  return formatQuantity(units);
}

/** How many dollar places an amount per unit (in cents) needs to be shown exactly: two, three or four (more is cut at four). */
export function unitPlaces(cents: Fraction): number {
  for (let places = 2; places < 4; places++) if ((cents.num * 10n ** BigInt(places - 2)) % cents.den === 0n) return places;
  return 4;
}

/** The smallest of 1, 2 or 5 times a power of ten that is at least `x` (and at least 1). */
export function roundNumberAbove(x: Fraction): number {
  let power = 1n;
  for (;;) {
    for (const m of [1n, 2n, 5n]) if (compare(fraction(m * power), x) >= 0) return Number(m * power);
    power *= 10n;
  }
}

/** The figures a mix is built from, by basis. */
interface Mix {
  basis: "single" | MixBasis;
  products: CvpProductFigures[];
  perUnit: CvpFigures["perUnit"];
  composite?: CvpFigures["composite"];
  marginRatio: Fraction;
}

function mixOf(inputs: CvpInputs): Mix {
  const basis = inputs.single ? "single" : inputs.mixBasis;
  const weights = inputs.products.map((p) => p.mix ?? ONE);
  const total = sum(weights);
  const products: CvpProductFigures[] = inputs.products.map((p, i) => {
    const margin = sub(p.price, p.variableCost);
    return {
      name: p.name,
      price: p.price,
      variableCost: p.variableCost,
      margin,
      marginRatio: div(margin, p.price),
      share: div(weights[i]!, total),
    };
  });
  if (basis === "single") {
    const p = products[0]!;
    return { basis, products, perUnit: { price: p.price, variableCost: p.variableCost, margin: p.margin }, marginRatio: p.marginRatio };
  }
  if (basis === "units") {
    // The composite unit: w_i of each product. P = sum(w_i p_i), C = sum(w_i CM_i).
    const price = sum(products.map((p, i) => mul(weights[i]!, p.price)));
    const variableCost = sum(products.map((p, i) => mul(weights[i]!, p.variableCost)));
    const margin = sub(price, variableCost);
    return {
      basis,
      products,
      composite: { units: total, price, variableCost, margin },
      perUnit: { price: div(price, total), variableCost: div(variableCost, total), margin: div(margin, total) },
      marginRatio: div(margin, price),
    };
  }
  // Sales basis: the weighted ratio sum(s_i CMR_i). One unit of the unit mix
  // the shares imply holds (s_i / p_i) / sum(s_j / p_j) of product i.
  const unitsPerDollar = products.map((p) => div(p.share, p.price));
  const perDollar = sum(unitsPerDollar);
  const price = div(ONE, perDollar);
  const variableCost = div(sum(products.map((p, i) => mul(unitsPerDollar[i]!, p.variableCost))), perDollar);
  return {
    basis,
    products,
    perUnit: { price, variableCost, margin: sub(price, variableCost) },
    marginRatio: sum(products.map((p) => mul(p.share, p.marginRatio))),
  };
}

/** The sales level that covers `cost` (cents, exactly): break-even when it is the fixed costs. Needs a positive margin. */
function pointFor(mix: Mix, cost: Fraction, rounding: UnitRounding): CvpPoint {
  if (mix.basis === "single") {
    const p = mix.products[0]!;
    const exactUnits = div(cost, p.margin);
    const exactSales = div(mul(cost, p.price), p.margin);
    const units = shownUnits(exactUnits, rounding);
    const sales = roundTo(exactSales, "cent");
    return { units, exactUnits, sales, exactSales, products: [{ units, sales }] };
  }
  if (mix.basis === "units") {
    const c = mix.composite!;
    // Composite units K = cost / C. They are rounded as units are, and each
    // product's units are its weight times the composite units as shown, so
    // the units shown keep the mix and (rounded up) cover the cost even when
    // a product of the mix sells below its variable cost.
    const k = div(cost, c.margin);
    const exactSales = mul(k, c.price);
    const sales = roundTo(exactSales, "cent");
    const composite = shownUnits(k, rounding);
    const productUnits = mix.products.map((p) => mul(mul(p.share, c.units), composite));
    const productSales = footTo(
      mix.products.map((p) => mul(mul(mul(p.share, c.units), p.price), k)),
      "cent",
      sales,
    ).parts;
    return {
      units: sum(productUnits),
      exactUnits: mul(k, c.units),
      sales,
      exactSales,
      products: productUnits.map((units, i) => ({ units, sales: productSales[i]! })),
      composite,
    };
  }
  // Sales basis: S = cost / weighted CMR; product i has s_i S of it, at its own price.
  const exactSales = div(cost, mix.marginRatio);
  const sales = roundTo(exactSales, "cent");
  const shares = mix.products.map((p) => mul(p.share, exactSales));
  const productSales = footTo(shares, "cent", sales).parts;
  const exactProductUnits = mix.products.map((p, i) => div(shares[i]!, p.price));
  const productUnits = exactProductUnits.map((u) => shownUnits(u, rounding));
  return {
    units: sum(productUnits),
    exactUnits: sum(exactProductUnits),
    sales,
    exactSales,
    products: productUnits.map((units, i) => ({ units, sales: productSales[i]! })),
  };
}

/** Each product's units at the block's sales level, exactly. */
function unitsAtLevel(mix: Mix, inputs: CvpInputs): Fraction[] {
  const sales = inputs.sales!;
  if (mix.basis === "single") {
    const p = mix.products[0]!;
    return [sales.kind === "units" ? fraction(sales.units) : div(toFraction(sales.cents), p.price)];
  }
  if (mix.basis === "units") {
    const c = mix.composite!;
    // Composite units: N / sum(w) from units, S / P from dollars.
    const k = sales.kind === "units" ? div(fraction(sales.units), c.units) : div(toFraction(sales.cents), c.price);
    return mix.products.map((p) => mul(mul(p.share, c.units), k));
  }
  if (sales.kind === "dollars") return mix.products.map((p) => div(mul(p.share, toFraction(sales.cents)), p.price));
  // Units with the sales basis: N split by the unit mix the shares imply, s_i / p_i in proportion.
  const perDollar = mix.products.map((p) => div(p.share, p.price));
  const all = sum(perDollar);
  return perDollar.map((u) => div(mul(fraction(sales.units), u), all));
}

function levelOf(mix: Mix, inputs: CvpInputs): CvpLevel {
  const fixed = toFraction(inputs.fixedCosts);
  const productUnits = unitsAtLevel(mix, inputs);
  const exact = mix.products.map((p, i) => ({
    sales: mul(productUnits[i]!, p.price),
    variableCosts: mul(productUnits[i]!, p.variableCost),
    margin: mul(productUnits[i]!, p.margin),
  }));
  const exactSales = sum(exact.map((e) => e.sales));
  const exactVariableCosts = sum(exact.map((e) => e.variableCosts));
  const exactMargin = sum(exact.map((e) => e.margin));
  const exactIncome = sub(exactMargin, fixed);
  /** Sales and variable costs footed to a contribution margin already shown. */
  const column = (e: (typeof exact)[number], margin: number): CvpStatementColumn => {
    const [sales, lessVariable] = footTo([e.sales, neg(e.variableCosts)], "cent", margin).parts as [number, number];
    return { sales, variableCosts: -lessVariable || 0, margin };
  };
  if (mix.basis === "single") {
    // Operating income is rounded once. Fixed costs are whole cents, so the
    // contribution margin that foots to it is income plus fixed costs (its
    // own rounding, except where income is a negative half cent).
    const income = roundTo(exactIncome, "cent");
    const col = column(exact[0]!, income + inputs.fixedCosts);
    return {
      units: productUnits[0]!,
      productUnits,
      exactSales,
      exactVariableCosts,
      exactMargin,
      exactIncome,
      statement: { ...col, fixedCosts: inputs.fixedCosts, income },
      products: [col],
    };
  }
  // Several products (rule 4): each product's column is footed to its own
  // contribution margin rounded once; the total column adds the columns.
  const products = exact.map((e) => column(e, roundTo(e.margin, "cent")));
  const total = (key: keyof CvpStatementColumn) => products.reduce((t, c) => t + c[key], 0);
  const margin = total("margin");
  return {
    units: sum(productUnits),
    productUnits,
    exactSales,
    exactVariableCosts,
    exactMargin,
    exactIncome,
    statement: { sales: total("sales"), variableCosts: total("variableCosts"), margin, fixedCosts: inputs.fixedCosts, income: margin - inputs.fixedCosts },
    products,
  };
}

/** Everything a `cvp` block's figures are, exactly and as shown, by the settings given (the defaults when none are). */
export function cvpFigures(inputs: CvpInputs, settings?: EntrypadSettings | CvpSettings): CvpFigures {
  const options: CvpSettings = settings && "unitRounding" in settings ? settings : cvpSettings(settings ?? ({} as EntrypadSettings));
  const rounding = options.unitRounding;
  const mix = mixOf(inputs);
  const fixed = toFraction(inputs.fixedCosts);
  const breaksEven = compare(mix.perUnit.margin, ZERO) > 0;

  const out: CvpFigures = { ...mix, breaksEven, fixedCosts: inputs.fixedCosts, chartUnits: 0, tooLarge: [] };
  /** A part's figures, or none (noted in `tooLarge`) when one is too large to show. */
  const part = <T>(name: CvpPart, work: () => T): T | undefined => {
    const done = fits(work);
    if (done === undefined) out.tooLarge.push(name);
    return done;
  };
  if (breaksEven) {
    out.breakEven = part("break-even", () => pointFor(mix, fixed, rounding));
    if (inputs.target) {
      const afterTax = inputs.target.afterTax;
      // T = A / (1 - t) for an after-tax target (decision 126).
      const beforeTax = afterTax ? div(toFraction(inputs.target.cents), sub(ONE, rate(inputs.tax ?? 0))) : toFraction(inputs.target.cents);
      out.target = part("target", () => ({ ...pointFor(mix, add(fixed, beforeTax), rounding), beforeTax, beforeTaxShown: roundTo(beforeTax, "cent"), afterTax }));
    }
  }
  if (inputs.sales) {
    const level = part("statement", () => levelOf(mix, inputs));
    out.level = level;
    if (level && out.breakEven) {
      const over = sub(level.exactSales, out.breakEven.exactSales);
      out.marginOfSafety = {
        units: sub(level.units, out.breakEven.units),
        // Sales as shown less break-even sales as shown, so the three figures foot on the page as the units do.
        dollars: level.statement.sales - out.breakEven.sales,
        ratio: div(over, level.exactSales),
      };
    }
    if (level && compare(level.exactIncome, ZERO) > 0) out.leverage = div(level.exactMargin, level.exactIncome);
  }
  out.chartUnits = chartUnitsOf(inputs, out);
  return out;
}

/**
 * The chart's width in units (section 5, "Chart data"): the capacity when
 * the block gives one; otherwise the larger of 1.5 times break-even units
 * and 1.2 times sales units, rounded up to 1, 2 or 5 times a power of ten.
 * With neither, 1,000 units.
 */
function chartUnitsOf(inputs: CvpInputs, f: CvpFigures): number {
  if (inputs.capacity) return inputs.capacity;
  const candidates: Fraction[] = [];
  if (f.breakEven) candidates.push(mul(f.breakEven.units, fraction(3, 2)));
  if (f.level) candidates.push(mul(f.level.units, fraction(6, 5)));
  const widest = candidates.reduce<Fraction>((a, b) => (compare(a, b) >= 0 ? a : b), ZERO);
  return compare(widest, ZERO) > 0 ? roundNumberAbove(widest) : 1_000;
}

/** A Fraction as a JavaScript number, for pixels only. */
export function approx(f: Fraction): number {
  return Number(f.num) / Number(f.den);
}
