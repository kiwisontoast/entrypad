import { bondAccounts } from "../accounts.js";
import { notReadYet } from "../part.js";
import type { PackPart } from "../part.js";
import { bondKeyword } from "./keyword.js";

/** Bonds in books, issuer side: the `bond` directive, effective interest schedules, retirement, the bond checks, and `show bond`. */
export const bondPart: PackPart = {
  accounts: bondAccounts,
  // Milestone 3 replaces `read` with the bond reader, keeping `bondKeyword`.
  directives: [{ ...bondKeyword, read: notReadYet(bondKeyword, "Bond lines") }],
};
