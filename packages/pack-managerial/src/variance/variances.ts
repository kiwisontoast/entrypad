/**
 * Standard costs and variances: the standard cost card and, for a period
 * with an output, every variance of a `standard-cost` block (section 8 of
 * the Phase 5 plan, decisions 140 to 144).
 *
 * Every variance is worked out exactly, as cost less standard, so a
 * positive variance is unfavorable. What is shown follows the postings of
 * the standard cost entries (decision 340):
 *
 * - Each figure that is posted is rounded once, half up, to the cent: the
 *   actual cost (what was paid, or the materials used at actual cost), the
 *   standard cost allowed for the output (SQ x SP, SH x SR), materials at
 *   standard (AQ x SP), and overhead applied (the standard base allowed
 *   times the rates, one posting, split between variable and fixed
 *   overhead by largest remainder).
 * - Each cost element's total variance is its actual cost less its
 *   standard cost as posted, and its two variances are footed to that total
 *   by largest remainder. With the materials price variance at purchase the
 *   two materials variances are on different quantities, and each is the
 *   difference between its own two postings.
 * - The column between the actual and the standard column is the actual
 *   cost less the first variance as shown, so the columns subtract to the
 *   variances as printed (rule 5: a figure that feeds another is carried as
 *   rounded).
 * - Overhead is a grid of the four variances by element. The three-way and
 *   two-way variances are sums of the four-way figures as shown (rule 4),
 *   so every analysis gives the same under- or overapplied overhead and the
 *   same columns.
 *
 * F and U come from the figure as shown, so a variance that rounds to zero
 * has no letter.
 */
import { formatCents } from "@entrypad/core";
import { add, compare, div, fraction, mul, neg, roundHalfUp, sign, sub, sum, ZERO } from "../exact.js";
import type { Fraction } from "../exact.js";
import { favorability, footTo } from "../footing.js";
import type { Favorability } from "../footing.js";
import { actualFor } from "./read.js";
import type {
  FixedOverheadStandard,
  LaborActual,
  LaborStandard,
  MaterialActual,
  MaterialStandard,
  OverheadBase,
  StandardCostInputs,
  VariableOverheadStandard,
} from "./read.js";
import type { OverheadAnalysis, VarianceSettings } from "./settings.js";

/** Every variance the pack works out. The overhead ones after the first four are the three-way and two-way combinations. */
export type VarianceKind =
  | "materials-price"
  | "materials-quantity"
  | "labor-rate"
  | "labor-efficiency"
  | "variable-overhead-spending"
  | "variable-overhead-efficiency"
  | "fixed-overhead-budget"
  | "fixed-overhead-volume"
  | "overhead-spending"
  | "overhead-efficiency"
  | "overhead-controllable"
  | "overhead-volume";

/** What each variance is called where users see it. */
export const VARIANCE_LABELS: Record<VarianceKind, string> = {
  "materials-price": "Materials price variance",
  "materials-quantity": "Materials quantity variance",
  "labor-rate": "Labor rate variance",
  "labor-efficiency": "Labor efficiency variance",
  "variable-overhead-spending": "Variable overhead spending variance",
  "variable-overhead-efficiency": "Variable overhead efficiency variance",
  "fixed-overhead-budget": "Fixed overhead budget variance",
  "fixed-overhead-volume": "Fixed overhead volume variance",
  "overhead-spending": "Overhead spending variance",
  "overhead-efficiency": "Overhead efficiency variance",
  "overhead-controllable": "Controllable overhead variance",
  "overhead-volume": "Overhead volume variance",
};

/** One variance: exact, as shown, and its letter. */
export interface Variance {
  kind: VarianceKind;
  /** Exact, in cents, as cost less standard: positive is unfavorable. */
  exact: Fraction;
  /** As shown, in integer cents, cost less standard. */
  cents: number;
  /** F, U, or nothing at zero, from the figure as shown. */
  letter: Favorability;
}

/** A total variance for one cost element (or all of overhead): what its parts add up to, as shown. */
export interface ElementTotal {
  exact: Fraction;
  cents: number;
  letter: Favorability;
}

const variance = (kind: VarianceKind, exact: Fraction, cents: number): Variance => ({ kind, exact, cents, letter: favorability(-cents) });
const total = (exact: Fraction, cents: number): ElementTotal => ({ exact, cents, letter: favorability(-cents) });

/** One line of the standard cost card: an amount per unit of output. */
export interface CardLine {
  kind: "materials" | "labor" | "variable-overhead" | "fixed-overhead";
  /** The material's or labor line's name; "Variable overhead" or "Fixed overhead". */
  name: string;
  /** Quantity, hours or overhead base per unit of output. */
  quantity: Fraction;
  /** What the quantity is measured in: "yards", "hours", "labor-hours", "machine-hours" or "units". */
  unit: string;
  /** Standard price or rate per unit of quantity, in cents. */
  price: Fraction;
  /** Cost per unit of output: exact, and as shown (footed to the card's total). */
  exact: Fraction;
  cents: number;
}

export interface StandardCostCard {
  lines: CardLine[];
  /** Standard cost per unit of output: exact, and rounded once. */
  exact: Fraction;
  cents: number;
}

/** A material's variances and the column figures they come from. */
export interface MaterialVariances {
  standard: MaterialStandard;
  actual: MaterialActual;
  /** SQ: the standard quantity allowed for the output. */
  allowed: Fraction;
  /** The basis the price variance is on. */
  basis: "purchase" | "use";
  /** AP for the price variance: what was paid a unit (bought), or the price of what was used at use. Cents per unit. */
  actualPrice: Fraction;
  /** The price variance; absent at purchase when nothing was bought in the period, since there is no purchase to have a variance. */
  price?: Variance;
  quantity: Variance;
  /** At use, the two add up to this: the actual cost of the materials used less their standard cost. */
  total?: ElementTotal;
  /** What the period's purchase cost, rounded once, in integer cents; absent when nothing was bought. */
  purchaseCost?: number;
  /** The column figures, in integer cents, each to the right the one before less the variance between them. */
  columns: {
    /** At purchase: AQ bought at AP, then at SP. */
    purchase?: { actual: number; standard: number };
    /** AQ used at AP: at use only. */
    usedActual?: number;
    /** AQ used at SP. */
    usedStandard: number;
    /** SQ at SP: the standard cost of the materials allowed for the output. */
    allowedStandard: number;
  };
  /** SQ x SP, exact: the standard cost allowed for the output. */
  standardCost: Fraction;
}

/** A labor line's variances and their columns. */
export interface LaborVariances {
  standard: LaborStandard;
  actual: LaborActual;
  /** SH: the standard hours allowed for the output. */
  allowed: Fraction;
  /** AR: the rate actually paid an hour, in cents. */
  actualRate: Fraction;
  rate: Variance;
  efficiency: Variance;
  total: ElementTotal;
  /** Actual pay (AH x AR), AH at SR, and SH at SR, in integer cents. */
  columns: { actual: number; actualHours: number; allowed: number };
  /** SH x SR, exact. */
  standardCost: Fraction;
}

export interface VariableOverheadVariances {
  standard: VariableOverheadStandard;
  /** Actual variable overhead, integer cents. */
  actual: number;
  /** The base actually used, and the base allowed for the output (hours, or units). */
  actualBase: Fraction;
  allowedBase: Fraction;
  spending: Variance;
  /** None for a per-unit rate, where the actual and allowed base are both the output. */
  efficiency?: Variance;
  total: ElementTotal;
  /** Allowed base x rate, exact: the standard cost allowed (the overhead applied). */
  standardCost: Fraction;
  /** Variable overhead's share of overhead applied as posted, integer cents. */
  posted: number;
}

export interface FixedOverheadVariances {
  standard: FixedOverheadStandard;
  actual: number;
  /** Budgeted fixed overhead over the denominator activity: cents per hour or unit, exact. */
  rate: Fraction;
  allowedBase: Fraction;
  /** Allowed base x rate, exact. */
  applied: Fraction;
  budget: Variance;
  volume: Variance;
  total: ElementTotal;
  /** Fixed overhead's share of overhead applied as posted, integer cents. */
  posted: number;
}

/** Overhead: each element's variances, the analysis asked for, and the four columns. */
export interface OverheadVariances {
  variable?: VariableOverheadVariances;
  fixed?: FixedOverheadVariances;
  analysis: OverheadAnalysis;
  /** The variances of the analysis, in order. */
  shown: Variance[];
  /**
   * Actual overhead, the flexible budget at the actual base, the flexible
   * budget at the standard base allowed, and overhead applied; integer cents,
   * each the one before less the variance between them as shown. The
   * two-way analysis has no flexible budget at the actual base.
   */
  columns: { actual: number; flexibleActual?: number; flexibleAllowed: number; applied: number };
  /** Actual less applied: positive is underapplied. */
  total: ElementTotal;
  /** The standard cost allowed for all overhead, exact: what is applied. */
  standardCost: Fraction;
}

/** A standard line whose actual line is missing, so its variances aren't shown. */
export interface MissingActual {
  line: "materials" | "labor" | "machine" | "variable-overhead" | "fixed-overhead";
  name?: string;
  source: { from: number; to: number };
}

export interface VarianceFigures {
  settings: VarianceSettings;
  card: StandardCostCard;
  output?: Fraction;
  /** The standard cost of the output: output x the card's exact cost per unit, rounded once. */
  standardCostOfOutput?: number;
  materials: MaterialVariances[];
  labor: LaborVariances[];
  overhead?: OverheadVariances;
  /** Every variance shown, in the order the visual lists them. */
  all: Variance[];
  /** The sum of every variance shown, as cost less standard: their net effect on operating income, reversed. */
  net: ElementTotal;
  missing: MissingActual[];
}

/** Exact cents from integer cents. */
const c = (cents: number): Fraction => fraction(cents);

/** A quantity per unit of output times the output. */
const allowedFor = (output: Fraction, perUnit: Fraction) => mul(output, perUnit);

/** What each overhead base is per unit of output, and its unit word. */
function basePerUnit(inputs: StandardCostInputs, base: OverheadBase): Fraction {
  if (base === "units") return fraction(1);
  if (base === "machine-hours") return inputs.machine!.hours;
  return sum(inputs.labor.map((l) => l.hours));
}

/** The base actually used, when every actual line it needs is there. */
function actualBaseOf(inputs: StandardCostInputs, base: OverheadBase, output: Fraction): Fraction | undefined {
  if (base === "units") return output;
  if (base === "machine-hours") return inputs.actual.machine?.value;
  const hours: Fraction[] = [];
  for (const l of inputs.labor) {
    const a = actualFor(inputs.actual.labor, l.name);
    if (!a) return undefined;
    hours.push(a.hours);
  }
  return sum(hours);
}

/** The fixed overhead rate: budgeted fixed overhead over the denominator activity, in cents per hour or unit. */
export const fixedRate = (f: FixedOverheadStandard): Fraction => div(c(f.budget), f.denominator);

/** The standard cost card: each line's cost per unit of output, footed to the total rounded once. */
export function standardCostCard(inputs: StandardCostInputs): StandardCostCard {
  const lines: Omit<CardLine, "cents">[] = [
    ...inputs.materials.map((m) => ({ kind: "materials" as const, name: m.name, quantity: m.quantity, unit: m.unit, price: m.price, exact: mul(m.quantity, m.price) })),
    ...inputs.labor.map((l) => ({ kind: "labor" as const, name: l.name, quantity: l.hours, unit: "hours", price: l.rate, exact: mul(l.hours, l.rate) })),
  ];
  const v = inputs.variableOverhead;
  if (v) {
    const q = basePerUnit(inputs, v.base);
    lines.push({ kind: "variable-overhead", name: "Variable overhead", quantity: q, unit: v.base, price: v.rate, exact: mul(q, v.rate) });
  }
  const f = inputs.fixedOverhead;
  if (f) {
    const q = basePerUnit(inputs, f.base);
    const rate = fixedRate(f);
    lines.push({ kind: "fixed-overhead", name: "Fixed overhead", quantity: q, unit: f.base, price: rate, exact: mul(q, rate) });
  }
  const footed = footTo(
    lines.map((l) => l.exact),
    "cent",
  );
  return { lines: lines.map((l, i) => ({ ...l, cents: footed.parts[i]! })), exact: sum(lines.map((l) => l.exact)), cents: footed.total };
}

/**
 * An element's variances, footed to its total: the actual cost less the
 * standard cost, each as posted (integer cents). Returns each part's cents.
 */
function footedTo(parts: readonly Fraction[], actual: number, standard: number): number[] {
  return footTo(parts, "cent", actual - standard).parts;
}

function materialVariances(standard: MaterialStandard, actual: MaterialActual, output: Fraction, basis: "purchase" | "use"): MaterialVariances {
  const SP = standard.price;
  const SQ = allowedFor(output, standard.quantity);
  const AQu = actual.used;
  const b = actual.bought;
  /** What was paid for the purchase, exact. */
  const purchaseCost = b ? (b.amount !== undefined ? c(b.amount) : mul(b.quantity, b.price!)) : undefined;
  const boughtPrice = b ? (b.price ?? div(purchaseCost!, b.quantity)) : undefined;
  const usedPrice = actual.usedPrice ?? boughtPrice!;
  const purchaseCents = purchaseCost ? roundHalfUp(purchaseCost) : undefined;
  const standardCost = mul(SQ, SP);
  // SQ x SP is what Work in Process is charged, so it is posted rounded once.
  const allowedStandard = roundHalfUp(standardCost);
  const quantityExact = mul(sub(AQu, SQ), SP);

  if (basis === "use") {
    const usedCost = mul(AQu, usedPrice);
    const priceExact = mul(AQu, sub(usedPrice, SP));
    // Raw Materials is credited with the actual cost of what was used, rounded once.
    const usedActual = roundHalfUp(usedCost);
    const [price, quantity] = footedTo([priceExact, quantityExact], usedActual, allowedStandard) as [number, number];
    return {
      standard,
      actual,
      allowed: SQ,
      basis,
      actualPrice: usedPrice,
      price: variance("materials-price", priceExact, price),
      quantity: variance("materials-quantity", quantityExact, quantity),
      total: total(sub(usedCost, standardCost), usedActual - allowedStandard),
      ...(purchaseCents !== undefined && { purchaseCost: purchaseCents }),
      columns: { usedActual, usedStandard: usedActual - price, allowedStandard },
      standardCost,
    };
  }

  // At purchase each variance is the difference between its two postings: what was paid and the purchase at standard,
  // and the materials used at standard and the standard quantity allowed.
  const usedStandard = roundHalfUp(mul(AQu, SP));
  const quantity = variance("materials-quantity", quantityExact, usedStandard - allowedStandard);
  const columns: MaterialVariances["columns"] = { usedStandard, allowedStandard };
  let price: Variance | undefined;
  if (b) {
    const atStandard = mul(b.quantity, SP);
    const purchaseStandard = roundHalfUp(atStandard);
    price = variance("materials-price", sub(purchaseCost!, atStandard), purchaseCents! - purchaseStandard);
    columns.purchase = { actual: purchaseCents!, standard: purchaseStandard };
  }
  return {
    standard,
    actual,
    allowed: SQ,
    basis,
    actualPrice: boughtPrice ?? usedPrice,
    ...(price && { price }),
    quantity,
    ...(purchaseCents !== undefined && { purchaseCost: purchaseCents }),
    columns,
    standardCost,
  };
}

function laborVariances(standard: LaborStandard, actual: LaborActual, output: Fraction): LaborVariances {
  const SR = standard.rate;
  const SH = allowedFor(output, standard.hours);
  const AH = actual.hours;
  const pay = actual.amount !== undefined ? c(actual.amount) : mul(AH, actual.rate!);
  // With no hours worked and pay given as a total there is no rate; the reader rules that out.
  const AR = actual.rate ?? div(pay, AH);
  const rateExact = sub(pay, mul(AH, SR));
  const efficiencyExact = mul(sub(AH, SH), SR);
  // Wages Payable is credited with the pay and Work in Process charged SH x SR, each rounded once.
  const actualPay = roundHalfUp(pay);
  const standardCost = mul(SH, SR);
  const allowed = roundHalfUp(standardCost);
  const [rate, efficiency] = footedTo([rateExact, efficiencyExact], actualPay, allowed) as [number, number];
  return {
    standard,
    actual,
    allowed: SH,
    actualRate: AR,
    rate: variance("labor-rate", rateExact, rate),
    efficiency: variance("labor-efficiency", efficiencyExact, efficiency),
    total: total(sub(pay, standardCost), actualPay - allowed),
    columns: { actual: actualPay, actualHours: actualPay - rate, allowed },
    standardCost,
  };
}

/** The variable overhead variances, given its share of overhead applied as posted. */
function variableOverheadVariances(inputs: StandardCostInputs, v: VariableOverheadStandard, actual: number, output: Fraction, posted: number): VariableOverheadVariances | undefined {
  const AB = actualBaseOf(inputs, v.base, output);
  if (!AB) return undefined;
  const SB = allowedFor(output, basePerUnit(inputs, v.base));
  const standardCost = mul(SB, v.rate);
  const spendingExact = sub(c(actual), mul(AB, v.rate));
  const totalVariance = total(sub(c(actual), standardCost), actual - posted);
  if (v.base === "units") {
    // The actual base is the output, so all of it is spending.
    const spending = variance("variable-overhead-spending", spendingExact, actual - posted);
    return { standard: v, actual, actualBase: AB, allowedBase: SB, spending, total: totalVariance, standardCost, posted };
  }
  const efficiencyExact = mul(sub(AB, SB), v.rate);
  const [spending, efficiency] = footedTo([spendingExact, efficiencyExact], actual, posted) as [number, number];
  return {
    standard: v,
    actual,
    actualBase: AB,
    allowedBase: SB,
    spending: variance("variable-overhead-spending", spendingExact, spending),
    efficiency: variance("variable-overhead-efficiency", efficiencyExact, efficiency),
    total: totalVariance,
    standardCost,
    posted,
  };
}

/** Fixed overhead applied for the output: the standard base allowed at the fixed rate, exact. */
const fixedApplied = (inputs: StandardCostInputs, f: FixedOverheadStandard, output: Fraction) => mul(allowedFor(output, basePerUnit(inputs, f.base)), fixedRate(f));

/** The fixed overhead variances, given its share of overhead applied as posted. */
function fixedOverheadVariances(inputs: StandardCostInputs, f: FixedOverheadStandard, actual: number, output: Fraction, posted: number): FixedOverheadVariances {
  const applied = fixedApplied(inputs, f, output);
  const budgetExact = c(actual - f.budget);
  const volumeExact = sub(c(f.budget), applied);
  const [budget, volume] = footedTo([budgetExact, volumeExact], actual, posted) as [number, number];
  return {
    standard: f,
    actual,
    rate: fixedRate(f),
    allowedBase: allowedFor(output, basePerUnit(inputs, f.base)),
    applied,
    budget: variance("fixed-overhead-budget", budgetExact, budget),
    volume: variance("fixed-overhead-volume", volumeExact, volume),
    total: total(sub(c(actual), applied), actual - posted),
    posted,
  };
}

/** Adds variances as shown into a combined one (rule 4): the exact values add, and so do the shown cents. */
function combined(kind: VarianceKind, parts: readonly (Variance | undefined)[]): Variance | undefined {
  const present = parts.filter((p): p is Variance => p !== undefined);
  if (!present.length) return undefined;
  return variance(
    kind,
    sum(present.map((p) => p.exact)),
    present.reduce((s, p) => s + p.cents, 0),
  );
}

function overheadVariances(variable: VariableOverheadVariances | undefined, fixed: FixedOverheadVariances | undefined, analysis: OverheadAnalysis): OverheadVariances {
  const vs = variable?.spending;
  const ve = variable?.efficiency;
  const fb = fixed?.budget;
  const fv = fixed?.volume;
  const shown = (
    analysis === "four"
      ? [vs, ve, fb, fv]
      : analysis === "three"
        ? [combined("overhead-spending", [vs, fb]), combined("overhead-efficiency", [ve]), combined("overhead-volume", [fv])]
        : [combined("overhead-controllable", [vs, ve, fb]), combined("overhead-volume", [fv])]
  ).filter((v): v is Variance => v !== undefined);
  const cents = (v: Variance | undefined) => v?.cents ?? 0;
  const actual = (variable?.actual ?? 0) + (fixed?.actual ?? 0);
  const flexibleActual = actual - cents(vs) - cents(fb);
  const flexibleAllowed = flexibleActual - cents(ve);
  // The variances add up to actual less applied as posted, so this is the posting.
  const applied = flexibleAllowed - cents(fv);
  const exact = add(variable?.total.exact ?? ZERO, fixed?.total.exact ?? ZERO);
  return {
    ...(variable && { variable }),
    ...(fixed && { fixed }),
    analysis,
    shown,
    columns: { actual, ...(analysis !== "two" && { flexibleActual }), flexibleAllowed, applied },
    total: total(exact, actual - applied),
    standardCost: add(variable?.standardCost ?? ZERO, fixed?.applied ?? ZERO),
  };
}

/**
 * The card and every variance of a `standard-cost` block. Without an
 * output only the card is worked out. A standard line without its actual
 * line is listed in `missing` and its variances are left out; overhead is
 * analysed only when every overhead line has its actual figures.
 */
export function variances(inputs: StandardCostInputs, settings: VarianceSettings): VarianceFigures {
  const card = standardCostCard(inputs);
  const output = inputs.output;
  const empty = (): VarianceFigures => ({ settings, card, materials: [], labor: [], all: [], net: total(ZERO, 0), missing: [] });
  if (!output) return empty();

  const missing: MissingActual[] = [];
  const materials: MaterialVariances[] = [];
  for (const m of inputs.materials) {
    const a = actualFor(inputs.actual.materials, m.name);
    if (a) materials.push(materialVariances(m, a, output, settings.materialsPrice));
    else missing.push({ line: "materials", name: m.name, source: m.sources.line });
  }
  const labor: LaborVariances[] = [];
  for (const l of inputs.labor) {
    const a = actualFor(inputs.actual.labor, l.name);
    if (a) labor.push(laborVariances(l, a, output));
    else missing.push({ line: "labor", name: l.name, source: l.sources.line });
  }
  const v = inputs.variableOverhead;
  const f = inputs.fixedOverhead;
  const usesMachine = v?.base === "machine-hours";
  if (inputs.machine && usesMachine && !inputs.actual.machine) missing.push({ line: "machine", source: inputs.machine.sources.line });
  if (v && !inputs.actual.variableOverhead) missing.push({ line: "variable-overhead", source: v.sources.line });
  if (f && !inputs.actual.fixedOverhead) missing.push({ line: "fixed-overhead", source: f.sources.line });

  let overhead: OverheadVariances | undefined;
  // Overhead applied is one posting, rounded once, split between variable and fixed overhead by largest remainder.
  const appliedExact = [v ? mul(allowedFor(output, basePerUnit(inputs, v.base)), v.rate) : undefined, f ? fixedApplied(inputs, f, output) : undefined];
  const shares = footTo(
    appliedExact.filter((x): x is Fraction => x !== undefined),
    "cent",
  ).parts;
  const variablePosted = v ? shares[0]! : 0;
  const fixedPosted = f ? shares[v ? 1 : 0]! : 0;
  const variable = v && inputs.actual.variableOverhead ? variableOverheadVariances(inputs, v, inputs.actual.variableOverhead.value, output, variablePosted) : undefined;
  const fixed = f && inputs.actual.fixedOverhead ? fixedOverheadVariances(inputs, f, inputs.actual.fixedOverhead.value, output, fixedPosted) : undefined;
  // Overhead is analysed as a whole, so only when every overhead line present can be.
  if ((v || f) && (!v || variable) && (!f || fixed)) overhead = overheadVariances(variable, fixed, settings.overheadAnalysis);

  const all: Variance[] = [
    ...materials.flatMap((m) => (m.price ? [m.price, m.quantity] : [m.quantity])),
    ...labor.flatMap((l) => [l.rate, l.efficiency]),
    ...(overhead?.shown ?? []),
  ];
  const net = total(
    sum(all.map((x) => x.exact)),
    all.reduce((s, x) => s + x.cents, 0),
  );
  return { settings, card, output, standardCostOfOutput: roundHalfUp(mul(output, card.exact)), materials, labor, ...(overhead && { overhead }), all, net, missing };
}

/** True when the figures shown are all whole dollars, so they can be shown without cents. */
export function wholeDollars(figures: VarianceFigures): boolean {
  const money = [
    ...figures.all.map((v) => v.cents),
    ...figures.materials.flatMap((m) => [
      m.columns.purchase?.actual ?? 0,
      m.columns.purchase?.standard ?? 0,
      m.columns.usedActual ?? 0,
      m.columns.usedStandard,
      m.columns.allowedStandard,
    ]),
    ...figures.labor.flatMap((l) => [l.columns.actual, l.columns.actualHours, l.columns.allowed]),
    ...(figures.overhead ? Object.values(figures.overhead.columns) : []),
    figures.standardCostOfOutput ?? 0,
  ];
  return money.every((cents) => cents % 100 === 0);
}

/** A variance as shown: an amount with F or U (`letters`), or its effect on operating income, negative in parentheses (`signed`). */
export function formatVariance(v: { cents: number; letter: Favorability }, style: VarianceSettings["style"], decimals: 0 | 2): string {
  if (style === "signed") return formatCents(-v.cents || 0, decimals);
  return v.letter ? `${formatCents(Math.abs(v.cents), decimals)} ${v.letter}` : formatCents(0, decimals);
}

/** True when a figure's exact value exceeds a share (in basis points) of a standard cost, by its shown size. */
export function exceedsShare(cents: number, share: number, standardCost: Fraction): boolean {
  // |cents| > share / 10,000 x standard cost, without dividing.
  const size = fraction(Math.abs(cents) * 10_000);
  const limit = mul(standardCost.num < 0n ? neg(standardCost) : standardCost, fraction(share));
  return compare(size, limit) > 0 && sign(standardCost) !== 0;
}
