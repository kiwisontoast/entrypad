import { readFileSync } from "node:fs";
import { applyChanges, balanceSheet, bookChanges, cashFlow, defaultSettings, diagnose, getSetting, parse, registerPack, setSetting, trialBalance, unregisterPack } from "@entrypad/core";
import type { Book, Diagnostic } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import { fraction, roundHalfUp, toRate } from "@entrypad/core/exact";
import { formatLoan, loansOf, withLoan } from "./loan.js";
import type { Loan } from "./loan.js";
import { addDays, paymentWindows } from "./check.js";
import { exactPayment, fitsLoan, loanPortions, loanSchedule, loanYears, paymentDate } from "./schedule.js";

/** A rate in basis points, as these tests write rates: bp(600) is 6%. */
const bp = (n: number) => toRate(n * 100);

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, undefined, { today });
const LINE = 'loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03';
const BOOK = `book "Sunrise Bakery" period 2026-01-01..2026-12-31\n${LINE}\n`;
const loanIn = (text: string) => loansOf(read(text).book)[0]!;

/** What a line reports, as [code, message, flagged text]. */
const findings = (line: string) => {
  const text = `book "B" period 2026-01-01..2026-12-31\n${line}\n`;
  const r = read(text);
  return { loans: loansOf(r.book), found: r.diagnostics.map((d: Diagnostic) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)]) };
};

describe("the loan line", () => {
  it("reads every part into exact figures", () => {
    const { source, ...loan } = loanIn(BOOK);
    expect(loan).toEqual({
      id: "bank-loan",
      name: "Bank loan",
      account: "notes-payable",
      principal: 600_000,
      rate: bp(600),
      term: 36,
      payments: "monthly",
      from: "2026-01-03",
    });
    expect(BOOK.slice(source!.from, source!.to)).toBe(LINE);
  });

  it("takes its parts in any order, terms in months, rates to a hundredth and quoted accounts", () => {
    const { loans, found } = findings(
      'loan "Van" from 2026-03-31 payments annually term 48 months rate 8.25% principal 30,000 account "Notes Payable"',
    );
    expect(found).toEqual([]);
    expect(loans[0]).toMatchObject({ account: "notes-payable", principal: 3_000_000, rate: bp(825), term: 48, payments: "annually", from: "2026-03-31" });
    expect(findings('loan "A" account Notes Payable principal 1,000 rate 0% term 2.5 years payments monthly from 2026-01-01').loans[0]!.term).toBe(30);
  });

  it("reads an optional interest account, which must be an expense account", () => {
    const named = findings(`${LINE.replace("principal", 'interest "Interest Expense" principal')}`);
    expect(named.found).toEqual([]);
    expect(named.loans[0]!.interest).toBe("interest-expense");
    expect(loanIn(BOOK).interest).toBeUndefined();
    // Any order, and a name without a loan line word needs no quotes.
    const other = findings('loan "L" from 2026-01-01 interest Bank Charges account Notes Payable principal 500 rate 6% term 1 year payments monthly');
    expect(other.loans[0]!.interest).toBe("Bank Charges");
    expect(other.found).toEqual([["unknown-account", '"Bank Charges" isn\'t in the chart', "Bank Charges"]]);

    const wrong = findings(LINE.replace("principal", "interest Interest Expense principal"));
    expect(wrong.loans).toEqual([]);
    expect(wrong.found).toEqual([
      [
        "unreadable-line",
        `The account name "Interest Expense" contains "Interest", one of the loan line's words, so it needs double quotes: interest "Interest Expense"`,
        "interest Interest Expense",
      ],
    ]);
    const liability = findings(LINE.replace("principal", 'interest "Interest Payable" principal'));
    expect(liability.loans).toEqual([]);
    expect(liability.found).toEqual([
      [
        "unreadable-line",
        "Interest Payable is a liability account. The interest part needs the expense account the loan's interest is recorded in, such as Interest Expense.",
        '"Interest Payable"',
      ],
    ]);
  });

  it("gives two loans with one name different ids", () => {
    const { book } = read(`${BOOK}${LINE}\n`);
    expect(loansOf(book).map((l) => l.id)).toEqual(["bank-loan", "bank-loan-2"]);
  });

  it("flags each unreadable part with a clear message and its exact place", () => {
    const base = { account: "Notes Payable", principal: "6,000", rate: "6%", term: "3 years", payments: "monthly", from: "2026-01-03" };
    const line = (parts: Partial<Record<keyof typeof base, string | null>>) =>
      `loan "L" ${Object.entries({ ...base, ...parts })
        .filter(([, v]) => v !== null)
        .map(([k, v]) => `${k} ${v}`)
        .join(" ")}`;
    const cases: [string, string, RegExp, string][] = [
      ["loan Bank account Notes Payable", "unreadable-line", /^Write it as: loan "Bank loan"/, "loan Bank account Notes Payable"],
      [line({ principal: "-6,000" }), "invalid-amount", /principal "-6,000" is negative/, "-6,000"],
      [line({ principal: "0" }), "invalid-amount", /is zero/, "0"],
      [line({ rate: "6" }), "invalid-amount", /The rate "6" needs a % sign/, "6"],
      [line({ rate: "6.12555%" }), "invalid-amount", /ten-thousandth of a percent/, "6.12555%"],
      [line({ rate: "-1%" }), "invalid-amount", /is negative/, "-1%"],
      [line({ term: "three years" }), "unreadable-line", /term as a number of years or months/, "term three years"],
      [line({ term: "51 years" }), "unreadable-line", /50 years at most/, "51 years"],
      [line({ term: "18 months", payments: "annually" }), "unreadable-line", /whole number of years/, "18 months"],
      [line({ payments: "weekly" }), "unreadable-line", /"weekly" isn't a payment frequency/, "weekly"],
      [line({ from: "2026-02-30" }), "invalid-date", /isn't a real date with a year/, "2026-02-30"],
      [line({ rate: null }), "unreadable-line", /This loan line has no rate\./, line({ rate: null })],
      [`${line({})} rate 5%`, "unreadable-line", /gives rate more than once/, "rate 5%"],
      [line({ account: "Equipment" }), "unreadable-line", /Equipment is an asset account\. A loan line needs the liability account/, "Equipment"],
    ];
    for (const term of ["0.0833333333333333333333 years", "1.0000000000000000001 years", "99999999999999999999999 months"]) {
      const odd = findings(line({ term }));
      expect(odd.loans, term).toEqual([]);
      expect(odd.found[0]![1], term).toMatch(/term as a number of years or months|50 years at most/);
    }
    expect(findings(line({ term: "1.50 years" })).loans[0]!.term).toBe(18);
    const tiny = findings(line({ principal: "0.05", term: "30 years" }));
    expect(tiny.loans).toEqual([]);
    expect(tiny.found).toEqual([["invalid-amount", "The principal is too small for 360 payments: each payment would round to $0.00", "0.05"]]);
    // An account name holding a keyword needs quotes, and the one finding says so.
    const unquoted = findings(line({ account: "Term Loan" }));
    expect(unquoted.loans).toEqual([]);
    expect(unquoted.found).toEqual([
      [
        "unreadable-line",
        `The account name "Term Loan" contains "Term", one of the loan line's words, so it needs double quotes: account "Term Loan"`,
        "account Term Loan",
      ],
    ]);
    // An empty part followed by a different one keeps the plain message.
    expect(findings(line({ account: "" })).found[0]![1]).toMatch(/^Write a value after account\./);
    for (const [text, code, message, flagged] of cases) {
      const { loans, found } = findings(text);
      expect(loans, text).toEqual([]);
      expect(found, text).toHaveLength(1);
      expect(found[0]![0], text).toBe(code);
      expect(found[0]![1], text).toMatch(message);
      if (flagged) expect(found[0]![2], text).toBe(flagged);
    }
  });

  it("flags a loan whose payments are too large to show, and reads it as no loan, never throwing", () => {
    const message = "The payments over this loan's term come to more than $90,071,992,547,409.91, the most Entrypad can show, so no schedule is drawn";
    for (const [principal, rate, term] of [
      ["90,000,000,000,000", "10%", "30 years"],
      ["90,000,000,000,000", "99999.99%", "1 year"],
      ["1,000,000,000,000", "99999.99%", "30 years"],
    ]) {
      const { loans, found } = findings(`loan "Big" account Notes Payable principal ${principal} rate ${rate} term ${term} payments monthly from 2026-01-15`);
      expect(loans).toEqual([]);
      expect(found).toEqual([["loan-too-large", message, principal]]);
    }
    // Just inside the limit, the schedule's every figure is a safe whole number of cents.
    const { loans } = findings("loan \"Big\" account Notes Payable principal 9,000,000,000,000 rate 6% term 30 years payments monthly from 2026-01-15");
    const s = loanSchedule(loans[0]!);
    for (const v of [s.payment, s.totalPayments, s.totalInterest, ...s.rows.flatMap((r) => [r.payment, r.interest, r.principal, r.opening, r.closing])]) expect(Number.isSafeInteger(v)).toBe(true);
    expect(fitsLoan({ principal: 900_000_000_000_000, rate: bp(600), term: 360, payments: "monthly" })).toBe(true);
    expect(fitsLoan({ principal: 9_000_000_000_000_000, rate: bp(600), term: 360, payments: "monthly" })).toBe(false);
  });

  it("keeps a loan whose account isn't in the chart, and flags the account", () => {
    const { loans, found } = findings('loan "L" account Bank Overdraft principal 500 rate 6% term 1 year payments monthly from 2026-01-01');
    expect(loans[0]!.account).toBe("Bank Overdraft");
    expect(found).toEqual([["unknown-account", '"Bank Overdraft" isn\'t in the chart', "Bank Overdraft"]]);
  });

  it("is written back the way it is read", () => {
    const { book } = read(BOOK);
    const loan = loansOf(book)[0]!;
    expect(formatLoan(loan, book.chart)).toBe(LINE);
    const quoted = { ...loan, account: "Term Loan", rate: bp(825), term: 30 };
    expect(formatLoan(quoted, book.chart)).toBe(
      'loan "Bank loan" account "Term Loan" principal 6,000 rate 8.25% term 30 months payments monthly from 2026-01-03',
    );
    expect(formatLoan({ ...loan, interest: "interest-expense" }, book.chart)).toBe(LINE.replace("principal", 'interest "Interest Expense" principal'));
  });
});

describe("rewriting a loan line", () => {
  const text = `${BOOK}\nJan 3 Borrow\n  Cash 6,000\n    Notes Payable\n`;

  it("finds the values on a line with non-breaking spaces, as the parser reads it", () => {
    const nbsp = `book "B" period 2026-01-01..2026-12-31
loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-15
`;
    const { book } = read(nbsp);
    const loan = loansOf(book)[0]!;
    expect(loan).toMatchObject({ term: 36, payments: "monthly" });
    const next = applyChanges(nbsp, bookChanges(nbsp, book, withLoan(book, { ...loan, term: 48 })));
    expect(next).toBe(nbsp.replace("term 3 years", "term 4 years"));
    const reread = read(next);
    expect(reread.diagnostics).toEqual([]);
    expect(loansOf(reread.book)[0]).toMatchObject({ principal: 600_000, rate: bp(600), term: 48, payments: "monthly" });
  });

  it("rewrites only the values a visual changed", () => {
    const { book } = read(text);
    const loan = loansOf(book)[0]!;
    const write = (next: Loan) => applyChanges(text, bookChanges(text, book, withLoan(book, next)));
    expect(write({ ...loan, principal: 750_000 })).toBe(text.replace("principal 6,000", "principal 7,500"));
    expect(write({ ...loan, rate: bp(725) })).toBe(text.replace("rate 6%", "rate 7.25%"));
    expect(write({ ...loan, term: 48 })).toBe(text.replace("term 3 years", "term 4 years"));
    expect(write({ ...loan, term: 40 })).toBe(text.replace("term 3 years", "term 40 months"));
    expect(write({ ...loan, principal: 100, rate: bp(0) })).toBe(text.replace("principal 6,000 rate 6%", "principal 1 rate 0%"));
  });

  it("keeps the interest part, and rewrites the line when the interest account changes", () => {
    const withInterest = text.replace("from 2026-01-03", 'from 2026-01-03 interest "Interest Expense"');
    const { book } = read(withInterest);
    const loan = loansOf(book)[0]!;
    const write = (next: Loan) => applyChanges(withInterest, bookChanges(withInterest, book, withLoan(book, next)));
    expect(write({ ...loan, rate: bp(650) })).toBe(withInterest.replace("rate 6%", "rate 6.5%"));
    expect(write({ ...loan, interest: "Loan Interest" })).toBe(
      withInterest.replace(LINE + ' interest "Interest Expense"', LINE.replace("principal", 'interest "Loan Interest" principal')),
    );
  });

  it("keeps a term written in months in months, and rewrites the whole line when another part changed", () => {
    const months = text.replace("term 3 years", "term 36 months");
    const { book } = read(months);
    const loan = loansOf(book)[0]!;
    const write = (next: Loan) => applyChanges(months, bookChanges(months, book, withLoan(book, next)));
    expect(write({ ...loan, term: 48 })).toBe(months.replace("term 36 months", "term 48 months"));
    expect(write({ ...loan, payments: "annually" })).toBe(
      months.replace("term 36 months payments monthly", "term 3 years payments annually"),
    );
    expect(bookChanges(months, book, withLoan(book, { ...loan }))).toEqual([]);
  });

  it("keeps a name with double quotes in it, writing each one twice", () => {
    const quotes = 'book "x" period 2026-01-01..2026-12-31\nloan "Joe ""Big"" loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03\n';
    const { book } = read(quotes);
    const loan = loansOf(book)[0]!;
    expect(loan.name).toBe('Joe "Big" loan');
    const next = applyChanges(quotes, bookChanges(quotes, book, withLoan(book, { ...loan, from: "2026-02-03" })));
    expect(next).toBe(quotes.replace("from 2026-01-03", "from 2026-02-03"));
    const reread = read(next);
    expect(reread.diagnostics).toEqual([]);
    expect(loansOf(reread.book).map((l) => [l.name, l.from])).toEqual([['Joe "Big" loan', "2026-02-03"]]);
    // An account name holding a double quote is quoted too, or the line would read a quoted word out of it.
    expect(formatLoan({ ...loan, account: 'The "Main" Loan' }, book.chart)).toBe(
      'loan "Joe ""Big"" loan" account "The ""Main"" Loan" principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03',
    );
  });
});

const loan = (parts: Partial<Loan>): Loan => ({
  id: "l",
  name: "L",
  account: "notes-payable",
  principal: 600_000,
  rate: bp(600),
  term: 36,
  payments: "monthly",
  from: "2026-01-03",
  ...parts,
});

describe("loan schedules", () => {
  it("works out the level payment exactly, as PMT does", () => {
    // 6,000 at 6% over 36 months: 182.5316...
    expect(roundHalfUp(exactPayment(600_000, bp(600), 36, "monthly"))).toBe(18_253);
    // 200,000 at 6.5% over 30 years: 1,264.136..., so 1,264.14.
    expect(roundHalfUp(exactPayment(20_000_000, bp(650), 360, "monthly"))).toBe(126_414);
    // 10,000 at 5% over 4 years, paid annually: 2,820.118...
    expect(roundHalfUp(exactPayment(1_000_000, bp(500), 4, "annually"))).toBe(282_012);
    expect(exactPayment(100, bp(0), 3, "monthly")).toEqual(fraction(100, 3));
  });

  it("repays the principal exactly, the final payment taking up the rounding", () => {
    for (const l of [loan({}), loan({ rate: bp(825), term: 60 }), loan({ principal: 3_333_333, rate: bp(1999), term: 360 }), loan({ payments: "annually", term: 120, rate: bp(475) })]) {
      const s = loanSchedule(l);
      expect(s.rows).toHaveLength(s.periods);
      expect(s.rows.reduce((t, r) => t + r.principal, 0)).toBe(l.principal);
      expect(s.rows[s.rows.length - 1]!.closing).toBe(0);
      for (const [k, r] of s.rows.entries()) {
        expect(r.payment).toBe(r.interest + r.principal);
        expect(r.closing).toBe(r.opening - r.principal);
        if (k < s.rows.length - 1) expect(r.payment).toBe(s.payment);
        // Interest is the opening balance at the periodic rate, rounded half up.
        expect(r.interest).toBe(roundHalfUp(fraction(BigInt(r.opening) * BigInt(l.rate), BigInt(l.payments === "monthly" ? 12_000_000 : 1_000_000))));
      }
    }
  });

  it("always makes as many payments as the term, lowering the payment a cent when rounding up would repay the loan early", () => {
    const zero = loanSchedule(loan({ principal: 100_000, rate: bp(0), term: 600 }));
    expect(zero.rows).toHaveLength(600);
    expect([zero.payment, zero.rows[598]!.payment, zero.rows[599]!.payment]).toEqual([166, 166, 566]);
    const high = loanSchedule(loan({ principal: 600_000, rate: bp(2400), term: 360 }));
    expect(roundHalfUp(exactPayment(600_000, bp(2400), 360, "monthly"))).toBe(12_010);
    expect(high.rows).toHaveLength(360);
    expect([high.payment, high.rows[359]!.payment]).toEqual([12_009, 51_832]);
    for (const s of [zero, high]) {
      expect(s.rows.reduce((t, r) => t + r.principal, 0)).toBe(s.loan.principal);
      for (const r of s.rows.slice(0, -1)) expect(r.payment).toBe(s.payment);
      expect(s.rows[s.rows.length - 2]!.closing).toBeGreaterThan(0);
    }
    // Loans whose rounded payment works keep it, the bakery's among them.
    expect(loanSchedule(loan({})).payment).toBe(18_253);
  });

  it("can differ from ROUND(IPMT) by a cent even when the balances agree to the cent", () => {
    const s = loanSchedule(loan({ principal: 600_000, rate: bp(650), term: 360, payments: "annually" }));
    // On the exact payments the balance before payment 2 is 5,930.5353, and interest on it rounds to 385.48.
    expect([s.rows[1]!.opening, s.rows[1]!.interest]).toEqual([593_054, 38_549]);
  });

  it("works through the annual example in the docs", () => {
    const s = loanSchedule(loan({ principal: 1_000_000, rate: bp(500), term: 48, payments: "annually", from: "2026-04-20" }));
    expect(s.rows.map((r) => [r.date, r.payment, r.interest, r.principal, r.closing])).toEqual([
      ["2027-04-20", 282_012, 50_000, 232_012, 767_988],
      ["2028-04-20", 282_012, 38_399, 243_613, 524_375],
      ["2029-04-20", 282_012, 26_219, 255_793, 268_582],
      ["2030-04-20", 282_011, 13_429, 268_582, 0],
    ]);
  });

  it("settles the drift from ROUND(PPMT) in the final payment", () => {
    const s = loanSchedule(loan({ principal: 30_000_000, rate: bp(650), term: 360 }));
    expect(s.payment).toBe(189_620);
    // The final payment is 4.71 more than the level payment; its principal is 4.68 more than ROUND(PPMT) gives.
    expect(s.rows[359]!.payment - s.payment).toBe(471);
    expect(s.rows[359]!.principal).toBe(188_599 + 468);
  });

  it("splits a zero-rate loan evenly, the last payment taking what is left", () => {
    const s = loanSchedule(loan({ principal: 100_000, rate: bp(0), term: 3 }));
    expect(s.rows.map((r) => [r.payment, r.interest, r.principal])).toEqual([
      [33_333, 0, 33_333],
      [33_333, 0, 33_333],
      [33_334, 0, 33_334],
    ]);
    expect(loanSchedule(loan({ principal: 200, rate: bp(0), term: 3 })).rows.map((r) => r.payment)).toEqual([67, 67, 66]);
  });

  it("pays on the same day of the month, or the month's last day when it is shorter", () => {
    expect([1, 2, 3, 4, 13].map((k) => paymentDate("2026-01-31", k, "monthly"))).toEqual(["2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2027-02-28"]);
    expect(paymentDate("2027-01-31", 1, "monthly")).toBe("2027-02-28");
    expect(paymentDate("2028-01-30", 1, "monthly")).toBe("2028-02-29");
    expect([1, 2].map((k) => paymentDate("2024-02-29", k, "annually"))).toEqual(["2025-02-28", "2026-02-28"]);
    expect(paymentDate("2026-11-15", 2, "monthly")).toBe("2027-01-15");
  });

  it("splits the balance at a date into the principal due within 12 months and the rest", () => {
    const s = loanSchedule(loan({}), "2026-12-31");
    // Payments 12 to 23 (3 January to 3 December 2027) fall within the year.
    const due = s.rows.slice(11, 23).reduce((t, r) => t + r.principal, 0);
    expect(s.portions).toEqual({ asOf: "2026-12-31", balance: 427_960, current: due, longTerm: 427_960 - due });
    // On a payment date that payment is made, and the one a year later is due within the year.
    const onDate = loanPortions(s, "2027-01-03");
    expect(onDate.balance).toBe(s.rows[11]!.closing);
    expect(onDate.current).toBe(s.rows.slice(12, 24).reduce((t, r) => t + r.principal, 0));
    expect(loanPortions(s, "2025-12-31")).toEqual({ asOf: "2025-12-31", balance: 0, current: 0, longTerm: 0 });
    expect(loanPortions(s, "2028-06-30")).toMatchObject({ longTerm: 0 });
    expect(loanSchedule(loan({})).portions).toBeUndefined();
    // A year after 29 February is 28 February.
    const leap = loanSchedule(loan({ from: "2024-02-29", payments: "annually", term: 36 }), "2024-02-29").portions!;
    expect(leap.current).toBe(loanSchedule(loan({ from: "2024-02-29", payments: "annually", term: 36 })).rows[0]!.principal);
  });

  it("totals the payments and interest, overall and by calendar year", () => {
    const s = loanSchedule(loan({}));
    expect(s.totalPayments).toBe(s.rows.reduce((t, r) => t + r.payment, 0));
    expect(s.totalInterest).toBe(s.rows.reduce((t, r) => t + r.interest, 0));
    expect(s.totalPayments).toBe(600_000 + s.totalInterest);
    const years = loanYears(s);
    expect(years.reduce((t, y) => t + y.payments, 0)).toBe(s.totalPayments);
    expect(years.reduce((t, y) => t + y.interest, 0)).toBe(s.totalInterest);
    expect(years[0]).toMatchObject({ year: 2026, count: 11, payments: 11 * 18_253 });
    for (const y of years) expect(y.payments).toBe(y.interest + y.principal);
  });

  it("counts as current only the payments due within 12 months of the date, the boundary day included", () => {
    const s = loanSchedule(loan({}));
    const sum = (rows: typeof s.rows) => rows.reduce((t, r) => t + r.principal, 0);
    // At 2 January 2027 the year runs to 2 January 2028: payments 12 (3 January 2027) to 23 (3 December 2027).
    expect(loanPortions(s, "2027-01-02").current).toBe(sum(s.rows.slice(11, 23)));
    // At 3 January 2027 that day's payment is made, and the one on 3 January 2028 is due on the boundary day.
    expect(loanPortions(s, "2027-01-03").current).toBe(sum(s.rows.slice(12, 24)));
    // Paid on the 30th: at 31 December 2026 the year runs to 31 December 2027, so payments 12 (30 January 2027) to 23 (30 December 2027).
    const late = loanSchedule(loan({ from: "2026-01-30" }));
    expect(late.rows[22]!.date).toBe("2027-12-30");
    expect(loanPortions(late, "2026-12-31").current).toBe(sum(late.rows.slice(11, 23)));
  });

  it("groups payments by calendar year", () => {
    const years = loanYears(loanSchedule(loan({})));
    expect(years.map((y) => [y.year, y.count])).toEqual([
      [2026, 11],
      [2027, 12],
      [2028, 12],
      [2029, 1],
    ]);
    expect(years.reduce((s, y) => s + y.principal, 0)).toBe(600_000);
    expect(years[0]!.opening).toBe(600_000);
    expect(years[3]!.closing).toBe(0);
  });
});

describe("loan-mismatch", () => {
  const BASE = `book "Sunrise Bakery" period 2026-01-01..2026-03-31
${LINE}

Jan 3 Borrow from the bank
  Cash 6,000
    Notes Payable

Jan 31 Interest owed on the loan [adjusting]
  Interest Expense 30
    Interest Payable

Feb 3 Loan payment, interest
  Interest Payable 30
    Cash

Feb 3 Loan payment, principal
  Notes Payable 152.53
    Cash

Feb 28 Interest owed on the loan [adjusting]
  Interest Expense 29.24
    Interest Payable

Mar 3 Loan payment
  Interest Payable 29.24
  Notes Payable 153.29
    Cash

Mar 20 Counter sales
  Cash 500
    Sales Revenue
`;
  const hints = (text: string) => diagnose(read(text).book).filter((d) => d.code === "loan-mismatch");

  it("is quiet when the entries follow the schedule, whether a payment is one entry or two", () => {
    expect(read(BASE).diagnostics).toEqual([]);
    expect(hints(BASE)).toEqual([]);
  });

  it("checks a payment whose window starts on the book's first day", () => {
    const text = `book "Sunrise Bakery" period 2026-01-01..2026-02-28
loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2025-12-31

Jan 31 Loan payment
  Interest Expense 30
  Notes Payable 100
    Cash

Feb 20 Counter sales
  Cash 500
    Sales Revenue
`;
    expect(read(text).diagnostics).toEqual([]);
    expect(hints(text).map((d) => d.message)).toEqual([
      "The Bank loan schedule repays $152.53 of principal with the payment due January 31, 2026, and the book records $100.00 in Notes Payable for it",
    ]);
  });

  it("is quiet for periods that end after the book's latest entry", () => {
    const short = BASE.slice(0, BASE.indexOf("Feb 3"));
    expect(hints(short)).toEqual([]);
  });

  it("flags principal that differs, and fixes it with the entry's credit", () => {
    const text = BASE.replace("Notes Payable 152.53", "Notes Payable 150");
    const [hint, ...rest] = hints(text);
    expect(rest).toEqual([]);
    expect(hint!.severity).toBe("hint");
    expect(hint!.message).toBe("The Bank loan schedule repays $152.53 of principal with the payment due February 3, 2026, and the book records $150.00 in Notes Payable for it");
    expect(text.slice(hint!.target.source!.from, hint!.target.source!.to)).toBe("150");
    expect(hint!.fixes!.map((f) => f.label)).toEqual(["Change the principal to $152.53"]);
    const fixed = hint!.fixes![0]!.apply(read(text).book);
    expect(diagnose(fixed).filter((d) => d.code === "loan-mismatch")).toEqual([]);
    const entry = fixed.entries.find((e) => e.memo === "Loan payment, principal")!;
    expect(entry.lines.map((l) => l.amount)).toEqual([15_253, 15_253]);
  });

  it("flags interest that differs within a combined payment", () => {
    const text = BASE.replace("Interest Expense 29.24", "Interest Expense 30");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Bank loan schedule has $29.24 of interest for the payment due March 3, 2026, and the book records $30.00 in Interest Expense for it",
    ]);
    const fixed = found[0]!.fixes![0]!.apply(read(text).book);
    expect(diagnose(fixed).filter((d) => d.code === "loan-mismatch")).toEqual([]);
  });

  it("flags a payment that isn't recorded, and adds it", () => {
    const text = BASE.replace(/Mar 3 Loan payment[\s\S]*$/, "Mar 20 Sales\n  Cash 100\n    Sales Revenue\n");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual([
      "The Bank loan schedule repays $153.29 of principal with the payment due March 3, 2026, and the book records none of it",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Add an entry paying $153.29 of principal on March 3, 2026"]);
    const fixed: Book = found[0]!.fixes![0]!.apply(read(text).book);
    expect(diagnose(fixed).filter((d) => d.code === "loan-mismatch")).toEqual([]);
  });

  it("counts an accrual that is reversed and then paid once, by net debits", () => {
    const text = BASE.replace(
      "Feb 3 Loan payment, interest\n  Interest Payable 30\n    Cash",
      "Feb 1 Reverse January's accrual\n  Interest Payable 30\n    Interest Expense\n\nFeb 3 Loan payment, interest\n  Interest Expense 30\n    Cash",
    );
    expect(read(text).diagnostics).toEqual([]);
    expect(hints(text)).toEqual([]);
  });

  /** A loan taken out on 3 September 2026, whose first payment falls on Saturday 3 October and is posted on Monday 5 October. */
  const LATE = (grace?: number) => `${grace === undefined ? "" : `set loan.graceDays ${grace}\n`}book "Sunrise Bakery" period 2026-09-01..2026-10-31
loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-09-03

Sep 3 Borrow from the bank
  Cash 6,000
    Notes Payable

Sep 30 Interest owed on the loan [adjusting]
  Interest Expense 30
    Interest Payable

Oct 5 Loan payment
  Interest Payable 30
  Notes Payable 152.53
    Cash

Oct 20 Counter sales
  Cash 500
    Sales Revenue
`;

  it("counts a payment posted within the grace days towards the payment due", () => {
    expect(read(LATE()).diagnostics).toEqual([]);
    expect(hints(LATE())).toEqual([]);
    expect(hints(LATE(2))).toEqual([]);
  });

  it("with no grace days, flags the late payment as missing and offers to add it", () => {
    const r = read(LATE(0));
    expect(r.diagnostics).toEqual([]);
    const found = diagnose(r.book, r.resolved).filter((d) => d.code === "loan-mismatch");
    expect(found.map((d) => d.message)).toEqual([
      "The Bank loan schedule repays $152.53 of principal with the payment due October 3, 2026, and the book records none of it",
    ]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Add an entry paying $152.53 of principal on October 3, 2026"]);
  });

  it("puts every day in exactly one payment's window", () => {
    for (const grace of [0, 3, 7, 31]) {
      for (const l of [loan({ from: "2026-01-31" }), loan({ payments: "annually", term: 60 })]) {
        const rows = loanSchedule(l).rows;
        const ends = paymentWindows(rows, grace);
        ends.forEach((end, i) => {
          // Each window reaches its own due date, stops before the next one, and the windows run on without gaps.
          expect(end >= rows[i]!.date).toBe(true);
          if (rows[i + 1]) expect(end < rows[i + 1]!.date).toBe(true);
          expect(end <= addDays(rows[i]!.date, grace)).toBe(true);
          if (i > 0) expect(end > ends[i - 1]!).toBe(true);
        });
      }
    }
    expect(addDays("2026-02-25", 7)).toBe("2026-03-04");
    expect(addDays("2028-02-25", 7)).toBe("2028-03-03");
  });

  it("adds a missing principal payment as a balanced financing entry that credits cash", () => {
    const text = `book "B" period 2026-01-01..2026-03-31
${LINE}

Jan 3 Borrow
  Cash 6,000
    Notes Payable

Feb 3 Loan payment
  Interest Expense 30
  Notes Payable 152.53
    Cash

Mar 20 Sales
  Cash 100
    Sales Revenue
`;
    const before = read(text).book;
    const found = hints(text);
    const principal = found.find((d) => d.message.includes("of principal"))!;
    const fixed: Book = principal.fixes![0]!.apply(before);
    const added = fixed.entries.find((e) => !before.entries.some((o) => o.id === e.id))!;
    expect(added).toMatchObject({ date: "2026-03-03", memo: "Repay principal on the Bank loan", tags: ["financing"] });
    expect(added.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["notes-payable", "dr", 15_329],
      ["cash", "cr", 15_329],
    ]);
    expect(diagnose(fixed).filter((d) => d.severity !== "hint")).toEqual([]);
    // The missing interest is added as interest, with its own memo and no financing tag.
    const interest = found.find((d) => d.message.includes("of interest"))!;
    const withInterest: Book = interest.fixes![0]!.apply(before);
    const paid = withInterest.entries.find((e) => !before.entries.some((o) => o.id === e.id))!;
    expect(paid).toMatchObject({ date: "2026-03-03", memo: "Pay interest on the Bank loan" });
    expect(paid.tags).toBeUndefined();
    expect(paid.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["interest-expense", "dr", 2_924],
      ["cash", "cr", 2_924],
    ]);
  });

  it("leaves closing entries out", () => {
    // Closing January's books credits Interest Expense within the February payment's window, which has closed by 20 March.
    const closing = `${BASE}
Jan 31 Close January [closing]
  Retained Earnings 30
    Interest Expense
`;
    expect(read(closing).diagnostics).toEqual([]);
    expect(hints(closing)).toEqual([]);
    // The same entry without its tag would cancel January's interest.
    expect(hints(closing.replace(" [closing]", "")).map((d) => d.message)).toEqual([
      "The Bank loan schedule has $30.00 of interest for the payment due February 3, 2026, and the book records $0.00 in Interest Expense for it",
    ]);
  });

  it("only compares payments whose windows fall within the book's period", () => {
    // The book starts after the February payment's window opens, so that payment isn't compared, though none of it is recorded.
    const starts = `book "B" period 2026-02-01..2026-03-31
${LINE}

Feb 20 Sales
  Cash 100
    Sales Revenue
`;
    expect(hints(starts)).toEqual([]);
    // An entry after the period's end doesn't close a window: the February payment's runs to 10 February.
    const ends = `book "B" period 2026-01-01..2026-02-05
${LINE}

Jan 3 Borrow
  Cash 6,000
    Notes Payable

Feb 3 Loan payment
  Interest Expense 30
  Notes Payable 150
    Cash

Feb 20 Sales
  Cash 100
    Sales Revenue
`;
    expect(hints(ends)).toEqual([]);
    expect(hints(ends.replace("..2026-02-05", "..2026-02-28")).map((d) => d.message)).toEqual([
      "The Bank loan schedule repays $152.53 of principal with the payment due February 3, 2026, and the book records $150.00 in Notes Payable for it",
    ]);
  });

  it("gives a payment seven days' grace by default", () => {
    expect(getSetting(defaultSettings(), "loan.graceDays")).toBe(7);
    expect(hints(LATE().replace("Oct 5 Loan payment", "Oct 10 Loan payment"))).toEqual([]);
    expect(hints(LATE().replace("Oct 5 Loan payment", "Oct 11 Loan payment")).map((d) => d.message)).toEqual([
      "The Bank loan schedule repays $152.53 of principal with the payment due October 3, 2026, and the book records none of it",
    ]);
  });

  it("can be turned off", () => {
    const text = `set diagnostics.loan-mismatch off\n${BASE.replace("Notes Payable 152.53", "Notes Payable 150")}`;
    const r = read(text);
    expect(diagnose(r.book, r.resolved).filter((d) => d.code === "loan-mismatch")).toEqual([]);
  });

  it("leaves interest alone when two loans share an interest account", () => {
    const two = BASE.replace(LINE, `${LINE}\nloan "Van loan" account Bonds Payable principal 1,000 rate 6% term 1 year payments monthly from 2026-01-03`);
    const found = hints(two.replace("Interest Expense 29.24", "Interest Expense 30"));
    // Only the van loan's unrecorded principal.
    expect(found.map((d) => d.message.slice(0, 20))).toEqual(["The Van loan schedul", "The Van loan schedul"]);
  });

  it("compares each loan's interest in its own interest account", () => {
    const van = `loan "Van loan" account Bonds Payable interest Advertising Expense principal 1,000 rate 6% term 1 year payments monthly from 2026-01-03`;
    const two = BASE.replace(LINE, `${LINE}\n${van}`).replace("Interest Expense 29.24", "Interest Expense 30");
    const found = hints(two).map((d) => d.message);
    expect(found).toContain(
      "The Bank loan schedule has $29.24 of interest for the payment due March 3, 2026, and the book records $30.00 in Interest Expense for it",
    );
    expect(found.filter((m) => m.startsWith("The Van loan schedule has") && m.includes("Advertising Expense"))).toEqual([]);
    expect(found.filter((m) => m.startsWith("The Van loan schedule has $5.00 of interest for the payment due February 3, 2026, and the book records none of it"))).toHaveLength(1);
  });
});

describe("the loan on the balance sheet", () => {
  const yearText = readFileSync(new URL("../../../../examples/sunrise-bakery-2026.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // Read once the pack is registered, so the loan line counts.
  let year: Book;
  let whole: Book;
  beforeAll(() => {
    year = read(yearText).book;
    whole = parse(yearText, setSetting(defaultSettings(), "balanceSheet.splitBalances", false), { today }).book;
  });
  const CURRENT = "Current portion of long-term debt";
  const LONG_TERM = "Long-term debt, less current portion";
  const lines = (book: Book, at?: number) => balanceSheet(book, at).liabilities.map((s) => [s.id, s.lines.map((l) => [l.label ?? l.account.name, l.amount])]);

  it("shows the principal due within 12 months as a current liability and the rest as long-term", () => {
    // At 31 December 2026 the bakery owes 4,279.60. Payments 12 to 23 (3 January to 3 December 2027)
    // repay 1,987.66 of principal, the current portion; the other 2,291.94 is long-term.
    const bs = balanceSheet(year);
    expect(lines(year)).toEqual([
      [
        "current-liabilities",
        [
          ["Accounts Payable", 244_200],
          ["Interest Payable", 2_140],
          ["Income Taxes Payable", 1_313_200],
          ["Utilities Payable", 46_617],
          [CURRENT, 198_766],
        ],
      ],
      ["long-term-liabilities", [[LONG_TERM, 229_194]]],
    ]);
    expect(bs.liabilities.map((s) => s.total)).toEqual([1_804_923, 229_194]);
    // Total liabilities, and so the balance sheet's totals, are as before.
    expect([bs.totalLiabilities, bs.totalLiabilitiesAndEquity, bs.balanced]).toEqual([2_034_117, 9_274_134, true]);
    expect(balanceSheet(whole).totalLiabilities).toBe(2_034_117);
    // Both lines are the loan's account, so pointing at Notes Payable lights them up.
    expect(bs.liabilities.flatMap((s) => s.lines).filter((l) => l.label).map((l) => l.account.id)).toEqual(["notes-payable", "notes-payable"]);
  });

  it("shows the whole balance in Notes Payable with balanceSheet.splitBalances off", () => {
    const current = lines(whole);
    expect(current).toHaveLength(1);
    expect(current[0]![1]).toContainEqual(["Notes Payable", 427_960]);
  });

  it("leaves the trial balance and the cash flow statement as they are, by either method", () => {
    expect(trialBalance(year)).toEqual(trialBalance(whole));
    expect(trialBalance(year).rows.find((r) => r.account.id === "notes-payable")).toMatchObject({ debit: 0, credit: 427_960 });
    for (const method of ["direct", "indirect"] as const) {
      expect(cashFlow(year, method), method).toEqual(cashFlow(whole, method));
    }
    // The indirect method counts no change in current liabilities for the reclassified principal.
    const changes = cashFlow(year, "indirect").operating.currentLiabilities.map((l) => l.account.name);
    expect(changes).toEqual(["Accounts Payable", "Interest Payable", "Income Taxes Payable", "Utilities Payable"]);
    // Borrowing 6,000 and repaying 1,720.40 of it are financing activities.
    expect(cashFlow(year, "indirect").financing.total).toBe(cashFlow(whole, "indirect").financing.total);
  });

  it("splits at the date shown while stepping through the book", () => {
    // After 3 January's entry the whole 6,000 is owed: payments 1 to 12 (3 February 2026 to 3 January 2027) repay 1,881.53.
    const loanEntry = year.entries.findIndex((e) => e.date === "2026-01-03" && e.lines.some((l) => l.account === "notes-payable")) + 1;
    expect(balanceSheet(year, loanEntry).liabilities.map((s) => s.lines.filter((l) => l.label).map((l) => [l.label, l.amount]))).toEqual([
      [[CURRENT, 188_153]],
      [[LONG_TERM, 411_847]],
    ]);
  });

  it("keeps principal the schedule says is paid on the account's own line, and takes early repayments off the long-term portion", () => {
    const base = `book "B" period 2026-01-01..2026-12-31\n${LINE}\n\nJan 3 Borrow   [financing]\n  Cash   6,000\n      Notes Payable   6,000\n`;
    // No payments recorded by 30 June: five are overdue, and the 770.31 of principal they repay stays on Notes Payable.
    // The schedule's 5,229.69 still owed splits into 1,929.05 due in payments 6 to 17 and 3,300.64 after.
    const overdue = read(base.replace("2026-12-31", "2026-06-30")).book;
    expect(lines(overdue)).toEqual([
      ["current-liabilities", [["Notes Payable", 77_031], [CURRENT, 192_905]]],
      ["long-term-liabilities", [[LONG_TERM, 330_064]]],
    ]);
    // 5,000 repaid at once by 30 June leaves 1,000: all of it current, as the next year's payments come to more.
    const early = read(`${base.replace("2026-12-31", "2026-06-30")}\nJun 30 Repay most of the loan   [financing]\n  Notes Payable   5,000\n      Cash   5,000\n`).book;
    expect(lines(early)).toEqual([["current-liabilities", [[CURRENT, 100_000]]]]);
  });
});

describe("docs/finance.md, loans", () => {
  const doc = readFileSync(new URL("../../../../docs/finance.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const section = doc.slice(doc.indexOf("\n## Loans\n"), doc.indexOf("\n## ", doc.indexOf("\n## Loans\n") + 1));
  const blocks = [...section.matchAll(/^```(\w*)\n([\s\S]*?)^```/gm)].map((m) => m[2]!);

  const expectations: ((text: string) => void)[] = [
    (text) => {
      const r = read(text);
      expect(r.diagnostics).toEqual([]);
      const s = loanSchedule(loansOf(r.book)[0]!);
      // The rows in the table that follows.
      const row = (n: number) => s.rows[n - 1]!;
      const cells = (n: number) => [row(n).opening, row(n).payment, row(n).interest, row(n).principal, row(n).closing];
      expect(cells(1)).toEqual([600_000, 18_253, 3_000, 15_253, 584_747]);
      expect(cells(2)).toEqual([584_747, 18_253, 2_924, 15_329, 569_418]);
      expect(cells(3)).toEqual([569_418, 18_253, 2_847, 15_406, 554_012]);
      expect(cells(35)).toEqual([36_240, 18_253, 181, 18_072, 18_168]);
      expect(cells(36)).toEqual([18_168, 18_259, 91, 18_168, 0]);
    },
    (text) => {
      const r = read(text);
      expect(r.diagnostics).toEqual([]);
      const s = loanSchedule(loansOf(r.book)[0]!);
      expect(s.rows.map((x) => x.date)).toEqual(["2027-04-20", "2028-04-20", "2029-04-20", "2030-04-20"]);
      expect([s.payment, s.rows[3]!.payment]).toEqual([282_012, 282_011]);
    },
    (text) => {
      const r = read(text);
      expect(r.diagnostics).toEqual([]);
      expect(diagnose(r.book).map((d) => [d.code, d.message])).toContainEqual([
        "loan-mismatch",
        "The Bank loan schedule repays $152.53 of principal with the payment due February 3, 2026, and the book records $150.00 in Notes Payable for it",
      ]);
    },
  ];

  it("has an expectation for every example", () => {
    expect(blocks).toHaveLength(expectations.length);
  });
  blocks.forEach((block, i) => it(`example ${i + 1}: ${block.split("\n")[1] ?? block}`, () => expectations[i]!(block)));
});
