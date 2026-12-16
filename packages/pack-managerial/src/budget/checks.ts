import type { Model, ModelSubject, Rule, RuleFinding } from "@entrypad/core";
import { formatPercent } from "../exact.js";
import { formatMoney, formatQuantity } from "../quantity.js";
import { masterBudget } from "./master.js";
import type { MasterBudget } from "./master.js";
import type { BudgetInputs } from "./read.js";
import { budgetSettings } from "./settings.js";

const isBudget = (m: Model): m is Model<BudgetInputs> => m.kind === "budget";

/** The listed items joined as a sentence: "Q1", "Q1 and Q2", "Q1, Q2 and Q3". */
const joined = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** Works the budget out once per model per settings, since every rule needs it. */
const cache = new WeakMap<Model, { key: unknown; budget: MasterBudget }>();
function budgetOf(model: Model<BudgetInputs>, settings: Parameters<typeof budgetSettings>[0]): MasterBudget {
  const hit = cache.get(model);
  if (hit && hit.key === settings) return hit.budget;
  const budget = masterBudget(model.data, budgetSettings(settings), model.name);
  cache.set(model, { key: settings, budget });
  return budget;
}

/** A rule on budget models only. */
function budgetRule(code: string, severity: Rule<ModelSubject>["severity"], check: (model: Model<BudgetInputs>, budget: () => MasterBudget) => RuleFinding[]): Rule<ModelSubject> {
  return {
    code,
    severity,
    check: ({ model }, { settings }) => (isBudget(model) ? check(model, () => budgetOf(model, settings)) : []),
  };
}

export const budgetRules: readonly Rule<ModelSubject>[] = [
  budgetRule("budget-collections-total", "warning", (model) => {
    const rates = model.data.collections;
    const source = model.data.sources["line:collections"];
    const total = rates?.reduce((a, b) => a + b, 0);
    if (total === undefined || total === 10_000 || !source) return [];
    const rest = total < 10_000 ? `, so ${formatPercent(10_000 - total)} of each ${model.data.grain}'s sales is never collected and stays in receivables` : "";
    return [{ message: `Collections add up to ${formatPercent(total)}, not 100%${rest}`, target: { source } }];
  }),
  budgetRule("budget-payments-total", "warning", (model) => {
    const rates = model.data.purchasesPaid;
    const source = model.data.sources["line:purchases-paid"];
    const total = rates?.reduce((a, b) => a + b, 0);
    if (total === undefined || total === 10_000 || !source) return [];
    const rest = total < 10_000 ? `, so ${formatPercent(10_000 - total)} of each ${model.data.grain}'s purchases is never paid and stays in payables` : "";
    return [{ message: `Purchases paid add up to ${formatPercent(total)}, not 100%${rest}`, target: { source } }];
  }),
  budgetRule("budget-negative-production", "warning", (model, budget) => {
    const b = budget();
    const out: RuleFinding[] = [];
    const lines = new Map(b.schedules.flatMap((s) => s.lines.map((l) => [l.id, l] as const)));
    const quantities = (id: string, periods: number[]) => {
      const line = lines.get(id);
      return line?.kind === "quantity" ? joined(periods.map((k) => `${b.periods[k]} (${formatQuantity(line.values[k]!)})`)) : "";
    };
    if (b.negative.production.length) {
      const source = model.data.sources["line:finished-goods"] ?? model.data.sources["line:sales"]!;
      out.push({
        message: `Production comes out negative in ${quantities("production.units", b.negative.production)}, since opening finished goods exceed what sales and the ending target need`,
        target: { source },
      });
    }
    for (const { material, periods } of b.negative.purchases) {
      const source = model.data.sources[`line:material.${material}`];
      if (!source) continue;
      out.push({
        message: `Purchases of ${model.data.materials[material]!.name} come out negative in ${quantities(`material.${material}.purchases`, periods)}, since opening inventory exceeds what production and the ending target need`,
        target: { source },
      });
    }
    return out;
  }),
  budgetRule("budget-below-minimum", "warning", (model, budget) => {
    // A line of credit keeps cash at the minimum only when there is a minimum to keep.
    if (model.data.borrow && model.data.minimumCash !== undefined) return [];
    const b = budget();
    const minimum = b.minimumCash ?? 0;
    const short = b.endingCash.map((c, k) => [c, k] as const).filter(([c]) => c < minimum);
    if (!short.length) return [];
    const where = joined(short.map(([c, k]) => `${b.periods[k]} at ${formatMoney(c, b.decimals)}`));
    if (b.minimumCash === undefined) {
      const advice = model.data.borrow
        ? "Add a minimum-cash line, such as minimum-cash 15,000, so the line of credit is drawn to keep it."
        : "Add minimum-cash and borrow lines to plan a line of credit.";
      return [{ message: `Cash ends ${where}, below zero. ${advice}`, target: { source: model.data.sources.header! } }];
    }
    return [
      {
        message: `Cash ends ${where}, below the minimum of ${formatMoney(minimum, b.decimals)}. Add a borrow line, such as borrow 12% multiple 1,000, to plan a line of credit.`,
        target: { source: model.data.sources["line:minimum-cash"]! },
      },
    ];
  }),
  budgetRule("budget-loan-outstanding", "hint", (model, budget) => {
    if (!model.data.borrow) return [];
    const b = budget();
    if (!b.loanOutstanding) return [];
    return [
      {
        message: `The line of credit still has ${formatMoney(b.loanOutstanding, b.decimals)} outstanding at the end of ${model.data.year}`,
        target: { source: model.data.sources["line:borrow"]! },
      },
    ];
  }),
];

export { isBudget };
