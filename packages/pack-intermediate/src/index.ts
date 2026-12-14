import { bondPart } from "./bond/part.js";
import { leasePart } from "./lease/part.js";
import { joinParts } from "./part.js";
import type { PackWithAccounts } from "./part.js";
import { revenuePart } from "./revenue/part.js";
import { taxPart } from "./tax/part.js";

/**
 * The intermediate accounting pack. Register it once, before reading any
 * text:
 *
 *     registerPack(intermediatePack);
 *
 * Its exact arithmetic (basis points, BigInt fractions, rounding once) is
 * the finance pack's, imported from `@entrypad/pack-finance`.
 */
export const intermediatePack: PackWithAccounts = joinParts("intermediate", [leasePart, bondPart, taxPart, revenuePart]);

export { intermediateAccounts } from "./accounts.js";
