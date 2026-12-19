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
  {
    key: "deferredTax.lossLimit",
    group: GROUP,
    label: "Share of taxable income a loss carryforward can offset",
    description:
      "A net operating loss is carried forward and used against later taxable income, up to this share of it in tax years from 2021 on, as IRC section 172(a) allows for losses arising after 2017. 100% removes the limit.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "80%", label: "80%, the federal limit" },
      { value: "100%", label: "100%, no limit" },
    ],
    default: "80%",
  },
];

export const taxChecks: readonly PackCheck[] = [
  {
    code: "deferred-tax-mismatch",
    severity: "hint",
    label: "The book's deferred tax balances or income tax expense at its year end differ from its deferred-tax block",
  },
  { code: "deferred-tax-allowance", severity: "warning", label: "A valuation allowance is larger than the gross deferred tax asset" },
  { code: "deferred-tax-too-large", severity: "error", label: "A deferred tax block's figures are too large to show" },
];

/** The deferred tax settings as numbers: the rate step and the loss limit in basis points. */
export function taxSettings(settings: EntrypadSettings): { rateStep: number; lossLimit: number } {
  const step = parsePercent(String(getSetting(settings, "deferredTax.rateStep") ?? "1%"));
  const limit = parsePercent(String(getSetting(settings, "deferredTax.lossLimit") ?? "80%"));
  return { rateStep: step.ok && step.bp > 0 ? step.bp : 100, lossLimit: limit.ok && limit.bp > 0 && limit.bp <= 10_000 ? limit.bp : 8_000 };
}
