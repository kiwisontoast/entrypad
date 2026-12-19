import { readFileSync } from "node:fs";
import { parse, registerPack, unregisterPack } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { leasesOf } from "../lease/read.js";
import { LeaseSchedule } from "./index.js";
import { nudgeLease } from "./LeaseSchedule.js";
import { toRate } from "../rates.js";

/** A rate in basis points, as these tests write rates: bp(825) is 8.25%. */
const bp = (n: number) => toRate(n * 100);

registerPack(intermediatePack);
afterAll(() => unregisterPack(intermediatePack.id));

const leasesText = readFileSync(new URL("../../../../examples/leases.entrypad", import.meta.url), "utf8");
const golden = JSON.parse(readFileSync(new URL("../../../../examples/leases.expected.json", import.meta.url), "utf8")) as {
  leases: { name: string; liability: string; rightOfUse: string; years: { interest: string; amortization: string; expense: string; liability: string; asset: string }[] }[];
};
const book = () => parse(leasesText).book;
const draw = (props: Partial<Parameters<typeof LeaseSchedule>[0]> = {}) => renderToStaticMarkup(<LeaseSchedule book={book()} staticRender {...props} />);
/** Text content only, with tags and the screen reader table's markup gone. */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("LeaseSchedule", () => {
  it("renders as plain SVG on a server, with the schedule's figures and no handles", () => {
    const html = draw();
    expect(html).toContain('aria-label="Lease schedule, Delivery van"');
    expect(html).toContain("Delivery van: lease schedule");
    expect(html).toContain("Finance lease: 5 annual payments of 1,100.00 in advance from Jan 1, 2026, at 7%");
    const van = golden.leases[0]!;
    for (const y of van.years) for (const v of [y.interest, y.amortization, y.expense, y.liability, y.asset]) expect(html).toContain(`>${v}<`);
    expect(words(html)).toContain("Met: 83.33%");
    expect(words(html)).toContain("Met: 96.52%");
    expect(html).not.toContain("data-entrypad-handle");
    expect(html).not.toMatch(/dragology/i);
  });

  it("draws the lease it is given, by name, and an operating lease's single cost", () => {
    const html = draw({ lease: "Company car" });
    expect(html).toContain("Operating lease: 36 monthly payments of 500.00 in advance from Jan 1, 2026, at 6%");
    expect(html).toContain("Lease cost by lease year");
    expect(html).toContain("As a finance lease");
    expect(html).toContain("Stated type");
    for (const y of golden.leases[1]!.years) expect(html).toContain(`>${y.amortization}<`);
  });

  it("says when the rate rises each year", () => {
    expect(draw({ lease: "Shop on Main Street" })).toContain("60 monthly payments from 2,000.00, rising 3% a year, in arrears from Jan 1, 2026, at 5%");
  });

  it("shows a row for each period when asked", () => {
    const html = draw({ lease: "Company car", grain: "period" });
    expect(words(html)).toContain("Jan 2026 500.00 80.09 15,597.78");
    expect(html).toContain('id="lease-row-36"');
  });

  it("splits the liability at the book's end into its current and long-term portions", () => {
    const text = `book "Copperline Fabrication" period 2026-01-01..2026-12-31\n${leasesText}`;
    const html = renderToStaticMarkup(<LeaseSchedule book={parse(text).book} staticRender />);
    // The liability includes the year's interest, accrued by December 31 and paid with the January 1 payment.
    expect(html).toContain("At Dec 31, 2026: liability 3,986.75, current portion 1,100.00, long-term portion 2,886.75");
  });

  it("lays out for a phone, leaving out the payment and amortization columns", () => {
    const html = draw({ maxWidth: 390 });
    expect(html).toContain('width="390"');
    // Interest, liability, asset, expense.
    expect(words(html)).toContain("2026 260.82 2,886.75 3,860.75 1,226.00");
  });

  it("carries a table for screen readers with every column", () => {
    const html = draw();
    expect(html).toContain("<caption>Delivery van: lease schedule by lease year</caption>");
    expect(words(html)).toContain("2026 1,100.00 260.82 2,886.75 965.18 3,860.75 1,226.00");
    expect(words(html)).toContain("Term vs. life: The lease term is 83.33% of the asset's remaining economic life, at or above 75%.");
  });

  it("says so when the book has no lease", () => {
    expect(renderToStaticMarkup(<LeaseSchedule book={parse('book "Empty"').book} staticRender />)).toContain("No leases in this book");
  });

  it("moves each handle by a whole step within its limits", () => {
    const [van, car] = leasesOf(book());
    expect(nudgeLease(van!, "payment", 1).payment).toBe(111_000);
    expect(nudgeLease(van!, "payment", -1_000).payment).toBe(1_000);
    expect(nudgeLease(van!, "rate", 1).rate).toBe(bp(725));
    expect(nudgeLease(van!, "rate", 1, bp(100)).rate).toBe(bp(800));
    expect(nudgeLease({ ...van!, rate: bp(713) }, "rate", 1).rate).toBe(bp(725));
    expect(nudgeLease({ ...van!, rate: bp(713) }, "rate", -1).rate).toBe(bp(700));
    expect(nudgeLease(van!, "rate", -100).rate).toBe(bp(0));
    expect(nudgeLease(van!, "rate", 1_000).rate).toBe(bp(3_000));
    // Annual payments: a year at a time, never past the van's 6-year life.
    expect(nudgeLease(van!, "term", 1).term).toBe(72);
    expect(nudgeLease(van!, "term", 5).term).toBe(72);
    expect(nudgeLease(van!, "term", -10).term).toBe(12);
    // Monthly payments: a month at a time.
    expect(nudgeLease(car!, "term", 1).term).toBe(37);
  });

  it("refuses a change that would make the lease too large to show", () => {
    const text = 'lease "Fleet" payment 1,000,000,000,000 annually in arrears term 50 years rate 5% from 2026-01-01\n';
    const lease = leasesOf(parse(text).book)[0]!;
    expect(nudgeLease(lease, "payment", 1).payment).toBe(101_000_000_000_000);
    expect(nudgeLease(lease, "payment", 100)).toBe(lease);
  });

  it("refuses a change that would make the right-of-use asset negative", () => {
    const text = 'lease "Tight" payment 1,000 annually in arrears term 2 years rate 5% from 2026-01-01 incentive 1,859.41\n';
    const lease = leasesOf(parse(text).book)[0]!;
    expect(nudgeLease(lease, "rate", 1)).toBe(lease);
    expect(nudgeLease(lease, "rate", -1).rate).toBe(bp(475));
  });
});
