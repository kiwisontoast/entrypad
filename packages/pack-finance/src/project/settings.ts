import { formatCents, getSetting } from "@entrypad/core";
import type { EntrypadSettings, Model, PackCheck, PackSetting, Rule, ModelSubject } from "@entrypad/core";
import { formatPercent, MAX_CENTS, parsePercent, toRate } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";
import { formatIrrs, irrs, projectFigures, signChanges, timedFlows } from "./figures.js";
import type { ProjectInputs } from "./read.js";

const GROUP = "Projects";

/** Steps the rate handle can move by, written as a set line spells them. */
const RATE_STEPS = ["0.01%", "0.05%", "0.1%", "0.25%", "0.5%", "1%"] as const;

export const projectSettingSpecs: readonly PackSetting[] = [
  {
    key: "project.paybackDecimals",
    group: GROUP,
    label: "Payback decimal places",
    description: "How many decimal places payback and discounted payback are shown to, in years. They are rounded half up.",
    scope: "file",
    type: "number",
    min: 0,
    max: 4,
    step: 1,
    default: 1,
  },
  {
    key: "project.rateStep",
    group: GROUP,
    label: "Rate handle step",
    description: "How far the discount rate moves for each arrow key press, and the steps a drag of the rate handle snaps to.",
    scope: "file",
    type: "choice",
    choices: RATE_STEPS.map((v) => ({ value: v, label: v })),
    default: "0.25%",
  },
];

export const projectChecks: readonly PackCheck[] = [
  { code: "project-multiple-irr", severity: "hint", label: "A project's NPV is zero at more than one rate, so it has more than one IRR" },
  { code: "project-no-irr", severity: "hint", label: "A project's NPV is never zero from -99.99% to 1,000%, so it shows no IRR" },
  { code: "project-too-large", severity: "error", label: "A project's NPV or a present value is too large to show" },
];

/** The project settings: decimal places, and the rate step. */
export function projectSettings(settings: EntrypadSettings): { paybackDecimals: number; rateStep: Rate } {
  const places = getSetting(settings, "project.paybackDecimals");
  const step = parsePercent(String(getSetting(settings, "project.rateStep") ?? "0.25%"));
  return { paybackDecimals: typeof places === "number" ? places : 1, rateStep: step.ok && step.rate > 0 ? step.rate : toRate(2_500) };
}

const isProject = (m: Model): m is Model<ProjectInputs> => m.kind === "project";

export const projectRules: readonly Rule<ModelSubject>[] = [
  {
    code: "project-multiple-irr",
    severity: "hint",
    check: ({ model }) => {
      if (!isProject(model)) return [];
      const found = irrs(timedFlows(model.data));
      if (found.length < 2) return [];
      return [
        {
          message: `NPV is zero at ${found.length} rates (${formatIrrs(found)}), since the cash flows change sign more than once. Read the IRRs with care, or rely on NPV.`,
          target: { source: model.data.sources.header },
        },
      ];
    },
  },
  {
    code: "project-no-irr",
    severity: "hint",
    check: ({ model }) => {
      if (!isProject(model)) return [];
      const flows = timedFlows(model.data);
      if (signChanges(flows) === 0 || irrs(flows).length) return [];
      return [
        {
          message: "NPV is never zero from -99.99% to 1,000%, so no IRR is shown",
          target: { source: model.data.sources.header },
        },
      ];
    },
  },
  {
    // A figure beyond what Entrypad can show exactly (more than `MAX_CENTS`).
    code: "project-too-large",
    severity: "error",
    check: ({ model }) => {
      if (!isProject(model)) return [];
      const figures = projectFigures(model.data);
      if (figures.presentValues) return [];
      const what = figures.npv === undefined ? "NPV" : "a present value";
      return [
        {
          message: `At ${formatPercent(model.data.rate)}, ${what} comes to more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show`,
          target: { source: model.data.sources.rate },
        },
      ];
    },
  },
];
