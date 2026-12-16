import type { PackPart } from "../part.js";
import { cvpRules } from "./checks.js";
import { cvpReader } from "./read.js";
import { cvpChecks, cvpSettingSpecs } from "./settings.js";

/** Cost-volume-profit: the `cvp` block (break-even, target profit, margin of safety, operating leverage, sales mix), its checks and settings, and `show cvp`. */
export const cvpPart: PackPart = {
  settings: cvpSettingSpecs,
  checks: cvpChecks,
  blocks: [cvpReader],
  visuals: ["cvp"],
  modelRules: cvpRules,
};
