import { getSetting } from "@entrypad/core";
import type { EntrypadSettings, PackCheck, PackSetting } from "@entrypad/core";
import { parsePercent } from "../exact.js";
import { parseUnitAmount } from "../quantity.js";

const GROUP = "Job costing";

export type Disposal = "cogs" | "prorate";
export type ProrateBasis = "applied-overhead" | "ending-balances";

const RATE_STEPS = ["0.01", "0.05", "0.10", "0.25", "0.50", "1.00"] as const;
const PERCENT_STEPS = ["1%", "5%", "10%"] as const;
const SHARES = ["1%", "2%", "5%", "10%"] as const;

export const jobSettingSpecs: readonly PackSetting[] = [
  {
    key: "job.disposal",
    group: GROUP,
    label: "Under- or overapplied overhead",
    description:
      "How the overhead left in Manufacturing Overhead at the end of the period is disposed of: closed to cost of goods sold, or prorated among work in process, finished goods and cost of goods sold.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "cogs", label: "Close to cost of goods sold" },
      { value: "prorate", label: "Prorate among work in process, finished goods and cost of goods sold" },
    ],
    default: "cogs",
  },
  {
    key: "job.prorateBasis",
    group: GROUP,
    label: "Proration basis",
    description:
      "When overhead is prorated, what it is shared in proportion to: the overhead applied during the period in each ending balance, or the ending balances themselves.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "applied-overhead", label: "Overhead applied during the period" },
      { value: "ending-balances", label: "Ending balances" },
    ],
    default: "applied-overhead",
  },
  {
    key: "job.materialShare",
    group: GROUP,
    label: "Share of applied overhead that suggests prorating",
    description: "While overhead is closed to cost of goods sold, a hint suggests prorating it when the under- or overapplied amount is more than this share of the overhead applied.",
    scope: "file",
    type: "choice",
    choices: SHARES.map((v) => ({ value: v, label: v })),
    default: "5%",
  },
  {
    key: "job.rateStep",
    group: GROUP,
    label: "Overhead rate handle step, per hour",
    description: "How far an overhead rate per labor hour or machine hour moves, in dollars, for each arrow key press or step of a drag.",
    scope: "file",
    type: "choice",
    choices: RATE_STEPS.map((v) => ({ value: v, label: `$${v}` })),
    default: "0.25",
  },
  {
    key: "job.percentStep",
    group: GROUP,
    label: "Overhead rate handle step, labor cost",
    description: "How far an overhead rate written as a share of labor cost moves for each arrow key press or step of a drag.",
    scope: "file",
    type: "choice",
    choices: PERCENT_STEPS.map((v) => ({ value: v, label: v })),
    default: "5%",
  },
];

export const jobChecks: readonly PackCheck[] = [
  { code: "job-wip-mismatch", severity: "warning", label: "Work in Process in the book differs from the jobs in process" },
  { code: "job-finished-goods-mismatch", severity: "warning", label: "Finished Goods in the book differs from the finished jobs not yet sold" },
  { code: "job-applied-mismatch", severity: "warning", label: "Overhead applied in the book differs from the jobs' applied overhead" },
  { code: "job-overhead-open", severity: "hint", label: "Manufacturing Overhead has a balance at the end of the period" },
  { code: "job-misapplied-share", severity: "hint", label: "Under- or overapplied overhead is large enough that prorating may state inventory more fairly" },
  { code: "job-no-rate", severity: "error", label: "A file has jobs but no overhead-rate block, or more than one" },
  { code: "job-no-hours", severity: "hint", label: "A labor line has no hours under a rate per labor hour, so it applies no overhead" },
];

/** The job costing settings, read into what the arithmetic needs. */
export interface JobSettings {
  disposal: Disposal;
  prorateBasis: ProrateBasis;
  /** Basis points: 500 is 5%. */
  materialShare: number;
  /** Cents per hour the rate handle moves by. */
  rateStep: number;
  /** Basis points of labor cost the rate handle moves by. */
  percentStep: number;
}

export function jobSettings(settings: EntrypadSettings): JobSettings {
  const text = (key: string, fallback: string) => String(getSetting(settings, key) ?? fallback);
  const disposal = text("job.disposal", "cogs") === "prorate" ? "prorate" : "cogs";
  const prorateBasis = text("job.prorateBasis", "applied-overhead") === "ending-balances" ? "ending-balances" : "applied-overhead";
  const share = parsePercent(text("job.materialShare", "5%"));
  const step = parseUnitAmount(text("job.rateStep", "0.25"));
  const percent = parsePercent(text("job.percentStep", "5%"));
  return {
    disposal,
    prorateBasis,
    materialShare: share.ok ? share.bp : 500,
    // Every choice is a whole number of cents.
    rateStep: step.ok && step.value.den === 1n && step.value.num > 0n ? Number(step.value.num) : 25,
    percentStep: percent.ok && percent.bp > 0 ? percent.bp : 500,
  };
}
