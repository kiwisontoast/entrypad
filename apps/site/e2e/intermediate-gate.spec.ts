import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { expectedFor as bondFigures } from "../../../examples/bonds.ts";
import type { ExpectedBond } from "../../../examples/bonds.ts";
import { expectedFor as contractFigures } from "../../../examples/contracts.ts";
import type { ExpectedContract } from "../../../examples/contracts.ts";
import { copperlineInstruments } from "../../../examples/copperline.ts";
import { expectedFor as taxFigures } from "../../../examples/deferred-tax.ts";
import type { ExpectedTaxCase } from "../../../examples/deferred-tax.ts";
import { expectedFor as leaseFigures } from "../../../examples/leases.ts";
import type { ExpectedLease } from "../../../examples/leases.ts";
import { Finger } from "./finger.js";
import type { Point } from "./helpers.js";
import { center, dragInSteps, waitForSettled } from "./helpers.js";

/**
 * An intermediate accounting demo on a full year of books, from end to
 * end. Copperline Fabrication's 2027 opens from the editor's example list,
 * and the lease, bond, deferred tax and contract visuals are checked against the
 * generators' goldens, worked out without Entrypad's code, with every check
 * quiet. Then one value in each is dragged (the lease rate, the bond yield,
 * the tax rate and a standalone selling price), and its figures are checked
 * again against the goldens for the value the drag wrote. On a phone, the
 * same with a finger.
 */

const expected = JSON.parse(readFileSync(new URL("../../../examples/copperline-fabrication-2027.expected.json", import.meta.url), "utf8"));
const { leases, bond, contracts, taxCase } = copperlineInstruments();
const workshop = leases[0]!;
const gantry = contracts[0]!;
const MISMATCHES = ["lease-mismatch", "bond-mismatch", "deferred-tax-mismatch", "contract-mismatch"];

/** A golden figure as the visuals show it: negatives in parentheses. */
const shown = (dollars: string) => (dollars.startsWith("-") ? `(${dollars.slice(1)})` : dollars);
/** "6.25%" to basis points. */
const bp = (rate: string) => Math.round(Number(rate) * 100);
/** "90,500" or "90,500.50" to cents. */
const cents = (written: string) => Math.round(Number(written.replace(/,/g, "")) * 100);

const section = (page: Page, name: string) => page.locator(`section#${name}`);
const handle = (page: Page, name: string, which: string) => section(page, name).locator(`[data-entrypad-handle="${which}"]`).first();
const text = (page: Page) => page.evaluate(() => window.__editor.text());
const line = (page: Page, start: string) => text(page).then((t) => t.split("\n").find((l) => l.startsWith(start)) ?? "");

const LEASE = 'lease "Workshop on Foundry Road" ';
const BOND = 'bond "Series A notes" ';
const OBLIGATION = 'obligation "Gantry" ';

async function openCopperline(page: Page): Promise<void> {
  await page.goto("/editor/?example=copperline-2027");
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
  // A phone shows one pane at a time: the visuals have a tab of their own.
  if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").click();
  for (const name of ["lease", "bond", "deferred-tax", "contract"]) await expect(section(page, name).locator("svg").first()).toBeVisible();
}

/** No check has anything to say about the four, and none of them draws a squiggle. */
async function expectQuiet(page: Page): Promise<void> {
  await expect(page.locator("#status")).toHaveText("No problems");
  const codes = await page.evaluate(() => window.__editor.analysis().findings.map((f) => f.code));
  expect(codes.filter((c) => MISMATCHES.includes(c))).toEqual([]);
  for (const name of ["lease", "bond", "deferred-tax", "contract"]) await expect(section(page, name).locator("[data-entrypad-layer='diagnostics']"), name).toHaveCount(0);
}

/**
 * On a phone the lease and bond tables leave out some columns: the payments
 * and amortization, and the opening carrying amount. A column left out keeps
 * its place, empty.
 */
async function expectLease(page: Page, want: ExpectedLease, narrow = false): Promise<void> {
  await expect(section(page, "lease")).toContainText("Workshop on Foundry Road: lease schedule");
  await expect(page.locator('#lease [id^="lease-row-"][id$="-0"]')).toHaveCount(want.years.length);
  for (const [k, y] of want.years.entries()) {
    const columns = narrow ? ["", y.interest, y.liability, "", y.asset, y.expense] : [y.payments, y.interest, y.liability, y.amortization, y.asset, y.expense];
    for (const [i, v] of columns.entries()) {
      await expect(page.locator(`#lease-row-${k + 1}-${i}`), `lease year ${k + 1}, column ${i}`).toHaveText(v);
    }
  }
}

async function expectBond(page: Page, want: ExpectedBond, narrow = false): Promise<void> {
  await expect(page.locator("#bond-price")).toContainText(`Issued at ${want.price}`);
  await expect(page.locator("#bond-rate")).toContainText(`total interest cost ${want.totalInterest}`);
  for (const [k, r] of want.rows.entries()) {
    const columns = narrow ? ["", r.interest, r.coupon, r.amortization, r.closing] : [r.opening, r.interest, r.coupon, r.amortization, r.closing];
    for (const [i, v] of columns.entries()) {
      await expect(page.locator(`#bond-row-${k + 1}-${i}`), `bond period ${k + 1}, column ${i}`).toHaveText(v);
    }
  }
}

/** Each year's row names all its figures in its title, whatever the width leaves room to show. */
async function expectTax(page: Page, want: ExpectedTaxCase): Promise<void> {
  for (const y of want.years) {
    await expect(page.locator(`#tax-row-${y.year} > title`), `${y.year}`).toHaveText(
      `${y.year}: taxable income ${shown(y.taxableIncome)}, current tax ${shown(y.currentTax)}, deferred tax ${shown(y.deferredExpense)}, total ${shown(y.total)}, effective rate ${y.effectiveRate}`,
    );
  }
}

async function expectContract(page: Page, want: ExpectedContract): Promise<void> {
  await expect(page.locator("#contract-tp-value")).toHaveText(want.transactionPrice);
  for (const [i, o] of want.obligations.entries()) await expect(page.locator(`#contract-allocated-${i}`), o.name).toHaveText(o.allocated);
  const end = want.positions.find((p) => p.date === "2027-12-31")!;
  const position = page.locator("#contract-position-0");
  await expect(position).toContainText("Dec 31, 2027");
  await expect(position).toContainText(end.revenue);
  await expect(position).toContainText(Number(cents(end.contractLiability)) > 0 ? `Liability ${end.contractLiability}` : end.contractAsset);
}

/** The figures as the instruments are written. */
const asWritten = {
  lease: () => leaseFigures(workshop),
  bond: () => bondFigures(bond),
  tax: () => taxFigures(taxCase),
  contract: () => contractFigures(gantry),
};

/** The figures for the values the text now has. */
const now = {
  lease: async (page: Page) => leaseFigures({ ...workshop, rate: bp(/ rate ([\d.]+)% /.exec(await line(page, LEASE))![1]!) }),
  bond: async (page: Page) => bondFigures({ ...bond, yield: bp(/ yield ([\d.]+)% /.exec(await line(page, BOND))![1]!) }),
  tax: async (page: Page) => taxFigures({ ...taxCase, rates: [{ bp: bp(/^rate ([\d.]+)%$/.exec(await line(page, "rate "))![1]!) }] }),
  contract: async (page: Page) => {
    const ssp = cents(/ ssp ([\d,.]+) /.exec(await line(page, OBLIGATION))![1]!);
    return contractFigures({ ...gantry, obligations: gantry.obligations.map((o, i) => (i === 0 ? { ...o, ssp } : o)) });
  },
};

async function grab(target: Locator): Promise<Point> {
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await waitForSettled(target);
  return center(target);
}

/** Only one line of the text changed, and it starts with `start`. */
function expectOnlyLine(before: string, after: string, start: string): void {
  const was = before.split("\n");
  const now = after.split("\n");
  expect(now.length).toBe(was.length);
  const changed = now.filter((l, i) => l !== was[i]);
  expect(changed).toHaveLength(1);
  expect(changed[0]!.startsWith(start)).toBe(true);
}

test.describe("intermediate accounting on a full year of books", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("a lease, the bond, deferred tax and a contract match the goldens with every check quiet, and again after a drag on each", async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openCopperline(page);
    await expectQuiet(page);

    // The year's own figures, from the book's goldens.
    await expect(page.locator("#lease-portions text")).toContainText(expected.leases[0].atYearEnd.current);
    await expect(page.locator("#bond-price")).toContainText(expected.bond.price);
    await expect(page.locator("#tax-row-2027")).toContainText(expected.deferredTax.currentTax);
    await expect(page.locator("#contract-allocated-0")).toHaveText(expected.contracts[0].obligations[0].allocated);

    // Every figure, from the instruments' generators.
    await expectLease(page, asWritten.lease());
    await expectBond(page, asWritten.bond());
    await expectTax(page, asWritten.tax());
    await expectContract(page, asWritten.contract());

    const cases: { name: string; grab: Locator; by: Point; start: string; check: () => Promise<void> }[] = [
      { name: "the lease rate", grab: handle(page, "lease", "rate"), by: { x: 0, y: -40 }, start: LEASE, check: async () => expectLease(page, await now.lease(page)) },
      { name: "the bond yield", grab: handle(page, "bond", "yield"), by: { x: 0, y: -40 }, start: BOND, check: async () => expectBond(page, await now.bond(page)) },
      { name: "the tax rate", grab: handle(page, "deferred-tax", "rate-base"), by: { x: 0, y: -40 }, start: "rate ", check: async () => expectTax(page, await now.tax(page)) },
      { name: "a selling price", grab: handle(page, "contract", "ssp-0"), by: { x: 60, y: 0 }, start: OBLIGATION, check: async () => expectContract(page, await now.contract(page)) },
    ];
    for (const c of cases) {
      const before = await text(page);
      const from = await grab(c.grab);
      await dragInSteps(page, from, { x: from.x + c.by.x, y: from.y + c.by.y }, 12);
      await expect.poll(() => text(page), c.name).not.toBe(before);
      expectOnlyLine(before, await text(page), c.start);
      await c.check();
    }
    expect(errors).toEqual([]);
  });
});

test.describe("intermediate accounting on a full year of books, on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the four fit the screen and match the goldens, and a finger drag on each is checked again", async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openCopperline(page);
    await expectQuiet(page);
    for (const name of ["lease", "bond", "deferred-tax", "contract"]) {
      const box = (await section(page, name).locator("svg").first().boundingBox())!;
      expect(box.x, name).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, name).toBeLessThanOrEqual(390);
    }
    await expectLease(page, asWritten.lease(), true);
    await expectBond(page, asWritten.bond(), true);
    await expectTax(page, asWritten.tax());
    await expectContract(page, asWritten.contract());

    const finger = await Finger.on(page);
    const cases: { name: string; grab: Locator; by: Point; check: () => Promise<void> }[] = [
      { name: "the lease rate", grab: handle(page, "lease", "rate"), by: { x: 0, y: -40 }, check: async () => expectLease(page, await now.lease(page), true) },
      { name: "the bond yield", grab: handle(page, "bond", "yield"), by: { x: 0, y: -40 }, check: async () => expectBond(page, await now.bond(page), true) },
      { name: "the tax rate", grab: handle(page, "deferred-tax", "rate-base"), by: { x: 0, y: -40 }, check: async () => expectTax(page, await now.tax(page)) },
      { name: "a selling price", grab: handle(page, "contract", "ssp-0"), by: { x: 40, y: 0 }, check: async () => expectContract(page, await now.contract(page)) },
    ];
    for (const c of cases) {
      const before = await text(page);
      const from = await grab(c.grab);
      await finger.down(from);
      await finger.glide(from, { x: from.x + c.by.x, y: from.y + c.by.y });
      await finger.up();
      await expect.poll(() => text(page), c.name).not.toBe(before);
      await c.check();
    }
    expect(errors).toEqual([]);
  });
});
