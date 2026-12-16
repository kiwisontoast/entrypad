import { registerPack } from "@entrypad/core";
import { registerBlockVisuals } from "@entrypad/markdown";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import { managerialPack } from "@entrypad/pack-managerial";
import { managerialVisuals } from "@entrypad/pack-managerial/react";

/**
 * The packs the plugin registers before any block is drawn: each pack with
 * core, so its blocks and lines are read and checked, and its visuals with
 * `@entrypad/markdown`, so a `show` line can draw them (`show dcf`,
 * `show npv`, `show loan` for the corporate finance pack; `show lease`,
 * `show bond`, `show deferred-tax`, `show contract` for the intermediate
 * accounting pack; `show cvp`, `show budget`, `show flexible-budget`,
 * `show job-costs` and `show variances` for the managerial pack).
 *
 * Registration is global to the plugin's bundle, which Obsidian loads
 * afresh each time the plugin is turned on, so nothing needs undoing on
 * unload. Registering the same pack twice replaces it.
 */
export function registerPacks(): void {
  registerPack(financePack);
  registerBlockVisuals(financeVisuals);
  registerPack(intermediatePack);
  registerBlockVisuals(intermediateVisuals);
  registerPack(managerialPack);
  registerBlockVisuals(managerialVisuals);
}
