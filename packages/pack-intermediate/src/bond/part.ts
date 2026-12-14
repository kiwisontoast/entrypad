import { bondAccounts } from "../accounts.js";
import type { PackPart } from "../part.js";

/** Bonds in books, issuer side: the `bond` directive, effective interest schedules, retirement, the bond checks, and `show bond`. */
export const bondPart: PackPart = {
  accounts: bondAccounts,
};
