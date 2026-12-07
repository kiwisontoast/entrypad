/**
 * The packs the plugin registers with core before any block is drawn.
 *
 * To add the corporate finance pack once its visuals reach
 * `@entrypad/markdown`'s `blockVisuals`, add `@entrypad/pack-finance` to
 * this app's dependencies and register it here:
 *
 *     import { registerPack } from "@entrypad/core";
 *     import { financePack } from "@entrypad/pack-finance";
 *     registerPack(financePack);
 *
 * Registration is global to the plugin's bundle, which Obsidian loads
 * afresh each time the plugin is turned on, so nothing needs undoing on
 * unload. Registering the same pack twice replaces it.
 */
export function registerPacks(): void {
  // No packs yet.
}
