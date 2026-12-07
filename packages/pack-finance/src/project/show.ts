import type { Model, Show } from "@entrypad/core";
import type { ProjectInputs } from "./read.js";

const isProject = (m: Model): m is Model<ProjectInputs> => m.kind === "project";

/**
 * The project a `show npv` line draws: the one its option names (`show npv:
 * Second oven`, matched without regard to case), or else the nearest
 * project block above the line. Undefined when there is none.
 */
export function projectForShow(models: readonly Model[], show: Show): Model<ProjectInputs> | undefined {
  const projects = models.filter(isProject);
  const named = show.options[0]?.trim().toLowerCase();
  if (named) return projects.find((p) => p.name?.toLowerCase() === named);
  return projects.filter((p) => p.source.to <= show.source.from).pop();
}
