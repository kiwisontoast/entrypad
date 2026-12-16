import type { Model, Show } from "@entrypad/core";
import type { CvpInputs } from "./read.js";

const isCvp = (m: Model): m is Model<CvpInputs> => m.kind === "cvp";

/**
 * The block a `show cvp` line draws: the one its option names (`show cvp:
 * Fernwood Candles`, matched without regard to case), or else the nearest
 * cvp block above the line. Undefined when there is none.
 */
export function cvpForShow(models: readonly Model[], show: Show): Model<CvpInputs> | undefined {
  const blocks = models.filter(isCvp);
  const named = show.options[0]?.trim().toLowerCase();
  if (named) return blocks.find((b) => b.name?.toLowerCase() === named);
  return blocks.filter((b) => b.source.to <= show.source.from).pop();
}
