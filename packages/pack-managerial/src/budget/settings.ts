import { getSetting, parseAmount } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import type { Unit } from "../footing.js";

const GROUP = "Budgets";

/** Steps the minimum cash handle can move by, written as a set line spells them. */
const CASH_STEPS = ["100", "500", "1,000", "5,000"] as const;

export const budgetSettingSpecs: readonly PackSetting[] = [
  {
    key: "budget.decimals",
    group: GROUP,
    label: "Budget decimal places",
    description: "Whether money in a master or flexible budget is rounded to whole dollars or shown to the cent. Amounts per unit are always shown to the cent.",
    scope: "file",
    type: "choice",
    choices: [
      { value: 0, label: "Whole dollars" },
      { value: 2, label: "Cents" },
    ],
    default: 0,
  },
  {
    key: "budget.costing",
    group: GROUP,
    label: "Budgeted income statement costing",
    description:
      "Absorption costing applies manufacturing overhead to units at a predetermined rate and shows a gross margin. Variable costing keeps only variable manufacturing costs in inventory, expenses fixed overhead, and shows a contribution margin.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "absorption", label: "Absorption costing" },
      { value: "variable", label: "Variable costing" },
    ],
    default: "absorption",
  },
  {
    key: "budget.interest",
    group: GROUP,
    label: "Line of credit interest",
    description:
      "Each period: interest is paid every period on the balance outstanding during it. With repayment: simple interest on each repayment, from the start of the period it was borrowed to the end of the period it is repaid, paid with it, and interest still owed is accrued at year end.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "each-period", label: "Paid each period" },
      { value: "with-repayment", label: "Paid with each repayment" },
    ],
    default: "each-period",
  },
  {
    key: "budget.wholeUnits",
    group: GROUP,
    label: "Whole units of finished goods",
    description: "Round ending finished goods targets up to a whole unit. Material quantities and labor hours are always kept exact.",
    scope: "file",
    type: "boolean",
    default: true,
  },
  {
    key: "budget.repayInMultiples",
    group: GROUP,
    label: "Repay in multiples",
    description: "Repay the line of credit in multiples of the borrow line's multiple, as it is drawn. Off: repay any amount the cash above the minimum allows. The whole balance can always be repaid.",
    scope: "file",
    type: "boolean",
    default: true,
  },
  {
    key: "budget.unitStep",
    group: GROUP,
    label: "Sales and activity handle step",
    description: "How many units a period's sales bar or a flexible budget's actual activity moves for each arrow key press.",
    scope: "file",
    type: "choice",
    choices: [1, 10, 50, 100].map((v) => ({ value: v, label: String(v) })),
    default: 10,
  },
  {
    key: "budget.cashStep",
    group: GROUP,
    label: "Minimum cash handle step",
    description: "How far the minimum cash line moves for each arrow key press, in dollars.",
    scope: "file",
    type: "choice",
    choices: CASH_STEPS.map((v) => ({ value: v, label: v })),
    default: "1,000",
  },
];

export const budgetChecks: readonly PackCheck[] = [
  { code: "budget-collections-total", severity: "warning", label: "A budget's collection rates don't add up to 100%" },
  { code: "budget-payments-total", severity: "warning", label: "A budget's purchases-paid rates don't add up to 100%" },
  { code: "budget-negative-production", severity: "warning", label: "A budget's production or material purchases come out negative" },
  { code: "budget-below-minimum", severity: "warning", label: "A budget's cash ends a period below its minimum, with no line of credit" },
  { code: "budget-loan-outstanding", severity: "hint", label: "A budget's line of credit isn't repaid by year end" },
  { code: "budget-too-large", severity: "error", label: "A budget's figures are too large to show" },
];

export interface BudgetSettings {
  decimals: 0 | 2;
  /** What money is rounded to: the dollar (0 decimals) or the cent. */
  unit: Unit;
  costing: "absorption" | "variable";
  interest: "each-period" | "with-repayment";
  wholeUnits: boolean;
  repayInMultiples: boolean;
  /** Units per arrow key press on a sales bar or the actual activity marker. */
  unitStep: number;
  /** Integer cents per arrow key press on the minimum cash line. */
  cashStep: number;
}

/** The budget settings, ready to use. */
export function budgetSettings(settings: EntrypadSettings): BudgetSettings {
  const get = (key: string) => getSetting(settings, key);
  const decimals = get("budget.decimals") === 2 ? 2 : 0;
  const step = parseAmount(String(get("budget.cashStep") ?? "1,000"), settings);
  const unitStep = Number(get("budget.unitStep") ?? 10);
  return {
    decimals,
    unit: decimals === 2 ? "cent" : "dollar",
    costing: get("budget.costing") === "variable" ? "variable" : "absorption",
    interest: get("budget.interest") === "with-repayment" ? "with-repayment" : "each-period",
    wholeUnits: get("budget.wholeUnits") !== false,
    repayInMultiples: get("budget.repayInMultiples") !== false,
    unitStep: Number.isSafeInteger(unitStep) && unitStep > 0 ? unitStep : 10,
    cashStep: step.ok && step.cents > 0 ? step.cents : 100_000,
  };
}
