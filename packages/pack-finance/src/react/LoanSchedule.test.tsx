import { readFileSync } from "node:fs";
import { parse, registerPack, unregisterPack } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import { loansOf } from "../loan/loan.js";
import { LoanSchedule } from "./index.js";
import { nudgeLoan } from "./LoanSchedule.js";

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

const year = readFileSync(new URL("../../../../examples/sunrise-bakery-2026.entrypad", import.meta.url), "utf8");

describe("LoanSchedule", () => {
  it("renders as plain SVG on a server, with the schedule's figures and no handles", () => {
    const { book } = parse(year);
    const html = renderToStaticMarkup(<LoanSchedule book={book} staticRender />);
    expect(html).toContain('aria-label="Loan schedule, Bank loan"');
    expect(html).toContain("Bank loan: loan schedule");
    expect(html).toContain("36 monthly payments of 182.53 from Feb 3, 2026");
    expect(html).toContain("571.14");
    // At the book's end: what is owed, split into the principal due within 12 months and the rest.
    expect(html).toContain("At Dec 31, 2026: balance 4,279.60, current portion 1,987.66, long-term portion 2,291.94");
    expect(html).not.toContain("data-entrypad-handle");
    expect(html).not.toMatch(/dragology/i);
  });

  it("says so when the book has no loan", () => {
    const html = renderToStaticMarkup(<LoanSchedule book={parse('book "Empty"').book} staticRender />);
    expect(html).toContain("No loans in this book");
  });

  it("moves each handle by a whole step within its limits", () => {
    const loan = loansOf(parse(year).book)[0]!;
    expect(nudgeLoan(loan, "principal", 1).principal).toBe(601_000);
    expect(nudgeLoan(loan, "principal", -1_000).principal).toBe(1_000);
    expect(nudgeLoan(loan, "rate", 1).rate).toBe(62_500);
    expect(nudgeLoan(loan, "rate", -100).rate).toBe(0);
    expect(nudgeLoan(loan, "rate", 1_000).rate).toBe(300_000);
    expect(nudgeLoan(loan, "term", 1).term).toBe(48);
    expect(nudgeLoan(loan, "term", -10).term).toBe(12);
    expect(nudgeLoan({ ...loan, term: 30 }, "term", 1).term).toBe(31);
  });
});
