import type { PackPart } from "../part.js";
import { varianceAccounts } from "./accounts.js";

/** Standard costs and variances: the `standard-cost` block, its checks and settings, the variance accounts, and `show variances`. */
export const variancePart: PackPart = {
  accounts: varianceAccounts,
};
