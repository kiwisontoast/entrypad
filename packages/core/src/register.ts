import { diagnosticCodes } from "./diagnostics.js";
import { addPack } from "./packs.js";
import type { Pack } from "./packs.js";
import { visuals } from "./parse/parse.js";
import { settingsSpec } from "./settings.js";

/**
 * Registers a pack, or replaces the one registered under the same id, so
 * its blocks, directives, visuals, settings, checks and rules work
 * everywhere. Call it once, before reading any text. Throws if the pack
 * would take a name core or another pack already uses.
 */
export function registerPack(pack: Pack): void {
  addPack(pack, { settings: settingsSpec.map((s) => s.key), checks: diagnosticCodes, visuals });
}
