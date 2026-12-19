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

export { formatLease, formatMonths, leaseLineChanges, leaseReader, leasesOf, leaseValueSpans, leaseWords, MAX_TERM as MAX_LEASE_TERM, readMonths, withLease } from "./lease/read.js";
export type { Lease, LeaseFrequency, LeaseSpans, LeaseTiming, LeaseType } from "./lease/read.js";
export { classifyLease, describeTest, formatShare } from "./lease/classify.js";
export type { ClassifyOptions, LeaseClassification, RatioTest } from "./lease/classify.js";
export {
  accrued as accruedInterest,
  accruedAt,
  commencementFigures,
  daysGone,
  fitsLease,
  isShortTerm,
  MAX_CENTS as MAX_LEASE_CENTS,
  roundDiv,
  leasePayments,
  leasePortions,
  leasePresentValue,
  leaseSchedule,
  leaseYears,
  MONTHS_PER_PERIOD,
  periodicRate,
  periodsOf as leasePeriods,
  PERIODS_PER_YEAR,
  spread,
  yearPayments,
} from "./lease/schedule.js";
export type { CommencementFigures, LeasePortions, LeaseRow, LeaseSchedule, LeaseYear, ScheduleOptions } from "./lease/schedule.js";
export { classificationMessage, leaseAccountIds, leaseClassificationRule, leaseMismatch, leaseWindows } from "./lease/check.js";
export { FINANCE_CURRENT as FINANCE_LEASE_CURRENT, leaseBalanceSheetParts, OPERATING_CURRENT as OPERATING_LEASE_CURRENT } from "./lease/balanceSheet.js";
export type { LeaseAccountIds } from "./lease/check.js";
export { leaseSettings, leaseSettingSpecs } from "./lease/settings.js";
export type { LeaseSettings } from "./lease/settings.js";

export { bondAccountIds, bondLineChanges, bondReader, bondsOf, bondValueSpans, formatBond, MAX_TERM as MAX_BOND_TERM, withBond } from "./bond/read.js";
export type { Bond, BondPayments, BondRetire } from "./bond/read.js";
export { accruedAtIssue, annualRate, bondAt, bondPrice, bondRate, bondSchedule, couponDate, maturityOf, periodFraction } from "./bond/schedule.js";
export type { BondAtOptions, BondEvent, BondMethod, BondOptions, BondPosition, BondRetirement, BondRow, BondSchedule, DayCount } from "./bond/schedule.js";
export { couponPayment, priceFromYield, solveRate } from "./bond/rate.js";
export { bondMismatch, bondStraightLine, bondWindows } from "./bond/check.js";
export { bondSettings, bondSettingSpecs } from "./bond/settings.js";
export type { BondSettings } from "./bond/settings.js";

export { deferredTaxAllowance, deferredTaxMismatch } from "./tax/check.js";
export { bookPretaxIncome, deferredTax, deferredTaxForShow, deferredTaxIfSafe, deferredTaxModels, effectiveRate, formatRatio, rateAt } from "./tax/deferred.js";
export type { DeferredBalances, DeferredTaxResult, DeferredTaxYear, DifferenceYear, MeasuredReversal } from "./tax/deferred.js";
export { balanceAt, bookDepreciationByYear, differenceTracks, reversalSchedule, taxDepreciation } from "./tax/differences.js";
export type { DepreciationYear, DifferenceTrack, Reversal } from "./tax/differences.js";
export { deferredTaxChanges } from "./tax/edit.js";
export { MACRS_TABLE_A1, macrsAmounts } from "./tax/macrs.js";
export type { MacrsClass } from "./tax/macrs.js";
export { deferredTaxReader, MAX_TAX_YEARS } from "./tax/read.js";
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
export { taxSettings } from "./tax/settings.js";

export { allocate, largestRemainder, residualSsp } from "./revenue/allocate.js";
export type { ObligationAllocation } from "./revenue/allocate.js";
export { contractDates, contractFigures, monthEnds } from "./revenue/balances.js";
export type { ContractFigures, ContractPosition } from "./revenue/balances.js";
export { contractChanges } from "./revenue/edit.js";
export { autoMethod, expectedValue, methodOf, mostLikely, outcomesOf, transactionPrice } from "./revenue/price.js";
export type { TransactionPrice, VariableEstimate } from "./revenue/price.js";
export { contractLineWords, contractReader } from "./revenue/read.js";
export type { ContractInputs, Movement, Obligation, Outcome, ProgressPoint, Satisfaction, Variable, VariableMethod } from "./revenue/read.js";
export { firstDateOf, lastDateOf, monthsStarted, recognizedBy, satisfiedShare } from "./revenue/recognize.js";
export { revenueSettings } from "./revenue/settings.js";
export type { RevenueOptions } from "./revenue/settings.js";
export { contractForShow } from "./revenue/show.js";
