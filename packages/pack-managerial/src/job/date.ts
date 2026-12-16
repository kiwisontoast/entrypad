/**
 * Dates on job cost sheet lines, read as entry dates are: `Mar 3`,
 * `3/3` (month first or day first, as `parsing.dateOrder` says) or
 * `2027-03-03`, with or without a year. A date without one takes the year
 * that puts it inside the book's period, then the year of the line above in
 * the same job, then the period's first year, then the current year,
 * following the `parsing.yearFrom*` settings as core does for entries.
 *
 * Core reads entry dates with the same three shapes but doesn't export its
 * reader, so the shapes are repeated here. If core comes to export
 * `readDateMark` and `inferYear`, this file should use them.
 */
import { isRealDate } from "@entrypad/core";
import type { EntrypadSettings } from "@entrypad/core";

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};
const NAMES = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

// Each shape must be followed by a space or the end of the text.
const ISO = /^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?=\s|$)/;
const SLASH = /^([0-9]{1,2})\/([0-9]{1,2})(?:\/([0-9]{4}))?(?=\s|$)/;
const NAMED = new RegExp(`^(${NAMES})\\s+([0-9]{1,2})(?:,\\s*([0-9]{4}))?(?=\\s|,|$)`, "i");

/** A date as written at the start of a line, before its year is worked out. */
export interface WrittenDate {
  /** How many characters the date takes. */
  length: number;
  year?: number;
  month: number;
  day: number;
}

/** Reads the date at the start of the text, or undefined when it doesn't start with one. */
export function readDate(text: string, settings: Pick<EntrypadSettings, "parsing">): WrittenDate | undefined {
  let m = ISO.exec(text);
  if (m) return { length: m[0].length, year: +m[1]!, month: +m[2]!, day: +m[3]! };
  m = SLASH.exec(text);
  if (m) {
    const [a, b] = [+m[1]!, +m[2]!];
    const monthFirst = settings.parsing.dateOrder === "month-first";
    return { length: m[0].length, month: monthFirst ? a : b, day: monthFirst ? b : a, ...(m[3] !== undefined && { year: +m[3] }) };
  }
  m = NAMED.exec(text);
  if (m) return { length: m[0].length, month: MONTHS[m[1]!.toLowerCase()]!, day: +m[2]!, ...(m[3] !== undefined && { year: +m[3] }) };
  return undefined;
}

export const isoOf = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** The year for a date written without one (see the file's comment). */
export function yearFor(
  month: number,
  day: number,
  context: { period?: { start: string; end: string }; previousYear?: number },
  settings: Pick<EntrypadSettings, "parsing">,
): number {
  const { period, previousYear } = context;
  if (period && settings.parsing.yearFromPeriod) {
    for (let y = +period.start.slice(0, 4); y <= +period.end.slice(0, 4); y++) {
      if (!isRealDate(y, month, day)) continue;
      const iso = isoOf(y, month, day);
      if (iso >= period.start && iso <= period.end) return y;
    }
  }
  if (previousYear !== undefined && settings.parsing.yearFromPreviousEntry) return previousYear;
  if (period && settings.parsing.yearFromPeriod) return +period.start.slice(0, 4);
  return new Date().getFullYear();
}

const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** An ISO date as users read it in messages: March 27, 2027. */
export const longDate = (iso: string) => `${LONG[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
/** An ISO date as a visual labels it: Mar 27. */
export const shortDate = (iso: string) => `${SHORT[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;

/** An ISO date moved by a number of days, on UTC dates so no time zone moves it. */
export function addDays(iso: string, days: number): string {
  const t = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}
