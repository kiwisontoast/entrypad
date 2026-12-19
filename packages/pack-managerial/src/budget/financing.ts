/**
 * The line of credit in a cash budget: drawn at the start of
 * a period, in multiples, just enough to end the period at or above the
 * minimum cash balance; repaid at the end of a period from cash above the
 * minimum, oldest borrowing first, never in the period it was drawn.
 *
 * Two interest conventions (`budget.interest`):
 *
 * - `each-period`: interest is paid every period on the balance outstanding
 *   during it, at the annual rate over the number of periods in the year.
 * - `with-repayment`: simple interest on each repayment, from the start of
 *   the period it was borrowed to the end of the period it is repaid, paid
 *   with it; interest on what is still owed is accrued at year end.
 *
 * Every figure is integer cents in the budget's unit (whole dollars by
 * default): interest is worked out exactly and rounded once per period.
 */
import { add, cents, div, formatPercent, fraction, mul, rate, RATE_SCALE, sub, sum } from "../exact.js";
import type { Fraction, Rate } from "../exact.js";
import { roundTo } from "../footing.js";
import type { Unit } from "../footing.js";

export interface CreditTerms {
  /** Annual interest rate. */
  rate: Rate;
  /** What borrowing comes in, and repayments too when `repayInMultiples` is on: integer cents, a whole number of units. */
  multiple: number;
  /** Periods in the year: 4 or 12. */
  periods: number;
  /** The cash balance to keep. Without one, nothing is borrowed or repaid, though interest on an opening loan still runs. */
  minimum?: number;
  convention: "each-period" | "with-repayment";
  repayInMultiples: boolean;
  unit: Unit;
  /** A loan outstanding at the start of the year, treated as drawn at the start of the first period. */
  opening: number;
}

/** What the line of credit does in one period. Every figure is integer cents, zero or more. */
export interface FinancingStep {
  borrowing: number;
  repayment: number;
  /** Interest paid in the period. */
  interest: number;
}

interface Tranche {
  /** The period it was drawn at the start of, from 0. */
  period: number;
  principal: number;
}

/** The smallest multiple of `step` at or above an exact amount. */
function ceilMultiple(amount: Fraction, step: number): number {
  const q = div(amount, cents(step));
  const whole = q.num >= 0n ? (q.num + q.den - 1n) / q.den : -(-q.num / q.den);
  return Number(whole) * step;
}

/**
 * A line of credit, period by period. Call `step` once per period in order
 * with the period's excess (or deficiency) of cash; then `balance` and
 * `accrued` give the year-end figures.
 */
export function lineOfCredit(terms: CreditTerms) {
  const tranches: Tranche[] = terms.opening ? [{ period: 0, principal: terms.opening }] : [];
  const perPeriod = div(rate(terms.rate), fraction(terms.periods));
  // The reader refuses such a rate; without this guard the borrowing search could never finish.
  if (terms.rate >= RATE_SCALE * terms.periods) throw new RangeError(`A line of credit can't charge 100% a period or more: ${formatPercent(terms.rate)} a year`);
  const round = (x: Fraction) => roundTo(x, terms.unit);
  const size = terms.unit === "cent" ? 1 : 100;
  const balance = () => tranches.reduce((a, t) => a + t.principal, 0);
  /** Each-period interest on a balance for one period. */
  const periodInterest = (principal: number) => round(mul(cents(principal), perPeriod));
  /** With-repayment interest on repaying `amount`, oldest borrowing first, at the end of period k: exact. */
  const repaymentInterest = (amount: number, k: number): Fraction => {
    let left = amount;
    const parts: Fraction[] = [];
    for (const t of tranches) {
      if (left <= 0) break;
      const portion = Math.min(left, t.principal);
      parts.push(mul(mul(cents(portion), rate(terms.rate)), fraction(k - t.period + 1, terms.periods)));
      left -= portion;
    }
    return sum(parts);
  };
  /** Takes repaid principal off the oldest borrowing first. */
  const repay = (amount: number) => {
    let left = amount;
    while (left > 0 && tranches.length) {
      const t = tranches[0]!;
      const portion = Math.min(left, t.principal);
      t.principal -= portion;
      left -= portion;
      if (t.principal === 0) tranches.shift();
    }
  };

  function eachPeriod(k: number, excess: number): FinancingStep {
    const owed = balance();
    const min = terms.minimum;
    if (min === undefined) return { borrowing: 0, repayment: 0, interest: periodInterest(owed) };
    if (excess - periodInterest(owed) < min) {
      // Borrow B so that E + B - interest on (L + B) reaches the minimum: start
      // from the smallest multiple at or above (min - E + L r) / (1 - r) and
      // step up, since rounding the interest can leave it a little short.
      const start = div(add(sub(cents(min), cents(excess)), mul(cents(owed), perPeriod)), sub(fraction(1), perPeriod));
      let borrowing = Math.max(terms.multiple, ceilMultiple(start, terms.multiple));
      while (excess + borrowing - periodInterest(owed + borrowing) < min) borrowing += terms.multiple;
      tranches.push({ period: k, principal: borrowing });
      return { borrowing, repayment: 0, interest: periodInterest(owed + borrowing) };
    }
    const interest = periodInterest(owed);
    const room = Math.min(owed, excess - interest - min);
    // The whole balance can always be repaid; otherwise in multiples, when that setting is on.
    const repayment = room >= owed ? owed : terms.repayInMultiples ? Math.floor(room / terms.multiple) * terms.multiple : room;
    repay(Math.max(0, repayment));
    return { borrowing: 0, repayment: Math.max(0, repayment), interest };
  }

  function withRepayment(k: number, excess: number): FinancingStep {
    const owed = balance();
    const min = terms.minimum;
    if (min === undefined) return { borrowing: 0, repayment: 0, interest: 0 };
    if (excess < min) {
      const borrowing = Math.max(terms.multiple, ceilMultiple(cents(min - excess), terms.multiple));
      tranches.push({ period: k, principal: borrowing });
      return { borrowing, repayment: 0, interest: 0 };
    }
    if (!owed) return { borrowing: 0, repayment: 0, interest: 0 };
    const room = excess - min;
    const cost = (amount: number) => amount + round(repaymentInterest(amount, k));
    let repayment = 0;
    if (cost(owed) <= room) repayment = owed;
    else {
      // The largest number of steps (multiples, or units of money) whose principal and interest fit.
      // Cost only rises with the amount, so a binary search finds it in a few dozen tries.
      const step = terms.repayInMultiples ? terms.multiple : size;
      let lo = 0;
      let hi = Math.floor(Math.min(owed, room) / step);
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (cost(mid * step) <= room) lo = mid;
        else hi = mid - 1;
      }
      repayment = lo * step;
    }
    const interest = repayment ? round(repaymentInterest(repayment, k)) : 0;
    repay(repayment);
    return { borrowing: 0, repayment, interest };
  }

  return {
    step: (k: number, excess: number): FinancingStep => (terms.convention === "each-period" ? eachPeriod(k, excess) : withRepayment(k, excess)),
    /** The principal still owed. */
    balance,
    /** Interest owed at year end on what is still borrowed (with-repayment only), rounded once. */
    accrued: (): number =>
      terms.convention === "each-period"
        ? 0
        : round(sum(tranches.map((t) => mul(mul(cents(t.principal), rate(terms.rate)), fraction(terms.periods - t.period, terms.periods))))),
  };
}
