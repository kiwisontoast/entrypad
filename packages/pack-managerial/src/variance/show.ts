import type { Model, Show } from "@entrypad/core";
import { isStandardCost } from "./checks.js";
import type { StandardCostInputs } from "./read.js";

/**
 * The `standard-cost` block a `show variances` line draws: the one its
 * option names (`show variances: Lakeview Pottery, mugs`, matched without
 * regard to case), or else the nearest block above the line. Undefined when
 * there is none.
 */
export function standardCostForShow(models: readonly Model[], show: Show): Model<StandardCostInputs> | undefined {
  const blocks = models.filter(isStandardCost);
  const named = show.options.join(", ").trim().toLowerCase();
  if (named) return blocks.find((b) => b.name?.toLowerCase() === named);
  return blocks.filter((b) => b.source.to <= show.source.from).pop();
}
