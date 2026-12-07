import type { PackPart } from "../part.js";
import { projectReader } from "./read.js";
import { projectChecks, projectRules, projectSettingSpecs } from "./settings.js";

/** Single projects: the `project` block (NPV, IRR, payback), its checks and settings, and `show npv`. */
export const projectPart: PackPart = {
  settings: projectSettingSpecs,
  checks: projectChecks,
  blocks: [projectReader],
  visuals: ["npv"],
  modelRules: projectRules,
};
