import { getSetting } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import { parsePercent } from "../rates.js";

const GROUP = "Deferred tax";

/** Steps the rate handles can move by, written as a set line spells them. */
export const TAX_RATE_STEPS = ["0.25%", "0.5%", "1%", "2%"] as const;

export const taxSettingSpecs: readonly PackSetting[] = [
  {
    key: "deferredTax.rateStep",
    group: GROUP,
    label: "Tax rate handle step",
    description: "How far a tax rate moves for each arrow key press, and the steps a drag of a rate handle snaps to.",
    scope: "file",
    type: "choice",
    choices: TAX_RATE_STEPS.map((v) => ({ value: v, label: v })),
    default: "1%",
  },
];

export const taxChecks: readonly PackCheck[] = [
  {
    code: "deferred-tax-mismatch",
    severity: "hint",
    label: "The book's deferred tax balances or income tax expense at its year end differ from its deferred-tax block",
  },
  { code: "deferred-tax-allowance", severity: "warning", label: "A valuation allowance is larger than the gross deferred tax asset" },
  { code: "deferred-tax-loss", severity: "warning", label: "Taxable income is negative, and loss carryforwards aren't modeled" },
];

/** The deferred tax settings as numbers: the rate step in basis points. */
export function taxSettings(settings: EntrypadSettings): { rateStep: number } {
  const step = parsePercent(String(getSetting(settings, "deferredTax.rateStep") ?? "1%"));
  return { rateStep: step.ok && step.bp > 0 ? step.bp : 100 };
}
