/**
 * Flexible budgets (decision 135): revenue and costs at any level of
 * activity, in contribution format, and the performance report that sets
 * the planning budget, the flexible budget at the actual activity and the
 * actual results side by side, with activity variances (flexible less
 * planning) and revenue and spending variances (actual less flexible).
 *
 * Each column is worked out exactly and foots as rule 3 of the plan says:
 * contribution margin and operating income are each rounded once, and the
 * lines are footed to them by largest remainder. Variances are the
 * differences of the figures as shown, so the report adds across too.
 */
import { cents, fraction, mul, neg, sum } from "../exact.js";
import type { Fraction } from "../exact.js";
import { favorability, footTo, roundTo } from "../footing.js";
import type { Favorability, Unit } from "../footing.js";
import type { FlexibleInputs } from "./flexible-read.js";
import type { BudgetSettings } from "./settings.js";

/** A line of a flexible budget, in contribution format. */
export interface FlexibleRow {
  /** In the levels: `revenue`, `variable.<i>`, `variableTotal`, `contributionMargin`, `fixed.<i>`, `fixedTotal` or `operatingIncome`, where i is the cost's place in the block. In the report, see `report.rows`. */
  id: string;
  label: string;
  /** Revenue and the income lines rise with income; costs lower it. */
  kind: "revenue" | "cost" | "income";
  total?: boolean;
}

/** One column: the figures at one level of activity, integer cents by row id; absent where there is no figure. */
export interface FlexibleColumn {
  units: number;
  figures: Record<string, number | undefined>;
}

/** A variance as shown: its size, and F, U or nothing. */
export interface ShownVariance {
  amount: number;
  label: Favorability;
}

export interface FlexibleBudget {
  name?: string;
  decimals: 0 | 2;
  unit: Unit;
  rows: FlexibleRow[];
  /** One column per activity level in the `levels` line. */
  levels: FlexibleColumn[];
  /** With planned and actual lines. */
  report?: {
    /** `revenue`, `cost.<i>` for each cost as written (a mixed cost whole), `totalCosts` and `operatingIncome`. */
    rows: FlexibleRow[];
    planning: FlexibleColumn;
    flexible: FlexibleColumn;
    actual: FlexibleColumn;
    /** Flexible budget less planning budget, by row id. */
    activity: Record<string, ShownVariance>;
    /** Actual results less flexible budget, by row id; absent for a row with no actual figure. */
    spending: Record<string, ShownVariance | undefined>;
  };
  /** Revenue, variable cost and contribution margin per unit, exact cents; fixed costs, integer cents. */
  perUnit: { price: Fraction; variable: Fraction; contribution: Fraction };
  fixed: number;
}

/** Operating income at any activity, exact cents: for the chart, never for a shown figure. */
export function operatingIncomeAt(budget: FlexibleBudget, units: number): Fraction {
  return sum([mul(fraction(units), budget.perUnit.contribution), neg(cents(budget.fixed))]);
}

export function flexibleBudget(inputs: FlexibleInputs, settings: BudgetSettings, name?: string): FlexibleBudget {
  const unit = settings.unit;
  const money = (c: number) => roundTo(cents(c), unit);
  const variable = inputs.costs.map((c, i) => ({ i, c })).filter(({ c }) => c.perUnit);
  const fixed = inputs.costs.map((c, i) => ({ i, c })).filter(({ c }) => c.fixed !== undefined);
  const rows: FlexibleRow[] = [
    { id: "revenue", label: "Revenue", kind: "revenue" },
    ...variable.map(({ i, c }): FlexibleRow => ({ id: `variable.${i}`, label: c.name, kind: "cost" })),
    { id: "variableTotal", label: "Total variable costs", kind: "cost", total: true },
    { id: "contributionMargin", label: "Contribution margin", kind: "income", total: true },
    ...fixed.map(({ i, c }): FlexibleRow => ({ id: `fixed.${i}`, label: c.name, kind: "cost" })),
    { id: "fixedTotal", label: "Total fixed costs", kind: "cost", total: true },
    { id: "operatingIncome", label: "Operating income", kind: "income", total: true },
  ];
  const fixedAmounts = fixed.map(({ c }) => money(c.fixed!));
  const fixedTotal = fixedAmounts.reduce((a, b) => a + b, 0);

  /** The budget at one level of activity, footed. */
  const at = (units: number): FlexibleColumn => {
    const n = fraction(units);
    const revenue = mul(n, inputs.price);
    const costs = variable.map(({ c }) => mul(n, c.perUnit!));
    // As the cost-volume-profit statement does: operating income is rounded once, and since fixed costs are
    // shown as written, the contribution margin is income plus fixed costs. Revenue and the variable costs are
    // footed to that margin, so a fixed cost never moves to make a column add up.
    const income = sum([revenue, ...costs.map(neg), neg(cents(fixedTotal))]);
    const oi = roundTo(income, unit);
    const cm = oi + fixedTotal;
    const top = footTo([revenue, ...costs.map(neg)], unit, cm);
    const figures: Record<string, number> = { revenue: top.parts[0]!, contributionMargin: cm, operatingIncome: oi };
    variable.forEach(({ i }, k) => (figures[`variable.${i}`] = -top.parts[k + 1]! || 0));
    fixed.forEach(({ i }, k) => (figures[`fixed.${i}`] = fixedAmounts[k]!));
    figures.variableTotal = variable.reduce((a, { i }) => a + figures[`variable.${i}`]!, 0);
    figures.fixedTotal = fixed.reduce((a, { i }) => a + figures[`fixed.${i}`]!, 0);
    return { units, figures };
  };

  let report: FlexibleBudget["report"];
  if (inputs.planned !== undefined && inputs.actual) {
    // The report lists each cost on one row, as written, with its whole formula: a cost with a per-unit and
    // a fixed part has one actual amount, so it can only be compared whole. Its figures are the footed
    // column's, its variable part plus its fixed part, so the report adds up as the levels do.
    const reportRows: FlexibleRow[] = [
      { id: "revenue", label: "Revenue", kind: "revenue" },
      ...inputs.costs.map((c, i): FlexibleRow => ({ id: `cost.${i}`, label: c.name, kind: "cost" })),
      { id: "totalCosts", label: "Total costs", kind: "cost", total: true },
      { id: "operatingIncome", label: "Operating income", kind: "income", total: true },
    ];
    const whole = (column: FlexibleColumn): FlexibleColumn => {
      const f = column.figures;
      const figures: Record<string, number> = { revenue: f.revenue!, operatingIncome: f.operatingIncome! };
      inputs.costs.forEach((_, i) => (figures[`cost.${i}`] = (f[`variable.${i}`] ?? 0) + (f[`fixed.${i}`] ?? 0)));
      figures.totalCosts = inputs.costs.reduce((a, _, i) => a + figures[`cost.${i}`]!, 0);
      return { units: column.units, figures };
    };
    const planning = whole(at(inputs.planned));
    const flexible = whole(at(inputs.actual.units));
    const figures: Record<string, number | undefined> = {};
    figures.revenue = inputs.actual.revenue !== undefined ? money(inputs.actual.revenue) : undefined;
    inputs.costs.forEach((c, i) => (figures[`cost.${i}`] = c.actual !== undefined ? money(c.actual) : undefined));
    const ids = inputs.costs.map((_, i) => `cost.${i}`);
    figures.totalCosts = ids.every((id) => figures[id] !== undefined) ? ids.reduce((a, id) => a + figures[id]!, 0) : undefined;
    figures.operatingIncome = figures.revenue !== undefined && figures.totalCosts !== undefined ? figures.revenue - figures.totalCosts : undefined;
    const actual: FlexibleColumn = { units: inputs.actual.units, figures };
    /** A variance from `from` to `to` on a row, labelled by its effect on operating income. */
    const variance = (row: FlexibleRow, from: number, to: number): ShownVariance => {
      const effect = row.kind === "cost" ? from - to : to - from;
      return { amount: Math.abs(to - from), label: favorability(effect) };
    };
    const activity: Record<string, ShownVariance> = {};
    const spending: Record<string, ShownVariance | undefined> = {};
    for (const row of reportRows) {
      activity[row.id] = variance(row, planning.figures[row.id]!, flexible.figures[row.id]!);
      const a = actual.figures[row.id];
      spending[row.id] = a === undefined ? undefined : variance(row, flexible.figures[row.id]!, a);
    }
    report = { rows: reportRows, planning, flexible, actual, activity, spending };
  }

  const variablePerUnit = sum(variable.map(({ c }) => c.perUnit!));
  return {
    ...(name !== undefined && { name }),
    decimals: settings.decimals,
    unit,
    rows,
    levels: inputs.levels.map(at),
    ...(report && { report }),
    perUnit: { price: inputs.price, variable: variablePerUnit, contribution: sum([inputs.price, neg(variablePerUnit)]) },
    fixed: fixedTotal,
  };
}
