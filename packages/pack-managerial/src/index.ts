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

// Cost-volume-profit.
export { approx, cvpFigures, formatUnits, roundNumberAbove, shownUnits, unitPlaces } from "./cvp/cvp.js";
export type { CvpFigures, CvpLevel, CvpPart, CvpPoint, CvpProductFigures, CvpStatementColumn } from "./cvp/cvp.js";
export { cvpChanges, writeMix, writeUnitAmount } from "./cvp/edit.js";
export { cvpReader, mixBasisOf } from "./cvp/read.js";
export type { CvpInputs, CvpProduct, CvpSales, MixBasis } from "./cvp/read.js";
export { cvpSettings } from "./cvp/settings.js";
export type { CvpChartKind, CvpSettings, UnitRounding } from "./cvp/settings.js";
export { cvpForShow } from "./cvp/show.js";
