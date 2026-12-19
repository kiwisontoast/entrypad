import type { Pack } from "@entrypad/core";
import { bondPart } from "./bond/part.js";
import { leasePart } from "./lease/part.js";
import { joinParts } from "./part.js";
import { revenuePart } from "./revenue/part.js";
import { taxPart } from "./tax/part.js";

/**
 * The intermediate accounting pack. Register it once, before reading any
 * text:
 *
 *     registerPack(intermediatePack);
 *
 * Its exact arithmetic (basis points, BigInt fractions, rounding once) is
 * core's, imported from `@entrypad/core/exact`.
 */
export const intermediatePack: Pack = joinParts("intermediate", [leasePart, bondPart, taxPart, revenuePart]);

export { intermediateAccounts } from "./accounts.js";

export { leasesOf } from "./lease/read.js";
export type { Lease, LeaseFrequency, LeaseSpans, LeaseTiming, LeaseType } from "./lease/read.js";
export { formatShare } from "./lease/classify.js";
export type { ClassifyOptions, LeaseClassification, RatioTest } from "./lease/classify.js";
export { leasePortions, leaseSchedule } from "./lease/schedule.js";
export type { CommencementFigures, LeasePortions, LeaseRow, LeaseSchedule, LeaseYear, ScheduleOptions } from "./lease/schedule.js";
export type { LeaseAccountIds } from "./lease/check.js";
export { leaseSettings } from "./lease/settings.js";
export type { LeaseSettings } from "./lease/settings.js";

export { bondsOf } from "./bond/read.js";
export type { Bond, BondPayments, BondRetire } from "./bond/read.js";
export { bondAt, bondSchedule } from "./bond/schedule.js";
export type { BondAtOptions, BondEvent, BondMethod, BondOptions, BondPosition, BondRetirement, BondRow, BondSchedule, DayCount } from "./bond/schedule.js";
export { bondSettings } from "./bond/settings.js";
export type { BondSettings } from "./bond/settings.js";

export { deferredTax, effectiveRate, formatRatio } from "./tax/deferred.js";
export type { DeferredBalances, DeferredTaxResult, DeferredTaxYear, DifferenceYear, MeasuredReversal } from "./tax/deferred.js";
export type { DepreciationYear, DifferenceTrack, Reversal } from "./tax/differences.js";
export { deferredTaxChanges } from "./tax/edit.js";
export type { MacrsClass } from "./tax/macrs.js";
export type {
  DeferredTaxInputs,
  DepreciationDifference,
  ListedDifference,
  PermanentDifference,
  PretaxIncome,
  TaxAccounts,
  TaxMethod,
  TaxRate,
  TemporaryDifference,
  YearAmounts,
} from "./tax/read.js";

export type { ObligationAllocation } from "./revenue/allocate.js";
export { contractFigures } from "./revenue/balances.js";
export type { ContractFigures, ContractPosition } from "./revenue/balances.js";
export { contractChanges } from "./revenue/edit.js";
export type { TransactionPrice, VariableEstimate } from "./revenue/price.js";
export type { ContractInputs, Movement, Obligation, Outcome, ProgressPoint, Satisfaction, Variable, VariableMethod } from "./revenue/read.js";
export { revenueSettings } from "./revenue/settings.js";
export type { RevenueOptions } from "./revenue/settings.js";
