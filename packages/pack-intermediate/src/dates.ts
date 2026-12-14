/**
 * Dates for lease and bond schedules (decision 32), and the day counts
 * bonds accrue interest by (decision 48). Dates are ISO strings
 * (`2026-01-31`); nothing here reads the time zone.
 */

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Year, month (1 to 12) and day of an ISO date. Throws on anything else. */
export function dateParts(iso: string): { year: number; month: number; day: number } {
  const m = ISO.exec(iso);
  if (!m) throw new RangeError(`Not an ISO date: ${iso}`);
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) throw new RangeError(`Not a real date: ${iso}`);
  return { year, month, day };
}

export function isoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** Days in a month, `month` from 1 to 12. */
export function daysInMonth(year: number, month: number): number {
  return month === 2 ? (isLeap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function isLastDayOfMonth(iso: string): boolean {
  const { year, month, day } = dateParts(iso);
  return day === daysInMonth(year, month);
}

/**
 * The date `months` whole months after `iso` (before it, for a negative
 * number): the same day of the month, or the month's last day when that
 * month is shorter. 2026-01-31 plus one month is 2026-02-28.
 */
export function addMonths(iso: string, months: number): string {
  if (!Number.isSafeInteger(months)) throw new RangeError(`Months must be a whole number: ${months}`);
  const { year, month, day } = dateParts(iso);
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = index - y * 12 + 1;
  return isoDate(y, m, Math.min(day, daysInMonth(y, m)));
}

/**
 * The date `periods` periods of `monthsPerPeriod` months after `from`,
 * always counted from `from` itself, so a lease or bond dated on the 31st
 * comes back to the 31st: 31 January, 28 February, 31 March. This is the
 * loan's rule (decision 12) for any period length.
 */
export function periodDate(from: string, periods: number, monthsPerPeriod: number): string {
  if (!Number.isSafeInteger(monthsPerPeriod) || monthsPerPeriod < 1) throw new RangeError(`A period must be a whole number of months: ${monthsPerPeriod}`);
  return addMonths(from, periods * monthsPerPeriod);
}

const dayNumber = (iso: string) => {
  const { year, month, day } = dateParts(iso);
  return Date.UTC(year, month - 1, day) / 86_400_000;
};

/** Calendar days from `start` to `end`: 0 for the same date, negative when `end` comes first. */
export function actualDays(start: string, end: string): number {
  return dayNumber(end) - dayNumber(start);
}

/**
 * Days from `start` to `end` on a 360-day year of twelve 30-day months, as
 * Excel's `DAYS360(start, end, FALSE)` (the US, or NASD, method) counts
 * them:
 *
 * - a start date on the 31st, or on the last day of February, counts as
 *   the 30th;
 * - an end date on the 31st counts as the 1st of the next month when the
 *   start (so adjusted) is before the 30th, and as the 30th otherwise.
 *
 * Microsoft's VBA reference states the 31st rules and warns that a start
 * on 28 February counts as the 30th (28 February to 28 March is 28 days);
 * its worksheet help says "the last day of a month" for both dates. This
 * follows the first, so an end date on the 30th of a 30-day month stays
 * the 30th. Coupon dates on the 1st or the 15th are the same either way.
 */
export function days360(start: string, end: string): number {
  const s = dateParts(start);
  const e = dateParts(end);
  let sd = s.day;
  if (sd === 31 || (s.month === 2 && sd === daysInMonth(s.year, 2))) sd = 30;
  let em = e.month;
  let ed = e.day;
  if (ed === 31) {
    if (sd < 30) {
      ed = 1;
      em += 1;
    } else ed = 30;
  }
  return 360 * (e.year - s.year) + 30 * (em - s.month) + (ed - sd);
}
