import { cashFlow, diagnose, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Book } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { intermediatePack } from "./index.js";

/**
 * What the intermediate pack tells the statement of cash flows: a lease's
 * initial direct costs are investing, a finance lease's interest is named as
 * such by the indirect method, and a zero-coupon bond's repayment is split
 * into the accreted interest and the principal.
 */
registerPack(intermediatePack);
afterAll(() => unregisterPack(intermediatePack.id));

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, undefined, { today }).book;
const sections = (b: Book) => {
  const cf = cashFlow(b, "direct");
  return [cf.operating.total, cf.investing.total, cf.financing.total];
};
const CAR = 'lease "Company car" payment 500 monthly in advance term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating';

describe("a lease's initial direct costs", () => {
  // KPMG, Statement of cash flows handbook, Question 14.2.90: initial direct costs are part of the right-of-use asset, an investing outflow.
  const combined = `book "Copperline" period 2026-01-01..2026-12-31
${CAR} initial-direct-costs 1,000

Jan 1  Company car lease commences, with the broker's fee
  Operating Lease Right-of-Use Asset  17,517.69
    Operating Lease Liability         16,017.69
    Cash                               1,500
`;

  it("are investing in an untagged commencement entry, and the payment at commencement stays on the operating lease line", () => {
    const book = read(combined);
    const cf = cashFlow(book, "direct");
    expect(cf.investing.items.map((i) => [i.memo, i.amount])).toEqual([["Company car lease commences, with the broker's fee", -1_000_00]]);
    expect(cf.operating.classes.map((c) => [c.class, c.total])).toEqual([["operating-leases", -500_00]]);
    expect(cf.nonCashActivities.map((a) => a.amount)).toEqual([16_017_69]);
    expect(cashFlow(book, "indirect").operating.total).toBe(-500_00);
  });

  it("are investing when paid in an entry of their own, after the payment at commencement", () => {
    const book = read(`book "Copperline" period 2026-01-01..2026-12-31
${CAR} initial-direct-costs 1,000

Jan 1  Company car lease commences
  Operating Lease Right-of-Use Asset  16,517.69
    Operating Lease Liability         16,017.69
    Cash                                 500

Jan 2  Pay the broker's fee: Operating Lease Right-of-Use Asset 1,000 / Cash 1,000
`);
    expect(sections(book)).toEqual([-500_00, -1_000_00, 0]);
  });

  it("follow a tag when the entry has one", () => {
    expect(sections(read(combined.replace("with the broker's fee", "with the broker's fee   [operating]")))).toEqual([-1_500_00, 0, 0]);
  });

  it("are paid in an entry of their own, tagged investing, when the fix adds the commencement", () => {
    const text = `book "Copperline" period 2026-01-01..2026-12-31
${CAR} initial-direct-costs 1,000

2026-01-20 Counter sales
  Cash 900
    Sales Revenue
`;
    const book = read(text);
    const hint = diagnose(book).find((d) => d.code === "lease-mismatch" && d.fixes?.length)!;
    const fixed = hint.fixes![0]!.apply(book);
    expect(fixed.entries.slice(-2).map((e) => [e.memo, e.tags, e.lines.map((l) => `${l.side} ${l.account} ${l.amount}`)])).toEqual([
      ["Commence the Company car lease", ["operating"], ["dr operating-lease-right-of-use-asset 1651769", "cr operating-lease-liability 1601769", "cr cash 50000"]],
      ["Pay initial direct costs for the Company car lease", ["investing"], ["dr operating-lease-right-of-use-asset 100000", "cr cash 100000"]],
    ]);
    expect(sections(fixed)).toEqual([900_00 - 500_00, -1_000_00, 0]);
    // Together they record the commencement the schedule has, so the hint goes.
    expect(diagnose(fixed).filter((d) => d.code === "lease-mismatch" && d.message.includes("commencement"))).toEqual([]);
  });

  it("are investing for a finance lease too, whichever section its payment at commencement goes to", () => {
    const van = `set lease.commencementPayment financing
book "Copperline" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years initial-direct-costs 200

2026-01-20 Counter sales
  Cash 900
    Sales Revenue
`;
    const r = parse(van, undefined, { today });
    const hint = diagnose(r.book, r.resolved).find((d) => d.code === "lease-mismatch" && d.fixes?.length)!;
    const fixed = hint.fixes![0]!.apply(r.book);
    expect(fixed.entries.slice(-2).map((e) => [e.memo, e.tags])).toEqual([
      ["Commence the Delivery van lease", ["financing"]],
      ["Pay initial direct costs for the Delivery van lease", ["investing"]],
    ]);
    expect(sections(fixed)).toEqual([900_00, -200_00, -1_100_00]);
  });
});

describe("a finance lease's interest by the indirect method", () => {
  it("is named as interest added to the liability and as interest paid", () => {
    const book = read(`book "T2" period 2026-01-01..2026-12-31
lease "Truck" payment 1,450 monthly in arrears term 48 months rate 7% from 2026-01-01 fair-value 62,000 life 6 years

Jan 1  Owners invest: Cash 50,000 / Common Stock 50,000

Jan 1  Commence the truck lease: Finance Lease Right-of-Use Asset 60,552.29 / Finance Lease Liability 60,552.29

Jan 31 Interest on the truck lease   [adjusting]: Interest Expense 353.22 / Finance Lease Liability 353.22

Feb 1  Pay the truck lease: Finance Lease Liability 1,450 / Cash 1,450
`);
    // ASC 842-20-45-5: the interest is operating, the principal financing.
    expect(sections(book)).toEqual([-353_22, 0, 50_000_00 - 1_096_78]);
    expect(cashFlow(book, "indirect").operating.adjustments.map((l) => [l.label, l.amount])).toEqual([
      ["Interest added to the finance lease liability", 353_22],
      ["Finance lease interest paid", -353_22],
    ]);
  });
});

describe("a zero-coupon bond's repayment", () => {
  const zero = (extra = "") => `book "T4" period 2027-01-01..2028-12-31
bond "Zero notes" face 100,000 coupon 0% yield 6% term 2 years payments annually from 2027-01-01
${extra}open Cash 50,000
open Common Stock 50,000

2027-01-01 Issue the zero notes   [financing]
  Cash 89,000
  Discount on Bonds Payable 11,000
      Bonds Payable 100,000

2027-12-31 Accrete the discount   [adjusting]
  Interest Expense 5,340
      Discount on Bonds Payable 5,340

2028-12-31 Accrete the discount   [adjusting]
  Interest Expense 5,660
      Discount on Bonds Payable 5,660

2028-12-31 Repay the zero notes at maturity
  Bonds Payable 100,000
      Cash 100,000
`;

  it("puts the accreted interest under operating activities and the proceeds repaid under financing", () => {
    // ASC 230-10-45-17(d) and 45-15(b); KPMG, Statement of cash flows handbook, Example 12.2.20.
    const book = read(zero());
    const direct = cashFlow(book, "direct");
    expect(sections(book)).toEqual([-11_000_00, 0, 0]);
    expect(direct.financing.items.map((i) => [i.memo, i.amount])).toEqual([
      ["Issue the zero notes", 89_000_00],
      ["Repay the zero notes at maturity", -89_000_00],
    ]);
    expect(direct.operating.classes.map((c) => [c.class, c.total])).toEqual([["interest-paid", -11_000_00]]);
    const indirect = cashFlow(book, "indirect");
    expect(indirect.operating.adjustments.map((l) => [l.label, l.amount])).toEqual([
      ["Interest accreted on zero-coupon bonds", 11_000_00],
      ["Accreted interest paid on zero-coupon bonds", -11_000_00],
    ]);
    expect(indirect.supplemental.interestPaid).toBe(11_000_00);
  });

  it("is all financing when another bond shares its accounts, since one account can't tell them apart", () => {
    const other = 'bond "Series B notes" face 50,000 coupon 6% yield 6% term 5 years payments semiannually from 2027-01-01\n';
    expect(sections(read(zero(other)))).toEqual([0, 0, -11_000_00]);
  });
});

describe("a bond's discount by the indirect method", () => {
  it("is named as the amortisation of a bond discount", () => {
    const book = read(`book "B" period 2026-01-01..2026-12-31
open Cash 10,000
open Equipment 100,000
open Discount on Bonds Payable 5,000
open Bonds Payable 100,000
open Common Stock 15,000

Jun 30 Semiannual bond interest
  Interest Expense   4,200
      Cash                         4,000
      Discount on Bonds Payable      200
`);
    expect(cashFlow(book, "indirect").operating.adjustments.map((l) => [l.label, l.amount])).toEqual([["Amortization of bond discount", 200_00]]);
  });
});
