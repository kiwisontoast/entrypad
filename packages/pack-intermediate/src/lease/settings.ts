/**
 * The lease settings and the checks they
 * belong to. Every default is a setting, so a file can say otherwise with
 * `set`, and the settings screen lists them.
 */
import { getSetting } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import { parseBp, parsePercent, toRate } from "../rates.js";
import type { Rate } from "../rates.js";

const GROUP = "Leases";

/** The default for `lease.graceDays`. */
export const GRACE_DAYS = 7;

const percents = (from: number, to: number) => Array.from({ length: (to - from) / 5 + 1 }, (_, i) => `${from + i * 5}%`);
/** Steps the rate handle can move by, written as a `set` line spells them. */
const RATE_STEPS = ["0.01%", "0.05%", "0.1%", "0.25%", "0.5%", "1%"] as const;

export const leaseSettingSpecs: readonly PackSetting[] = [
  {
    key: "lease.timing",
    group: GROUP,
    label: "Lease payments are made",
    description: "When each payment falls in its period, for a lease line that doesn't say in advance or in arrears.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "advance", label: "In advance, at the start of each period" },
      { value: "arrears", label: "In arrears, at the end of each period" },
    ],
    default: "advance",
  },
  {
    key: "lease.majorPart",
    group: GROUP,
    label: "Major part of the asset's life",
    description:
      "A lease term at or above this share of the asset's remaining economic life points to a finance lease. 75% is common practice, not a bright line.",
    scope: "file",
    type: "choice",
    choices: percents(50, 90).map((v) => ({ value: v, label: v })),
    default: "75%",
  },
  {
    key: "lease.substantiallyAll",
    group: GROUP,
    label: "Substantially all of the fair value",
    description:
      "Payments whose present value is at or above this share of the asset's fair value point to a finance lease. 90% is common practice, not a bright line.",
    scope: "file",
    type: "choice",
    choices: percents(75, 100).map((v) => ({ value: v, label: v })),
    default: "90%",
  },
  {
    key: "lease.shortTerm",
    group: GROUP,
    label: "Short-term lease election",
    description:
      "A lease of 12 months or less with no purchase option gets no liability or right-of-use asset; its payments are a straight-line cost over the term.",
    scope: "file",
    type: "boolean",
    default: false,
  },
  {
    key: "lease.commencementPayment",
    group: GROUP,
    label: "Finance lease payment at commencement",
    description:
      "Where the entry a fix adds for a finance lease's commencement shows a payment made at commencement on the cash flow statement: investing, as a payment for the right-of-use asset, or financing, with the lease's principal payments. Presentation varies in practice.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "investing", label: "Investing activities" },
      { value: "financing", label: "Financing activities" },
    ],
    default: "investing",
  },
  {
    key: "lease.graceDays",
    group: GROUP,
    label: "Days a lease payment can be recorded late",
    description: "An entry up to this many days after a payment's due date counts toward that payment, unless the next payment falls due first.",
    scope: "file",
    type: "number",
    min: 0,
    max: 31,
    step: 1,
    default: GRACE_DAYS,
  },
  {
    key: "lease.rateStep",
    group: GROUP,
    label: "Lease rate handle step",
    description: "How far a lease's discount rate moves for each arrow key press, and the steps a drag of the rate handle snaps to.",
    scope: "file",
    type: "choice",
    choices: RATE_STEPS.map((v) => ({ value: v, label: v })),
    default: "0.25%",
  },
  {
    key: "display.leaseGrain",
    group: "Display",
    label: "Lease schedule rows",
    description: "Whether a lease schedule opens with a row for each lease year or each payment period. The schedule has a switch.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "year", label: "One row per lease year" },
      { value: "period", label: "One row per payment period" },
    ],
    default: "year",
  },
];

export const leaseChecks: readonly PackCheck[] = [
  { code: "lease-classification", severity: "hint", label: "A lease's stated type disagrees with the classification tests, or there are no facts to test" },
  { code: "lease-mismatch", severity: "hint", label: "A lease's commencement, payment, interest, cost or amortization in the book differs from its schedule" },
  { code: "lease-too-large", severity: "error", label: "A lease's payments are too large to show" },
];

/** The lease settings, read into numbers: the thresholds in basis points, the rate step a `Rate`. */
export interface LeaseSettings {
  timing: "advance" | "arrears";
  majorPart: number;
  substantiallyAll: number;
  shortTerm: boolean;
  /** The cash flow section of a finance lease's payment at commencement, in the entry a fix adds. */
  commencementPayment: "investing" | "financing";
  graceDays: number;
  rateStep: Rate;
  grain: "year" | "period";
}

const bp = (value: unknown, fallback: number) => {
  const r = parseBp(String(value ?? ""));
  return r.ok && r.bp > 0 ? r.bp : fallback;
};

const rateOf = (value: unknown, fallback: Rate) => {
  const r = parsePercent(String(value ?? ""));
  return r.ok && r.rate > 0 ? r.rate : fallback;
};

/** The lease settings in force, with the defaults for any a file leaves out. */
export function leaseSettings(settings?: EntrypadSettings): LeaseSettings {
  const get = (key: string) => (settings ? getSetting(settings, key) : undefined);
  const grace = get("lease.graceDays");
  return {
    timing: get("lease.timing") === "arrears" ? "arrears" : "advance",
    majorPart: bp(get("lease.majorPart"), 7_500),
    substantiallyAll: bp(get("lease.substantiallyAll"), 9_000),
    shortTerm: get("lease.shortTerm") === true,
    commencementPayment: get("lease.commencementPayment") === "financing" ? "financing" : "investing",
    graceDays: typeof grace === "number" ? grace : GRACE_DAYS,
    rateStep: rateOf(get("lease.rateStep"), toRate(2_500)),
    grain: get("display.leaseGrain") === "period" ? "period" : "year",
  };
}
