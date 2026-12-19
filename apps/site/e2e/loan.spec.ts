import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

const expected = JSON.parse(readFileSync(new URL("../../../examples/sunrise-bakery-2026.expected.json", import.meta.url), "utf8"));
const bankLoan = expected.loans[0] as {
  payment: string;
  totalInterest: string;
  atBookEnd: { balance: string; current: string; longTerm: string };
  rows: { date: string; opening: string; payment: string; interest: string; principal: string; closing: string }[];
};

/** "6,000.00" to cents, and back as the visual shows it (always with cents). */
const cents = (figure: string) => Math.round(Number(figure.replace(/,/g, "")) * 100);
const shown = (c: number) => (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The generator's rows, summed by calendar year, as the yearly table shows them. */
const years = (() => {
  const out: { opening: number; payment: number; interest: number; principal: number; closing: number }[] = [];
  let year = "";
  for (const r of bankLoan.rows) {
    if (r.date.slice(0, 4) !== year) {
      year = r.date.slice(0, 4);
      out.push({ opening: cents(r.opening), payment: 0, interest: 0, principal: 0, closing: 0 });
    }
    const y = out[out.length - 1]!;
    y.payment += cents(r.payment);
    y.interest += cents(r.interest);
    y.principal += cents(r.principal);
    y.closing = cents(r.closing);
  }
  return out;
})();

/** A level payment by Excel's PMT, for checking the caption after a change (a test only). */
const pmt = (principal: number, bp: number, n: number) => {
  const r = bp / 10_000 / 12;
  return Math.round(r === 0 ? principal / n : (principal * r) / (1 - (1 + r) ** -n));
};

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#loan svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  await page.locator("#loan").evaluate((el) => el.scrollIntoView());
}

/** The book's loan, with its rate in basis points (the pack holds it in millionths), as these tests write rates. */
const loan = (page: Page) =>
  page
    .evaluate(() => window.__visuals.yearBook().directives!.loan![0] as { principal: number; rate: number; term: number })
    .then((l) => ({ ...l, rate: l.rate / 100 }));
/** The visible line with the current and long-term portions. */
const portions = (page: Page) => page.locator("#loan-portions text");

/** Checks the portions line is drawn: a box of some size, inside the visual. */
async function expectPortionsDrawn(page: Page): Promise<void> {
  const line = (await portions(page).boundingBox())!;
  const svg = (await page.locator("#loan svg").boundingBox())!;
  expect(line.width).toBeGreaterThan(100);
  expect(line.height).toBeGreaterThan(5);
  expect(line.x).toBeGreaterThanOrEqual(svg.x);
  expect(line.y).toBeGreaterThanOrEqual(svg.y);
  expect(line.x + line.width).toBeLessThanOrEqual(svg.x + svg.width);
  expect(line.y + line.height).toBeLessThanOrEqual(svg.y + svg.height);
}

const handle = (page: Page, name: string) => page.locator(`#loan [data-entrypad-handle="${name}"]`);
const rowCount = (page: Page) => page.locator('#loan [id^="loan-row-"][id$="-0"]');

test.describe("loan schedule", () => {
  test.use({ viewport: { width: 1280, height: 1300 } });

  test("draws the bakery's loan by year and by payment, matching the generator's figures", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    await expect(page.locator("#loan")).toContainText("Bank loan: loan schedule");
    await expect(page.locator("#loan-caption")).toHaveText(`6,000.00 at 6%: 36 monthly payments of ${bankLoan.payment} from Feb 3, 2026`);
    const end = bankLoan.atBookEnd;
    await expect(portions(page)).toHaveText(
      `At Dec 31, 2026: balance ${end.balance}, current portion ${end.current}, long-term portion ${end.longTerm}`,
    );
    await expectPortionsDrawn(page);

    await expect(rowCount(page)).toHaveCount(years.length);
    for (const [k, y] of years.entries()) {
      for (const [i, v] of [y.opening, y.payment, y.interest, y.principal, y.closing].entries()) {
        await expect(page.locator(`#loan-row-${k + 1}-${i}`)).toHaveText(shown(v));
      }
    }
    await expect(page.locator("#loan-total-1")).toHaveText(bankLoan.totalInterest);
    await expect(page.locator("#loan-total-2")).toHaveText("6,000.00");

    await page.locator("#loan [data-entrypad-grain=payment]").click();
    await expect(rowCount(page)).toHaveCount(36);
    for (const [k, r] of bankLoan.rows.entries()) {
      for (const [i, v] of [r.opening, r.payment, r.interest, r.principal, r.closing].entries()) {
        await expect(page.locator(`#loan-row-${k + 1}-${i}`)).toHaveText(v);
      }
    }
    await expect(page.locator("#loan-row-1")).toContainText("Feb 2026");
    expect(errors).toEqual([]);
  });

  test("the arrow keys move each handle, and the schedule follows", async ({ page }) => {
    await openVisuals(page);
    const caption = page.locator("#loan-caption");

    // Principal 6,000: one step is $10 (the largest power of ten within 1%).
    await handle(page, "principal").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => loan(page).then((l) => l.principal)).toBe(601_000);
    await expect(handle(page, "principal")).toBeFocused();
    await expect(caption).toContainText(`payments of ${shown(pmt(601_000, 600, 36))}`);
    await expect(page.locator("#loan-row-1-0")).toHaveText("6,010.00");

    // The rate moves a quarter of a percent.
    await handle(page, "rate").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => loan(page).then((l) => l.rate)).toBe(625);
    await expect(caption).toContainText(`6,010.00 at 6.25%: 36 monthly payments of ${shown(pmt(601_000, 625, 36))}`);
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => loan(page).then((l) => l.rate)).toBe(600);

    // A term written in years moves a year at a time.
    await handle(page, "term").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => loan(page).then((l) => l.term)).toBe(48);
    await expect(rowCount(page)).toHaveCount(5);
    await expect(caption).toContainText(`48 monthly payments of ${shown(pmt(601_000, 600, 48))}`);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => loan(page).then((l) => l.term)).toBe(36);
    // A longer term moves principal out of the current portion.
    await expect(portions(page)).not.toContainText(`current portion ${bankLoan.atBookEnd.current}`);
    // The principal still adds up.
    await expect(page.locator("#loan-total-2")).toHaveText("6,010.00");
  });

  test("dragging the principal handle up raises the principal in whole steps", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "principal"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 40 });
    await expect.poll(() => loan(page).then((l) => l.principal)).toBeGreaterThan(600_000);
    const { principal } = await loan(page);
    expect(principal % 1_000).toBe(0);
    await expect(page.locator("#loan-row-1-0")).toHaveText(shown(principal));
    await expect(page.locator("#loan-caption")).toContainText(`payments of ${shown(pmt(principal, 600, 36))}`);
  });

  test("dragging the rate handle up raises the rate a quarter point at a time", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "rate"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 24 });
    await expect.poll(() => loan(page).then((l) => l.rate)).toBeGreaterThan(600);
    const { rate } = await loan(page);
    expect(rate % 25).toBe(0);
    await expect(page.locator("#loan-caption")).toContainText(`36 monthly payments of ${shown(pmt(600_000, rate, 36))}`);
  });

  test("dragging the term handle a year to the right adds a year", async ({ page }) => {
    await openVisuals(page);
    const year = (await center(page.locator("#loan-x-1"))).x - (await center(page.locator("#loan-x-0"))).x;
    const from = await center(handle(page, "term"));
    await mouseDrag(page, from, { x: from.x + year, y: from.y });
    await expect.poll(() => loan(page).then((l) => l.term)).toBe(48);
    await expect(rowCount(page)).toHaveCount(5);
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    for (const grain of ["year", "payment"]) {
      await page.locator(`#loan [data-entrypad-grain=${grain}]`).click();
      const box = (await page.locator("#loan svg").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
    await expect(portions(page)).toHaveText(`Dec 31, 2026: current ${bankLoan.atBookEnd.current}, long-term ${bankLoan.atBookEnd.longTerm}`);
    await expectPortionsDrawn(page);
    // On a phone the table leaves out the opening balance: payment, interest, principal, closing.
    await expect(page.locator("#loan-row-1-0")).toHaveText(bankLoan.rows[0]!.payment);
    await expect(page.locator("#loan-row-1-3")).toHaveText(bankLoan.rows[0]!.closing);
  });
});

test.describe("loan schedule by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  for (const [name, move, check] of [
    ["principal", { x: 0, y: -40 }, (l: { principal: number }) => l.principal > 600_000],
    ["rate", { x: 0, y: -24 }, (l: { rate: number }) => l.rate > 600],
    ["term", { x: 60, y: 0 }, (l: { term: number }) => l.term > 36],
  ] as const) {
    test(`a finger drag on the ${name} handle changes it`, async ({ page }) => {
      await openVisuals(page);
      await handle(page, name).evaluate((el) => el.scrollIntoView({ block: "center" }));
      const finger = await Finger.on(page);
      const from = await center(handle(page, name));
      await finger.down(from);
      await finger.glide(from, { x: from.x + move.x, y: from.y + move.y });
      await finger.up();
      await expect.poll(() => loan(page).then((l) => (check as (l: unknown) => boolean)(l))).toBe(true);
    });
  }
});
