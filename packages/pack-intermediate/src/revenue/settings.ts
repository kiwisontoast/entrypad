import { getSetting } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import type { VariableMethod } from "./read.js";

const GROUP = "Revenue from contracts";

/** The revenue settings. */
export const revenueSettingSpecs: readonly PackSetting[] = [
  {
    key: "revenue.variableMethod",
    group: GROUP,
    label: "Variable consideration estimate",
    description:
      "How a variable line is estimated when it doesn't name a method. Automatic uses the most likely amount for two outcomes (a single outcome and nothing counts as two) and the expected value for more.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "auto", label: "Automatic" },
      { value: "expected-value", label: "Expected value" },
      { value: "most-likely", label: "Most likely amount" },
    ],
    default: "auto",
  },
  {
    key: "revenue.overTimeBasis",
    group: GROUP,
    label: "Over time basis",
    description:
      "How an obligation satisfied over a range is recognized: evenly by days, or by months, where each month of the range (counted from its start date) gets an equal share that builds up over that month's days.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "days", label: "By days" },
      { value: "months", label: "By months" },
    ],
    default: "days",
  },
];

export const revenueChecks: readonly PackCheck[] = [
  { code: "contract-mismatch", severity: "hint", label: "A contract's balances, or an obligation's revenue for a month, differ in the book" },
  { code: "contract-variable-method", severity: "hint", label: "A variable line names a method other than the one its outcomes suggest" },
  { code: "contract-too-large", severity: "error", label: "A contract's figures are too large to show" },
];

/** What a contract's figures depend on beyond its own lines. */
export interface RevenueOptions {
  variableMethod: "auto" | VariableMethod;
  overTimeBasis: "days" | "months";
}

/** The revenue settings, read from resolved settings. */
export function revenueSettings(settings: EntrypadSettings): RevenueOptions {
  const method = getSetting(settings, "revenue.variableMethod");
  const basis = getSetting(settings, "revenue.overTimeBasis");
  return {
    variableMethod: method === "expected-value" || method === "most-likely" ? method : "auto",
    overTimeBasis: basis === "months" ? "months" : "days",
  };
}
