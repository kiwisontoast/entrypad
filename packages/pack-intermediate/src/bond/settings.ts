import { getSetting } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import { parseBp, parsePercent, toRate } from "../rates.js";
import type { Rate } from "../rates.js";
import type { BondMethod, DayCount } from "./schedule.js";

const GROUP = "Bonds";
const percentChoices = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));

/** The default for `bond.graceDays`, as for loans. */
export const GRACE_DAYS = 7;

/** The bond settings. Percentages are written as a set line spells them. */
export const bondSettingSpecs: readonly PackSetting[] = [
  {
    key: "bond.amortization",
    group: GROUP,
    label: "Discount and premium amortization",
    description:
      "How a bond's discount or premium is amortized: by the effective interest method, or straight-line, which is allowed when the results aren't materially different (ASC 835-30-35-4).",
    scope: "file",
    type: "choice",
    choices: [
      { value: "effective-interest", label: "Effective interest" },
      { value: "straight-line", label: "Straight-line" },
    ],
    default: "effective-interest",
  },
  {
    key: "bond.straightLineTolerance",
    group: GROUP,
    label: "Flag straight-line interest that differs by more than",
    description: "With straight-line amortization, a hint when any period's interest expense differs from the effective interest figure by more than this share of it.",
    scope: "file",
    type: "choice",
    choices: percentChoices(["0.5%", "1%", "2%", "5%", "10%"]),
    default: "1%",
  },
  {
    key: "bond.dayCount",
    group: GROUP,
    label: "Day count for accrued interest",
    description:
      "How days are counted for interest accrued between coupon dates: 30/360 (the US corporate bond convention, as Excel's DAYS360 counts it) or actual/actual (days elapsed over days in the coupon period).",
    scope: "file",
    type: "choice",
    choices: [
      { value: "30/360", label: "30/360" },
      { value: "actual/actual", label: "Actual/actual" },
    ],
    default: "30/360",
  },
  {
    key: "bond.accruedInterest",
    group: GROUP,
    label: "Accrued interest received at issue",
    description: "Where the interest buyers pay on bonds sold between interest dates is credited: Interest Payable, or Interest Expense.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "interest-payable", label: "Interest Payable" },
      { value: "interest-expense", label: "Interest Expense" },
    ],
    default: "interest-payable",
  },
  {
    key: "bond.graceDays",
    group: GROUP,
    label: "Days a bond entry can be recorded late",
    description: "An entry up to this many days after an issue, coupon or retirement date counts toward it, unless the next one falls first.",
    scope: "file",
    type: "number",
    min: 0,
    max: 31,
    step: 1,
    default: GRACE_DAYS,
  },
  {
    key: "bond.rateStep",
    group: GROUP,
    label: "Rate handle step",
    description: "How far the yield and coupon handles move for each arrow key press, and the steps a drag of them snaps to.",
    scope: "file",
    type: "choice",
    choices: percentChoices(["0.01%", "0.05%", "0.1%", "0.25%", "0.5%", "1%"]),
    default: "0.25%",
  },
];

export const bondChecks: readonly PackCheck[] = [
  { code: "bond-mismatch", severity: "hint", label: "A bond's issue, interest, amortization or retirement in the book differs from its schedule" },
  { code: "bond-straight-line", severity: "hint", label: "Straight-line bond interest differs materially from the effective interest method" },
  { code: "bond-too-large", severity: "error", label: "A bond's price, interest or carrying amount is too large to show" },
];

export interface BondSettings {
  amortization: BondMethod;
  /** Basis points. */
  straightLineTolerance: number;
  dayCount: DayCount;
  accruedInterest: "interest-payable" | "interest-expense";
  graceDays: number;
  rateStep: Rate;
}

const bp = (value: unknown, fallback: number) => {
  const r = parseBp(String(value ?? ""));
  return r.ok && r.bp > 0 ? r.bp : fallback;
};

const rateOf = (value: unknown, fallback: Rate) => {
  const r = parsePercent(String(value ?? ""));
  return r.ok && r.rate > 0 ? r.rate : fallback;
};

/** The bond settings, typed, with the defaults for anything missing. */
export function bondSettings(settings: EntrypadSettings): BondSettings {
  const get = (key: string) => getSetting(settings, key);
  const grace = get("bond.graceDays");
  return {
    amortization: get("bond.amortization") === "straight-line" ? "straight-line" : "effective-interest",
    straightLineTolerance: bp(get("bond.straightLineTolerance"), 100),
    dayCount: get("bond.dayCount") === "actual/actual" ? "actual/actual" : "30/360",
    accruedInterest: get("bond.accruedInterest") === "interest-expense" ? "interest-expense" : "interest-payable",
    graceDays: typeof grace === "number" ? grace : GRACE_DAYS,
    rateStep: rateOf(get("bond.rateStep"), toRate(2_500)),
  };
}
