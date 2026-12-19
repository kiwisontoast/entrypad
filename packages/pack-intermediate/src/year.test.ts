import { readFileSync } from "node:fs";
import { balanceSheet, cashFlow, diagnose, diagnoseModels, equation, incomeStatement, ledger, parse, registerPack, retainedEarnings, trialBalance, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copperlineSample } from "../../../examples/copperline.ts";
import type { CopperlineExpected } from "../../../examples/copperline.ts";
import { intermediatePack } from "./index.js";
import { bondsOf } from "./bond/read.js";
import { bondSchedule } from "./bond/schedule.js";
import { bondSettings } from "./bond/settings.js";
import { leasesOf } from "./lease/read.js";
import { leasePortions, leaseSchedule } from "./lease/schedule.js";
import { leaseSettings } from "./lease/settings.js";
import { contractFigures } from "./revenue/balances.js";
import type { ContractInputs } from "./revenue/read.js";
import { revenueSettings } from "./revenue/settings.js";
import { deferredTax } from "./tax/deferred.js";
import type { DeferredTaxInputs } from "./tax/read.js";

/**
 * Copperline Fabrication's 2027, the intermediate pack's full year of books,
 * against the figures examples/copperline.ts works out without the pack's
 * code: every statement, and each lease, the bond, deferred tax and both
 * contracts, with the book's entries following their schedules so that no
 * check has anything to say about them.
 */
const dir = new URL("../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8").replace(/\r\n/g, "\n");
const sample = copperlineSample();
const text = read(`${sample.slug}.entrypad`);
const expected = JSON.parse(read(`${sample.slug}.expected.json`)) as CopperlineExpected;

/** "12,345.67" or "-200.00" to cents, without using the code under test. */
const cents = (dollars: string) => {
  const negative = dollars.startsWith("-");
  const [whole, frac = "00"] = dollars.replace(/[-,]/g, "").split(".");
  const value = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return negative ? -value : value;
};
const allCents = (figures: Record<string, string>) => Object.fromEntries(Object.entries(figures).map(([k, v]) => [k, cents(v)]));

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

describe("the Copperline Fabrication year", () => {
  const parsed = () => parse(text);

  it("is checked in exactly as the generator writes it", () => {
    expect(text).toBe(sample.text);
    expect(expected).toEqual(sample.expected);
  });

  it("reads without a problem, and no check finds anything to say about its leases, bond, deferred tax or contracts", () => {
    const { book, diagnostics, models, resolved } = parsed();
    expect(diagnostics).toEqual([]);
    // The everyday entries with cash and no tag have their section inferred, as in every sample book; nothing else is flagged.
    expect(diagnose(book, resolved).filter((d) => d.code !== "inferred-cash-section")).toEqual([]);
    expect(diagnoseModels(models, book, resolved)).toEqual([]);
    // Every entry for an instrument is tagged where its accounts don't settle the section.
    const instrument = /lease|Series A|gantry|stairs|plasma/i;
    const inferred = diagnose(book, resolved).filter((d) => d.code === "inferred-cash-section");
    const memos = [...new Set(inferred.map((d) => book.entries.find((e) => e.id === d.target.entry)!.memo!))];
    expect(memos.length).toBeGreaterThan(0);
    // Billing and collecting a contract, or paying for its steel, are everyday operating entries.
    expect(memos.filter((m) => instrument.test(m) && !/^(Collect|Pay for)/.test(m))).toEqual([]);
  });

  it("has the expected name, period and entries, 10 to 26 a month", () => {
    const { book } = parsed();
    expect(book.name).toBe(expected.book);
    expect(book.period).toEqual(expected.period);
    expect(book.entries).toHaveLength(expected.entries);
    for (let m = 1; m <= 12; m++) {
      const month = book.entries.filter((e) => e.date?.slice(5, 7) === String(m).padStart(2, "0")).length;
      expect(month, `month ${m}`).toBeGreaterThanOrEqual(10);
      expect(month, `month ${m}`).toBeLessThanOrEqual(26);
    }
  });

  it("gives every account the expected balance, and leaves the rest at zero", () => {
    const actual = ledger(parsed().book);
    for (const row of actual.values()) {
      const want = expected.balances[row.account.name];
      expect(row.balance, row.account.name).toBe(want === undefined ? 0 : cents(want));
    }
    for (const name of Object.keys(expected.balances)) expect([...actual.values()].some((r) => r.account.name === name), name).toBe(true);
  });

  it("has the expected trial balance and accounting equation", () => {
    const { book } = parsed();
    const tb = trialBalance(book);
    expect(tb.balanced).toBe(true);
    expect({ debits: tb.debits, credits: tb.credits }).toEqual({ debits: cents(expected.trialBalance.debits), credits: cents(expected.trialBalance.credits) });
    const rows = Object.fromEntries(tb.rows.map((r) => [r.account.name, r.debit ? { debit: r.debit } : { credit: r.credit }]));
    const want = Object.fromEntries(Object.entries(expected.trialBalance.rows).map(([name, row]) => [name, "debit" in row ? { debit: cents(row.debit) } : { credit: cents(row.credit) }]));
    expect(rows).toEqual(want);
    const eq = equation(book);
    expect(eq.balanced).toBe(true);
    expect({ assets: eq.assets, liabilities: eq.liabilities, equity: eq.equity, netIncome: eq.netIncome }).toEqual(allCents(expected.equation));
  });

  it("has the expected income statement and statement of retained earnings", () => {
    const { book } = parsed();
    const is = incomeStatement(book);
    expect({
      revenue: is.revenue.total,
      costOfSales: is.costOfSales.total,
      grossProfit: is.grossProfit,
      operatingExpenses: is.operatingExpenses.total,
      operatingIncome: is.operatingIncome,
      otherRevenue: is.otherRevenue.total,
      otherExpenses: is.otherExpenses.total,
      incomeBeforeTaxes: is.incomeBeforeTaxes,
      incomeTaxes: is.incomeTaxes.total,
      netIncome: is.netIncome,
    }).toEqual(allCents(expected.incomeStatement));
    expect(retainedEarnings(book)).toEqual(allCents(expected.retainedEarnings));
  });

  it("has the expected balance sheet, with the right-of-use assets, the bonds, the leases and deferred tax in their sections", () => {
    const bs = balanceSheet(parsed().book);
    const section = (sections: typeof bs.assets, id: string) => sections.find((s) => s.id === id)?.total ?? 0;
    expect(bs.balanced).toBe(true);
    expect(bs.assets.map((s) => s.id)).toEqual(["current-assets", "property-plant-equipment", "other-assets"]);
    expect(bs.liabilities.map((s) => s.id)).toEqual(["current-liabilities", "long-term-liabilities"]);
    expect({
      currentAssets: section(bs.assets, "current-assets"),
      propertyPlantEquipment: section(bs.assets, "property-plant-equipment"),
      otherAssets: section(bs.assets, "other-assets"),
      totalAssets: bs.totalAssets,
      currentLiabilities: section(bs.liabilities, "current-liabilities"),
      longTermLiabilities: section(bs.liabilities, "long-term-liabilities"),
      totalLiabilities: bs.totalLiabilities,
      contributedCapital: bs.contributedCapital.total,
      retainedEarnings: bs.retainedEarnings,
      totalEquity: bs.totalEquity,
      totalLiabilitiesAndEquity: bs.totalLiabilitiesAndEquity,
    }).toEqual(allCents(expected.balanceSheet));
    // Each lease's current portion on a line of its own under current liabilities; the rest stays on the liability's account.
    const [workshop, truck] = expected.leases.map((l) => l.atYearEnd);
    const lines = bs.liabilities.map((s) => [s.id, s.lines.filter((l) => l.label || /Lease Liability/.test(l.account.name)).map((l) => [l.label ?? l.account.name, l.amount])]);
    expect(lines).toEqual([
      [
        "current-liabilities",
        [
          ["Operating lease liabilities, current", cents(workshop!.current)],
          ["Finance lease liabilities, current", cents(truck!.current)],
        ],
      ],
      [
        "long-term-liabilities",
        [
          ["Operating Lease Liability", cents(workshop!.liability) - cents(workshop!.current)],
          ["Finance Lease Liability", cents(truck!.liability) - cents(truck!.current)],
        ],
      ],
    ]);
  });

  it("has the expected cash flow statement by the direct method, with the lease commencements as noncash activities", () => {
    const cf = cashFlow(parsed().book, "direct");
    const want = expected.cashFlow;
    expect({
      operating: cf.operating.total,
      investing: cf.investing.total,
      financing: cf.financing.total,
      netChange: cf.netChange,
      beginningCash: cf.beginningCash,
      endingCash: cf.endingCash,
    }).toEqual(allCents({ operating: want.operating, investing: want.investing, financing: want.financing, netChange: want.netChange, beginningCash: want.beginningCash, endingCash: want.endingCash }));
    expect(cf.nonCashActivities.map((a) => ({ date: a.date, memo: a.memo, amount: a.amount }))).toEqual(want.nonCash.map((a) => ({ ...a, amount: cents(a.amount) })));
  });

  it("discloses the interest and income taxes paid with the indirect method", () => {
    expect(cashFlow(parsed().book, "indirect").supplemental).toEqual(allCents(expected.cashFlow.supplemental));
  });

  it("has the expected classes of operating cash by the direct method, the finance lease's interest among the interest paid", () => {
    const cf = cashFlow(parsed().book, "direct");
    expect(cf.operating.classes.map((c) => [c.class, c.total, c.items.length])).toEqual(
      Object.entries(expected.cashFlow.direct).map(([c, v]) => [c, cents(v.amount), v.entries]),
    );
    const interest = cf.operating.classes.find((c) => c.class === "interest-paid")!;
    expect(interest.items.filter((i) => i.memo === "Pay interest on the truck lease")).toHaveLength(9);
  });

  it("reaches the same operating cash by the indirect method, with deferred tax and the operating lease on lines of their own", () => {
    const { book } = parsed();
    const op = cashFlow(book, "indirect").operating;
    const want = expected.cashFlow.indirect;
    const byName = (lines: typeof op.adjustments) => Object.fromEntries(lines.map((l) => [l.label ?? l.account.name, l.amount]));
    const adjustments = byName(op.adjustments);
    expect(op.netIncome).toBe(cents(want.netIncome));
    // The pack names deferred tax, the operating lease's noncash cost, the finance lease's interest added to its
    // liability and the interest paid out of it, and the bond discount's amortisation; core lists depreciation and
    // the finance lease's amortisation under their expenses.
    expect(Object.keys(adjustments)).toEqual([
      "Depreciation Expense",
      "Deferred income taxes",
      "Noncash lease expense",
      "Interest added to the finance lease liability",
      "Finance lease interest paid",
      "Amortization Expense",
      "Amortization of bond discount",
    ]);
    expect(adjustments["Depreciation Expense"]).toBe(cents(want.depreciation));
    expect(adjustments["Amortization Expense"]).toBe(cents(want.rightOfUseAmortization));
    expect(adjustments["Amortization of bond discount"]).toBe(cents(want.bondDiscountAmortization));
    expect(adjustments["Deferred income taxes"]).toBe(cents(want.deferredIncomeTaxes));
    expect(adjustments["Noncash lease expense"]).toBe(cents(want.operatingLease));
    expect(adjustments["Interest added to the finance lease liability"]).toBe(cents(want.financeLeaseInterestAdded));
    expect(adjustments["Finance lease interest paid"]).toBe(-cents(want.financeLeaseInterestPaid));
    expect(op.depreciationAndAmortization).toBe(cents(want.depreciation) + cents(want.rightOfUseAmortization));
    expect(Object.values(adjustments).reduce((s, a) => s + a, 0)).toBe(cents(want.adjustments));
    expect(byName(op.currentAssets)).toEqual(allCents(want.currentAssets));
    expect(byName(op.currentLiabilities)).toEqual(allCents(want.currentLiabilities));
    expect(op.total).toBe(cents(want.operating));
    // Both methods agree on the change in cash after every entry.
    for (let at = 0; at <= book.entries.length; at++) {
      const direct = cashFlow(book, "direct", at);
      const indirect = cashFlow(book, "indirect", at);
      expect(indirect.operating.total, `after ${at}`).toBe(direct.operating.total);
      expect(indirect.netChange, `after ${at}`).toBe(direct.netChange);
    }
  });

  it("follows each lease's schedule, and leaves each lease's accounts at its year-end figures", () => {
    const { book, resolved } = parsed();
    const ls = leaseSettings(resolved);
    const balance = (name: string) => [...ledger(book).values()].find((r) => r.account.name === name)!.balance;
    expect(leasesOf(book).map((l) => l.name)).toEqual(expected.leases.map((l) => l.name));
    for (const [lease, want] of leasesOf(book).map((l, i) => [l, expected.leases[i]!] as const)) {
      const s = leaseSchedule(lease, ls);
      expect(s.type, lease.name).toBe(want.type);
      expect({ liability: s.liability, rightOfUse: s.rightOfUse }).toEqual({ liability: cents(want.liability), rightOfUse: cents(want.rightOfUse) });
      const year = s.rows.filter((r) => r.date <= "2028-01-01");
      const total = (key: "interest" | "amortization" | "expense") => year.reduce((t, r) => t + r[key], 0);
      const paid = s.atCommencement + year.filter((r) => r.date <= "2027-12-31").reduce((t, r) => t + r.payment, 0);
      expect({ interest: total("interest"), paid, amortization: total("amortization"), expense: total("expense") }).toEqual(allCents(want.year));
      // The last period ends on 1 January, so its payment is still owed at the year end.
      const last = year[year.length - 1]!;
      expect(last.date).toBe("2028-01-01");
      expect({ liability: last.closing + last.payment, asset: last.asset, current: leasePortions(s, "2027-12-31").current }).toEqual(allCents(want.atYearEnd));
      const finance = s.type === "finance";
      expect(balance(finance ? "Finance Lease Liability" : "Operating Lease Liability"), lease.name).toBe(cents(want.atYearEnd.liability));
      expect(balance(finance ? "Finance Lease Right-of-Use Asset" : "Operating Lease Right-of-Use Asset"), lease.name).toBe(cents(want.atYearEnd.asset));
    }
  });

  it("follows the bond's schedule, and leaves its accounts at the carrying amount and the interest owed", () => {
    const { book, resolved } = parsed();
    const bs = bondSettings(resolved);
    const [bond] = bondsOf(book);
    const s = bondSchedule(bond!, { method: bs.amortization, dayCount: bs.dayCount })!;
    const want = expected.bond;
    expect(s.price).toBe(cents(want.price));
    expect(bond!.face - s.carrying).toBe(cents(want.discount));
    const [first, second] = s.rows;
    expect({ interest: first!.interest + second!.interest, couponsPaid: first!.coupon, amortization: first!.amortization + second!.amortization }).toEqual(allCents(want.year));
    expect(second!.closing).toBe(cents(want.atYearEnd.carrying));
    const balance = (name: string) => [...ledger(book).values()].find((r) => r.account.name === name)!.balance;
    expect(balance("Bonds Payable") - balance("Discount on Bonds Payable")).toBe(cents(want.atYearEnd.carrying));
    expect(balance("Interest Payable")).toBe(cents(want.atYearEnd.interestPayable));
  });

  it("works deferred tax out from the book's own pretax income and the plasma table's two schedules", () => {
    const { book, models, resolved } = parsed();
    const model = models.find((m): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax")!;
    const year = deferredTax(model.data, book, resolved).years[0]!;
    const want = expected.deferredTax;
    expect(year.fromBook).toBe(true);
    expect({
      pretaxIncome: year.pretax,
      temporaryDifference: -year.temporary,
      taxableIncome: year.taxableIncome,
      currentTax: year.current,
      deferredTaxExpense: year.deferred,
      totalTaxExpense: year.total,
    }).toEqual({
      pretaxIncome: cents(want.pretaxIncome),
      // Tax depreciation ahead of book depreciation takes the difference off taxable income.
      temporaryDifference: -cents(want.temporaryDifference),
      taxableIncome: cents(want.taxableIncome),
      currentTax: cents(want.currentTax),
      deferredTaxExpense: cents(want.deferredTaxExpense),
      totalTaxExpense: cents(want.totalTaxExpense),
    });
    expect(cents(want.taxDepreciation) - cents(want.bookDepreciation)).toBe(cents(want.temporaryDifference));
    const balance = (name: string) => [...ledger(book).values()].find((r) => r.account.name === name)!.balance;
    expect(balance("Deferred Tax Liability")).toBe(cents(want.deferredTaxLiability));
    expect(incomeStatement(book).incomeTaxes.total).toBe(cents(want.totalTaxExpense));
  });

  it("allocates and recognises each contract as the generator does, and its balance accounts hold its position at the year end", () => {
    const { book, models, resolved } = parsed();
    const options = revenueSettings(resolved);
    const contracts = models.filter((m): m is Model<ContractInputs> => m.kind === "contract");
    expect(contracts.map((c) => c.name)).toEqual(expected.contracts.map((c) => c.name));
    const balance = (name: string) => [...ledger(book).values()].find((r) => r.account.name === name)?.balance ?? 0;
    const accounts = [
      ["Contract Asset", "Contract Liability"],
      ["Unbilled Receivables", "Customer Deposits"],
    ] as const;
    contracts.forEach((c, i) => {
      const want = expected.contracts[i]!;
      const f = contractFigures(c.data, options);
      expect(f.tp.total, c.name).toBe(cents(want.transactionPrice));
      const end = f.at("2027-12-31");
      expect(
        f.allocation.map((a, k) => ({ name: a.name, allocated: a.allocated, recognizedThisYear: end.byObligation[k] })),
        c.name,
      ).toEqual(want.obligations.map((o) => ({ name: o.name, allocated: cents(o.allocated), recognizedThisYear: cents(o.recognizedThisYear) })));
      expect({
        revenue: end.revenue,
        billed: end.billed,
        collected: end.collected,
        receivable: end.receivable,
        contractAsset: end.contractAsset,
        contractLiability: end.contractLiability,
      }).toEqual(allCents(want.atYearEnd));
      expect([balance(accounts[i]![0]), balance(accounts[i]![1])], c.name).toEqual([cents(want.atYearEnd.contractAsset), cents(want.atYearEnd.contractLiability)]);
    });
    // Revenue: the everyday jobs in Sales Revenue, the gantry and the stairs in Contract Revenue, and the gantry's maintenance alone in Service Revenue.
    expect(balance("Contract Revenue")).toBe(cents(expected.contracts[0]!.obligations[0]!.recognizedThisYear) + cents(expected.contracts[0]!.obligations[1]!.recognizedThisYear) + cents(expected.contracts[1]!.atYearEnd.revenue));
    expect(balance("Service Revenue")).toBe(cents(expected.contracts[0]!.obligations[2]!.recognizedThisYear));
  });

  it("raises a hint for an instrument entry that strays from its schedule", () => {
    // A cent more of interest and amortisation on the July coupon than the schedule has.
    const coupon = text.match(/Jul 1  Pay the Series A coupon[^\n]*\n {2}Interest Expense +([\d,.]+)/)!;
    const strayed = text.replace(/(Jul 1  Pay the Series A coupon[^\n]*\n {2}Interest Expense +)([\d,.]+)\n( +Discount on Bonds Payable +)([\d,.]+)/, (_m, a: string, i: string, b: string, d: string) => {
      const plus = (s: string) => (cents(s) + 1) / 100;
      return `${a}${plus(i).toFixed(2)}\n${b}${plus(d).toFixed(2)}`;
    });
    expect(coupon).not.toBeNull();
    const r = parse(strayed);
    const codes = diagnose(r.book, r.resolved).map((d) => d.code);
    expect(codes).toContain("bond-mismatch");
  });
});
