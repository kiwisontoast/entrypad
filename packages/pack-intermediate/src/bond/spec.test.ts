import { readFileSync } from "node:fs";
import { cashFlow, diagnose, formatCents, parse, registerPack, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { actualDays, days360 } from "../dates.js";
import { formatDecimal, fraction, mul } from "../rates.js";
import { bondsOf } from "./read.js";
import { accruedAtIssue, annualRate, bondSchedule, MAX_CENTS } from "./schedule.js";
import type { BondRow } from "./schedule.js";

/** Every example in the Bonds section of docs/intermediate.md, checked against what the pack makes of it. */
const doc = readFileSync(new URL("../../../../docs/intermediate.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = doc.indexOf("## Bonds\n");
const section = doc.slice(start, doc.indexOf("\n## ", start + 3));
const blocks = [...section.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);
/** The section's text from a heading to the next one, with no line breaks. */
const part = (heading: string) => {
  const from = section.indexOf(heading);
  const to = section.indexOf("\n### ", from + 4);
  return section.slice(from, to < 0 ? undefined : to).replace(/\n/g, " ");
};

/** Cents as the docs write them: 92,278.27. */
const shown = (cents: number) => {
  const a = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(a / 100).toLocaleString("en-US")}.${String(a % 100).padStart(2, "0")}`;
};
const read = (text: string) => {
  const r = parse(text);
  expect(r.diagnostics).toEqual([]);
  return r;
};
const scheduleOf = (text: string, options = {}) => bondSchedule(bondsOf(read(text).book)[0]!, options)!;

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

describe("docs/intermediate.md: bonds", () => {
  it("has the examples these tests expect", () => {
    expect(blocks).toHaveLength(8);
  });

  it("prices the Series A notes as the text says", () => {
    const s = scheduleOf(blocks[0]!);
    expect(s.coupon).toBe(400_000);
    expect(s.price).toBe(9_227_827);
    expect(`${formatDecimal(fraction(s.price * 100, s.bond.face), 2)}%`).toBe("92.28%");
    const text = part("### The price and the effective rate");
    for (const figure of ["4,000.00", "92,278.27", "7,721.73", "92.28%"]) expect(text).toContain(figure);
    expect(shown(s.bond.face - s.price)).toBe("7,721.73");
  });

  it("finds the term bonds' effective rate as the text says", () => {
    const s = scheduleOf(blocks[1]!);
    expect(shown(s.carrying)).toBe("191,000.00");
    expect(s.solved).toBe(3_311_241_213_133n);
    expect(`${formatDecimal(mul(s.rate, fraction(100)), 12)}%`).toBe("3.311241213133%");
    expect(`${formatDecimal(mul(annualRate(s), fraction(100)), 2)}%`).toBe("6.62%");
    const text = part("### The price and the effective rate");
    for (const figure of ["191,000.00", "3.311241213133%", "6.62%"]) expect(text).toContain(figure);
  });

  it("lists the Series A notes' schedule as the table shows it", () => {
    const s = scheduleOf(blocks[0]!);
    const table = part("### The schedule").match(/\| 1 \| 1 Jul 2026 .*?\| 100,000\.00 \|/)![0];
    const rows = [...table.matchAll(/\| (\d+) \| (\d+ \w{3} \d{4}) \| ([\d,.]+) \| ([\d,.]+) \| ([\d,.]+) \| ([\d,.]+) \| ([\d,.]+) \|/g)];
    expect(rows.map((m) => Number(m[1]))).toEqual([1, 2, 3, 9, 10]);
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const dated = (r: BondRow) => `${+r.date.slice(8, 10)} ${MONTHS[+r.date.slice(5, 7) - 1]} ${r.date.slice(0, 4)}`;
    for (const m of rows) {
      const r = s.rows[Number(m[1]) - 1]!;
      expect(m.slice(2, 8)).toEqual([dated(r), shown(r.opening), shown(r.interest), shown(r.coupon), shown(r.amortization), shown(r.closing)]);
    }
    // The last period's figure by the rate, before it absorbs the rounding.
    const last = s.rows[9]!;
    expect(shown(Math.round((last.opening * 5) / 100))).toBe("4,952.38");
  });

  it("runs the premium notes down to face as the text says", () => {
    const s = scheduleOf(blocks[2]!);
    expect(shown(s.price)).toBe("105,154.19");
    expect(s.rows.map((r) => shown(r.interest))).toEqual(["8,412.34", "8,285.32", "8,148.15"]);
    expect(s.rows.map((r) => shown(-r.amortization))).toEqual(["1,587.66", "1,714.68", "1,851.85"]);
    expect(s.rows[2]!.closing).toBe(10_000_000);
    const text = part("### The schedule");
    for (const figure of ["105,154.19", "8,412.34", "8,285.32", "8,148.15", "1,587.66", "1,714.68", "1,851.85"]) expect(text).toContain(figure);
  });

  it("spreads the Series A notes' discount straight-line, and the hint names the period that differs most", () => {
    const s = scheduleOf(blocks[0]!, { method: "straight-line" });
    expect(s.rows.slice(0, 9).every((r) => r.amortization === 77_217 && r.interest === 477_217)).toBe(true);
    expect(s.rows[9]!.amortization).toBe(77_220);
    const r = read(`set bond.amortization straight-line\n${blocks[0]!}`);
    const hint = diagnose(r.book, r.resolved).filter((d) => d.code === "bond-straight-line");
    expect(hint).toHaveLength(1);
    expect(hint[0]!.message).toContain("January 1, 2031 is $4,772.20, 3.64% away from $4,952.37");
    const text = part("### The schedule");
    for (const figure of ["772.17", "772.20", "4,772.17", "3.64%", "4,952.37", "3.43%", "4,613.91"]) expect(text).toContain(figure);
    // Period 1: (4,772.17 - 4,613.91) / 4,613.91 is 3.43%.
    expect(formatDecimal(fraction((477_217 - 461_391) * 100, 461_391), 2)).toBe("3.43");
  });

  it("takes the accrued interest on the mortgage bonds as the text says, under both day counts", () => {
    const bond = bondsOf(read(blocks[3]!).book)[0]!;
    expect(days360("2026-01-01", "2026-04-01")).toBe(90);
    expect(actualDays("2026-01-01", "2026-04-01")).toBe(90);
    expect(actualDays("2026-01-01", "2026-07-01")).toBe(181);
    expect(shown(accruedAtIssue(bond, "30/360"))).toBe("750.00");
    expect(shown(accruedAtIssue(bond, "actual/actual"))).toBe("745.86");
    const s = bondSchedule(bond)!;
    expect(shown(s.carrying + s.accrued)).toBe("50,750.00");
    expect(s.rows[0]).toMatchObject({ coupon: 150_000, interest: 75_000 });
    const text = part("### Between coupon dates");
    for (const figure of ["750.00", "50,750.00", "1,500.00", "745.86", "90 days of 180", "90 days of 181"]) expect(text).toContain(figure);
  });

  it("retires the Series A notes at the losses the text gives, on and between coupon dates", () => {
    const on = scheduleOf(blocks[4]!).retirements[0]!;
    expect([shown(on.carrying), shown(-on.gain)]).toEqual(["95,670.53", "2,329.47"]);
    const between = scheduleOf(blocks[4]!.replace("on 2028-07-01", "on 2028-09-01")).retirements[0]!;
    expect([shown(between.amortizationToDate), shown(between.couponToDate), shown(between.carrying), shown(between.interestToDate), shown(-between.gain)]).toEqual([
      "261.18",
      "1,333.33",
      "95,931.71",
      "1,594.51",
      "2,068.29",
    ]);
    const text = part("### Retiring bonds early");
    for (const figure of ["95,670.53", "2,329.47", "783.53", "261.18", "1,333.33", "95,931.71", "1,594.51", "2,068.29"]) expect(text).toContain(figure);
  });

  it("is quiet on the book that follows the schedule, and words the hint as the text says when it doesn't", () => {
    const r = read(blocks[5]!);
    expect(diagnose(r.book, r.resolved)).toEqual([]);
    const wrong = read(blocks[5]!.replace("Interest Expense              4,613.91\n    Discount on Bonds Payable     613.91", "Interest Expense              4,600.00\n    Discount on Bonds Payable     600.00"));
    const hint = diagnose(wrong.book, wrong.resolved).find((d) => d.code === "bond-mismatch")!;
    expect(hint.message).toContain("schedule has $4,613.91 of interest expense for the coupon due July 1, 2026, and the book records $4,600.00 in Interest Expense for it");
    expect(hint.fixes!.map((f) => f.label)).toEqual(["Change the interest expense to $4,613.91"]);
    // The reference words it as the hint does, with the date written day first, as the docs write dates.
    expect(part("### Matching the book")).toContain("the schedule has $4,613.91 of interest expense for the coupon due 1 July 2026, and that the book records $4,600.00 in Interest Expense for it");
  });

  it("names the bond schedule visual with a show line, for the bond its option names", () => {
    const r = read(blocks[6]!);
    expect(r.shows.map((x) => [x.visual, x.options])).toEqual([["bond", ["Premium notes"]]]);
    expect(bondsOf(r.book).map((b) => b.name)).toEqual(["Premium notes"]);
    const text = part("### The visual");
    for (const words of ["`bond.rateStep`", "Shift for ten steps", "rewrites only the value it changes", "as a table"]) expect(text).toContain(words);
  });

  it("splits a zero-coupon bond's repayment into the accreted interest and the proceeds repaid, as the text says", () => {
    const r = read(blocks[7]!);
    const cf = cashFlow(r.book, "direct");
    expect([cf.operating.total, cf.financing.items.map((i) => i.amount)]).toEqual([-11_000_00, [89_000_00, -89_000_00]]);
    expect(part("### On the statement of cash flows and the balance sheet")).toContain("The repayment of 100,000 is 11,000 of interest paid, under operating activities, and 89,000 under financing activities.");
  });

  it("gives the largest figure Entrypad shows, as bond-too-large uses it", () => {
    expect(section).toContain(`more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show exactly, is flagged \`bond-too-large\``);
    const r = parse('bond "X" face 80,000,000,000,000 coupon 20% yield 1% term 50 years payments semiannually from 2026-01-01\n');
    expect(r.diagnostics.map((d) => d.code)).toEqual(["bond-too-large"]);
  });

  it("leaves a bank loan's interest out of the book that follows the schedule, as the text says", () => {
    const text = part("### Matching the book");
    expect(text).toContain("only the interest lines of the bonds' own entries count");
    expect(text).toContain("An operating lease records a single lease cost rather than interest");
    const withLoan = blocks[5]!.replace("Dec 31 Accrue interest", "Mar 31 Interest on the bank loan\n  Interest Expense                 50.00\n    Cash                           50.00\n\nDec 31 Accrue interest");
    const r = read(withLoan);
    expect(diagnose(r.book, r.resolved).filter((d) => d.code.startsWith("bond-"))).toEqual([]);
  });

  it("gives the spreadsheet formulas", () => {
    const text = part("### Cross-checking in Excel or Google Sheets");
    for (const formula of ["=ROUND(PV(B3/B4, B5, -B1*B2/B4, -B1), 2)", "=RATE(B5, B1*B2/B4, -B6, B1) * B4", "=DAYS360(start, end, FALSE)"]) expect(text).toContain(formula);
  });
});
