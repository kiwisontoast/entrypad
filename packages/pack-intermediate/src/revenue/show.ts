import type { Model, Show } from "@entrypad/core";
import type { ContractInputs } from "./read.js";

const isContract = (m: Model): m is Model<ContractInputs> => m.kind === "contract";

/**
 * The contract a `show contract` line draws: the one its option names
 * (`show contract: Boat and mooring`, matched without regard to case), or
 * else the nearest contract block above the line. Undefined when there is
 * none.
 */
export function contractForShow(models: readonly Model[], show: Show): Model<ContractInputs> | undefined {
  const contracts = models.filter(isContract);
  const named = show.options[0]?.trim().toLowerCase();
  if (named) return contracts.find((c) => c.name?.toLowerCase() === named);
  return contracts.filter((c) => c.source.to <= show.source.from).pop();
}
