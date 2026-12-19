import { applyChanges, bookChanges, cashFlow, diagnose, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Book, Diagnostic } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { fraction, roundHalfUp } from "../rates.js";
import { classificationMessage, leaseEventDates, leaseWindows } from "./check.js";
import { formatShare } from "./classify.js";
import { formatLease, leaseLineChanges, leasesOf, withLease } from "./read.js";
import type { Lease } from "./read.js";
import { leasePortions, leaseSchedule, leaseYears, periodicRate, spread } from "./schedule.js";
import { leaseSettings } from "./settings.js";
import { toRate } from "../rates.js";

/** A rate in basis points, as these tests write rates: bp(825) is 8.25%. */
const bp = (n: number) => toRate(n * 100);

// Registered as the file loads, since some describe blocks read their text when they are collected.
registerPack(intermediatePack);
afterAll(() => unregisterPack(intermediatePack.id));

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, undefined, { today });
const VAN = 'lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years';
const CAR = 'lease "Company car" payment 500 monthly term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating';
const leaseIn = (text: string) => leasesOf(read(text).book)[0]!;
const settingsOf = (text: string) => leaseSettings(read(text).resolved);

/** What a line reports, as [code, message, flagged text]. */
const findings = (line: string, before = "") => {
  const text = `${before}book "B" period 2026-01-01..2026-12-31\n${line}\n`;
  const r = read(text);
  return { leases: leasesOf(r.book), found: r.diagnostics.map((d: Diagnostic) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)]) };
};

describe("the lease line", () => {
  it("reads every part into exact figures", () => {
    const line =
      'lease "Shop" payment 2,000.50 monthly in arrears escalation 3% term 5 years rate 5.25% from 2026-01-31 type operating fair-value 900,000 life 40 years initial-direct-costs 1,500 incentive 6,000 specialized transfers-ownership purchase-option 10,000 account "Operating Lease Liability" asset "Operating ROU Asset" interest "Interest Expense" expense "Lease Expense"';
    const { found, leases } = findings(line);
    expect(found).toEqual([]);
    const { source, ...lease } = leases[0]!;
    expect(lease).toEqual({
      id: "shop",
      name: "Shop",
      payment: 200_050,
      frequency: "monthly",
      timing: "arrears",
      term: 60,
      rate: bp(525),
      from: "2026-01-31",
      type: "operating",
      fairValue: 90_000_000,
      life: 480,
      transfersOwnership: true,
      purchaseOption: 1_000_000,
      specialized: true,
      escalation: bp(300),
      initialDirectCosts: 150_000,
      incentive: 600_000,
      account: "operating-lease-liability",
      asset: "operating-lease-right-of-use-asset",
      interest: "interest-expense",
      expense: "operating-lease-cost",
    });
    expect(source).toBeDefined();
  });

  it("takes the timing from lease.timing when the line leaves it out", () => {
    expect(leaseIn(`${CAR}\n`).timing).toBe("advance");
    expect(leaseIn(`set lease.timing arrears\n${CAR}\n`).timing).toBe("arrears");
    expect(leaseIn(`set lease.timing arrears\n${VAN}\n`).timing).toBe("advance");
  });

  it("takes its parts in any order, quarterly payments and terms in months", () => {
    const { found, leases } = findings('lease "Copier" from 2026-01-31 rate 8% term 24 months payment 600 quarterly in arrears');
    expect(found).toEqual([]);
    expect(leases[0]).toMatchObject({ payment: 60_000, frequency: "quarterly", timing: "arrears", term: 24, rate: bp(800), from: "2026-01-31" });
    expect(findings('lease "A" payment 100 monthly term 2.5 years rate 0% from 2026-01-01').leases[0]!.term).toBe(30);
  });

  it("gives two leases with one name different ids", () => {
    const r = read(`${VAN}\n${VAN}\n`);
    expect(leasesOf(r.book).map((l) => l.id)).toEqual(["delivery-van", "delivery-van-2"]);
  });

  it("flags each unreadable part with a clear message and its exact place", () => {
    const FORM = 'Write it as: lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01';
    const base = "payment 1,100 annually term 5 years rate 7% from 2026-01-01";
    const cases: [string, [string, string, string][]][] = [
      [`lease Delivery van ${base}`, [["unreadable-line", `Put the lease's name in double quotes after the word lease. ${FORM}`, `lease Delivery van ${base}`]]],
      [`lease "Van" 1,100 ${base}`, [["unreadable-line", `"1,100" isn't part of a lease line. ${FORM}`, "1,100"]]],
      [`lease "Van" ${base} rate 8%`, [["unreadable-line", "This lease line gives rate more than once", "rate 8%"]]],
      [`lease "Van" ${base} account`, [["unreadable-line", 'Write a value after account. An account name that contains one of the lease line\'s words goes in double quotes, e.g. account "Finance Lease Liability".', "account"]]],
      [`lease "Van" ${base.replace("1,100", "0")}`, [["invalid-amount", 'The payment "0" is zero', "0"]]],
      [`lease "Van" ${base.replace("1,100", "-1,100")}`, [["invalid-amount", 'The payment "-1,100" is negative', "-1,100"]]],
      [`lease "Van" ${base.replace("annually", "weekly")}`, [["unreadable-line", "Say how often the payment is made after its amount: monthly, quarterly or annually, e.g. payment 1,100 annually", "weekly"]]],
      [`lease "Van" ${base.replace("annually", "annually in front")}`, [["unreadable-line", "After the frequency, write in advance or in arrears, e.g. payment 1,100 annually in advance", "in front"]]],
      [`lease "Van" ${base.replace("5 years", "5 decades")}`, [["unreadable-line", "Write the term as a number of years or months, e.g. term 5 years or term 36 months", "term 5 decades"]]],
      [`lease "Van" ${base.replace("5 years", "51 years")}`, [["unreadable-line", "A lease's term can be 50 years at most", "51 years"]]],
      [`lease "Van" ${base.replace("5 years", "30 months")}`, [["unreadable-line", "With annually payments, the term must be a whole number of years", "30 months"]]],
      [`lease "Van" ${base.replace("7%", "7")}`, [["unreadable-line", 'The rate "7" needs a % sign, e.g. 8%', "7"]]],
      [`lease "Van" ${base.replace("7%", "-7%")}`, [["unreadable-line", 'The rate "-7%" is negative', "-7%"]]],
      [`lease "Van" ${base.replace("7%", "7.12555%")}`, [["unreadable-line", 'The rate "7.12555%" goes beyond a ten-thousandth of a percent; write it to four places at most, e.g. 6.875%', "7.12555%"]]],
      [`lease "Van" ${base.replace("2026-01-01", "2026-02-30")}`, [["invalid-date", '"2026-02-30" isn\'t a real date with a year, e.g. from 2026-01-01', "2026-02-30"]]],
      [`lease "Van" ${base} type capital`, [["unreadable-line", '"capital" isn\'t a lease type. Write type finance or type operating.', "capital"]]],
      [`lease "Van" ${base} fair-value 0`, [["invalid-amount", 'The fair value "0" is zero', "0"]]],
      [`lease "Van" ${base} life 4 years`, [["unreadable-line", "The life (4 years) is shorter than the term (5 years). Write the asset's remaining economic life, which is at least the term.", "4 years"]]],
      [`lease "Van" ${base} life 66 months`, [["unreadable-line", "With annually payments, the life must be a whole number of years", "66 months"]]],
      [`lease "Van" ${base} specialized yes`, [["unreadable-line", `specialized takes no value. ${FORM}`, "yes"]]],
      [`lease "Van" ${base} escalation -2%`, [["unreadable-line", 'The escalation "-2%" is negative', "-2%"]]],
      [`lease "Van" payment 1,100 annually rate 7%`, [["unreadable-line", `This lease line has no term or from. ${FORM}`, "lease \"Van\" payment 1,100 annually rate 7%"]]],
      [`lease "Van" ${base} incentive 5,000`, [["invalid-amount", "The incentive (5,000) is more than the lease liability, the payment at commencement and the initial direct costs together (4,825.93), so the right-of-use asset would be negative", "5,000"]]],
      [`lease "Van" ${base} account Cash`, [["unreadable-line", "Cash is an asset account. The account part needs the liability account the lease is carried in, such as Finance Lease Liability.", "Cash"]]],
      [`lease "Van" ${base} asset "Notes Payable"`, [["unreadable-line", "Notes Payable is a liability account. The asset part needs the right-of-use asset account, such as Finance Lease Right-of-Use Asset.", '"Notes Payable"']]],
      [`lease "Van" ${base} interest Cash`, [["unreadable-line", "Cash is an asset account. The interest part needs the expense account a finance lease's interest is recorded in, such as Interest Expense.", "Cash"]]],
    ];
    for (const [line, want] of cases) {
      const { found, leases } = findings(line);
      expect(found, line).toEqual(want);
      expect(leases, line).toEqual([]);
    }
  });

  it("keeps a lease whose account isn't in the chart, and flags the account", () => {
    const { found, leases } = findings(`${VAN} account Van Lease Payable`);
    expect(found).toEqual([["unknown-account", '"Van Lease Payable" isn\'t in the chart', "Van Lease Payable"]]);
    expect(leases[0]!.account).toBe("Van Lease Payable");
  });

  it("reports a lease too large to show instead of throwing, and draws nothing from it", () => {
    const text = 'lease "X" payment 1,000 annually term 50 years rate 5% escalation 100% from 2026-01-01\n';
    const r = read(text);
    expect(() => diagnose(r.book, r.resolved)).not.toThrow();
    const found = [...r.diagnostics, ...diagnose(r.book, r.resolved)];
    expect(found.map((d) => [d.code, d.severity, d.message, text.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
      [
        "lease-too-large",
        "error",
        "The payments over this lease's term come to more than $90,071,992,547,409.91, the most Entrypad can show, so no schedule is drawn",
        "100%",
      ],
    ]);
    expect(leasesOf(r.book)).toEqual([]);
  });

  it("allows an incentive that brings the asset to exactly zero", () => {
    // Liability 3,725.93 plus the 1,100.00 paid at commencement.
    expect(findings(`${VAN} incentive 4,825.93`).found).toEqual([]);
  });

  it("is written back the way it is read", () => {
    for (const line of [VAN, CAR, `lease "Joe's ""Big"" van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 account "Van ""A"" Liability"`,'lease "Shop on Main Street" payment 2,000 monthly in arrears escalation 3% term 5 years rate 5% from 2026-01-01 initial-direct-costs 1,500 incentive 6,000 fair-value 900,000 life 40 years account "Finance Lease Liability" expense Rent']) {
      const r = read(`${line}\n`);
      const lease = leasesOf(r.book)[0]!;
      const again = leasesOf(read(`${formatLease(lease, r.book.chart)}\n`).book)[0]!;
      expect({ ...again, source: undefined }).toEqual({ ...lease, source: undefined });
    }
  });
});

describe("rewriting a lease line", () => {
  const text = `book "B" period 2026-01-01..2026-12-31\n${CAR}\n`;
  const r = read(text);
  const was = leasesOf(r.book)[0]!;
  const rewrite = (next: Partial<Lease>, t = text, w = was) => applyChanges(t, leaseLineChanges(t, w, { ...w, ...next }, r.book.chart));

  it("rewrites only the values a visual changed", () => {
    expect(rewrite({ payment: 51_000 })).toBe(text.replace("payment 500", "payment 510"));
    expect(rewrite({ rate: bp(625) })).toBe(text.replace("rate 6%", "rate 6.25%"));
    expect(rewrite({ term: 48 })).toBe(text.replace("term 36 months", "term 48 months"));
    expect(rewrite({ type: "finance" })).toBe(text.replace("type operating", "type finance"));
  });

  it("adds a type the line didn't give at its end, and keeps a term in years when it can", () => {
    const t = `${VAN}\n`;
    const w = leasesOf(read(t).book)[0]!;
    expect(rewrite({ type: "operating" }, t, w)).toBe(`${VAN} type operating\n`);
    expect(rewrite({ term: 72 }, t, w)).toBe(t.replace("term 5 years", "term 6 years"));
    expect(rewrite({ rate: bp(650), payment: 120_000 }, t, w)).toBe(t.replace("rate 7%", "rate 6.5%").replace("1,100", "1,200"));
  });

  it("writes the whole line afresh when anything else changed", () => {
    expect(rewrite({ fairValue: 2_500_000 })).toBe(
      text.replace(CAR, 'lease "Company car" payment 500 monthly in advance term 3 years rate 6% from 2026-01-01 fair-value 25,000 life 6 years type operating'),
    );
  });

  it("carries a visual's change into the text through bookChanges", () => {
    const next = withLease(r.book, { ...was, rate: bp(650) });
    expect(applyChanges(text, bookChanges(text, r.book, next, r.resolved))).toBe(text.replace("rate 6%", "rate 6.5%"));
  });
});

describe("classification", () => {
  const LINE = 'lease "T" payment 100 monthly in advance term 36 months rate 0% from 2026-01-01';
  const classify = (extra: string, before = "") => {
    const t = `${before}${LINE} ${extra}\n`;
    return leaseSchedule(leaseIn(t), settingsOf(t)).classification;
  };

  it("runs each of the five tests on the facts the line gives", () => {
    expect(classify("transfers-ownership")).toMatchObject({ transfersOwnership: true, classifiedAs: "finance", tested: true });
    expect(classify("purchase-option 1")).toMatchObject({ purchaseOption: true, classifiedAs: "finance" });
    expect(classify("specialized")).toMatchObject({ specialized: true, classifiedAs: "finance" });
    expect(classify("life 48 months")).toMatchObject({ classifiedAs: "finance", term: { met: true, threshold: 7_500 } });
    expect(classify("life 49 months")).toMatchObject({ classifiedAs: "operating", term: { met: false } });
    // At 0% the present value is the payments' total, 3,600.00.
    expect(classify("fair-value 4,000")).toMatchObject({ classifiedAs: "finance", presentValue: { met: true, threshold: 9_000 } });
    expect(classify("fair-value 4,000.01")).toMatchObject({ classifiedAs: "operating", presentValue: { met: false } });
    expect(classify("")).toMatchObject({ tested: false, classifiedAs: "operating", type: "operating" });
  });

  it("compares the thresholds exactly, and never shows a figure that contradicts its test", () => {
    const c = classify("fair-value 4,000.01");
    // 3,600 / 4,000.01 is 89.99978%, which rounds to 90.00% but is below 90%.
    expect(formatShare(c.presentValue!)).toBe("89.99%");
    expect(formatShare(classify("fair-value 4,000").presentValue!)).toBe("90.00%");
    expect(formatShare(classify("life 49 months").term!)).toBe("73.47%");
  });

  it("measures the present value test on the payments less the incentive", () => {
    const line = 'lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 incentive 1,000\n';
    const s = leaseSchedule(leaseIn(line));
    // 4,825.93 - 1,000.00 = 3,825.93, which is 76.52% of 5,000.
    expect(formatShare(s.classification.presentValue!)).toBe("76.52%");
    expect([s.classification.presentValue!.met, s.classification.classifiedAs]).toEqual([false, "operating"]);
    // The incentive comes off the right-of-use asset, not the liability.
    expect([s.liability, s.rightOfUse]).toEqual([372_593, 382_593]);
    // With the van's 6-year life, the term test still makes it a finance lease.
    expect(leaseSchedule(leaseIn(`${VAN} incentive 1,000\n`)).classification.classifiedAs).toBe("finance");
  });

  it("uses the thresholds in lease.majorPart and lease.substantiallyAll", () => {
    expect(classify("life 72 months").classifiedAs).toBe("operating");
    expect(classify("life 72 months", "set lease.majorPart 50%\n").classifiedAs).toBe("finance");
    expect(classify("fair-value 4,500").classifiedAs).toBe("operating");
    expect(classify("fair-value 4,500", "set lease.substantiallyAll 80%\n").classifiedAs).toBe("finance");
  });

  it("lets a stated type win, and says when it disagrees with the tests", () => {
    const c = classify("fair-value 3,700 type operating");
    expect([c.classifiedAs, c.stated, c.type]).toEqual(["finance", "operating", "operating"]);
    expect(classificationMessage(c)).toBe(
      "This lease is stated as operating, but the present value of the payments is 97.30% of the fair value, at or above 90%, which points to a finance lease (ASC 842-10-25-2(d)).",
    );
    expect(classificationMessage(classify("transfers-ownership life 40 months type operating"))).toBe(
      "This lease is stated as operating, but ownership transfers to the lessee (ASC 842-10-25-2(a)) and the lease term is 90.00% of the asset's remaining economic life, at or above 75% (ASC 842-10-25-2(c)), each of which points to a finance lease.",
    );
    expect(classificationMessage(classify("fair-value 30,000 life 72 months type finance"))).toBe(
      "This lease is stated as finance, but it meets none of the classification tests: the lease term is 50.00% of the asset's remaining economic life, below 75%, and the present value of the payments is 12.00% of the fair value, below 90% (ASC 842-10-25-2).",
    );
    expect(classificationMessage(classify(""))).toBe(
      "There are no facts to test this lease's classification, so it is treated as an operating lease. Add fair-value and life (or transfers-ownership, purchase-option or specialized), or state type finance or type operating.",
    );
    // A stated type with nothing to test, or one the tests agree with, raises nothing.
    expect(classificationMessage(classify("type finance"))).toBeUndefined();
    expect(classificationMessage(classify("fair-value 3,700 type finance"))).toBeUndefined();
  });

  it("is the lease-classification hint on the lease's line, which a file can turn off", () => {
    const t = `${LINE} purchase-option 100 type operating\n`;
    const r = read(t);
    const hints = diagnose(r.book, r.resolved).filter((d) => d.code === "lease-classification");
    expect(hints.map((d) => [d.severity, d.message, t.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
      ["hint", 'T: This lease is stated as operating, but the lessee is reasonably certain to exercise a purchase option, which points to a finance lease (ASC 842-10-25-2(b)).', t.trimEnd()],
    ]);
    const off = read(`set diagnostics.lease-classification off\n${t}`);
    expect(diagnose(off.book, off.resolved).filter((d) => d.code === "lease-classification")).toEqual([]);
  });
});

describe("lease schedules", () => {
  it("dates each period from commencement, on the same day or the month's last day", () => {
    const s = leaseSchedule(leaseIn('lease "C" payment 600 quarterly in arrears term 2 years rate 8% from 2026-01-31\n'));
    expect(s.rows.map((r) => r.date)).toEqual(["2026-04-30", "2026-07-31", "2026-10-31", "2027-01-31", "2027-04-30", "2027-07-31", "2027-10-31", "2028-01-31"]);
    expect(s.rows[0]!.start).toBe("2026-01-31");
    expect(periodicRate(s.lease)).toEqual(fraction(1, 50));
    // Excel: =ROUND(PV(8%/4, 8, -600), 2).
    const pv = (600 * (1 - 1.02 ** -8)) / 0.02;
    expect(s.liability).toBe(Math.round(pv * 100));
  });

  it("pays a purchase option at the end of the term and amortizes a finance lease over the asset's life", () => {
    const s = leaseSchedule(leaseIn('lease "Press" payment 1,000 annually in advance term 3 years rate 10% from 2026-01-01 purchase-option 500 life 5 years\n'));
    expect(s.type).toBe("finance");
    // 1,000 + 1,000/1.1 + 1,000/1.21 + 500/1.331 = 3,111.1946...
    expect([roundHalfUp(s.presentValue), s.liability, s.rightOfUse]).toEqual([311_119, 211_119, 311_119]);
    expect(s.rows.map((r) => [r.opening, r.interest, r.payment, r.closing])).toEqual([
      [211_119, 21_112, 100_000, 132_231],
      [132_231, 13_223, 100_000, 45_454],
      // The rate gives 45.45; the last period absorbs the cent.
      [45_454, 4_546, 50_000, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    expect(s.rows.map((r) => r.amortization)).toEqual([62_223, 62_223, 62_223, 62_223, 62_227]);
    expect(s.amortizationPeriods).toBe(5);
  });

  it("amortizes over the term when the life is longer but ownership stays with the lessor", () => {
    const s = leaseSchedule(leaseIn(`${VAN}\n`));
    expect([s.amortizationPeriods, s.rows.length]).toEqual([5, 5]);
  });

  it("takes the liability to zero with the final payment, the rounding it absorbs bounded by the number of periods in cents", () => {
    for (const frequency of ["monthly", "quarterly", "annually"] as const) {
      for (const timing of ["advance", "arrears"] as const) {
        for (const rate of [1, 250, 399, 600, 825, 1_200]) {
          for (const years of [1, 3, 7, 10]) {
            const line = `lease "L" payment 1,234.56 ${frequency} in ${timing} escalation 2.5% term ${years} years rate ${rate / 100}% from 2026-03-31\n`;
            const s = leaseSchedule(leaseIn(line));
            const due = s.rows.filter((r) => r.payment);
            // One payment in advance is all made at commencement: there is no liability.
            if (!due.length) {
              expect(s.liability, line).toBe(0);
              continue;
            }
            const last = due[due.length - 1]!;
            expect(last.closing, line).toBe(0);
            const byRate = roundHalfUp(fraction(BigInt(last.opening) * s.periodicRate.num, s.periodicRate.den));
            expect(Math.abs(last.interest - byRate), line).toBeLessThanOrEqual(due.length);
            expect(s.rows.reduce((t, r) => t + r.principal, 0), line).toBe(s.liability);
          }
        }
      }
    }
  });

  it("brings an operating lease's asset to exactly zero, whatever its escalation, costs, incentive or purchase option", () => {
    for (const extra of ["", "escalation 4%", "initial-direct-costs 2,500.01 incentive 1,000", "escalation 3% incentive 3,000", "purchase-option 900"]) {
      for (const timing of ["advance", "arrears"]) {
        const line = `lease "O" payment 2,000 monthly in ${timing} term 5 years rate 4.75% from 2026-01-15 type operating ${extra}\n`;
        const s = leaseSchedule(leaseIn(line));
        expect(s.rows[s.rows.length - 1]!.asset, line).toBe(0);
        expect(s.rows.reduce((t, r) => t + r.amortization, 0), line).toBe(s.rightOfUse);
        // One straight-line cost: every period the same but the last.
        expect(new Set(s.rows.slice(0, -1).map((r) => r.expense)).size, line).toBe(1);
      }
    }
  });

  it("at a zero rate, owes exactly the payments still to come", () => {
    const s = leaseSchedule(leaseIn('lease "Z" payment 250 monthly in advance term 12 months rate 0% from 2026-01-01 fair-value 9,000\n'));
    expect(s.liability).toBe(11 * 25_000);
    expect(s.rows.every((r) => r.interest === 0)).toBe(true);
  });

  it("works out the other classification's profile for the same lease", () => {
    const lease = leaseIn(`${VAN}\n`);
    const op = leaseSchedule(lease, { as: "operating" });
    expect(op.type).toBe("operating");
    expect(op.rows.map((r) => r.expense)).toEqual([110_000, 110_000, 110_000, 110_000, 110_000]);
    expect(op.classification.type).toBe("finance");
  });

  it("with lease.shortTerm on, keeps a lease of 12 months or less without a purchase option off the balance sheet", () => {
    const line = 'lease "Pop-up shop" payment 1,000 monthly in advance term 12 months rate 6% from 2026-01-01\n';
    const off = leaseSchedule(leaseIn(line), settingsOf(line));
    expect(off.shortTerm).toBe(false);
    expect(off.liability).toBeGreaterThan(0);
    const t = `set lease.shortTerm on\n${line}`;
    const on = leaseSchedule(leaseIn(t), settingsOf(t));
    expect([on.shortTerm, on.liability, on.rightOfUse]).toEqual([true, 0, 0]);
    expect(on.rows.map((r) => r.expense)).toEqual(Array(12).fill(100_000));
    expect(on.rows.every((r) => r.closing === 0 && r.asset === 0)).toBe(true);
    const longer = `set lease.shortTerm on\n${line.replace("12 months", "13 months")}`;
    expect(leaseSchedule(leaseIn(longer), settingsOf(longer)).shortTerm).toBe(false);
    const option = `set lease.shortTerm on\n${line.replace("from", "purchase-option 100 from")}`;
    expect(leaseSchedule(leaseIn(option), settingsOf(option)).shortTerm).toBe(false);
  });

  it("splits the liability at a date, interest accrued since the last payment included, into what is repaid within 12 months and the rest", () => {
    const van = leaseSchedule(leaseIn(`${VAN}\n`));
    // At the year end a whole year's interest (260.82) has accrued, and the 1 January payment of 1,100.00 settles it with 839.18 of principal.
    expect(leasePortions(van, "2026-12-31")).toEqual({ asOf: "2026-12-31", balance: 398_675, current: 110_000, longTerm: 288_675 });
    // Halfway through the year, 181 of the period's 365 days have accrued: 260.82 × 181 / 365 = 129.34.
    expect(leasePortions(van, "2026-06-30")).toEqual({ asOf: "2026-06-30", balance: 385_527, current: 96_852, longTerm: 288_675 });
    // On a payment date the payment is made, and the day's interest on what is left has accrued: 202.07 / 365 = 0.55.
    expect(leasePortions(van, "2027-01-01")).toEqual({ asOf: "2027-01-01", balance: 288_730, current: 89_848, longTerm: 198_882 });
    expect(leasePortions(van, "2025-12-31")).toEqual({ asOf: "2025-12-31", balance: 0, current: 0, longTerm: 0 });
    // The car after its December payment, with December's 56.41 accrued: the liability matches the asset, as an operating lease paid in advance does at a period end.
    const car = leaseSchedule(leaseIn(`${CAR}\n`), { asOf: "2026-12-31" });
    expect(car.portions).toEqual({ asOf: "2026-12-31", balance: 1_133_786, current: 552_837, longTerm: 580_949 });
    expect(car.portions!.balance).toBe(car.rows[11]!.asset);
  });

  it("takes the incentive off a short-term lease's straight-line cost", () => {
    const t = 'set lease.shortTerm on\nlease "Pop-up" payment 1,000 monthly in advance term 12 months rate 6% from 2026-01-01 incentive 1,200\n';
    const s = leaseSchedule(leaseIn(t), settingsOf(t));
    expect(s.totalExpense).toBe(1_080_000);
    expect(s.rows.map((r) => r.expense)).toEqual(Array(12).fill(90_000));
  });

  it("works out a 50-year monthly lease fast enough to drag", () => {
    const lease = leaseIn('lease "L" payment 2,000 monthly in arrears escalation 3% term 50 years rate 6% from 2026-01-01 fair-value 900,000 life 50 years\n');
    leaseSchedule(lease);
    const times = Array.from({ length: 7 }, () => {
      const t = performance.now();
      leaseSchedule(lease);
      return performance.now() - t;
    });
    expect(Math.min(...times)).toBeLessThan(8);
  });

  it("groups periods into lease years", () => {
    const years = leaseYears(leaseSchedule(leaseIn(`${CAR}\n`)));
    expect(years.map((y) => [y.year, y.start, y.end, y.count])).toEqual([
      [1, "2026-01-01", "2027-01-01", 12],
      [2, "2027-01-01", "2028-01-01", 12],
      [3, "2028-01-01", "2029-01-01", 12],
    ]);
  });

  it("spreads a total straight-line, rounding down with the last period taking the rest", () => {
    const f = spread(482_593, 5);
    expect([1, 2, 3, 4, 5, 6].map(f)).toEqual([96_518, 96_518, 96_518, 96_518, 96_521, 0]);
  });
});

describe("lease-mismatch", () => {
  const BOOK = `book "Copperline" period 2026-01-01..2027-12-31
${VAN}

2026-01-01 Delivery van lease commences
  Finance Lease Right-of-Use Asset 4,825.93
    Finance Lease Liability 3,725.93
    Cash 1,100

2026-12-31 Interest on the van lease [adjusting]
  Interest Expense 260.82
    Finance Lease Liability

2026-12-31 Amortize the van [adjusting]
  Amortization Expense 965.18
    Finance Lease Right-of-Use Asset

2027-01-01 Van lease payment
  Finance Lease Liability 1,100
    Cash

2027-01-20 Sales
  Cash 5,000
    Sales Revenue
`;
  const hints = (text: string) => {
    const r = read(text);
    return diagnose(r.book, r.resolved).filter((d) => d.code === "lease-mismatch");
  };
  const messages = (text: string) => hints(text).map((d) => d.message);
  const fixed = (text: string, d: Diagnostic): Book => d.fixes![0]!.apply(read(text).book);
  const hintsIn = (book: Book) => diagnose(book).filter((d) => d.code === "lease-mismatch");

  it("is quiet when the entries follow the schedule", () => {
    expect(read(BOOK).diagnostics).toEqual([]);
    expect(hints(BOOK)).toEqual([]);
  });

  it("puts every day in exactly one window, the grace days giving way to the next period", () => {
    const s = leaseSchedule(leaseIn(`${CAR}\n`));
    const events = leaseEventDates(s);
    expect(events.slice(0, 3)).toEqual(["2026-01-01", "2026-02-01", "2026-03-01"]);
    expect(leaseWindows(events, 7).slice(0, 3)).toEqual(["2026-01-08", "2026-02-08", "2026-03-08"]);
    expect(leaseWindows(events, 31).slice(0, 2)).toEqual(["2026-01-31", "2026-02-28"]);
    // A short-term lease paid in advance gathers its entries around each payment.
    const t = `set lease.shortTerm on\n${CAR.replace("36 months", "6 months")}\n`;
    expect(leaseEventDates(leaseSchedule(leaseIn(t), settingsOf(t)))).toEqual(["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01"]);
  });

  it("flags principal that differs, with no fix when more than one line makes it", () => {
    const text = BOOK.replace("Finance Lease Liability 1,100\n    Cash", "Finance Lease Liability 1,000\n    Cash");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Delivery van lease schedule takes $839.18 off the lease liability in the period ending January 1, 2027, and the book records $739.18 in Finance Lease Liability for it",
    ]);
    // The accrual and the payment both move the liability in this window, so no one line is at fault.
    expect(found[0]!.fixes).toBeUndefined();
  });

  it("flags interest that differs, and its fix makes the hint go away", () => {
    const text = BOOK.replace("Interest Expense 260.82", "Interest Expense 250");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Delivery van lease schedule has $260.82 of interest for the period ending January 1, 2027, and the book records $250.00 in Interest Expense for it",
      "The Delivery van lease schedule takes $839.18 off the lease liability in the period ending January 1, 2027, and the book records $850.00 in Finance Lease Liability for it",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Change the interest to $260.82"]);
    expect(hintsIn(fixed(text, found[0]!))).toEqual([]);
  });

  it("flags amortization that differs, and changes it", () => {
    const text = BOOK.replace("Amortization Expense 965.18", "Amortization Expense 965");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Delivery van lease schedule amortizes $965.18 of the right-of-use asset in the period ending January 1, 2027, and the book records $965.00 in Finance Lease Right-of-Use Asset for it",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Change the right-of-use asset to $965.18"]);
    expect(hintsIn(fixed(text, found[0]!))).toEqual([]);
  });

  it("flags a commencement that differs from the schedule", () => {
    const text = BOOK.replace("Asset 4,825.93\n    Finance Lease Liability 3,725.93", "Asset 4,800\n    Finance Lease Liability 3,700");
    // Findings come in the order of the lines they point at.
    expect(messages(text).slice(0, 2)).toEqual([
      "The Delivery van lease schedule records a right-of-use asset of $4,825.93 at commencement on January 1, 2026, and the book records $4,800.00 in Finance Lease Right-of-Use Asset for it",
      "The Delivery van lease schedule records a lease liability of $3,725.93 at commencement on January 1, 2026, and the book records $3,700.00 in Finance Lease Liability for it",
    ]);
  });

  it("flags a period the book doesn't record, and adds its entries", () => {
    const text = BOOK.replace(/2026-12-31 Interest[\s\S]*?2027-01-20/, "2027-01-20");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Delivery van lease schedule has $260.82 of interest, $839.18 off the lease liability and $965.18 of amortization for the period ending January 1, 2027, and the book records none of it",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Add the Delivery van lease's entries for the period ending January 1, 2027"]);
    const book = fixed(text, found[0]!);
    // Interest accrues on the liability at the period's end; the payment settles it (operating cash) and the principal (financing cash).
    expect(book.entries.slice(-4).map((e) => [e.date, e.memo, e.tags, e.lines.map((l) => `${l.side} ${l.account} ${l.amount}`)])).toEqual([
      ["2026-12-31", "Interest on the Delivery van lease", ["adjusting"], ["dr interest-expense 26082", "cr finance-lease-liability 26082"]],
      ["2026-12-31", "Amortize the Delivery van right-of-use asset", ["adjusting"], ["dr amortization-expense 96518", "cr finance-lease-right-of-use-asset 96518"]],
      ["2027-01-01", "Pay interest on the Delivery van lease", ["operating"], ["dr finance-lease-liability 26082", "cr cash 26082"]],
      ["2027-01-01", "Pay the Delivery van lease liability", ["financing"], ["dr finance-lease-liability 83918", "cr cash 83918"]],
    ]);
    expect(hintsIn(book)).toEqual([]);
  });

  it("tags a finance lease's payment at commencement as investing by default, or as financing when lease.commencementPayment says so", () => {
    const van = (set: string) => `${set}book "Copperline" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years

2026-01-20 Counter sales
  Cash 900
    Sales Revenue
`;
    for (const [set, section] of [
      ["", "investing"],
      ["set lease.commencementPayment financing\n", "financing"],
    ] as const) {
      const r = read(van(set));
      const d = diagnose(r.book, r.resolved).find((x) => x.code === "lease-mismatch" && x.fixes?.length)!;
      const added = d.fixes![0]!.apply(r.book).entries.at(-1)!;
      expect([added.memo, added.tags], section).toEqual(["Commence the Delivery van lease", [section]]);
      const cf = cashFlow(d.fixes![0]!.apply(r.book), "direct");
      expect(cf[section].items.map((i) => [i.memo, i.amount]), section).toEqual([["Commence the Delivery van lease", -110_000]]);
    }
  });

  it("tags the entries it adds for an operating lease as operating, so the whole payment shows in operating activities", () => {
    const car = `book "Copperline" period 2026-01-01..2026-12-31
lease "Company car" payment 500 monthly term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating

2026-02-20 Counter sales
  Cash 900
    Sales Revenue
`;
    let book = read(car).book;
    for (let k = 0; k < 3; k++) {
      const d = hintsIn(book).find((x) => x.fixes?.length);
      if (d) book = d.fixes![0]!.apply(book);
    }
    expect(book.entries.slice(1).map((e) => [e.date, e.memo, e.tags])).toEqual([
      ["2026-01-01", "Commence the Company car lease", ["operating"]],
      ["2026-02-01", "Record the Company car lease cost", ["operating"]],
    ]);
    expect(hintsIn(book)).toEqual([]);
    const cf = cashFlow(book, "direct");
    expect(cf.financing.items).toEqual([]);
    expect(cf.operating.items.filter((i) => i.memo !== "Counter sales").map((i) => i.amount)).toEqual([-50_000, -50_000]);
    // Both payments, the one at commencement and the one the period's entry records with the cost, are on the lease line.
    expect(cf.operating.classes.map((c) => [c.class, c.total, c.items.map((i) => i.memo)])).toEqual([
      ["customers", 90_000, ["Counter sales"]],
      ["operating-leases", -100_000, ["Commence the Company car lease", "Record the Company car lease cost"]],
    ]);
  });

  it("counts as the lease's interest only what entries posting to the lease liability record, so a loan's interest is left alone", () => {
    const loan = "2026-06-30 Interest on the bank loan\n  Interest Expense 400\n    Cash\n\n2027-01-01 Van lease payment";
    const text = BOOK.replace("2027-01-01 Van lease payment", loan);
    expect(read(text).diagnostics).toEqual([]);
    expect(hints(text)).toEqual([]);
  });

  /** The van in a book for 2026 alone, closed at the year end. */
  const YEAR = `book "Copperline" period 2026-01-01..2026-12-31
${VAN}

2026-01-01 Delivery van lease commences
  Finance Lease Right-of-Use Asset 4,825.93
    Finance Lease Liability 3,725.93
    Cash 1,100

2026-12-31 Interest on the van lease [adjusting]
  Interest Expense 260.82
    Finance Lease Liability

2026-12-31 Amortize the van [adjusting]
  Amortization Expense 965.18
    Finance Lease Right-of-Use Asset
`;

  it("compares the period running past a book's year end as it has accrued by the last day", () => {
    expect(hints(YEAR)).toEqual([]);
    expect(messages(YEAR.replace("Interest Expense 260.82", "Interest Expense 250"))).toEqual([
      "The Delivery van lease schedule has $260.82 of interest for the period ending January 1, 2027, as accrued by December 31, 2026, and the book records $250.00 in Interest Expense for it",
      "The Delivery van lease schedule adds $260.82 to the lease liability in the period ending January 1, 2027, as accrued by December 31, 2026, and the book records $250.00 in Finance Lease Liability for it",
    ]);
    // With no year-end entries the period is flagged, and the fix adds the accruals on the last day.
    const bare = YEAR.replace(/2026-12-31 Interest[\s\S]*$/, "2026-12-31 Sales\n  Cash 500\n    Sales Revenue\n");
    const found = hints(bare);
    expect(found.map((d) => d.message)).toEqual([
      "The Delivery van lease schedule has $260.82 of interest, $260.82 added to the lease liability and $965.18 of amortization for the period ending January 1, 2027, as accrued by December 31, 2026, and the book records none of it",
    ]);
    const book = fixed(bare, found[0]!);
    expect(book.entries.slice(-2).map((e) => [e.date, e.lines.map((l) => `${l.side} ${l.account} ${l.amount}`)])).toEqual([
      ["2026-12-31", ["dr interest-expense 26082", "cr finance-lease-liability 26082"]],
      ["2026-12-31", ["dr amortization-expense 96518", "cr finance-lease-right-of-use-asset 96518"]],
    ]);
    expect(hintsIn(book)).toEqual([]);
    // A book that hasn't reached its year end leaves the open period alone.
    expect(hints(YEAR.replace(/2026-12-31 Interest[\s\S]*$/, "2026-06-30 Sales\n  Cash 500\n    Sales Revenue\n"))).toEqual([]);
  });

  it("compares what falls in the book of a period that began in the year before", () => {
    const next = `book "Copperline" period 2027-01-01..2027-12-31
${VAN}

2027-01-01 Van lease payment
  Finance Lease Liability 1,100
    Cash

2027-12-31 Interest on the van lease [adjusting]
  Interest Expense 202.07
    Finance Lease Liability

2027-12-31 Amortize the van [adjusting]
  Amortization Expense 965.18
    Finance Lease Right-of-Use Asset
`;
    expect(hints(next)).toEqual([]);
    // Last year's book accrued all the interest the payment settles, so here the whole payment comes off the liability.
    expect(messages(next.replace("Liability 1,100", "Liability 1,000"))).toEqual([
      "The Delivery van lease schedule takes $1,100.00 off the lease liability in the period ending January 1, 2027, and the book records $1,000.00 in Finance Lease Liability for it",
    ]);
  });

  it("flags a commencement the book doesn't record, and adds it", () => {
    const text = BOOK.replace(/2026-01-01 Delivery[\s\S]*?Cash 1,100\n\n/, "");
    const found = hints(text);
    expect(found.map((d) => d.message)[0]).toBe(
      "The Delivery van lease schedule has a right-of-use asset of $4,825.93 and a lease liability of $3,725.93 for commencement on January 1, 2026, and the book records none of it",
    );
    const book = fixed(text, found[0]!);
    expect(book.entries.at(-1)!.lines.map((l) => `${l.side} ${l.account} ${l.amount}`)).toEqual([
      "dr finance-lease-right-of-use-asset 482593",
      "cr finance-lease-liability 372593",
      "cr cash 110000",
    ]);
    expect(hintsIn(book)).toEqual([]);
  });

  it("counts a payment posted within the grace days toward the period it is due in", () => {
    const late = BOOK.replace("2027-01-01 Van lease payment", "2027-01-05 Van lease payment");
    expect(hints(late)).toEqual([]);
    expect(messages(`set lease.graceDays 0\n${late}`)).toContain(
      "The Delivery van lease schedule takes $839.18 off the lease liability in the period ending January 1, 2027, and the book records -$260.82 in Finance Lease Liability for it",
    );
  });

  it("is quiet for windows that close after the book's latest entry", () => {
    expect(hints(BOOK.replace(/2027-01-20 Sales[\s\S]*$/, ""))).toEqual([]);
  });

  it("follows an operating lease's single cost, liability and plug", () => {
    const text = `book "Copperline" period 2026-01-01..2026-12-31
${CAR}

Jan 1 Company car lease commences
  Operating Lease Right-of-Use Asset 16,517.69
    Operating Lease Liability 16,017.69
    Cash 500

Feb 1 Company car lease
  Operating Lease Cost 500
  Operating Lease Liability 419.91
    Cash 500
    Operating Lease Right-of-Use Asset 419.91

Feb 20 Sales
  Cash 900
    Sales Revenue
`;
    expect(read(text).diagnostics).toEqual([]);
    expect(hints(text)).toEqual([]);
    const found = hints(text.replace("Operating Lease Cost 500\n  Operating Lease Liability 419.91", "Operating Lease Cost 480\n  Operating Lease Liability 439.91"));
    expect(found.map((d) => d.message)).toEqual([
      "The Company car lease schedule has $500.00 of lease cost for the period ending February 1, 2026, and the book records $480.00 in Operating Lease Cost for it",
      "The Company car lease schedule takes $419.91 off the lease liability in the period ending February 1, 2026, and the book records $439.91 in Operating Lease Liability for it",
    ]);
  });

  it("leaves alone accounts two leases share, and can be turned off", () => {
    const two = BOOK.replace(VAN, `${VAN}\n${VAN.replace("Delivery van", "Second van")}`).replace("Interest Expense 260.82", "Interest Expense 250");
    expect(hints(two)).toEqual([]);
    expect(hints(`set diagnostics.lease-mismatch off\n${BOOK.replace("Interest Expense 260.82", "Interest Expense 250")}`)).toEqual([]);
  });

  it("compares a short-term lease's cost alone", () => {
    const text = `set lease.shortTerm on
book "B" period 2026-01-01..2026-12-31
lease "Pop-up" payment 1,000 monthly in advance term 6 months rate 6% from 2026-01-01

Jan 1 Pop-up rent
  Operating Lease Cost 1,000
    Cash

Feb 1 Pop-up rent
  Operating Lease Cost 900
    Cash

Mar 20 Sales
  Cash 900
    Sales Revenue
`;
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      // No March payment by March 20, when the book has moved past that window.
      "The Pop-up lease schedule has $1,000.00 of lease cost for the period starting March 1, 2026, and the book records none of it",
      "The Pop-up lease schedule has $1,000.00 of lease cost for the period starting February 1, 2026, and the book records $900.00 in Operating Lease Cost for it",
    ]);
    // Cash goes out when each payment is made, so the fix changes the one cost line and its credit.
    expect(found[0]!.fixes).toBeUndefined();
    expect(found[1]!.fixes!.map((f) => f.label)).toEqual(["Change the lease cost to $1,000.00"]);
  });
});

describe("the indirect cash flow statement", () => {
  it("nets each operating lease's asset, liability and cost into one noncash lease expense line, and leaves a finance lease's accounts alone", () => {
    const group = intermediatePack.cashFlowAdjustments!.find((g) => g.label === "Noncash lease expense")!;
    const shop = 'lease "Shop" payment 2,000 monthly term 24 months rate 5% from 2026-01-01 type operating asset "Shop Right of Use" account "Shop Lease Liability" expense "Shop Rent"';
    const book = read(`account "Shop Right of Use" asset\naccount "Shop Lease Liability" liability\naccount "Shop Rent" expense\n${VAN}\n${CAR}\n${shop}\n`).book;
    expect(group.accounts(book)).toEqual([
      "operating-lease-right-of-use-asset",
      "operating-lease-liability",
      "operating-lease-cost",
      "shop-right-of-use",
      "shop-lease-liability",
      "shop-rent",
    ]);
    expect(group.accounts(read(`${VAN}\n`).book)).toEqual([]);
  });
});

describe("the direct cash flow statement", () => {
  const lines = (text: string) => {
    const cf = cashFlow(read(text).book, "direct");
    return {
      sections: [cf.operating.total, cf.investing.total, cf.financing.total],
      classes: cf.operating.classes.map((c) => [c.class, c.total, c.items.map((i) => i.memo)]),
    };
  };

  it("puts an untagged payment of an operating lease's liability under operating activities, on the lease line", () => {
    const t1 = `book "T1" period 2026-01-01..2026-12-31
lease "Car" payment 500 monthly in advance term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating

Jan 1  Owners invest
  Cash  50,000
      Common Stock   50,000

Feb 1 Pay February lease
  Operating Lease Liability  500
      Cash    500

Mar 1 Pay interest and principal on note
  Interest Expense  100
  Notes Payable 900
      Cash 1,000
`;
    expect(lines(t1)).toEqual({
      // The lease's 500 and the note's 100 of interest are operating; the 900 of principal and the owners' 50,000 are financing.
      sections: [-600_00, 0, 50_000_00 - 900_00],
      classes: [
        ["interest-paid", -100_00, ["Pay interest and principal on note"]],
        ["operating-leases", -500_00, ["Pay February lease"]],
      ],
    });
  });

  it("puts the payment an entry records with the period's cost on the lease line, tagged or not", () => {
    // The example in docs/intermediate.md, whose February entry records the cost and the payment together.
    const car = (tag: string) => `book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Company car" payment 500 monthly term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating

Jan 1  Company car lease commences
  Operating Lease Right-of-Use Asset  16,517.69
    Operating Lease Liability         16,017.69
    Cash                                 500

Feb 1  Company car lease${tag}
  Operating Lease Cost                   500
  Operating Lease Liability              419.91
    Cash                                 500
    Operating Lease Right-of-Use Asset   419.91

Feb 20 Counter sales
  Cash                                   900
    Sales Revenue
`;
    for (const tag of ["   [operating]", ""]) {
      expect(lines(car(tag)), tag || "untagged").toEqual({
        sections: [-100_00, 0, 0],
        classes: [
          ["customers", 900_00, ["Counter sales"]],
          ["operating-leases", -1_000_00, ["Company car lease commences", "Company car lease"]],
        ],
      });
    }
  });

  it("leaves a short-term lease's cost, paid without touching the liability or the right-of-use asset, with suppliers", () => {
    const short = `book "T" period 2026-01-01..2026-12-31
lease "Company car" payment 500 monthly term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating
open Cash 1,000
open Common Stock 1,000

Mar 3 Hire a van for a week: Operating Lease Cost 300 / Cash 300
`;
    expect(lines(short).classes).toEqual([["suppliers-and-employees", -300_00, ["Hire a van for a week"]]]);
  });

  it("names each finance lease's liability for the interest paid on it, and no operating lease's", () => {
    const group = intermediatePack.cashFlowClasses!.find((g) => g.nature === "interest-and-dividends")!;
    const truck = 'lease "Truck" payment 900 monthly term 48 months rate 6% from 2026-01-01 type finance account "Truck Lease Liability" asset "Truck Right of Use"';
    const book = read(`account "Truck Lease Liability" liability group long-term-liabilities\naccount "Truck Right of Use" asset group property-plant-equipment\n${VAN}\n${CAR}\n${truck}\n`).book;
    // The van is a finance lease by the default thresholds; the car is an operating lease.
    expect(group.accounts(book)).toEqual(["finance-lease-liability", "truck-lease-liability"]);
    expect(group.accounts(read(`${CAR}\n`).book)).toEqual([]);
  });

  it("names each operating lease's liability and right-of-use asset for a line of its own, and no finance lease's", () => {
    const group = intermediatePack.cashFlowClasses!.find((g) => g.line)!;
    expect(group.line).toEqual({ id: "operating-leases", label: "Cash paid for operating leases" });
    expect(group.accounts(read(`${VAN}\n${CAR}\n`).book)).toEqual(["operating-lease-liability", "operating-lease-right-of-use-asset"]);
    expect(group.accounts(read(`${VAN}\n`).book)).toEqual([]);
  });

  it("shows an operating lease's payments on their line, before other operating cash paid, and leaves a short-term lease's cost where core puts it", () => {
    const book = read(`${CAR}
open Cash 20,000
open Common Stock 20,000

2026-01-01 Company car lease commences, first month paid   [operating]
  Operating Lease Right-of-Use Asset  16,517.69
    Operating Lease Liability         16,017.69
    Cash                                 500

2026-02-01 Pay the car's rent   [operating]: Operating Lease Liability 500 / Cash 500

2026-02-03 Hire a van for a week: Operating Lease Cost 300 / Cash 300
`).book;
    const cf = cashFlow(book, "direct");
    expect(cf.operating.classes.map((c) => [c.class, c.label, c.total, c.items.length])).toEqual([
      ["suppliers-and-employees", "Cash paid to suppliers and employees", -300_00, 1],
      ["operating-leases", "Cash paid for operating leases", -1_000_00, 2],
    ]);
  });

  it("puts the interest paid on a finance lease under interest paid, and its principal under financing activities", () => {
    const book = read(`account "Finance Lease Liability" liability group long-term-liabilities
${VAN}
open Cash 10,000
open Common Stock 10,000

2026-12-31 Interest on the van lease   [adjusting]: Interest Expense 260.82 / Finance Lease Liability 260.82

2027-01-01 Pay interest on the van lease   [operating]: Finance Lease Liability 260.82 / Cash 260.82

2027-01-01 Pay down the van lease   [financing]: Finance Lease Liability 839.18 / Cash 839.18
`).book;
    const cf = cashFlow(book, "direct");
    expect(cf.operating.classes.map((c) => [c.class, c.total])).toEqual([["interest-paid", -260_82]]);
    expect(cf.financing.total).toBe(-839_18);
  });
});

describe("settings", () => {
  it("are read with their defaults", () => {
    expect(leaseSettings()).toEqual({ timing: "advance", majorPart: 7_500, substantiallyAll: 9_000, shortTerm: false, commencementPayment: "investing", graceDays: 7, rateStep: bp(25), grain: "year" });
    expect(leaseSettings(resolveSettings({ lease: { rateStep: "1%", graceDays: 3 } } as never).settings)).toMatchObject({ rateStep: bp(100), graceDays: 3 });
  });
});
