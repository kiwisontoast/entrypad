import { describe, expect, it } from "vitest";
import { actualDays, addMonths, dateParts, days360, daysInMonth, isLastDayOfMonth, periodDate } from "./dates.js";

/** The finance pack's rule for a loan's payment dates, written out here: k months or years on, the same day or the month's last. */
function paymentDate(from: string, k: number, payments: "monthly" | "annually"): string {
  const month = +from.slice(5, 7) - 1 + k * (payments === "monthly" ? 1 : 12);
  const y = +from.slice(0, 4) + Math.floor(month / 12);
  const m = (month % 12) + 1;
  const d = Math.min(+from.slice(8, 10), new Date(Date.UTC(y, m, 0)).getUTCDate());
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

describe("dates", () => {
  it("reads only real ISO dates", () => {
    expect(dateParts("2028-02-29")).toEqual({ year: 2028, month: 2, day: 29 });
    expect(() => dateParts("2026-02-29")).toThrow(RangeError);
    expect(() => dateParts("2026-13-01")).toThrow(RangeError);
    expect(() => dateParts("1/3/2026")).toThrow(RangeError);
  });

  it("knows the length of each month, leap years included", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => daysInMonth(2026, m))).toEqual([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
    expect(isLastDayOfMonth("2026-02-28")).toBe(true);
    expect(isLastDayOfMonth("2028-02-28")).toBe(false);
  });

  it("moves by whole months to the same day, or the month's last day when it is shorter", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-01-15", 12)).toBe("2027-01-15");
    expect(addMonths("2026-12-31", 2)).toBe("2027-02-28");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonths("2026-01-01", -1)).toBe("2025-12-01");
  });

  it("counts every period from the start, so a date on the 31st comes back to the 31st", () => {
    expect([0, 1, 2, 3].map((k) => periodDate("2026-01-31", k, 1))).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect([1, 2, 3, 4].map((k) => periodDate("2026-08-31", k, 6))).toEqual(["2027-02-28", "2027-08-31", "2028-02-29", "2028-08-31"]);
    expect([1, 2, 3, 4].map((k) => periodDate("2026-01-01", k, 3))).toEqual(["2026-04-01", "2026-07-01", "2026-10-01", "2027-01-01"]);
    expect(periodDate("2026-04-20", 1, 12)).toBe("2027-04-20");
    expect(() => periodDate("2026-01-01", 1, 0)).toThrow(RangeError);
  });

  it("counts calendar days", () => {
    expect(actualDays("2026-01-01", "2026-04-01")).toBe(90);
    expect(actualDays("2026-01-01", "2026-07-01")).toBe(181);
    expect(actualDays("2028-01-01", "2029-01-01")).toBe(366);
    expect(actualDays("2026-03-01", "2026-03-01")).toBe(0);
    expect(actualDays("2026-03-02", "2026-03-01")).toBe(-1);
  });

  it("counts days on a 360-day year as Excel's DAYS360 with the US method", () => {
    // An end on the 31st after a start before the 30th counts as the 1st of the next month: 394 days.
    expect(days360("2008-02-27", "2009-03-31")).toBe(394);
    // Microsoft's VBA reference: 28 February to 28 March gives 28.
    expect(days360("2026-02-28", "2026-03-28")).toBe(28);
    // A bond dated 1 January sold 1 April: three 30-day months.
    expect(days360("2026-01-01", "2026-04-01")).toBe(90);
    expect(days360("2028-07-01", "2028-09-01")).toBe(60);
    expect(days360("2026-01-01", "2026-07-01")).toBe(180);
    // A start on the 31st counts as the 30th; an end on the 31st after a start on the 30th or 31st counts as the 30th.
    expect(days360("2026-01-31", "2026-03-31")).toBe(60);
    expect(days360("2026-01-30", "2026-03-31")).toBe(60);
    // An end on the 31st after an earlier start counts as the 1st of the next month.
    expect(days360("2026-01-15", "2026-03-31")).toBe(76);
    // An end on the 30th of a 30-day month stays the 30th (see the note in dates.ts).
    expect(days360("2026-01-01", "2026-04-30")).toBe(119);
    expect(days360("2026-07-01", "2026-01-01")).toBe(-180);
  });

  it("agrees with the loan's payment dates, monthly and yearly, from every day of a leap year and the year after", () => {
    for (let day = 0; day < 366 + 365; day++) {
      const from = new Date(Date.UTC(2028, 0, 1 + day)).toISOString().slice(0, 10);
      for (let k = 0; k <= 60; k++) {
        expect(periodDate(from, k, 1), `${from} plus ${k} months`).toBe(paymentDate(from, k, "monthly"));
        if (k <= 30) expect(periodDate(from, k, 12), `${from} plus ${k} years`).toBe(paymentDate(from, k, "annually"));
      }
    }
  });
});
