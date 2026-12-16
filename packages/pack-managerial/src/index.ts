import type { Pack } from "@entrypad/core";
import { budgetPart } from "./budget/part.js";
import { cvpPart } from "./cvp/part.js";
import { jobPart } from "./job/part.js";
import { joinParts } from "./part.js";
import { variancePart } from "./variance/part.js";

/**
 * The managerial accounting pack. Register it once, before reading any text:
 *
 *     registerPack(managerialPack);
 *
 * It can be registered beside the finance pack; the two use different
 * keywords, settings, checks and visuals.
 */
export const managerialPack: Pack = joinParts("managerial", [cvpPart, budgetPart, jobPart, variancePart]);
