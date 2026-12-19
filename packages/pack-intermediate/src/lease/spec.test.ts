import { readFileSync } from "node:fs";
import { balanceSheet, cashFlow, diagnose, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { ParseResult } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { roundHalfUp } from "../rates.js";
import { formatShare } from "./classify.js";
import { leasesOf } from "./read.js";
import { leasePortions, leaseSchedule, leaseYears } from "./schedule.js";
import { leaseSettings } from "./settings.js";

const doc = readFileSync(new URL("../../../../docs/intermediate.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = doc.indexOf("\n## Leases\n");
const section = doc.slice(start, doc.indexOf("\n## ", start + 1));
const blocks = [...section.matchAll(/^```(\w*)\n([\s\S]*?)^```/gm)].map((m) => m[2]!);

registerPack(intermediatePack);
afterAll(() => unregisterPack(intermediatePack.id));

const scheduleOf = (r: ParseResult) => leaseSchedule(leasesOf(r.book)[0]!, leaseSettings(r.resolved));
const hints = (r: ParseResult, code: string) => diagnose(r.book, r.resolved).filter((d) => d.code === code);
/** Cents as the docs write them: 3,725.93. */
const shown = (cents: number) => {
  const a = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(a % 100).padStart(2, "0")}`;
};

/** Every example in the Leases section of docs/intermediate.md, checked against what the pack makes of it. */
describe("docs/intermediate.md: leases", () => {
  const expectations: ((r: ParseResult) => void)[] = [
    // The delivery van: classification, the liability and asset, and the yearly table.
    (r) => {
      const s = scheduleOf(r);
      expect([formatShare(s.classification.term!), formatShare(s.classification.presentValue!), s.type]).toEqual(["83.33%", "96.52%", "finance"]);
      expect([roundHalfUp(s.presentValue), s.liability, s.rightOfUse]).toEqual([482_593, 372_593, 482_593]);
      const rows = s.rows.map((x) => [x.opening, x.interest, x.payment, x.closing, x.amortization, x.expense].map(shown).join(" | "));
      for (const row of rows.slice(0, 4)) expect(section).toContain(row);
      expect(section).toContain("| 2030 | 0.00 | 0.00 | | 0.00 | 965.21 | 965.21 |");
      expect(leasePortions(s, "2026-12-31")).toEqual({ asOf: "2026-12-31", balance: 398_675, current: 110_000, longTerm: 288_675 });
      expect(section).toContain("At 31 December 2026 the delivery van's liability is 3,986.75: 3,725.93 owed after the commencement payment, plus the year's interest of 260.82.");
      expect(section).toContain("so 1,100.00 is current and 2,886.75 is long-term");
      expect(leasePortions(s, "2026-06-30").balance - s.liability).toBe(12_934);
      expect(section).toContain("181 of the year's 365 days have gone, so 129.34 of interest has accrued");
      expect(hints(r, "lease-classification")).toEqual([]);
      // The same van with an incentive, as the classification section describes it.
      const withIncentive = scheduleOf(parse(blocks[0]!.replace("life 6 years", "life 6 years incentive 1,000")));
      expect([roundHalfUp(withIncentive.presentValue), formatShare(withIncentive.classification.presentValue!), withIncentive.classification.presentValue!.met]).toEqual([382_593, "76.52%", false]);
      expect(withIncentive.classification.term!.met).toBe(true);
      expect(section).toContain("comes to 3,825.93, 76.52% of its fair value, which no longer meets the test, though its term still does");
    },
    // The forklift: a stated type the tests disagree with.
    (r) => {
      const found = hints(r, "lease-classification");
      expect(found.map((d) => d.message)).toEqual([
        "Forklift: This lease is stated as operating, but the present value of the payments is 96.77% of the fair value, at or above 90%, which points to a finance lease (ASC 842-10-25-2(d)).",
      ]);
      expect(section).toContain(found[0]!.message);
      expect(scheduleOf(r).type).toBe("operating");
    },
    // The kiln: amortised over its life because ownership transfers.
    (r) => {
      const s = scheduleOf(r);
      expect(s.rightOfUse).toBe(2_577_097);
      expect(s.rows.map((x) => x.amortization)).toEqual([644_274, 644_274, 644_274, 644_275]);
      expect(s.rows.slice(0, 3).map((x) => x.interest)).toEqual([206_168, 142_661, 74_074]);
    },
    // The company car: PwC's operating lease, year by year.
    (r) => {
      const s = scheduleOf(r);
      expect([roundHalfUp(s.presentValue), s.liability, s.rightOfUse, formatShare(s.classification.presentValue!)]).toEqual([1_651_769, 1_601_769, 1_651_769, "55.06%"]);
      expect([s.rows[0]!.expense, s.rows[0]!.interest, s.rows[34]!.interest]).toEqual([50_000, 8_009, 245]);
      for (const y of leaseYears(s)) {
        expect(section).toContain(`| ${shown(y.expense)} | ${shown(y.interest)} | ${shown(y.amortization)} | ${shown(y.closing)} | ${shown(y.asset)} |`);
      }
      expect(hints(r, "lease-classification")).toEqual([]);
    },
    // The shop: escalation, initial direct costs and an incentive in the single cost.
    (r) => {
      const s = scheduleOf(r);
      expect(s.yearPayments).toEqual([200_000, 206_000, 212_180, 218_545, 225_102]);
      expect([s.totalPayments, s.liability, s.rightOfUse]).toEqual([12_741_924, 11_220_263, 10_770_263]);
      expect([s.rows[0]!.expense, s.rows[59]!.expense]).toEqual([204_865, 204_889]);
    },
    // The company car with a broker's fee: initial direct costs under investing activities.
    (r) => {
      const s = scheduleOf(r);
      expect([s.liability, s.rightOfUse]).toEqual([1_601_769, 1_751_769]);
      const cf = cashFlow(r.book, "direct");
      expect(cf.investing.items.map((i) => i.amount)).toEqual([-1_000_00]);
      expect(cf.operating.classes.map((c) => [c.label, c.total])).toEqual([["Cash paid for operating leases", -500_00]]);
      expect(section).toContain("So the 1,000.00 of initial direct costs paid with the Company car's first 500.00 below is under investing activities, and the 500.00 on the operating lease line.");
    },
    // The pop-up stand: a short-term lease with the election on.
    (r) => {
      const s = scheduleOf(r);
      expect([s.shortTerm, s.liability, s.rightOfUse]).toEqual([true, 0, 0]);
      expect(s.rows.map((x) => x.expense)).toEqual(Array(6).fill(100_000));
    },
    // Matching the book.
    (r) => {
      const found = hints(r, "lease-mismatch").map((d) => d.message);
      expect(found).toEqual([
        "The Company car lease schedule takes $419.91 off the lease liability in the period ending February 1, 2026, and the book records $400.00 in Operating Lease Liability for it",
        "The Company car lease schedule amortizes $419.91 of the right-of-use asset in the period ending February 1, 2026, and the book records $400.00 in Operating Lease Right-of-Use Asset for it",
      ]);
      // The reference words it as the hint does, with the date written day first, as the docs write dates.
      expect(section).toContain(
        "the schedule takes $419.91 off the lease liability in the period ending 1 February 2026, and the book records $400.00 in Operating Lease Liability for it",
      );
    },
  ];

  it("has an expectation for every example", () => expect(blocks).toHaveLength(expectations.length));

  it("splits the delivery van's liability on the balance sheet as the text says, with the interest in the liability or in Interest Payable", () => {
    const entries = (credit: string) =>
      `${blocks[0]}\nJan 1 Owners invest\n  Cash   10,000\n    Common Stock   10,000\n\nJan 1 Lease the delivery van\n  Finance Lease Right-of-Use Asset   4,825.93\n    Finance Lease Liability   3,725.93\n    Cash   1,100\n\nDec 31 Interest on the van lease\n  Interest Expense   260.82\n    ${credit}   260.82\n`;
    const liabilities = (text: string) => balanceSheet(parse(text).book).liabilities.map((s) => s.lines.map((l) => [l.label ?? l.account.name, shown(l.amount)]));
    expect(liabilities(entries("Finance Lease Liability"))).toEqual([[["Finance lease liabilities, current", "1,100.00"]], [["Finance Lease Liability", "2,886.75"]]]);
    expect(section).toContain('the balance sheet shows 1,100.00 under current liabilities as "Finance lease liabilities, current", and 2,886.75 stays on Finance Lease Liability under long-term liabilities');
    expect(liabilities(entries("Interest Payable"))).toEqual([[["Interest Payable", "260.82"], ["Finance lease liabilities, current", "839.18"]], [["Finance Lease Liability", "2,886.75"]]]);
    expect(section).toContain("A book that accrues the 260.82 to Interest Payable instead shows 839.18 as the lease's current part, beside the 260.82 in Interest Payable");
  });
  blocks.forEach((text, i) => {
    it(`example ${i + 1}: ${text.split("\n").find((l) => l.startsWith("lease"))}`, () => {
      const r = parse(text);
      expect(r.diagnostics).toEqual([]);
      expectations[i]!(r);
    });
  });
});
