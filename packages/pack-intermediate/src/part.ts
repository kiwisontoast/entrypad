import type { Account, Pack } from "@entrypad/core";

/**
 * A pack with the accounts it adds to the default chart (decision 31,
 * `Pack.accounts`, which core gains on the `core-groundwork` branch for
 * 0.2.0). Until this branch is rebased onto it, the field is spelled out
 * here; afterwards this type is simply `Pack`.
 */
export type PackWithAccounts = Pack & { accounts?: readonly Account[] };

/**
 * One area of the intermediate pack (leases, bonds, deferred tax, revenue):
 * everything a pack can register, without the id. `intermediatePack` joins
 * the parts, so each area keeps its accounts, blocks, directives, settings,
 * checks and rules in its own folder.
 *
 * Adapted from the finance pack's helper of the same name, which that pack
 * doesn't export, with accounts added. Both can give way to one in core.
 */
export type PackPart = Omit<PackWithAccounts, "id">;

const LISTS = ["accounts", "settings", "checks", "blocks", "directives", "visuals", "bookRules", "modelRules"] as const;

/** Joins parts into one pack, keeping each list in part order. */
export function joinParts(id: string, parts: readonly PackPart[]): PackWithAccounts {
  const pack: PackWithAccounts = { id };
  for (const key of LISTS) {
    const items = parts.flatMap((p) => (p[key] ?? []) as readonly unknown[]);
    if (items.length) (pack as unknown as Record<string, unknown>)[key] = items;
  }
  return pack;
}
