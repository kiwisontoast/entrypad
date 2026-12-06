import type { PackPart } from "../part.js";
import { dcfRules } from "./checks.js";
import { modelReader } from "./read.js";
import { dcfChecks, dcfSettingSpecs } from "./settings.js";

/** Discounted cash flow models: the `model` block, its checks and settings, and `show dcf`. */
export const dcfPart: PackPart = {
  settings: dcfSettingSpecs,
  checks: dcfChecks,
  blocks: [modelReader],
  visuals: ["dcf"],
  modelRules: dcfRules,
};
