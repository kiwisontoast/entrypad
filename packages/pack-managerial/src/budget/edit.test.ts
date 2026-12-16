import { applyChanges, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { managerialPack } from "../index.js";
import { budgetChanges, flexibleBudgetChanges, withActualUnits, withMinimumCash, withPeriodSales } from "./edit.js";
import type { FlexibleInputs } from "./flexible-read.js";
import type { BudgetInputs } from "./read.js";

beforeAll(() => registerPack(managerialPack));
afterAll(() => unregisterPack(managerialPack.id));

const BUDGET = 'budget "Shop" 2027 by quarter\n  sales 1,000 1,200 next 900\n  price 80\n  minimum-cash 15,000\nshow budget\n';
const model = (text: string) => parse(text).models[0] as Model<BudgetInputs>;

describe("writing a budget's changes back", () => {
  it("rewrites only the sales figure that changed", () => {
    const m = model(BUDGET);
    const next = withPeriodSales(m.data, 0, 1_050);
    expect(next.sales).toEqual([1_050, 1_200]);
    expect(applyChanges(BUDGET, budgetChanges(BUDGET, m, next))).toBe(BUDGET.replace("sales 1,000 1,200", "sales 1,050 1,200"));
  });

  it("writes out the next period when the last listed one changes, so the periods after it keep their figure", () => {
    const m = model(BUDGET);
    const next = withPeriodSales(m.data, 1, 1_300);
    expect(next.sales).toEqual([1_000, 1_300, 1_200]);
    expect(applyChanges(BUDGET, budgetChanges(BUDGET, m, next))).toBe(BUDGET.replace("sales 1,000 1,200", "sales 1,000 1,300 1,200"));
    expect(withPeriodSales(m.data, 3, 800).sales).toEqual([1_000, 1_200, 1_200, 800]);
  });

  it("rewrites the minimum cash balance", () => {
    const m = model(BUDGET);
    expect(applyChanges(BUDGET, budgetChanges(BUDGET, m, withMinimumCash(m.data, 1_600_000)))).toBe(BUDGET.replace("15,000", "16,000"));
  });

  it("leaves the text alone when nothing changed", () => {
    const m = model(BUDGET);
    expect(budgetChanges(BUDGET, m, m.data)).toEqual([]);
  });
});

describe("writing a flexible budget's changes back", () => {
  const TEXT = 'flexible-budget "Line"\n  revenue 70 per unit\n  cost "Materials" 18 per unit\n  planned 10,000\n  actual 10,400 revenue 724,880\n';
  it("rewrites the actual activity", () => {
    const m = parse(TEXT).models[0] as Model<FlexibleInputs>;
    expect(applyChanges(TEXT, flexibleBudgetChanges(TEXT, m, withActualUnits(m.data, 10_600)))).toBe(TEXT.replace("actual 10,400", "actual 10,600"));
    expect(flexibleBudgetChanges(TEXT, m, m.data)).toEqual([]);
  });
});
