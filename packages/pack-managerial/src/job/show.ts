import type { Model } from "@entrypad/core";
import type { JobInputs } from "./read.js";
import type { OverheadRateInputs } from "./rate.js";

/** A file's job costing: its overhead rate (the first, if it has more than one) and every job, in file order. */
export interface JobSet {
  rate?: Model<OverheadRateInputs>;
  jobs: Model<JobInputs>[];
}

export const isOverheadRate = (m: Model): m is Model<OverheadRateInputs> => m.kind === "overhead-rate" && m.pack === "managerial";
export const isJob = (m: Model): m is Model<JobInputs> => m.kind === "job" && m.pack === "managerial";

/** The rate and jobs among a file's models. A `show job-costs` line draws all of them: one plant-wide rate per file (decision 137). */
export function jobSetOf(models: readonly Model[]): JobSet {
  return { ...(models.find(isOverheadRate) && { rate: models.find(isOverheadRate)! }), jobs: models.filter(isJob) };
}

/** True when the rate and every job could be read in full, so figures can be worked out from them. */
export const isComplete = (set: JobSet): set is Required<JobSet> => set.rate !== undefined && set.rate.data.complete && set.jobs.every((j) => j.data.complete);
