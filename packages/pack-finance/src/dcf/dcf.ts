/**
 * The discounted cash flow model: projections, free cash flow, discounting,
 * the terminal value, the value bridge and the sensitivity grid.
 *
 *     FCF_t = EBIT_t x (1 - tax) + D&A_t - CapEx_t - change in NWC_t
 *     TV    = FCF_n x (1 + g) / (WACC - g),  or  multiple x EBITDA_n
 *     EV    = sum of FCF_t / (1 + WACC)^t  +  TV / (1 + WACC)^n
 *
 * The formulas hold whatever the signs. A year with an operating loss pays
 * no tax, and the loss is carried forward against later years' operating
 * income without time limit, oldest first. Before 2021 it offsets all of a
 * year's income (26 U.S.C. 172(a)(1)). From 2021 losses arising before 2018
 * still do (172(a)(2)(A)), and later ones offset at most `dcf.lossLimit` of
 * the income those leave (80%, rounded down to the cent: 172(a)(2)(B)).
 * With `dcf.losses` set to `benefit`, the loss is taxed at the rate
 * instead, a benefit. Working capital below zero falls further as revenue
 * grows, adding to free cash flow.
 *
 * Every figure is an exact fraction until it is shown; each shown figure is
 * rounded to the cent once, half up, and the free cash flow build-up and the
 * value bridge foot: their lines add up to the totals shown. Mid-year
 * discounting uses the square root of each growth factor, carried to 30
 * places, and applies to a perpetuity terminal value as well, with the
 * figures checked at both bounds of the root so they are those of the true
 * root (`settledAtRoot`).
 */
import { cashFlow, defaultSettings, effectiveGroup, incomeStatement, ledger } from "@entrypad/core";
import type { Book, EntrypadSettings, Model } from "@entrypad/core";
import {
  add,
  cents,
  compare,
  discountFactor,
  div,
  footCentsIfSafe,
  fraction,
  growthFactor,
  halfGrowthBounds,
  mul,
  neg,
  rate,
  RATE_SCALE,
  ROOT_PLACES,
  roundIfSafe,
  sign,
  sub,
  sum,
  toRate,
  ZERO,
} from "@entrypad/core/exact";
import type { Fraction, Rate } from "@entrypad/core/exact";
import { yearValue } from "./read.js";
import type { DcfInputs } from "./read.js";
import { dcfSettings } from "./settings.js";

export type TerminalMethod = "perpetuity" | "multiple";

/** Changes to try without touching the text: a drag in progress, a grid cell, the method switch. */
export interface DcfOverrides {
  wacc?: Rate;
  terminalGrowth?: Rate;
  multiple?: number;
  method?: TerminalMethod;
  midYear?: boolean;
}

/** One projected year, exactly. */
export interface ExactYear {
  year: number;
  growth: Rate;
  margin: Rate;
  revenue: Fraction;
  ebit: Fraction;
  da: Fraction;
  capex: Fraction;
  nwc: Fraction;
  deltaNwc: Fraction;
  /** Tax on operating income: EBIT less NOPAT. */
  tax: Fraction;
  /** The loss carried forward from earlier years that this year's income used. */
  lossUsed: Fraction;
  /** The loss this year adds to the carryforward. */
  lossAdded: Fraction;
  /** The carryforward left at the end of the year. */
  lossLeft: Fraction;
  /** The part of `lossLeft` that arose in years before 2018, which no limit applies to. */
  lossLeftBefore2018: Fraction;
  nopat: Fraction;
  fcf: Fraction;
}

/** How operating losses are taxed (`dcf.losses`, `dcf.lossLimit`). */
export interface LossRule {
  losses: "carryforward" | "benefit";
  /** The share of a year's operating income that a loss carried forward can offset. */
  limit: Rate;
}

/** The base year: the last actual year before the projections. */
export interface DcfBase {
  year: number;
  revenue: Fraction;
  /** Net working capital at the end of the base year. */
  nwc: Fraction;
  /** Present when the base year comes from the book: its figures as the statements give them, in cents. */
  book?: {
    name: string;
    period?: { start: string; end: string };
    revenue: number;
    operatingIncome: number;
    /** Depreciation and other non-cash charges added back on the indirect cash flow statement. */
    da: number;
    /** Capital spending: cash paid in investing activities, less any received. */
    capex: number;
    /** Working capital at the end of the period, from the balance sheet: current assets other than cash, less current liabilities other than debt. */
    nwc: number;
    /** The increase in working capital over the period, from the indirect cash flow statement. */
    deltaNwc: number;
  };
}

export interface Projection {
  inputs: DcfInputs;
  base: DcfBase;
  years: ExactYear[];
  /** How the projection taxed its losses; the year after the last is taxed the same way. */
  rule: LossRule;
}

/** One year as shown, in cents. The build-up (NOPAT + D&A - capex - change in NWC) foots to `fcf`. */
export interface DcfYear {
  year: number;
  /** Basis points. */
  growth: Rate;
  margin: Rate;
  revenue: number;
  ebit: number;
  ebitda: number;
  tax: number;
  /** The loss carried forward that this year's income used, and the loss the year adds to it. */
  lossUsed: number;
  lossAdded: number;
  nopat: number;
  da: number;
  capex: number;
  nwc: number;
  deltaNwc: number;
  fcf: number;
  /** The discount factor, exactly. Show it with `formatDecimal(factor, 4)`. */
  factor: Fraction;
  /** Present value; the years foot to `pvCashFlows`. */
  pv: number;
}

export interface DcfTerminal {
  method: TerminalMethod;
  /** For the perpetuity method. */
  growth?: Rate;
  /** Hundredths of a times, for the exit multiple method. */
  multiple?: number;
  /**
   * The perpetuity's first cash flow: the final year's free cash flow before
   * tax grown once more, less that year's tax. Taxed as the final year was,
   * it is FCF_n x (1 + g); `retaxed` is set when it isn't, because the final
   * year used a loss carried forward or the year after uses one.
   */
  nextFcf?: number;
  /** The loss carried forward that the year after the last uses. */
  lossUsed?: number;
  retaxed?: boolean;
  /** The final year's EBITDA, for the exit multiple method. */
  ebitda?: number;
  /** Undefined when terminal growth is at or above the WACC. */
  value?: number;
  factor: Fraction;
  pv?: number;
}

export interface DcfValuation {
  wacc: Rate;
  midYear: boolean;
  years: DcfYear[];
  terminal: DcfTerminal;
  /** The value bridge, in cents. Absent when the terminal value is. */
  pvCashFlows: number;
  enterpriseValue?: number;
  netDebt: number;
  equityValue?: number;
  perShare?: number;
  /** The present value of the terminal value as a share of enterprise value, to a hundredth of a percent. */
  terminalShare?: Rate;
  /** Set when a figure is too large to show; see `DcfTooLarge`. */
  tooLarge?: DcfTooLarge;
}

/**
 * A figure too large to show: more than $90,071,992,547,409.91, the most
 * whole cents a JavaScript number holds exactly (`MAX_CENTS`). Nothing is
 * shown in its place. When it is in the projection (a year's figure, or the
 * present value of the cash flows together), none of the model's figures can
 * be trusted to be shown, so every year's figures are 0 and the value bridge
 * is left out. When it is in the value bridge (the terminal value, its present
 * value, enterprise value or equity value), the years are shown and the bridge
 * is left out, as when terminal growth reaches the WACC.
 */
export interface DcfTooLarge {
  /** In plain words, for a message: "terminal value", "free cash flow". */
  figure: string;
  /** The projected year it falls in, if it belongs to one. */
  year?: number;
  part: "projection" | "value";
}

export interface DcfResult extends DcfValuation {
  name?: string;
  base: DcfBase;
  projection: Projection;
}

/** The first tax year whose income a loss carried forward can offset only in part. */
export const LOSS_LIMIT_FROM = 2021;
/** The first tax year whose losses that limit applies to: losses arising before it offset income in full. */
export const LIMITED_LOSSES_FROM = 2018;

/** A loss carryforward: all of it, and the part that arose before 2018. */
export interface Carryforward {
  total: Fraction;
  before2018: Fraction;
}

const smaller = (a: Fraction, b: Fraction) => (compare(a, b) < 0 ? a : b);

/**
 * A year's tax on its operating income, and the loss carried forward used
 * and left. A loss pays no tax and is added to the carryforward; income is
 * taxed after the carryforward offsets as much of it as it can, oldest
 * first (26 U.S.C. 172(b)(2)). Before 2021 that is all of it (172(a)(1)).
 * From 2021 losses arising before 2018 offset all of it (172(a)(2)(A)), and
 * later ones at most the limit's share of what those leave, rounded down to
 * the cent: 80% of the income in excess of the older losses carried to the
 * year (172(a)(2)(B)). With the benefit rule a loss is taxed at the rate, a
 * negative tax.
 */
export function taxOn(ebit: Fraction, carried: Carryforward, taxRate: Rate, rule: LossRule, year: number): { tax: Fraction; used: Fraction; added: Fraction; left: Carryforward } {
  if (rule.losses === "benefit") return { tax: mul(ebit, rate(taxRate)), used: ZERO, added: ZERO, left: carried };
  if (sign(ebit) <= 0) {
    const older = year < LIMITED_LOSSES_FROM;
    return { tax: ZERO, used: ZERO, added: neg(ebit), left: { total: sub(carried.total, ebit), before2018: older ? sub(carried.before2018, ebit) : carried.before2018 } };
  }
  const usedBefore2018 = smaller(carried.before2018, ebit);
  const rest = sub(ebit, usedBefore2018);
  // What is left of the income is zero or more here, so dividing whole cents down is rounding down.
  const share = mul(rest, rate(rule.limit));
  const most = year < LOSS_LIMIT_FROM ? rest : fraction(share.num / share.den);
  const used = add(usedBefore2018, smaller(sub(carried.total, carried.before2018), most));
  return { tax: mul(sub(ebit, used), rate(taxRate)), used, added: ZERO, left: { total: sub(carried.total, used), before2018: sub(carried.before2018, usedBefore2018) } };
}

/** The loss rule the settings give. */
export function lossRule(settings: EntrypadSettings): LossRule {
  const s = dcfSettings(settings);
  return { losses: s.losses, limit: s.lossLimit };
}

/**
 * The base year from the book's statements: revenue from the income
 * statement, working capital from the balance sheet at the book's end, never
 * scaled up to a year.
 */
export function bookBase(book: Book, year: number, settings: EntrypadSettings = defaultSettings()): DcfBase {
  const is = incomeStatement(book);
  const cf = cashFlow(book, "indirect", undefined, settings);
  let nwc = 0;
  for (const row of ledger(book).values()) {
    const group = effectiveGroup(row.account, book.chart);
    if (group === "current-assets" || group === "current-liabilities") nwc += row.debits - row.credits;
  }
  const total = (lines: readonly { amount: number }[]) => lines.reduce((s, l) => s + l.amount, 0);
  const op = cf.operating;
  // Totals past the safe range are still whole numbers; a projection too large to show is caught later.
  return {
    year,
    revenue: fraction(is.revenue.total),
    nwc: fraction(nwc),
    book: {
      name: book.name ?? "",
      ...(book.period && { period: book.period }),
      revenue: is.revenue.total,
      operatingIncome: is.operatingIncome,
      // Depreciation and amortisation alone, not every noncash adjustment.
      da: op.depreciationAndAmortization,
      capex: -cf.investing.total,
      nwc,
      deltaNwc: -(total(op.currentAssets) + total(op.currentLiabilities)),
    },
  };
}

/**
 * Projects every year's free cash flow, exactly. Needs the book when the
 * model links to it. `linkedBase` is the book's base year when it has been
 * read already (by `bookBase`), so a visual redrawing every frame of a drag
 * doesn't read the book's statements again.
 */
export function project(inputs: DcfInputs, book?: Book, settings: EntrypadSettings = defaultSettings(), linkedBase?: DcfBase): Projection {
  const baseYear = inputs.firstYear - 1;
  let base: DcfBase;
  if (inputs.baseYearBook !== undefined && linkedBase?.book && linkedBase.year === baseYear) base = linkedBase;
  else if (inputs.baseYearBook !== undefined && book) base = bookBase(book, baseYear, settings);
  else {
    const revenue = cents(inputs.revenue ?? 0);
    base = { year: baseYear, revenue, nwc: mul(revenue, rate(inputs.workingCapital)) };
  }
  const years: ExactYear[] = [];
  const rule = lossRule(settings);
  let revenue = base.revenue;
  let nwcBefore = base.nwc;
  // The model knows only the losses it projects: none are carried into the first year.
  let carried: Carryforward = { total: ZERO, before2018: ZERO };
  for (let i = 0; i <= inputs.lastYear - inputs.firstYear; i++) {
    const growth = yearValue(inputs.growth, i);
    const margin = yearValue(inputs.margin, i);
    revenue = mul(revenue, growthFactor(growth, 1));
    const ebit = mul(revenue, rate(margin));
    const da = mul(revenue, rate(inputs.da));
    const capex = mul(revenue, rate(inputs.capex));
    const nwc = mul(revenue, rate(inputs.workingCapital));
    const deltaNwc = sub(nwc, nwcBefore);
    const taxed = taxOn(ebit, carried, inputs.tax, rule, inputs.firstYear + i);
    const nopat = sub(ebit, taxed.tax);
    const fcf = sub(sub(add(nopat, da), capex), deltaNwc);
    years.push({
      year: inputs.firstYear + i,
      growth,
      margin,
      revenue,
      ebit,
      da,
      capex,
      nwc,
      deltaNwc,
      tax: taxed.tax,
      lossUsed: taxed.used,
      lossAdded: taxed.added,
      lossLeft: taxed.left.total,
      lossLeftBefore2018: taxed.left.before2018,
      nopat,
      fcf,
    });
    nwcBefore = nwc;
    carried = taxed.left;
  }
  return { inputs, base, years, rule };
}

/** The exact valuation behind the figures. */
interface ExactValue {
  wacc: Rate;
  midYear: boolean;
  method: TerminalMethod;
  factors: Fraction[];
  pvs: Fraction[];
  terminal: { growth?: Rate; multiple?: number; nextFcf?: Fraction; lossUsed?: Fraction; retaxed?: boolean; ebitda?: Fraction; value?: Fraction; factor: Fraction; pv?: Fraction };
  ev?: Fraction;
}

/**
 * Values a projection exactly. `root` is (1 + WACC)^0.5, or a bound on it,
 * for mid-year discounting (see `settledAtRoot`); without it, cash flows are
 * discounted from the end of each year.
 */
function valueExactly(p: Projection, wacc: Rate, method: TerminalMethod, growth: Rate | undefined, multiple: number | undefined, root: Fraction | undefined): ExactValue {
  const n = p.years.length;
  // Mid-year: 1 / (1 + r)^(t - 0.5) is (1 + r)^0.5 / (1 + r)^t.
  const factor = (t: number) => (root ? mul(root, discountFactor(wacc, t)) : discountFactor(wacc, t));
  const factors = p.years.map((_, i) => factor(i + 1));
  const pvs = p.years.map((y, i) => mul(y.fcf, factors[i]!));
  const last = p.years[n - 1]!;
  const out: ExactValue = { wacc, midYear: root !== undefined, method, factors, pvs, terminal: { factor: discountFactor(wacc, n) } };
  if (method === "perpetuity") {
    const g = growth ?? toRate(0);
    // A perpetuity follows the cash flows it continues, so it is discounted mid-year too.
    out.terminal = { growth: g, factor: factor(n) };
    // The reader refuses growth of -100% or less, but a drag or a grid column can reach it: no value then.
    if (g > -RATE_SCALE) {
      // The year after the last: the final year's cash flow before tax grown
      // once more, then taxed, using whatever loss is still carried forward.
      const grow = growthFactor(g, 1);
      const taxed = taxOn(mul(last.ebit, grow), { total: last.lossLeft, before2018: last.lossLeftBefore2018 }, p.inputs.tax, p.rule, last.year + 1);
      const nextFcf = sub(mul(add(last.fcf, last.tax), grow), taxed.tax);
      const plain = mul(last.fcf, grow);
      out.terminal.nextFcf = nextFcf;
      if (sign(taxed.used) > 0) out.terminal.lossUsed = taxed.used;
      if (compare(nextFcf, plain) !== 0) out.terminal.retaxed = true;
      if (g < wacc) out.terminal.value = div(nextFcf, sub(rate(wacc), rate(g)));
    }
  } else {
    const m = multiple ?? 0;
    out.terminal.multiple = m;
    out.terminal.ebitda = add(last.ebit, last.da);
    out.terminal.value = mul(out.terminal.ebitda, fraction(m, 100));
  }
  if (out.terminal.value) {
    out.terminal.pv = mul(out.terminal.value, out.terminal.factor);
    out.ev = add(sum(pvs), out.terminal.pv);
  }
  return out;
}

/** Which terminal method a model uses: the override, else the one it gives, else the setting. */
function methodOf(inputs: DcfInputs, settings: EntrypadSettings, override?: TerminalMethod): TerminalMethod {
  if (override) return override;
  const hasGrowth = inputs.terminalGrowth !== undefined;
  const hasMultiple = inputs.multiple !== undefined;
  if (hasGrowth !== hasMultiple) return hasGrowth ? "perpetuity" : "multiple";
  return dcfSettings(settings).terminalMethod;
}

/**
 * Rounds an exact valuation for display, footing the build-up and the
 * bridge. A figure too large to show is reported in `tooLarge` and not shown
 * (see `DcfTooLarge`), so this never fails.
 */
function shown(p: Projection, v: ExactValue, netDebt: number, shares: number | undefined): DcfValuation {
  const t = v.terminal;
  const terminal: DcfTerminal = {
    method: v.method,
    factor: t.factor,
    ...(t.growth !== undefined && { growth: t.growth }),
    ...(t.multiple !== undefined && { multiple: t.multiple }),
  };
  const valuation = (years: DcfYear[], pvCashFlows: number, rest: Partial<DcfValuation> = {}): DcfValuation => ({
    wacc: v.wacc,
    midYear: v.midYear,
    years,
    terminal,
    pvCashFlows,
    netDebt,
    ...rest,
  });
  /** A projection too large to show: every figure 0, and no bridge. */
  const nothing = (tooLarge: DcfTooLarge) =>
    valuation(
      p.years.map((y, i) => ({ year: y.year, growth: y.growth, margin: y.margin, revenue: 0, ebit: 0, ebitda: 0, tax: 0, lossUsed: 0, lossAdded: 0, nopat: 0, da: 0, capex: 0, nwc: 0, deltaNwc: 0, fcf: 0, factor: v.factors[i]!, pv: 0 })),
      0,
      { tooLarge },
    );

  const years: Omit<DcfYear, "pv">[] = [];
  for (const [i, y] of p.years.entries()) {
    // The build-up foots: NOPAT + D&A - capex - change in NWC = FCF.
    const build = footCentsIfSafe([y.nopat, y.da, neg(y.capex), neg(y.deltaNwc)]);
    const revenue = roundIfSafe(y.revenue);
    const ebit = roundIfSafe(y.ebit);
    const ebitda = roundIfSafe(add(y.ebit, y.da));
    const nwc = roundIfSafe(y.nwc);
    // A loss carried forward is no larger than the losses before it, which are no larger than EBIT can be shown.
    const lossUsed = roundIfSafe(y.lossUsed) ?? 0;
    const lossAdded = roundIfSafe(y.lossAdded) ?? 0;
    if (revenue === undefined || ebit === undefined || ebitda === undefined || nwc === undefined || !build) {
      const figure = revenue === undefined ? "revenue" : ebit === undefined ? "EBIT" : ebitda === undefined ? "EBITDA" : nwc === undefined ? "working capital" : "free cash flow";
      return nothing({ figure, year: y.year, part: "projection" });
    }
    const [nopat, da, capex, deltaNwc] = build.parts as [number, number, number, number];
    years.push({ year: y.year, growth: y.growth, margin: y.margin, revenue, ebit, ebitda, tax: ebit - nopat, lossUsed, lossAdded, nopat, da, capex: -capex, nwc, deltaNwc: -deltaNwc, fcf: build.total, factor: v.factors[i]! });
  }

  /** The years with their present values footed to `total` (or to their own total), or the projection too large to show. */
  const withPresentValues = (total: number | undefined, rest: Partial<DcfValuation> = {}): DcfValuation => {
    const foot = footCentsIfSafe(v.pvs, total);
    if (!foot) {
      const i = v.pvs.findIndex((pv) => roundIfSafe(pv) === undefined);
      return nothing(i >= 0 ? { figure: "present value", year: p.years[i]!.year, part: "projection" } : { figure: "present value of the cash flows", part: "projection" });
    }
    return valuation(
      years.map((y, i) => ({ ...y, pv: foot.parts[i]! })),
      foot.total,
      rest,
    );
  };
  const noValue = (figure: string) => withPresentValues(undefined, { tooLarge: { figure, part: "value" } });

  // The terminal figures are shown together, or not at all.
  const nextFcf = t.nextFcf ? roundIfSafe(t.nextFcf) : undefined;
  if (t.nextFcf && nextFcf === undefined) return noValue("free cash flow after the final year");
  const value = t.value ? roundIfSafe(t.value) : undefined;
  if (t.value && value === undefined) return noValue("terminal value");
  const ebitda = t.ebitda ? roundIfSafe(t.ebitda) : undefined;
  const lossUsed = t.lossUsed ? roundIfSafe(t.lossUsed) : undefined;
  const figures: Partial<DcfTerminal> = {
    ...(nextFcf !== undefined && { nextFcf }),
    ...(lossUsed !== undefined && { lossUsed }),
    ...(t.retaxed && { retaxed: true }),
    ...(ebitda !== undefined && { ebitda }),
    ...(value !== undefined && { value }),
  };
  if (!v.ev || !t.pv) {
    Object.assign(terminal, figures);
    return withPresentValues(undefined);
  }

  // The bridge foots: PV of cash flows + PV of terminal value = enterprise value. Enterprise value and the
  // terminal value's present value are each rounded once from their exact values; the cash flows' present
  // value is the difference, within a cent of its own rounding, and the years' present values foot to it.
  if (roundIfSafe(sum(v.pvs)) === undefined) return noValue("present value of the cash flows");
  const terminalPv = roundIfSafe(t.pv);
  if (terminalPv === undefined) return noValue("present value of the terminal value");
  const enterpriseValue = roundIfSafe(v.ev);
  if (enterpriseValue === undefined || !Number.isSafeInteger(enterpriseValue - terminalPv)) return noValue("enterprise value");
  const cashFlows = enterpriseValue - terminalPv;
  const equityValue = enterpriseValue - netDebt;
  if (!Number.isSafeInteger(equityValue)) return noValue("equity value");
  // Value per share is the equity value shown over the shares, rounded once
  // more, so the two never disagree, even in sign.
  const perShare = shares ? roundIfSafe(fraction(equityValue, shares)) : undefined;
  // To a hundredth of a percent, as a share is shown.
  const shareBp = sign(v.ev) > 0 ? roundIfSafe(mul(div(t.pv, v.ev), fraction(10_000))) : undefined;
  const terminalShare = shareBp === undefined ? undefined : toRate(shareBp * 100);
  Object.assign(terminal, figures, { pv: terminalPv });
  return withPresentValues(cashFlows, {
    enterpriseValue,
    equityValue,
    ...(perShare !== undefined && { perShare }),
    ...(terminalShare !== undefined && { terminalShare }),
  });
}

/**
 * Values a model: the figures every visual and check reads. `book` is the
 * book in the same file, which a model with `base-year from book` needs.
 */
export function dcf(model: Model<DcfInputs> | DcfInputs, book?: Book, settings: EntrypadSettings = defaultSettings(), overrides: DcfOverrides = {}): DcfResult {
  const inputs = "data" in model ? model.data : model;
  const projection = project(inputs, book, settings);
  return { ...valueProjection(projection, settings, overrides), ...("data" in model && model.name !== undefined && { name: model.name }), base: projection.base, projection };
}

/** Values a projection already made, so a drag of the WACC or terminal growth doesn't project again. */
export function valueProjection(projection: Projection, settings: EntrypadSettings = defaultSettings(), overrides: DcfOverrides = {}): DcfValuation {
  const inputs = projection.inputs;
  const s = dcfSettings(settings);
  const wacc = overrides.wacc ?? inputs.wacc;
  const method = methodOf(inputs, settings, overrides.method);
  const growth = overrides.terminalGrowth ?? inputs.terminalGrowth;
  const multiple = overrides.multiple ?? inputs.multiple;
  return settledAtRoot(
    wacc,
    overrides.midYear ?? s.midYear,
    (root) => shown(projection, valueExactly(projection, wacc, method, growth, multiple, root), inputs.netDebt, inputs.shares),
    (a, b) => JSON.stringify(a, withoutFactors) === JSON.stringify(b, withoutFactors),
  );
}

/** Leaves out the exact discount factors, which differ with the root while the figures shown may not. */
const withoutFactors = (key: string, value: unknown) => (key === "factor" ? undefined : value);

/**
 * Works out figures with the mid-year square root, proving them exact. The
 * root (1 + WACC)^0.5 has no exact decimal, so the figures are worked out
 * from its lower and upper bounds to 30 places, which bracket it. Every
 * figure shown rises or falls steadily as the root does (each is rounded from
 * a sum of the root times exact fractions, or a ratio of two such sums), and
 * the footing's choice of which line takes a cent compares such sums too; so
 * when both bounds give the same figures, the true root, which lies between
 * them, gives those figures as well. If they differ, the root is carried to
 * twice as many places and the figures worked out again. Without mid-year
 * discounting (no root) or at a rate whose root is exact, one valuation is
 * enough.
 */
export function settledAtRoot<T>(wacc: Rate, midYear: boolean, value: (root: Fraction | undefined) => T, same: (a: T, b: T) => boolean): T {
  if (!midYear) return value(undefined);
  let result = value(halfGrowthBounds(wacc).low);
  // The root is irrational, so the bounds always agree in the end; the limit
  // only guards against a mistake turning this into an endless loop.
  for (let places = ROOT_PLACES; places <= ROOT_PLACES * 64; places *= 2) {
    const { low, high } = halfGrowthBounds(wacc, places);
    if (places > ROOT_PLACES) result = value(low);
    if (high === low || same(result, value(high))) return result;
  }
  return result;
}

export interface DcfGrid {
  /** The WACC of each row. */
  waccs: Rate[];
  /** What the columns vary: terminal growth (a `Rate`) or the exit multiple (hundredths of a times). */
  axis: "growth" | "multiple";
  columns: number[];
  /** Value per share when the model gives shares, otherwise equity value, in cents; undefined where no value exists or it is too large to show. */
  cells: (number | undefined)[][];
  measure: "per-share" | "equity";
  /** The row and column of the model's own assumptions. */
  current: { row: number; column: number };
}

/**
 * The sensitivity grid: WACC down the side, terminal growth (or the exit
 * multiple) across, centred on the model's assumptions, with the size and
 * steps from the `dcf.*` settings.
 */
export function dcfGrid(projection: Projection, settings: EntrypadSettings = defaultSettings(), overrides: DcfOverrides = {}): DcfGrid {
  const inputs = projection.inputs;
  const s = dcfSettings(settings);
  const method = methodOf(inputs, settings, overrides.method);
  const midYear = overrides.midYear ?? s.midYear;
  const wacc = overrides.wacc ?? inputs.wacc;
  const centre = Math.floor(s.gridSize / 2);
  const axis = method === "perpetuity" ? "growth" : "multiple";
  const middle = axis === "growth" ? (overrides.terminalGrowth ?? inputs.terminalGrowth ?? 0) : (overrides.multiple ?? inputs.multiple ?? 0);
  const step = axis === "growth" ? s.growthStep : s.multipleStep;
  const waccs = Array.from({ length: s.gridSize }, (_, k) => toRate(wacc + (k - centre) * s.waccStep));
  const columns = Array.from({ length: s.gridSize }, (_, k) => middle + (k - centre) * step);
  const measure = inputs.shares ? "per-share" : "equity";
  const cells = waccs.map((w) =>
    columns.map((c) => {
      // No value at a rate of -100% or below, and none for a multiple of zero or less: the cell stays empty.
      if (w <= -RATE_SCALE || (axis === "multiple" && c <= 0)) return undefined;
      const cell = (root: Fraction | undefined) => {
        const v = valueExactly(projection, w, method, axis === "growth" ? toRate(c) : undefined, axis === "multiple" ? c : undefined, root);
        if (!v.ev) return undefined;
        // As the value bridge works it out: enterprise value rounded once,
        // less net debt, then per share from that. A value too large to show
        // leaves the cell empty.
        const ev = roundIfSafe(v.ev);
        const equity = ev === undefined ? undefined : ev - inputs.netDebt;
        if (equity === undefined || !Number.isSafeInteger(equity)) return undefined;
        return inputs.shares ? roundIfSafe(fraction(equity, inputs.shares)) : equity;
      };
      return settledAtRoot(w, midYear, cell, (a, b) => a === b);
    }),
  );
  return { waccs, axis, columns, cells, measure, current: { row: centre, column: centre } };
}
