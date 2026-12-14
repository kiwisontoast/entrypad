/**
 * Retiring bonds before maturity, in whole or in part.
 *
 * On a retirement date the carrying amount of the bonds outstanding is the
 * period's opening carrying amount plus the amortisation to that date, pro
 * rata by day count. The carrying amount of the face retired is that times
 * the face retired over the face outstanding, rounded once, and the gain or
 * loss is it less the price paid, excluding accrued interest (ASC
 * 470-50-40-2).
 *
 * The bonds that remain are a proportionate slice of the issue: for the
 * rest of the period they take their share of the period's
 * amortisation (the period's whole amortisation times the face remaining
 * over the face at the period's start, times the part of the period left)
 * and the coupon on their own face, each rounded once; from the next coupon
 * date the schedule carries on from their carrying amount and face at the
 * same effective rate, the final period absorbing any rounding.
 */
import { cents, fraction, mul, roundHalfUp, sub } from "../rates.js";
import type { Fraction } from "../rates.js";
import type { Bond } from "./read.js";
import { couponPayment } from "./rate.js";
import type { BondRetirement, BondRow, DayCount } from "./schedule.js";
import { periodFraction } from "./schedule.js";

/** A retirement with what the stretch of the period before it recognised. */
export type RetirementInPeriod = BondRetirement & { stretch: { coupon: number; amortization: number; unearned: number } };

interface PeriodState {
  bond: Bond;
  /** The period so far; its coupon, amortisation and retired figures grow as retirements are taken. */
  row: BondRow;
  perYear: number;
  dayCount: DayCount;
  /** The retirements dated in the period, in date order, each with its place on the line. */
  retirements: readonly { face: number; on: string; price: number; index: number }[];
  /** Accrued interest buyers paid at issue not yet taken off interest expense. */
  unearned: number;
}

/**
 * Takes a period's retirements in date order. Returns each with its
 * figures, and the face, carrying amount and fraction of the period
 * reached after the last of them.
 */
export function applyRetirements({ bond, row, perYear, dayCount, retirements, unearned }: PeriodState): {
  retirements: RetirementInPeriod[];
  face: number;
  carrying: number;
  at: Fraction;
} {
  let face = row.openingFace;
  let carrying = row.opening;
  let at = fraction(0);
  let couponToDate = 0;
  let amortizationToDate = 0;
  let toTakeOff = unearned;
  const out: RetirementInPeriod[] = [];
  for (const r of retirements) {
    if (face <= 0) break;
    const f = periodFraction(row.start, row.date, r.on, perYear, dayCount);
    const stretch = sub(f, at);
    const couponPart = roundHalfUp(mul(cents(couponPayment(face, bond.coupon, perYear)), stretch));
    const amortPart = roundHalfUp(mul(fraction(BigInt(row.periodAmortization) * BigInt(face), BigInt(row.openingFace)), stretch));
    couponToDate += couponPart;
    amortizationToDate += amortPart;
    const before = carrying + amortPart;
    const retiring = Math.min(r.face, face);
    const retiredCarrying = roundHalfUp(fraction(BigInt(before) * BigInt(retiring), BigInt(face)));
    out.push({
      index: r.index,
      period: row.number,
      date: r.on,
      face: retiring,
      price: r.price,
      at: f,
      outstanding: face,
      carrying: before,
      retiredCarrying,
      couponToDate,
      amortizationToDate,
      interestToDate: couponToDate + amortizationToDate - unearned,
      gain: retiredCarrying - r.price,
      stretch: { coupon: couponPart, amortization: amortPart, unearned: toTakeOff },
    });
    toTakeOff = 0;
    row.coupon += couponPart;
    row.amortization += amortPart;
    row.retired += retiredCarrying;
    carrying = before - retiredCarrying;
    face -= retiring;
    at = f;
  }
  return { retirements: out, face, carrying, at };
}
