import { bondAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";
import { bondMismatch, bondStraightLine } from "./check.js";
import { bondReader } from "./read.js";
import { bondChecks, bondSettingSpecs } from "./settings.js";

/** Bonds in books, issuer side: the `bond` directive, effective interest schedules, retirement, the bond checks, and `show bond`. */
export const bondPart: PackPart = {
  accounts: bondAccounts,
  settings: bondSettingSpecs,
  checks: bondChecks,
  directives: [bondReader],
  visuals: ["bond"],
  bookRules: [bondMismatch, bondStraightLine],
};
