/**
 * The discounted cash flow model: projections, free cash flow, discounting,
 * the terminal value, the value bridge and the sensitivity grid.
 *
 *     FCF_t = EBIT_t x (1 - tax) + D&A_t - CapEx_t - change in NWC_t
 *     TV    = FCF_n x (1 + g) / (WACC - g),  or  multiple x EBITDA_n
 *     EV    = sum of FCF_t / (1 + WACC)^t  +  TV / (1 + WACC)^n
 *
 * Every figure is an exact fraction until it is shown; each shown figure is
 * rounded to the cent once, half up, and the free cash flow build-up and the
 * value bridge foot: their lines add up to the totals shown. Mid-year
 * discounting uses the square root of each growth factor, carried to 30
 * places, and applies to a perpetuity terminal value as well.
 */
import { cashFlow, defaultSettings, effectiveGroup, incomeStatement, ledger } from "@entrypad/core";
import type { Book, EntrypadSettings, Model } from "@entrypad/core";
import {
  add,
  cents,
  discountFactor,
  div,
  footCents,
  fraction,
  growthFactor,
  midYearDiscountFactor,
  mul,
  rate,
  roundHalfUp,
  sign,
  sub,
  sum,
} from "../rates.js";
import type { Fraction } from "../rates.js";
import { yearValue } from "./read.js";
import type { DcfInputs } from "./read.js";
import { dcfSettings } from "./settings.js";

export type TerminalMethod = "perpetuity" | "multiple";

/** Changes to try without touching the text: a drag in progress, a grid cell, the method switch. */
export interface DcfOverrides {
  wacc?: number;
  terminalGrowth?: number;
  multiple?: number;
  method?: TerminalMethod;
  midYear?: boolean;
}

/** One projected year, exactly. */
export interface ExactYear {
  year: number;
  growth: number;
  margin: number;
  revenue: Fraction;
  ebit: Fraction;
  da: Fraction;
  capex: Fraction;
  nwc: Fraction;
  deltaNwc: Fraction;
  nopat: Fraction;
  fcf: Fraction;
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
}

/** One year as shown, in cents. The build-up (NOPAT + D&A - capex - change in NWC) foots to `fcf`. */
export interface DcfYear {
  year: number;
  /** Basis points. */
  growth: number;
  margin: number;
  revenue: number;
  ebit: number;
  ebitda: number;
  tax: number;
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
  /** Basis points, for the perpetuity method. */
  growth?: number;
  /** Hundredths of a times, for the exit multiple method. */
  multiple?: number;
  /** The perpetuity's first cash flow, FCF_n x (1 + g). */
  nextFcf?: number;
  /** The final year's EBITDA, for the exit multiple method. */
  ebitda?: number;
  /** Undefined when terminal growth is at or above the WACC. */
  value?: number;
  factor: Fraction;
  pv?: number;
}

export interface DcfValuation {
  wacc: number;
  midYear: boolean;
  years: DcfYear[];
  terminal: DcfTerminal;
  /** The value bridge, in cents. Absent when the terminal value is. */
  pvCashFlows: number;
  enterpriseValue?: number;
  netDebt: number;
  equityValue?: number;
  perShare?: number;
  /** The present value of the terminal value as a share of enterprise value, in basis points. */
  terminalShare?: number;
}

export interface DcfResult extends DcfValuation {
  name?: string;
  base: DcfBase;
  projection: Projection;
}

const ONE_LESS = (bp: number) => rate(10_000 - bp);

/** The base year from the book's statements (decisions 2, 6 and 14). */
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
  return {
    year,
    revenue: cents(is.revenue.total),
    nwc: cents(nwc),
    book: {
      name: book.name ?? "",
      ...(book.period && { period: book.period }),
      revenue: is.revenue.total,
      operatingIncome: is.operatingIncome,
      da: total(op.adjustments),
      capex: -cf.investing.total,
      nwc,
      deltaNwc: -(total(op.currentAssets) + total(op.currentLiabilities)),
    },
  };
}

/** Projects every year's free cash flow, exactly. Needs the book when the model links to it. */
export function project(inputs: DcfInputs, book?: Book, settings: EntrypadSettings = defaultSettings()): Projection {
  const baseYear = inputs.firstYear - 1;
  let base: DcfBase;
  if (inputs.baseYearBook !== undefined && book) base = bookBase(book, baseYear, settings);
  else {
    const revenue = cents(inputs.revenue ?? 0);
    base = { year: baseYear, revenue, nwc: mul(revenue, rate(inputs.workingCapital)) };
  }
  const years: ExactYear[] = [];
  let revenue = base.revenue;
  let nwcBefore = base.nwc;
  for (let i = 0; i <= inputs.lastYear - inputs.firstYear; i++) {
    const growth = yearValue(inputs.growth, i);
    const margin = yearValue(inputs.margin, i);
    revenue = mul(revenue, growthFactor(growth, 1));
    const ebit = mul(revenue, rate(margin));
    const da = mul(revenue, rate(inputs.da));
    const capex = mul(revenue, rate(inputs.capex));
    const nwc = mul(revenue, rate(inputs.workingCapital));
    const deltaNwc = sub(nwc, nwcBefore);
    const nopat = mul(ebit, ONE_LESS(inputs.tax));
    const fcf = sub(sub(add(nopat, da), capex), deltaNwc);
    years.push({ year: inputs.firstYear + i, growth, margin, revenue, ebit, da, capex, nwc, deltaNwc, nopat, fcf });
    nwcBefore = nwc;
  }
  return { inputs, base, years };
}

/** The exact valuation behind the figures. */
interface ExactValue {
  wacc: number;
  midYear: boolean;
  method: TerminalMethod;
  factors: Fraction[];
  pvs: Fraction[];
  terminal: { growth?: number; multiple?: number; nextFcf?: Fraction; ebitda?: Fraction; value?: Fraction; factor: Fraction; pv?: Fraction };
  ev?: Fraction;
}

function valueExactly(p: Projection, wacc: number, method: TerminalMethod, growth: number | undefined, multiple: number | undefined, midYear: boolean): ExactValue {
  const n = p.years.length;
  const factor = (t: number) => (midYear ? midYearDiscountFactor(wacc, t) : discountFactor(wacc, t));
  const factors = p.years.map((_, i) => factor(i + 1));
  const pvs = p.years.map((y, i) => mul(y.fcf, factors[i]!));
  const last = p.years[n - 1]!;
  const out: ExactValue = { wacc, midYear, method, factors, pvs, terminal: { factor: discountFactor(wacc, n) } };
  if (method === "perpetuity") {
    const g = growth ?? 0;
    // A perpetuity follows the cash flows it continues, so it is discounted mid-year too.
    out.terminal = { growth: g, factor: factor(n) };
    // The reader refuses growth of -100% or less, but a drag or a grid column can reach it: no value then.
    if (g > -10_000) {
      out.terminal.nextFcf = mul(last.fcf, growthFactor(g, 1));
      if (g < wacc) out.terminal.value = div(out.terminal.nextFcf, sub(rate(wacc), rate(g)));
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

/** Rounds an exact valuation for display, footing the build-up and the bridge. */
function shown(p: Projection, v: ExactValue, netDebt: number, shares: number | undefined): DcfValuation {
  const t = v.terminal;
  const terminal: DcfTerminal = {
    method: v.method,
    factor: t.factor,
    ...(t.growth !== undefined && { growth: t.growth }),
    ...(t.multiple !== undefined && { multiple: t.multiple }),
    ...(t.nextFcf && { nextFcf: roundHalfUp(t.nextFcf) }),
    ...(t.ebitda && { ebitda: roundHalfUp(t.ebitda) }),
    ...(t.value && { value: roundHalfUp(t.value) }),
  };
  let pvParts: number[];
  let pvCashFlows: number;
  const out: Partial<DcfValuation> = {};
  if (v.ev && t.pv) {
    // The bridge foots: PV of cash flows + PV of terminal value = enterprise value.
    const bridge = footCents([sum(v.pvs), t.pv]);
    pvCashFlows = bridge.parts[0]!;
    terminal.pv = bridge.parts[1]!;
    out.enterpriseValue = bridge.total;
    out.equityValue = bridge.total - netDebt;
    if (shares) out.perShare = roundHalfUp(div(sub(v.ev, cents(netDebt)), fraction(shares)));
    if (sign(v.ev) > 0) out.terminalShare = roundHalfUp(mul(div(t.pv, v.ev), fraction(10_000)));
    pvParts = footCents(v.pvs, pvCashFlows).parts;
  } else {
    const foot = footCents(v.pvs);
    pvParts = foot.parts;
    pvCashFlows = foot.total;
  }
  const years = p.years.map((y, i): DcfYear => {
    // The build-up foots: NOPAT + D&A - capex - change in NWC = FCF.
    const build = footCents([y.nopat, y.da, mul(y.capex, fraction(-1)), mul(y.deltaNwc, fraction(-1))]);
    const ebit = roundHalfUp(y.ebit);
    return {
      year: y.year,
      growth: y.growth,
      margin: y.margin,
      revenue: roundHalfUp(y.revenue),
      ebit,
      ebitda: roundHalfUp(add(y.ebit, y.da)),
      tax: ebit - build.parts[0]!,
      nopat: build.parts[0]!,
      da: build.parts[1]!,
      capex: -build.parts[2]!,
      nwc: roundHalfUp(y.nwc),
      deltaNwc: -build.parts[3]!,
      fcf: build.total,
      factor: v.factors[i]!,
      pv: pvParts[i]!,
    };
  });
  return { wacc: v.wacc, midYear: v.midYear, years, terminal, pvCashFlows, netDebt, ...out };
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
  const exact = valueExactly(
    projection,
    overrides.wacc ?? inputs.wacc,
    methodOf(inputs, settings, overrides.method),
    overrides.terminalGrowth ?? inputs.terminalGrowth,
    overrides.multiple ?? inputs.multiple,
    overrides.midYear ?? s.midYear,
  );
  return shown(projection, exact, inputs.netDebt, inputs.shares);
}

export interface DcfGrid {
  /** The WACC of each row, in basis points. */
  waccs: number[];
  /** What the columns vary: terminal growth (basis points) or the exit multiple (hundredths). */
  axis: "growth" | "multiple";
  columns: number[];
  /** Value per share when the model gives shares, otherwise equity value, in cents; undefined where no value exists. */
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
  const waccs = Array.from({ length: s.gridSize }, (_, k) => wacc + (k - centre) * s.waccStep);
  const columns = Array.from({ length: s.gridSize }, (_, k) => middle + (k - centre) * step);
  const measure = inputs.shares ? "per-share" : "equity";
  const cells = waccs.map((w) =>
    columns.map((c) => {
      if (w <= -10_000 || (axis === "multiple" && c <= 0)) return undefined;
      const v = valueExactly(projection, w, method, axis === "growth" ? c : undefined, axis === "multiple" ? c : undefined, midYear);
      if (!v.ev) return undefined;
      const equity = sub(v.ev, cents(inputs.netDebt));
      return roundHalfUp(inputs.shares ? div(equity, fraction(inputs.shares)) : equity);
    }),
  );
  return { waccs, axis, columns, cells, measure, current: { row: centre, column: centre } };
}
