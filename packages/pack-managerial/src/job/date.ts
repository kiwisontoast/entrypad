/**
 * Dates on job cost sheet lines, read as entry dates are, with core's
 * `readDateMark` and `inferYear`: `Mar 3`, `3/3` (month first or day first,
 * as `parsing.dateOrder` says, with a year of two or four digits) or
 * `2027-03-03`, with or without a year. A date without one follows the line
 * above in the same job, rolling into the next year when it would otherwise
 * go back, within the book's period, following the `parsing.yearFrom*`
 * settings as core does for entries.
 */
import { inferYear, isRealDate, readDateMark } from "@entrypad/core";
import type { EntrypadSettings } from "@entrypad/core";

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
  const mark = readDateMark(text, settings);
  if (mark?.kind !== "date") return undefined;
  return { length: mark.length, month: mark.month, day: mark.day, ...(mark.year !== undefined && { year: mark.year }) };
}

export const isoOf = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** The year for a date written without one (see the file's comment). `previousDate` is the line above's date. */
export function yearFor(
  month: number,
  day: number,
  context: { period?: { start: string; end: string }; previousDate?: string },
  settings: Pick<EntrypadSettings, "parsing">,
): number {
  return inferYear(month, day, { ...context, currentYear: new Date().getFullYear() }, settings);
}

/**
 * True when the period gives a date without a year its year whatever line
 * is above it: the date is inside the period in exactly one year, and
 * `parsing.yearFromPeriod` is on.
 */
export function periodGivesYear(year: number, month: number, day: number, period: { start: string; end: string } | undefined, settings: Pick<EntrypadSettings, "parsing">): boolean {
  if (!period || !settings.parsing.yearFromPeriod) return false;
  let inside = 0;
  for (let y = +period.start.slice(0, 4); y <= +period.end.slice(0, 4); y++) {
    const iso = isoOf(y, month, day);
    if (isRealDate(y, month, day) && iso >= period.start && iso <= period.end) {
      if (y !== year) return false;
      inside++;
    }
  }
  return inside === 1;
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
