import { parse } from "@entrypad/core";
import type { Model, Show, TextChange } from "@entrypad/core";
import type { PackFile, PackSubject, PackVisual, PackVisualProps } from "@entrypad/react";
import { budgetChanges, flexibleBudgetChanges } from "../budget/edit.js";
import type { FlexibleInputs } from "../budget/flexible-read.js";
import type { BudgetInputs } from "../budget/read.js";
import { budgetForShow, flexibleBudgetForShow } from "../budget/show.js";
import { cvpChanges } from "../cvp/edit.js";
import type { CvpInputs } from "../cvp/read.js";
import { cvpForShow } from "../cvp/show.js";
import { jobChanges } from "../job/edit.js";
import type { OverheadRateInputs } from "../job/rate.js";
import type { JobInputs } from "../job/read.js";
import { isJob, isOverheadRate, jobSetOf } from "../job/show.js";
import type { JobSet } from "../job/show.js";
import { standardCostChanges } from "../variance/edit.js";
import type { StandardCostInputs } from "../variance/read.js";
import { standardCostForShow } from "../variance/show.js";
import { CvpChart } from "./CvpChart.js";
import { FlexibleBudget } from "./FlexibleBudget.js";
import { JobCostFlow } from "./JobCostFlow.js";
import { MasterBudget } from "./MasterBudget.js";
import { VarianceAnalysis } from "./VarianceAnalysis.js";

/**
 * The managerial pack's visuals by the names `show` lines use, for the
 * editor, the embed player, `@entrypad/markdown` and the Obsidian plugin.
 * Register `managerialPack` with core first, so the blocks they draw are
 * read.
 *
 *     import { managerialVisuals } from "@entrypad/pack-managerial/react";
 *     managerialVisuals.cvp.render({ file: { book, models, settings }, maxWidth: 720, staticRender: true });
 */

const isBlock = (kind: string) => (m: Model) => m.kind === kind && m.pack === "managerial";

/** The blocks of one kind in a file, each keyed by its place among all the file's models. */
function blockSubjects(kind: string, unnamed: string) {
  const ofKind = isBlock(kind);
  return (file: PackFile): PackSubject[] => {
    let n = 0;
    return file.models.flatMap((m, i) => (ofKind(m) ? [{ key: String(i), label: m.name ?? `${unnamed} ${++n}` }] : []));
  };
}

/**
 * The block a `show` line picks, as the pack's own `...ForShow` reads it
 * (the one its option names, else the nearest one above the line), else
 * the first of its kind.
 */
function blockPick(kind: string, forShow: (models: readonly Model[], show: Show) => Model | undefined) {
  const ofKind = isBlock(kind);
  return (file: PackFile, show?: Show): string | undefined => {
    const shown = show ? forShow(file.models, show) : undefined;
    const model = shown && ofKind(shown) ? shown : file.models.find(ofKind);
    return model ? String(file.models.indexOf(model)) : undefined;
  };
}

/** The block a visual is asked to draw: its subject, or the one `pick` gives. */
function blockFor<T>(visual: PackVisual, kind: string, props: PackVisualProps): Model<T> | undefined {
  const key = props.subject ?? visual.pick(props.file);
  const model = key === undefined ? undefined : props.file.models[Number(key)];
  return model && isBlock(kind)(model) ? (model as Model<T>) : undefined;
}

/** The props every managerial visual passes straight on. */
function shared(props: PackVisualProps) {
  const { staticPartsAsComponents, singlePointerDrags, touchScroll, fingerDrags, targetSize, onDragStatus, onRenderState, staticRender, showDiagnostics, diagnostics, theme, maxWidth } = props;
  return {
    ...(fingerDrags !== undefined && { fingerDrags }),
    ...(targetSize !== undefined && { targetSize }),
    ...(staticPartsAsComponents !== undefined && { staticPartsAsComponents }),
    ...(singlePointerDrags !== undefined && { singlePointerDrags }),
    ...(touchScroll !== undefined && { touchScroll }),
    ...(onDragStatus && { onDragStatus }),
    ...(onRenderState && { onRenderState }),
    ...(staticRender !== undefined && { staticRender }),
    ...(showDiagnostics !== undefined && { showDiagnostics }),
    ...(diagnostics && { diagnostics }),
    ...(theme && { theme }),
    ...(maxWidth !== undefined && { maxWidth }),
  };
}

/** `show cvp`: a `cvp` block's cost-volume-profit chart (`CvpChart`). */
const cvp: PackVisual = {
  label: "Cost-volume-profit",
  stepsThrough: false,
  subjects: blockSubjects("cvp", "Cost-volume-profit"),
  pick: blockPick("cvp", cvpForShow),
  modelChanges: (text, model, next) => cvpChanges(text, model as Model<CvpInputs>, next as CvpInputs),
  render(props) {
    const model = blockFor<CvpInputs>(cvp, "cvp", props);
    if (!model) return <></>;
    const { onModelChange } = props;
    return (
      <CvpChart
        model={model}
        settings={props.file.settings}
        {...(onModelChange && { onChange: (next: CvpInputs) => onModelChange(model, next) })}
        {...shared(props)}
      />
    );
  },
};

/** `show budget`: a `budget` block's master budget (`MasterBudget`). */
const budget: PackVisual = {
  label: "Master budget",
  stepsThrough: false,
  subjects: blockSubjects("budget", "Budget"),
  pick: blockPick("budget", budgetForShow),
  modelChanges: (text, model, next) => budgetChanges(text, model as Model<BudgetInputs>, next as BudgetInputs),
  render(props) {
    const model = blockFor<BudgetInputs>(budget, "budget", props);
    if (!model) return <></>;
    const { onModelChange } = props;
    return (
      <MasterBudget
        model={model}
        settings={props.file.settings}
        {...(onModelChange && { onChange: (next: BudgetInputs) => onModelChange(model, next) })}
        {...shared(props)}
      />
    );
  },
};

/** `show flexible-budget`: a `flexible-budget` block, with its performance report when it has actual figures (`FlexibleBudget`). */
const flexibleBudget: PackVisual = {
  label: "Flexible budget",
  stepsThrough: false,
  subjects: blockSubjects("flexible-budget", "Flexible budget"),
  pick: blockPick("flexible-budget", flexibleBudgetForShow),
  modelChanges: (text, model, next) => flexibleBudgetChanges(text, model as Model<FlexibleInputs>, next as FlexibleInputs),
  render(props) {
    const model = blockFor<FlexibleInputs>(flexibleBudget, "flexible-budget", props);
    if (!model) return <></>;
    const { onModelChange } = props;
    return (
      <FlexibleBudget
        model={model}
        settings={props.file.settings}
        {...(onModelChange && { onChange: (next: FlexibleInputs) => onModelChange(model, next) })}
        {...shared(props)}
      />
    );
  },
};

/** The one subject `show job-costs` has: the file's overhead rate and every job, drawn together. */
const JOBS = "jobs";

/**
 * `show job-costs`: the file's overhead rate and jobs against the book's
 * control accounts (`JobCostFlow`). It draws them all at once, so a file
 * has one subject, and there is nothing to pick.
 *
 * A move or a new rate changes one block, which comes back through
 * `onModelChange` as that block's new inputs: a job's, or the rate's.
 * Writing a job's new `finished` or `sold` line needs the book's period
 * for its date, so `modelChanges` reads the period and the settings from
 * the text it is given.
 */
const jobCosts: PackVisual = {
  label: "Job costs",
  stepsThrough: false,
  picksItself: true,
  subjects(file) {
    const set = jobSetOf(file.models);
    return set.rate || set.jobs.length ? [{ key: JOBS, label: file.book.name ?? set.rate?.name ?? "Job costs" }] : [];
  },
  pick: (file) => (jobCosts.subjects(file).length ? JOBS : undefined),
  modelChanges(text, model, next): TextChange[] {
    if (!isJob(model) && !isOverheadRate(model)) return [];
    const { book, resolved } = parse(text);
    const was: JobSet = isJob(model) ? { jobs: [model] } : { rate: model, jobs: [] };
    const now: JobSet = isJob(model) ? { jobs: [{ ...model, data: next as JobInputs }] } : { rate: { ...model, data: next as OverheadRateInputs }, jobs: [] };
    return jobChanges(text, was, now, book, resolved);
  },
  render(props) {
    const { file, onModelChange } = props;
    if (!jobCosts.subjects(file).length) return <></>;
    const onChange = (next: JobSet) => {
      // Matched by place, as `jobChanges` matches them; only the blocks whose inputs changed come back.
      const was = jobSetOf(file.models);
      if (was.rate && next.rate && next.rate.data !== was.rate.data) onModelChange!(was.rate, next.rate.data);
      was.jobs.forEach((job, i) => {
        const now = next.jobs[i];
        if (now && now.data !== job.data) onModelChange!(job, now.data);
      });
    };
    return <JobCostFlow book={file.book} models={file.models} settings={file.settings} {...(onModelChange && { onChange })} {...shared(props)} />;
  },
};

/** `show variances`: a `standard-cost` block's standard cost card and variances (`VarianceAnalysis`). */
const variances: PackVisual = {
  label: "Standard cost variances",
  stepsThrough: false,
  subjects: blockSubjects("standard-cost", "Standard costs"),
  pick: blockPick("standard-cost", standardCostForShow),
  modelChanges: (text, model, next) => standardCostChanges(text, model as Model<StandardCostInputs>, next as StandardCostInputs),
  render(props) {
    const model = blockFor<StandardCostInputs>(variances, "standard-cost", props);
    if (!model) return <></>;
    const { onModelChange, controls } = props;
    return (
      <VarianceAnalysis
        model={model}
        settings={props.file.settings}
        {...(onModelChange && { onChange: (next: StandardCostInputs) => onModelChange(model, next) })}
        {...(controls !== undefined && { controls })}
        {...shared(props)}
      />
    );
  },
};

export const managerialVisuals = { cvp, budget, "flexible-budget": flexibleBudget, "job-costs": jobCosts, variances } satisfies Record<string, PackVisual>;
