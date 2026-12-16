import type { Model, Show } from "@entrypad/core";

/**
 * The block a `show budget` or `show flexible-budget` line draws: the one
 * its option names (`show budget: Hilltop Trainers 2027`, matched without
 * regard to case), or else the nearest block of that kind above the line.
 * Undefined when there is none.
 */
function blockForShow<T>(kind: string, models: readonly Model[], show: Show): Model<T> | undefined {
  const blocks = models.filter((m): m is Model<T> => m.kind === kind);
  const named = show.options[0]?.trim().toLowerCase();
  if (named) return blocks.find((b) => b.name?.toLowerCase() === named);
  return blocks.filter((b) => b.source.to <= show.source.from).pop();
}

/** The master budget a `show budget` line draws. */
export const budgetForShow = <T>(models: readonly Model[], show: Show) => blockForShow<T>("budget", models, show);

/** The flexible budget a `show flexible-budget` line draws. */
export const flexibleBudgetForShow = <T>(models: readonly Model[], show: Show) => blockForShow<T>("flexible-budget", models, show);
