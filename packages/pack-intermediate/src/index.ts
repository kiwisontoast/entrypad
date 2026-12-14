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
 * the finance pack's, imported from `@entrypad/pack-finance`.
 */
export const intermediatePack: Pack = joinParts("intermediate", [leasePart, bondPart, taxPart, revenuePart]);

export { intermediateAccounts } from "./accounts.js";

export { formatLease, formatMonths, leaseLineChanges, leaseReader, leasesOf, leaseValueSpans, leaseWords, MAX_TERM as MAX_LEASE_TERM, readMonths, withLease } from "./lease/read.js";
export type { Lease, LeaseFrequency, LeaseSpans, LeaseTiming, LeaseType } from "./lease/read.js";
export { classifyLease, describeTest, formatShare } from "./lease/classify.js";
export type { ClassifyOptions, LeaseClassification, RatioTest } from "./lease/classify.js";
export {
  accrued as accruedInterest,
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
export type { LeaseAccountIds } from "./lease/check.js";
export { leaseSettings, leaseSettingSpecs } from "./lease/settings.js";
export type { LeaseSettings } from "./lease/settings.js";

export { bondAccountIds, bondLineChanges, bondReader, bondsOf, bondValueSpans, formatBond, MAX_TERM as MAX_BOND_TERM, withBond } from "./bond/read.js";
export type { Bond, BondPayments, BondRetire } from "./bond/read.js";
export { accruedAtIssue, annualRate, bondAt, bondPrice, bondRate, bondSchedule, couponDate, maturityOf, periodFraction } from "./bond/schedule.js";
export type { BondEvent, BondMethod, BondOptions, BondPosition, BondRetirement, BondRow, BondSchedule, DayCount } from "./bond/schedule.js";
export { couponPayment, priceFromYield, solveRate } from "./bond/rate.js";
export { bondMismatch, bondStraightLine, bondWindows } from "./bond/check.js";
export { bondSettings, bondSettingSpecs } from "./bond/settings.js";
export type { BondSettings } from "./bond/settings.js";
