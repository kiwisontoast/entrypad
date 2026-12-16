import type { Pack } from "@entrypad/core";

/**
 * One area of the managerial pack (cost-volume-profit, budgets, job costing,
 * variances): everything a pack can register, without the id.
 * `managerialPack` joins the parts, so each area keeps its blocks, settings,
 * checks, accounts and rules in its own folder.
 *
 * The same as the finance pack's `part.ts`, which that package doesn't
 * export. If core gains `joinParts`, both packs should use it.
 */
export type PackPart = Omit<Pack, "id">;

const LISTS = ["settings", "checks", "blocks", "directives", "visuals", "accounts", "bookRules", "modelRules"] as const;

/** Joins parts into one pack, keeping each list in part order. */
export function joinParts(id: string, parts: readonly PackPart[]): Pack {
  const pack: Pack = { id };
  for (const key of LISTS) {
    const items = parts.flatMap((p) => (p[key] ?? []) as readonly unknown[]);
    if (items.length) (pack as unknown as Record<string, unknown>)[key] = items;
  }
  return pack;
}
