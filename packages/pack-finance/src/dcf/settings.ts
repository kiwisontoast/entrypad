import { getSetting } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import { parsePercent, toRate } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";
import { parseMultiple } from "./read.js";

const percentChoices = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));

/**
 * The DCF settings. Percentages are choices written as a set line spells
 * them (`set dcf.terminalGrowthCap 3%`); `dcfSettings` turns them into
 * basis points.
 */
export const dcfSettingSpecs: readonly PackSetting[] = [
  {
    key: "dcf.terminalMethod",
    group: "Discounted cash flow",
    label: "Terminal value method",
    description: "Used when a model gives both a terminal growth rate and an exit multiple. The DCF has a switch.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "perpetuity", label: "Growing perpetuity" },
      { value: "multiple", label: "Exit multiple of EBITDA" },
    ],
    default: "perpetuity",
  },
  {
    key: "dcf.midYear",
    group: "Discounted cash flow",
    label: "Mid-year discounting",
    description:
      "Discount each year's cash flow from the middle of the year rather than its end. A perpetuity terminal value is discounted the same way; an exit multiple is a sale at the end of the final year.",
    scope: "file",
    type: "boolean",
    default: false,
  },
  {
    key: "dcf.losses",
    group: "Discounted cash flow",
    label: "Operating losses",
    description:
      "How a year with an operating loss is taxed. Carried forward: no tax that year, and the loss reduces taxable operating income in later years, up to the carryforward limit. Tax benefit: tax at the rate, a benefit, as if the loss saved tax on other income.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "carryforward", label: "Carried forward" },
      { value: "benefit", label: "Tax benefit in the year" },
    ],
    default: "carryforward",
  },
  {
    key: "dcf.lossLimit",
    group: "Discounted cash flow",
    label: "Loss carryforward limit",
    description:
      "From 2021, the most of a year's taxable operating income that losses arising after 2017 can offset, after any older losses, which aren't limited. 80% is the federal limit.",
    scope: "file",
    type: "choice",
    choices: percentChoices(["50%", "60%", "70%", "80%", "90%", "100%"]),
    default: "80%",
  },
  {
    key: "dcf.terminalGrowthCap",
    group: "Discounted cash flow",
    label: "Flag terminal growth above",
    description: "A long-run growth rate above this is flagged, since few businesses outgrow the economy forever.",
    scope: "file",
    type: "choice",
    choices: percentChoices(["2%", "2.5%", "3%", "3.5%", "4%", "5%"]),
    default: "3%",
  },
  {
    key: "dcf.terminalShareHint",
    group: "Discounted cash flow",
    label: "Flag a terminal value share above",
    description: "A hint when the present value of the terminal value is more than this share of enterprise value.",
    scope: "file",
    type: "choice",
    choices: percentChoices(["50%", "60%", "70%", "75%", "80%", "90%"]),
    default: "75%",
  },
  {
    key: "dcf.gridSize",
    group: "Discounted cash flow",
    label: "Sensitivity grid size",
    description: "Rows and columns in the sensitivity grid, centered on the model's own assumptions.",
    scope: "file",
    type: "choice",
    choices: [
      { value: 3, label: "3 by 3" },
      { value: 5, label: "5 by 5" },
      { value: 7, label: "7 by 7" },
    ],
    default: 5,
  },
  {
    key: "dcf.waccStep",
    group: "Discounted cash flow",
    label: "Sensitivity grid WACC step",
    description: "The difference in WACC between neighboring rows of the sensitivity grid.",
    scope: "file",
    type: "choice",
    choices: percentChoices(["0.25%", "0.5%", "1%", "2%"]),
    default: "1%",
  },
  {
    key: "dcf.growthStep",
    group: "Discounted cash flow",
    label: "Sensitivity grid growth step",
    description: "The difference in terminal growth between neighboring columns of the sensitivity grid.",
    scope: "file",
    type: "choice",
    choices: percentChoices(["0.25%", "0.5%", "1%"]),
    default: "0.5%",
  },
  {
    key: "dcf.multipleStep",
    group: "Discounted cash flow",
    label: "Sensitivity grid multiple step",
    description: "The difference in exit multiple between neighboring columns, when the terminal value uses an exit multiple.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "0.5x", label: "0.5x" },
      { value: "1x", label: "1x" },
      { value: "2x", label: "2x" },
    ],
    default: "0.5x",
  },
  {
    key: "dcf.dragStep",
    group: "Discounted cash flow",
    label: "Drag step",
    description:
      "How far one step of a rate handle in the DCF moves, by drag or by arrow key (Shift moves ten). The exit multiple moves by the same number as a multiple: 0.1% moves it 0.1x.",
    scope: "file",
    type: "choice",
    choices: percentChoices(["0.01%", "0.05%", "0.1%", "0.25%", "0.5%", "1%"]),
    default: "0.1%",
  },
];

export const dcfChecks: readonly PackCheck[] = [
  { code: "terminal-growth-at-wacc", severity: "error", label: "Terminal growth is at or above the WACC" },
  { code: "terminal-growth-cap", severity: "warning", label: "Terminal growth is above the long-run cap" },
  { code: "terminal-value-share", severity: "hint", label: "The terminal value is most of the enterprise value" },
  { code: "terminal-value-negative", severity: "hint", label: "The terminal value is negative" },
  { code: "final-cash-flow-negative", severity: "hint", label: "The final year's free cash flow is negative, yet the terminal value isn't" },
  { code: "terminal-value-loss-carryforward", severity: "hint", label: "The terminal value uses a loss carryforward left after the final year" },
  { code: "short-base-year", severity: "hint", label: "A linked book covers less than a year" },
  { code: "base-year-gap", severity: "warning", label: "A model's first year doesn't follow its linked book" },
  { code: "model-too-large", severity: "error", label: "A model's figure is too large to show" },
];

export interface DcfSettings {
  terminalMethod: "perpetuity" | "multiple";
  midYear: boolean;
  /** How an operating loss is taxed: carried forward against later income, or a benefit in its own year. */
  losses: "carryforward" | "benefit";
  /** Basis points: the most of a year's taxable operating income a loss carried forward can offset. */
  lossLimit: Rate;
  terminalGrowthCap: Rate;
  terminalShareHint: Rate;
  gridSize: number;
  waccStep: Rate;
  growthStep: Rate;
  /** Hundredths of a times. */
  multipleStep: number;
  /**
   * One step of a rate handle in the visual. The exit multiple moves by the
   * same share in times, so 0.1% moves it 0.1x (`multipleDragStep`).
   */
  dragStep: Rate;
}

/** The exit multiple's step for a drag, in hundredths of a times: 0.1% (1,000 millionths) moves it 0.1x (10). */
export const multipleDragStep = (dragStep: Rate) => Math.max(1, Math.round(dragStep / 100));

const bp = (text: unknown, fallback: string): Rate => {
  const read = parsePercent(String(text ?? fallback));
  const back = parsePercent(fallback);
  return read.ok ? read.rate : back.ok ? back.rate : toRate(0);
};

/** The DCF settings, with percentages as `Rate`s and the multiple step in hundredths. */
export function dcfSettings(settings: EntrypadSettings): DcfSettings {
  const get = (key: string) => getSetting(settings, key);
  const step = String(get("dcf.multipleStep") ?? "0.5x");
  return {
    terminalMethod: get("dcf.terminalMethod") === "multiple" ? "multiple" : "perpetuity",
    midYear: get("dcf.midYear") === true,
    losses: get("dcf.losses") === "benefit" ? "benefit" : "carryforward",
    lossLimit: bp(get("dcf.lossLimit"), "80%"),
    terminalGrowthCap: bp(get("dcf.terminalGrowthCap"), "3%"),
    terminalShareHint: bp(get("dcf.terminalShareHint"), "75%"),
    gridSize: Number(get("dcf.gridSize") ?? 5),
    waccStep: bp(get("dcf.waccStep"), "1%"),
    growthStep: bp(get("dcf.growthStep"), "0.5%"),
    multipleStep: parseMultiple(step) ?? 50,
    dragStep: bp(get("dcf.dragStep"), "0.1%"),
  };
}
