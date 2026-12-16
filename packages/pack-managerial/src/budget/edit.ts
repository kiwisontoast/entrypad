import { formatAmount } from "@entrypad/core";
import type { Model, TextChange } from "@entrypad/core";
import type { FlexibleInputs } from "./flexible-read.js";
import { expand, periodCount } from "./read.js";
import type { BudgetInputs } from "./read.js";

/** Whole units as written: 1,000. */
const units = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * A copy of a budget's inputs with one period's sales changed. The written
 * list grows only as far as it must for every other period to keep its
 * figure: a short list repeats its last value, so changing the last listed
 * period writes out the period after it too.
 */
export function withPeriodSales(inputs: BudgetInputs, period: number, value: number): BudgetInputs {
  const m = periodCount(inputs.grain);
  const written = inputs.sales;
  const all = expand(written, m, 0);
  all[period] = value;
  const length = period < written.length - 1 ? written.length : Math.min(m, Math.max(written.length, period + 2));
  return { ...inputs, sales: all.slice(0, length) };
}

/** A copy of a budget's inputs with a new minimum cash balance, integer cents. */
export const withMinimumCash = (inputs: BudgetInputs, cents: number): BudgetInputs => ({ ...inputs, minimumCash: cents });

/**
 * The changes that bring a `budget` block's text in line with new inputs,
 * as a drag or key press reports them: the sales figures and the minimum
 * cash balance, each rewriting only the value that changed. A sales list
 * that has to grow is written out afresh from its first figure to its last.
 */
export function budgetChanges(_text: string, model: Model<BudgetInputs>, next: BudgetInputs): TextChange[] {
  const was = model.data;
  const changes: TextChange[] = [];
  const sources = was.sources;
  if (was.sales.length === next.sales.length) {
    was.sales.forEach((n, i) => {
      if (n !== next.sales[i]) changes.push({ ...sources[`sales.${i}`]!, insert: units(next.sales[i]!) });
    });
  } else {
    const first = sources["sales.0"]!;
    const last = sources[`sales.${was.sales.length - 1}`]!;
    changes.push({ from: first.from, to: last.to, insert: next.sales.map(units).join(" ") });
  }
  if (next.minimumCash !== was.minimumCash && next.minimumCash !== undefined && sources["minimum-cash"]) {
    changes.push({ ...sources["minimum-cash"], insert: formatAmount(next.minimumCash) });
  }
  return changes;
}

/** A copy of a flexible budget's inputs with new actual activity. */
export function withActualUnits(inputs: FlexibleInputs, value: number): FlexibleInputs {
  return inputs.actual ? { ...inputs, actual: { ...inputs.actual, units: value } } : inputs;
}

/** The changes that bring a `flexible-budget` block's text in line with new inputs: the actual activity, as its marker is dragged. */
export function flexibleBudgetChanges(_text: string, model: Model<FlexibleInputs>, next: FlexibleInputs): TextChange[] {
  const was = model.data;
  const at = was.sources["actual.units"];
  if (!at || !next.actual || next.actual.units === was.actual?.units) return [];
  return [{ ...at, insert: units(next.actual.units) }];
}
