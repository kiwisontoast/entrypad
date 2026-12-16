import { getSetting } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import { roundHalfUp } from "../exact.js";
import { parseUnitAmount } from "../quantity.js";
import type { MixBasis } from "./read.js";

const GROUP = "Cost-volume-profit";

/** How break-even and target units are shown (decision 124). */
export type UnitRounding = "up" | "nearest" | "exact";
/** Which chart `show cvp` draws first (decision 128). */
export type CvpChartKind = "cost-volume-profit" | "profit-volume";

const choices = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));

/**
 * The cost-volume-profit settings (section 5 of the Phase 5 plan). The drag
 * steps are written as a set line spells them: `set cvp.priceStep 0.25`,
 * `set cvp.fixedStep 5,000`, `set cvp.unitStep 100`.
 */
export const cvpSettingSpecs: readonly PackSetting[] = [
  {
    key: "cvp.unitRounding",
    group: GROUP,
    label: "Break-even and target units",
    description:
      "How break-even and target units are shown. Rounding up gives the first whole unit that reaches the target, since a partial unit can't be sold. Sales dollars are always the exact figure rounded once to the cent.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "up", label: "Round up to a whole unit" },
      { value: "nearest", label: "Round to the nearest whole unit" },
      { value: "exact", label: "Exact, to two decimal places" },
    ],
    default: "up",
  },
  {
    key: "cvp.mixBasis",
    group: GROUP,
    label: "Sales mix",
    description:
      "How the mix weights on product lines are read. Units makes a composite unit of the weights; sales dollars weights each product's contribution margin ratio by its share of sales.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "units", label: "Units (a composite unit)" },
      { value: "sales", label: "Sales dollars (a weighted contribution margin ratio)" },
    ],
    default: "units",
  },
  {
    key: "cvp.chart",
    group: GROUP,
    label: "Chart",
    description: "The chart show cvp draws first. The visual has a switch between the two.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "cost-volume-profit", label: "Cost-volume-profit" },
      { value: "profit-volume", label: "Profit-volume" },
    ],
    default: "cost-volume-profit",
  },
  {
    key: "cvp.ratioDecimals",
    group: GROUP,
    label: "Operating leverage decimal places",
    description: "How many decimal places the degree of operating leverage is shown to. It is rounded half up.",
    scope: "file",
    type: "number",
    min: 0,
    max: 4,
    step: 1,
    default: 2,
  },
  {
    key: "cvp.priceStep",
    group: GROUP,
    label: "Price and variable cost handle step",
    description: "How far the price and variable cost handles move for each arrow key press or drag step, in dollars per unit.",
    scope: "file",
    type: "choice",
    choices: choices(["0.01", "0.05", "0.10", "0.25", "1.00"]),
    default: "0.05",
  },
  {
    key: "cvp.fixedStep",
    group: GROUP,
    label: "Fixed costs handle step",
    description: "How far the fixed costs handle moves for each arrow key press or drag step, in dollars. A sales level written in dollars moves by the same step.",
    scope: "file",
    type: "choice",
    choices: choices(["100", "500", "1,000", "5,000", "10,000"]),
    default: "1,000",
  },
  {
    key: "cvp.unitStep",
    group: GROUP,
    label: "Sales handle step",
    description: "How many units the sales level moves for each arrow key press or drag step, when it is written in units.",
    scope: "file",
    type: "choice",
    choices: [
      { value: 1, label: "1" },
      { value: 10, label: "10" },
      { value: 100, label: "100" },
      { value: 1000, label: "1,000" },
    ],
    default: 10,
  },
];

export const cvpChecks: readonly PackCheck[] = [
  { code: "cvp-no-break-even", severity: "error", label: "The contribution margin is zero or negative, so no sales level breaks even" },
  { code: "cvp-negative-margin", severity: "warning", label: "A product's price is at or below its variable cost" },
  { code: "cvp-below-break-even", severity: "hint", label: "The sales level is below break-even" },
  { code: "cvp-over-capacity", severity: "warning", label: "Break-even, target or sales units are above capacity" },
  { code: "cvp-too-large", severity: "error", label: "A figure is too large to work out to the cent" },
];

export interface CvpSettings {
  unitRounding: UnitRounding;
  mixBasis: MixBasis;
  chart: CvpChartKind;
  ratioDecimals: number;
  /** Integer cents per unit. */
  priceStep: number;
  /** Integer cents. */
  fixedStep: number;
  /** Whole units. */
  unitStep: number;
}

/** Cents from a step written in dollars, or the fallback when it can't be read. */
function stepCents(text: unknown, fallback: number): number {
  const read = parseUnitAmount(String(text ?? "").replace(/,/g, ""));
  if (!read.ok) return fallback;
  const cents = roundHalfUp(read.value);
  return cents > 0 ? cents : fallback;
}

/** The cost-volume-profit settings, with the steps in cents and whole units. */
export function cvpSettings(settings: EntrypadSettings): CvpSettings {
  const get = (key: string) => getSetting(settings, key);
  const rounding = get("cvp.unitRounding");
  const places = get("cvp.ratioDecimals");
  const units = get("cvp.unitStep");
  return {
    unitRounding: rounding === "nearest" || rounding === "exact" ? rounding : "up",
    mixBasis: get("cvp.mixBasis") === "sales" ? "sales" : "units",
    chart: get("cvp.chart") === "profit-volume" ? "profit-volume" : "cost-volume-profit",
    ratioDecimals: typeof places === "number" && Number.isInteger(places) && places >= 0 && places <= 4 ? places : 2,
    priceStep: stepCents(get("cvp.priceStep"), 5),
    fixedStep: stepCents(get("cvp.fixedStep"), 100_000),
    unitStep: typeof units === "number" && Number.isInteger(units) && units > 0 ? units : 10,
  };
}
