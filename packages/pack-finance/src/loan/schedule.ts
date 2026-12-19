/**
 * Loan schedules: level payments, worked out exactly.
 *
 * The loan is taken out on its `from` date and the first payment falls one
 * period later, on the same day of the month (the month's last day when
 * it is shorter). The periodic rate is the annual rate over 12 for monthly
 * payments, as `PMT(rate/12, n, pv)` uses it, and the annual rate for annual
 * ones. The level payment is PMT as an exact fraction, rounded once to the
 * cent, half up. Each period's interest is the opening balance times the
 * periodic rate, rounded half up to the cent; the principal repaid is the
 * payment less that interest. The final payment pays off what is left plus
 * that period's interest, so it absorbs the rounding. At a zero rate each
 * payment is the principal over the number of payments, rounded half up,
 * with the last taking what is left.
 *
 * To cross-check a schedule in Excel or Google Sheets, for a loan of P at
 * an annual rate R (as a decimal) over n monthly payments:
 *
 *     Payment:              =ROUND(PMT(R/12, n, -P), 2)
 *     Interest, period k:   =ROUND(IPMT(R/12, k, n, -P), 2)
 *     Principal, period k:  =ROUND(PPMT(R/12, k, n, -P), 2)
 *
 * The payment agrees to the cent (apart from the rare loans where rounding
 * up would repay the loan early; see loanSchedule). IPMT and PPMT assume
 * every payment is the exact level payment, unrounded, and follow the
 * balance those payments leave, while this schedule pays the rounded
 * payment and rounds each period's interest on the balance actually owed.
 * So interest usually agrees with ROUND(IPMT) but can differ by a cent even
 * when the balances agree to the cent, since IPMT works on the unrounded
 * balance (6,000 at 6.5% paid annually over 30 years: payment 2's balance
 * is 5,930.54 here and 5,930.5353 on the exact payments, so its interest is
 * 385.49 here and 385.48 by ROUND(IPMT)). Principal can differ
 * by cents, and the difference builds up over the term until the final
 * payment absorbs it all (on 300,000 at 6.5%
 * over 360 months the final payment's principal is 4.68 more than
 * ROUND(PPMT) gives, and the payment 4.71 more than the others).
 */
import { daysInMonth } from "@entrypad/core";
import { fraction, MAX_CENTS, roundHalfUp, roundIfSafe } from "@entrypad/core/exact";
import type { Fraction, Rate } from "@entrypad/core/exact";
import type { Loan } from "./loan.js";

/** One payment. Amounts are integer cents. */
export interface LoanRow {
  /** 1 for the first payment. */
  number: number;
  /** ISO date of the payment. */
  date: string;
  /** Balance owed before the payment. */
  opening: number;
  payment: number;
  interest: number;
  principal: number;
  /** Balance owed after the payment. */
  closing: number;
}

export interface LoanSchedule {
  loan: Loan;
  /** The number of payments. */
  periods: number;
  /** The periodic rate as an exact fraction: 6% paid monthly is 1/200. */
  periodicRate: Fraction;
  /** The level payment, in cents; the final payment may differ by the rounding. */
  payment: number;
  rows: LoanRow[];
  totalPayments: number;
  totalInterest: number;
  /** The balance split into its current and long-term portions, when the schedule was asked for them at a date. */
  portions?: LoanPortions;
}

/**
 * A loan's balance at a date, split as a balance sheet would split it: the
 * principal of the payments due within the next 12 months (the current
 * portion) and the rest (the long-term portion). Integer cents, from the
 * exact schedule. A view only: the statements are unchanged.
 */
export interface LoanPortions {
  /** ISO date the split is made at. */
  asOf: string;
  /** Principal still owed after the payments made on or before `asOf`. */
  balance: number;
  /** Principal of the payments dated after `asOf` and up to 12 months after it. */
  current: number;
  longTerm: number;
}

/** The date 12 months after an ISO date: the same day, or the month's last day when it is shorter (29 February to 28 February). */
function yearAfter(iso: string): string {
  const y = +iso.slice(0, 4) + 1;
  const m = +iso.slice(5, 7);
  const d = Math.min(+iso.slice(8, 10), daysInMonth(y, m));
  return `${String(y).padStart(4, "0")}-${iso.slice(5, 7)}-${String(d).padStart(2, "0")}`;
}

/**
 * The current and long-term portions of a schedule's balance at a date.
 * Before the loan is taken out nothing is owed, so every figure is zero.
 */
export function loanPortions(schedule: Pick<LoanSchedule, "loan" | "rows">, asOf: string): LoanPortions {
  if (asOf < schedule.loan.from) return { asOf, balance: 0, current: 0, longTerm: 0 };
  const until = yearAfter(asOf);
  const paid = schedule.rows.filter((r) => r.date <= asOf).reduce((s, r) => s + r.principal, 0);
  const balance = schedule.loan.principal - paid;
  const current = schedule.rows.filter((r) => r.date > asOf && r.date <= until).reduce((s, r) => s + r.principal, 0);
  return { asOf, balance, current, longTerm: balance - current };
}

/** Basis points in a whole, and periods a year. */
/** Millionths in one: a loan's rate is a whole number of them. */
const WHOLE = 1_000_000n;
const perYear = (loan: Pick<Loan, "payments">) => (loan.payments === "monthly" ? 12 : 1);

/** The number of payments a loan's term makes. */
export const periodsOf = (loan: Pick<Loan, "term" | "payments">) => (loan.payments === "monthly" ? loan.term : loan.term / 12);

/**
 * The date `k` periods after `from`: the same day of the month, or the
 * month's last day when it is shorter.
 */
export function paymentDate(from: string, k: number, payments: Loan["payments"]): string {
  const year = +from.slice(0, 4);
  const month = +from.slice(5, 7) - 1 + k * (payments === "monthly" ? 1 : 12);
  const y = year + Math.floor(month / 12);
  const m = (month % 12) + 1;
  const d = Math.min(+from.slice(8, 10), daysInMonth(y, m));
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * The level payment as an exact fraction, before rounding:
 * P × r × (1 + r)^n / ((1 + r)^n − 1), with r = R / D for the annual rate R
 * in millionths and D = 1,000,000 × periods a year, which is
 * P × R × (D + R)^n / (D × ((D + R)^n − D^n)). At a zero rate, P / n.
 */
export function exactPayment(principal: number, rate: Rate, periods: number, payments: Loan["payments"]): Fraction {
  const n = BigInt(periods);
  if (rate === 0) return fraction(BigInt(principal), n);
  const d = WHOLE * BigInt(payments === "monthly" ? 12 : 1);
  const b = BigInt(rate);
  const grown = (d + b) ** n;
  return fraction(BigInt(principal) * b * grown, d * (grown - d ** n));
}

/**
 * The rows for a level payment: every payment but the last is `payment`, and
 * the last clears the balance. Returns undefined when the level payments
 * would repay the loan before its last payment.
 */
function rowsFor(loan: Loan, periods: number, payment: number): LoanRow[] | undefined {
  const d = WHOLE * BigInt(perYear(loan));
  const b = BigInt(loan.rate);
  const rows: LoanRow[] = [];
  let balance = loan.principal;
  for (let k = 1; k <= periods; k++) {
    if (balance <= 0) return undefined;
    const interest = roundHalfUp(fraction(BigInt(balance) * b, d));
    const principal = k === periods ? balance : payment - interest;
    rows.push({
      number: k,
      date: paymentDate(loan.from, k, loan.payments),
      opening: balance,
      payment: principal + interest,
      interest,
      principal,
      closing: balance - principal,
    });
    balance -= principal;
  }
  return rows;
}

/**
 * True when every figure of the loan's schedule is one Entrypad can show
 * exactly: the payments over the term come to at most `MAX_CENTS`, with a
 * payment to spare for the last one, which takes up the rounding before it.
 * A `loan` line that fails this is flagged `loan-too-large` and read as no
 * loan, so `loanSchedule` is never asked for one.
 */
export function fitsLoan(loan: Pick<Loan, "principal" | "rate" | "term" | "payments">): boolean {
  const periods = periodsOf(loan);
  const payment = roundIfSafe(exactPayment(loan.principal, loan.rate, periods, loan.payments));
  return payment !== undefined && BigInt(payment) * BigInt(periods + 1) <= BigInt(MAX_CENTS);
}

/**
 * The loan's schedule, every payment from the first to the last. This is a
 * view: it posts nothing. Given a date, it also splits the balance at that
 * date into its current and long-term portions.
 *
 * There are always as many payments as the term calls for. The level
 * payment is PMT rounded half up, unless rounding up would repay the loan
 * before its last payment (a long term at a high rate, or a zero rate that
 * doesn't divide evenly): then it is the largest whole-cent payment below
 * that which leaves something owing for the last payment.
 */
export function loanSchedule(loan: Loan, asOf?: string): LoanSchedule {
  const periods = periodsOf(loan);
  const d = WHOLE * BigInt(perYear(loan));
  const b = BigInt(loan.rate);
  let payment = roundHalfUp(exactPayment(loan.principal, loan.rate, periods, loan.payments));
  let rows = rowsFor(loan, periods, payment);
  // Each cent less repays the loan more slowly, so this ends within a few steps.
  while (!rows) rows = rowsFor(loan, periods, --payment);
  const schedule: LoanSchedule = {
    loan,
    periods,
    periodicRate: fraction(b, d),
    payment,
    rows,
    totalPayments: rows.reduce((s, r) => s + r.payment, 0),
    totalInterest: rows.reduce((s, r) => s + r.interest, 0),
  };
  if (asOf !== undefined) schedule.portions = loanPortions(schedule, asOf);
  return schedule;
}

/** A calendar year of a schedule: the payments that fall in it. */
export interface LoanYear {
  year: number;
  /** How many payments fall in the year. */
  count: number;
  /** Balance owed before the year's first payment, and after its last. */
  opening: number;
  closing: number;
  payments: number;
  interest: number;
  principal: number;
}

/** The schedule's payments grouped by the calendar year they fall in. */
export function loanYears(schedule: LoanSchedule): LoanYear[] {
  const years: LoanYear[] = [];
  for (const r of schedule.rows) {
    const year = +r.date.slice(0, 4);
    let y = years[years.length - 1];
    if (!y || y.year !== year) years.push((y = { year, count: 0, opening: r.opening, closing: r.opening, payments: 0, interest: 0, principal: 0 }));
    y.count++;
    y.closing = r.closing;
    y.payments += r.payment;
    y.interest += r.interest;
    y.principal += r.principal;
  }
  return years;
}
