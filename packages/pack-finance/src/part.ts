import type { Pack } from "@entrypad/core";

/**
 * One area of the finance pack (DCF models, projects, loans): everything a
 * pack can register, without the id. `financePack` joins the parts, so each
 * area keeps its blocks, directives, settings, checks and rules in its own
 * folder.
 */
export type PackPart = Omit<Pack, "id">;

const LISTS = ["settings", "checks", "blocks", "directives", "visuals", "bookRules", "modelRules"] as const;

/** Joins parts into one pack, keeping each list in part order. Their balance sheet parts are given in part order too. */
export function joinParts(id: string, parts: readonly PackPart[]): Pack {
  const pack: Pack = { id };
  for (const key of LISTS) {
    const items = parts.flatMap((p) => (p[key] ?? []) as readonly unknown[]);
    if (items.length) (pack as unknown as Record<string, unknown>)[key] = items;
  }
  const splits = parts.flatMap((p) => (p.balanceSheetParts ? [p.balanceSheetParts] : []));
  if (splits.length) pack.balanceSheetParts = (book, at) => splits.flatMap((split) => split(book, at));
  return pack;
}
