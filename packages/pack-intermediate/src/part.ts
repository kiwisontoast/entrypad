import type { Pack } from "@entrypad/core";

/**
 * One area of the intermediate pack (leases, bonds, deferred tax, revenue):
 * everything a pack can register, without the id. `intermediatePack` joins
 * the parts, so each area keeps its blocks, directives, settings, checks
 * and rules in its own folder.
 *
 * A copy of the finance pack's helper of the same name, which that pack
 * doesn't export. Both copies can give way to one in core later.
 */
export type PackPart = Omit<Pack, "id">;

const LISTS = ["settings", "checks", "blocks", "directives", "visuals", "bookRules", "modelRules"] as const;

/** Joins parts into one pack, keeping each list in part order. */
export function joinParts(id: string, parts: readonly PackPart[]): Pack {
  const pack: Pack = { id };
  for (const key of LISTS) {
    const items = parts.flatMap((p) => (p[key] ?? []) as readonly unknown[]);
    if (items.length) (pack as unknown as Record<string, unknown>)[key] = items;
  }
  return pack;
}
