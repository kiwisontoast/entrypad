/**
 * Lessee classification (decision 35): the five tests of ASC 842-10-25-2,
 * run on whatever facts the lease line gives.
 *
 * (a) ownership transfers by the end of the term (`transfers-ownership`);
 * (b) a purchase option the lessee is reasonably certain to exercise
 *     (`purchase-option`);
 * (c) the term is a major part of the asset's remaining economic life
 *     (`life`): term × 10,000 ≥ `lease.majorPart` × life, compared exactly;
 * (d) the present value of the payments is substantially all of the fair
 *     value (`fair-value`): PV × 10,000 ≥ `lease.substantiallyAll` × fair
 *     value, the present value an exact fraction;
 * (e) the asset is so specialised it has no alternative use to the lessor
 *     (`specialized`).
 *
 * Meeting any one makes a finance lease; otherwise it is operating. A
 * `type` the line states wins, since classification is a judgement, and the
 * `lease-classification` hint says when it disagrees with the tests. The
 * 75% and 90% defaults are the bright lines ASC 842-10-55-2 calls one
 * reasonable approach (as PwC's and EY's guides read it).
 */
import { compare, cents, formatDecimal, fraction, mul } from "../rates.js";
import type { Fraction } from "../rates.js";
import type { Lease, LeaseType } from "./read.js";

/** One ratio test: the share (exact), whether it reaches the threshold, and the threshold in basis points. */
export interface RatioTest {
  share: Fraction;
  threshold: number;
  met: boolean;
}

export interface LeaseClassification {
  /** (a) and (b) and (e): the facts as flags. */
  transfersOwnership: boolean;
  purchaseOption: boolean;
  specialized: boolean;
  /** (c), when the line gives a life. */
  term?: RatioTest;
  /** (d), when the line gives a fair value. */
  presentValue?: RatioTest;
  /** Whether the line gave any fact to test: a life, a fair value or one of the flags. */
  tested: boolean;
  /** What the tests say. */
  classifiedAs: LeaseType;
  /** What the line states, if anything. */
  stated?: LeaseType;
  /** The classification in force: the stated one, or else the tests'. */
  type: LeaseType;
}

/** The thresholds, in basis points. */
export interface ClassifyOptions {
  majorPart: number;
  substantiallyAll: number;
}

const ratio = (num: Fraction, den: Fraction, threshold: number): RatioTest => {
  const share = fraction(num.num * den.den, num.den * den.num);
  // share ≥ threshold / 10,000, exactly.
  return { share, threshold, met: compare(mul(share, cents(10_000)), cents(threshold)) >= 0 };
};

/**
 * Classifies a lease. `presentValue` is the exact present value of every
 * payment (the one at commencement included) and of the purchase option,
 * from the schedule.
 */
export function classifyLease(lease: Lease, presentValue: Fraction, options: ClassifyOptions): LeaseClassification {
  const term = lease.life !== undefined ? ratio(fraction(lease.term), fraction(lease.life), options.majorPart) : undefined;
  const pv = lease.fairValue !== undefined ? ratio(presentValue, fraction(lease.fairValue), options.substantiallyAll) : undefined;
  const transfersOwnership = !!lease.transfersOwnership;
  const purchaseOption = lease.purchaseOption !== undefined;
  const specialized = !!lease.specialized;
  const tested = term !== undefined || pv !== undefined || transfersOwnership || purchaseOption || specialized;
  const classifiedAs: LeaseType = transfersOwnership || purchaseOption || specialized || term?.met || pv?.met ? "finance" : "operating";
  return {
    transfersOwnership,
    purchaseOption,
    specialized,
    ...(term && { term }),
    ...(pv && { presentValue: pv }),
    tested,
    classifiedAs,
    ...(lease.type && { stated: lease.type }),
    type: lease.type ?? classifiedAs,
  };
}

/**
 * A share as a percentage to a hundredth (96.52%), rounded half up, except
 * that a share just under its threshold never shows as the threshold: 89.996%
 * against 90% shows as 89.99%, so the figure never contradicts the test.
 */
export function formatShare(test: RatioTest): string {
  const hundredths = fraction(test.share.num * 10_000n, test.share.den);
  let text = formatDecimal(hundredths, 0);
  if (!test.met && Number(text) >= test.threshold) text = String(test.threshold - 1);
  const n = Number(text);
  return `${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}%`;
}

/** The threshold as a percentage with no trailing zeros: 75%. */
const thresholdText = (bp: number) => `${bp / 100}%`;

/** A sentence for one ratio test, as the classification hint and the visual say it. */
export function describeTest(which: "term" | "presentValue", test: RatioTest): string {
  const what = which === "term" ? "The lease term is" : "The present value of the payments is";
  const of = which === "term" ? "of the asset's remaining economic life" : "of the fair value";
  const side = test.met ? `at or above ${thresholdText(test.threshold)}` : `below ${thresholdText(test.threshold)}`;
  return `${what} ${formatShare(test)} ${of}, ${side}`;
}

/** The ASC 842-10-25-2 paragraph letter of each test. */
export const TEST_PARAGRAPH = { transfersOwnership: "a", purchaseOption: "b", term: "c", presentValue: "d", specialized: "e" } as const;
