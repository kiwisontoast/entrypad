/**
 * The variance settings (`variance.*`) and checks, with the settings read
 * into the values the arithmetic and the visual use.
 */
import { getSetting } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import { parsePercent } from "../exact.js";
import type { Fraction } from "../exact.js";
import { parseQuantity, parseUnitAmount } from "../quantity.js";

const GROUP = "Variances";

const FLAG_SHARES = ["2%", "5%", "10%", "20%"] as const;
const PRICE_STEPS = ["0.01", "0.05", "0.10", "0.25"] as const;
const QUANTITY_STEPS = ["1", "10", "100", "1,000"] as const;

export const varianceSettingSpecs: readonly PackSetting[] = [
  {
    key: "variance.materialsPrice",
    group: GROUP,
    label: "Materials price variance",
    description:
      "Work out the materials price variance on the quantity purchased, so it is isolated when the materials are bought, or on the quantity used, so the price and quantity variances add up to the difference between the actual and standard cost of the materials used.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "purchase", label: "At purchase" },
      { value: "use", label: "At use" },
    ],
    default: "purchase",
  },
  {
    key: "variance.style",
    group: GROUP,
    label: "Variance style",
    description:
      "Show each variance as a positive amount marked F (favorable) or U (unfavorable), or signed by its effect on operating income: favorable positive, unfavorable negative.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "letters", label: "Amounts with F or U" },
      { value: "signed", label: "Signed by effect on income" },
    ],
    default: "letters",
  },
  {
    key: "variance.overheadAnalysis",
    group: GROUP,
    label: "Overhead analysis",
    description:
      "Four-way shows the variable overhead spending and efficiency variances and the fixed overhead budget and volume variances. Three-way combines variable spending and fixed budget into one spending variance. Two-way shows the controllable and volume variances.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "four", label: "Four-way" },
      { value: "three", label: "Three-way" },
      { value: "two", label: "Two-way" },
    ],
    default: "four",
  },
  {
    key: "variance.flagShare",
    group: GROUP,
    label: "Large variance threshold",
    description: "A variance larger than this share of the standard cost allowed for its cost element gets a hint, so the largest departures from standard stand out.",
    scope: "file",
    type: "choice",
    choices: FLAG_SHARES.map((v) => ({ value: v, label: v })),
    default: "10%",
  },
  {
    key: "variance.priceStep",
    group: GROUP,
    label: "Price handle step",
    description: "How far an actual price or labor rate moves, in dollars per unit, for each Up or Down arrow key press, and the steps a drag of a corner snaps to.",
    scope: "file",
    type: "choice",
    choices: PRICE_STEPS.map((v) => ({ value: v, label: v })),
    default: "0.01",
  },
  {
    key: "variance.quantityStep",
    group: GROUP,
    label: "Quantity handle step",
    description: "How far an actual quantity or number of hours moves for each Left or Right arrow key press, and the steps a drag of a corner snaps to.",
    scope: "file",
    type: "choice",
    choices: QUANTITY_STEPS.map((v) => ({ value: v, label: v })),
    default: "10",
  },
];

export const varianceChecks: readonly PackCheck[] = [
  { code: "variance-large", severity: "hint", label: "A variance is larger than the set share of its cost element's standard cost allowed, or of the fixed overhead budget" },
  { code: "variance-missing-actual", severity: "hint", label: "A standard cost line has no actual line, so its variances aren't shown" },
];

export type MaterialsPriceBasis = "purchase" | "use";
export type VarianceStyle = "letters" | "signed";
export type OverheadAnalysis = "four" | "three" | "two";

/** The variance settings, read. */
export interface VarianceSettings {
  materialsPrice: MaterialsPriceBasis;
  style: VarianceStyle;
  overheadAnalysis: OverheadAnalysis;
  /** The large variance threshold, in basis points. */
  flagShare: number;
  /** Cents per unit of quantity. */
  priceStep: Fraction;
  /** Units of quantity or hours. */
  quantityStep: Fraction;
}

const pick = <T extends string>(value: unknown, choices: readonly T[], fallback: T): T => (choices.includes(value as T) ? (value as T) : fallback);

/** Reads the `variance.*` settings, falling back to each default. */
export function varianceSettings(settings: EntrypadSettings): VarianceSettings {
  const share = parsePercent(String(getSetting(settings, "variance.flagShare") ?? "10%"));
  const price = parseUnitAmount(String(getSetting(settings, "variance.priceStep") ?? "0.01"));
  const quantity = parseQuantity(String(getSetting(settings, "variance.quantityStep") ?? "10"));
  return {
    materialsPrice: pick(getSetting(settings, "variance.materialsPrice"), ["purchase", "use"], "purchase"),
    style: pick(getSetting(settings, "variance.style"), ["letters", "signed"], "letters"),
    overheadAnalysis: pick(getSetting(settings, "variance.overheadAnalysis"), ["four", "three", "two"], "four"),
    flagShare: share.ok ? share.bp : 1_000,
    priceStep: price.ok ? price.value : { num: 1n, den: 1n },
    quantityStep: quantity.ok ? quantity.value : { num: 10n, den: 1n },
  };
}
