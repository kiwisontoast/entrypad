import { readFileSync } from "node:fs";
import { parse, registerPack, unregisterPack } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { bondsOf } from "../bond/read.js";
import { bondSchedule } from "../bond/schedule.js";
import { BondSchedule } from "./index.js";
import { bondCaptions, nudgeBond } from "./BondSchedule.js";
import { toRate } from "../rates.js";

/** A rate in basis points, as these tests write rates: bp(825) is 8.25%. */
const bp = (n: number) => toRate(n * 100);

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const text = readFileSync(new URL("../../../../examples/bonds.entrypad", import.meta.url), "utf8");
const book = () => parse(text).book;
const bond = (name: string) => bondsOf(book()).find((b) => b.name === name)!;

describe("BondSchedule", () => {
  it("renders as plain SVG on a server, with the schedule's figures, a table for screen readers and no handles", () => {
    const html = renderToStaticMarkup(<BondSchedule book={book()} staticRender />);
    expect(html).toContain('aria-label="Bond schedule, Series A notes"');
    expect(html).toContain("Series A notes: bond schedule");
    expect(html).toContain("100,000.00 face at 8%: 10 semiannual coupons of 4,000.00 from Jul 1, 2026");
    expect(html).toContain("Issued at 92,278.27, 92.28% of face to yield 10%: a discount of 7,721.73");
    expect(html).toContain("Effective rate 10.00% a year; total interest cost 47,721.73");
    for (const figure of ["4,613.91", "613.91", "92,892.18", "4,952.37"]) expect(html).toContain(figure);
    expect(html).toContain("<caption>Series A notes: bond schedule.");
    expect(html).toContain('<th scope="row">Jan 1, 2031</th><td>99,047.63</td><td>4,952.37</td><td>4,000.00</td><td>952.37</td><td>0.00</td><td>100,000.00</td>');
    expect(html).not.toContain("data-entrypad-handle");
    expect(html).not.toMatch(/dragology/i);
  });

  it("draws a retirement with its loss, and a bond sold at a price with its effective rate", () => {
    const called = renderToStaticMarkup(<BondSchedule book={book()} bond="Series A notes, called between coupons" staticRender />);
    expect(called).toContain("Loss 2,068.29");
    expect(called).toContain("Retired Sep 1, 2028: 100,000.00 of face carried at 95,931.71, for 98,000.00: a loss of 2,068.29");
    const term = renderToStaticMarkup(<BondSchedule book={book()} bond="Term bonds" staticRender />);
    expect(term).toContain("Issued at 194,000.00, 97.00% of face: a discount of 9,000.00 after costs of 3,000.00");
    expect(term).toContain("Effective rate 6.62% a year");
    expect(term).toContain("Price 194,000.00");
  });

  it("shows where the bonds stand at the book's end", () => {
    const html = renderToStaticMarkup(<BondSchedule book={book()} staticRender />);
    // 31 December counts as a whole half year under 30/360, so the second coupon's interest has all accrued.
    expect(html).toContain("At Dec 31, 2026: carrying amount 93,536.79, coupon interest accrued 4,000.00");
  });

  it("fits a phone width, leaving out the opening column", () => {
    const html = renderToStaticMarkup(<BondSchedule book={book()} staticRender maxWidth={390} />);
    expect(html).toContain('width="390"');
    expect(html).not.toContain(">Opening<");
  });

  it("says so when the book has no bond", () => {
    expect(renderToStaticMarkup(<BondSchedule book={parse('book "Empty"').book} staticRender />)).toContain("No bonds in this book");
  });

  it("words the captions for a premium and for par", () => {
    expect(bondCaptions(bondSchedule(bond("Premium notes"))!).price).toBe("Issued at 105,154.19, 105.15% of face to yield 8%: a premium of 5,154.19");
    expect(bondCaptions(bondSchedule(bond("Mortgage bonds"))!).price).toBe("Issued at 50,000.00, 100.00% of face: at par");
  });
});

describe("nudgeBond", () => {
  const a = () => bond("Series A notes");

  it("steps the yield and coupon along the rate step's grid, within 0% to 30%", () => {
    expect(nudgeBond(a(), "yield", 1).yield).toBe(bp(1025));
    expect(nudgeBond(a(), "yield", -1, bp(100)).yield).toBe(bp(900));
    expect(nudgeBond({ ...a(), yield: bp(1013) }, "yield", 1).yield).toBe(bp(1025));
    expect(nudgeBond({ ...a(), yield: bp(1013) }, "yield", -1).yield).toBe(bp(1000));
    expect(nudgeBond(a(), "yield", -100).yield).toBe(bp(0));
    expect(nudgeBond(a(), "coupon", 10).coupon).toBe(bp(1050));
    expect(nudgeBond(a(), "coupon", 1000).coupon).toBe(bp(3000));
  });

  it("moves the term a year at a time, never before a retirement", () => {
    expect(nudgeBond(a(), "term", 1).term).toBe(72);
    expect(nudgeBond(a(), "term", -10).term).toBe(12);
    expect(nudgeBond({ ...a(), term: 66 }, "term", 1).term).toBe(72);
    expect(nudgeBond(bond("Series A notes, called"), "term", -10).term).toBe(36);
  });

  it("moves the price in whole steps, only to prices with an effective rate", () => {
    const t = bond("Term bonds");
    expect(nudgeBond(t, "price", 1).price).toBe(19_400_000 + 100_000);
    // The coupons and face add up to 320,000; with costs of 3,000 a price of 323,000 carries them at exactly that (a 0% rate).
    expect(nudgeBond({ ...t, price: 32_200_000 }, "price", 1).price).toBe(32_300_000);
    expect(nudgeBond({ ...t, price: 32_300_000 }, "price", 1).price).toBe(32_300_000);
  });

  it("moves a retirement a month at a time, removes it at maturity, and adds one at the carrying amount", () => {
    const called = bond("Series A notes, called");
    expect(nudgeBond(called, "retire", 2, bp(25), 0).retire).toEqual([{ face: 10_000_000, on: "2028-09-01", price: 9_800_000 }]);
    expect(nudgeBond(called, "retire", 100, bp(25), 0).retire).toBeUndefined();
    const added = nudgeBond(a(), "retire", -1, bp(25), "new");
    expect(added.retire).toEqual([{ face: 10_000_000, on: "2030-12-01", price: bondSchedule(added)!.retirements[0]!.retiredCarrying }]);
    expect(bondSchedule(added)!.retirements[0]!.gain).toBe(0);
    const same = a();
    expect(nudgeBond(same, "retire", 1, bp(25), "new")).toBe(same);
  });
});
