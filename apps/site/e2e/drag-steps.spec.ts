import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { assertOnScreen, center, waitForSettled } from "./helpers.js";
import type { Point } from "./helpers.js";

/**
 * A drag on the intermediate visuals depends only on where it starts and
 * where the pointer is let go, never on how many pointer events arrive on
 * the way: the same drag, made with 1, 5, 20 or 60 moves, writes the same
 * text. A fast machine sends many moves and a loaded one few, so a visual
 * that snapped each move to the last preview, or added up the moves, would
 * write different values on each.
 */

type Visual = "lease" | "bond" | "deferred-tax" | "contract";

interface Case {
  name: string;
  visual: Visual;
  /** A subject to pick from the section's menu first, by its label. */
  pick?: string;
  /** What to grab. */
  grab: (page: Page) => Locator;
  /** Where to let go, from the grab point. */
  by: (page: Page) => Promise<Point>;
}

const text: Record<Visual, (page: Page) => Promise<string>> = {
  lease: (page) => page.evaluate(() => window.__visuals.leaseText()),
  bond: (page) => page.evaluate(() => window.__visuals.bondText()),
  "deferred-tax": (page) => page.evaluate(() => window.__visuals.taxText()),
  contract: (page) => page.evaluate(() => window.__visuals.contractText()),
};

const handle = (visual: Visual, name: string) => (page: Page) => page.locator(`#${visual} [data-entrypad-handle="${name}"]`).first();
const fixed = (x: number, y: number) => async () => ({ x, y });
/** The distance between two tick marks, along x. */
const between = async (page: Page, a: string, b: string) => (await center(page.locator(b))).x - (await center(page.locator(a))).x;

const CASES: Case[] = [
  { name: "the lease payment", visual: "lease", grab: handle("lease", "payment"), by: fixed(0, -37) },
  { name: "the lease rate", visual: "lease", grab: handle("lease", "rate"), by: fixed(0, -29) },
  { name: "the lease term", visual: "lease", grab: handle("lease", "term"), by: async (page) => ({ x: -1.3 * (await between(page, "#lease-x-0", "#lease-x-1")), y: 0 }) },
  { name: "the bond yield", visual: "bond", grab: handle("bond", "yield"), by: fixed(0, -29) },
  { name: "the bond coupon", visual: "bond", grab: handle("bond", "coupon"), by: fixed(0, 19) },
  { name: "the bond term", visual: "bond", grab: handle("bond", "term"), by: async (page) => ({ x: 1.3 * (await between(page, "#bond-x-0", "#bond-x-1")), y: 0 }) },
  {
    name: "a bond retirement",
    visual: "bond",
    pick: "Series A notes, called",
    grab: (page) => page.locator('#bond [data-entrypad-retire="0"]'),
    by: async (page) => ({ x: (2.4 * (await between(page, "#bond-x-0", "#bond-x-1"))) / 12, y: 0 }),
  },
  { name: "the base tax rate", visual: "deferred-tax", grab: handle("deferred-tax", "rate-base"), by: fixed(0, -29) },
  {
    name: "a tax rate change, across and down",
    visual: "deferred-tax",
    grab: (page) => page.locator("#tax-handle-change-1 rect"),
    by: async (page) => ({ x: -((await page.locator("#deferred-tax svg").first().boundingBox())!.width - 118) / 4, y: 13 }),
  },
  { name: "a year's pretax income", visual: "deferred-tax", grab: (page) => page.locator("#tax-pretax-2 rect").nth(1), by: fixed(0, -23) },
  { name: "a year's valuation allowance", visual: "deferred-tax", grab: (page) => page.locator("#tax-allowance-1 rect").nth(0), by: fixed(0, -31) },
  { name: "a selling price", visual: "contract", grab: handle("contract", "ssp-0"), by: fixed(43, 0) },
  { name: "the contract price", visual: "contract", grab: handle("contract", "price"), by: fixed(-37, 0) },
  { name: "a point-in-time date", visual: "contract", grab: handle("contract", "at-0"), by: fixed(33, 0) },
  { name: "the end of a range", visual: "contract", grab: handle("contract", "end-1"), by: fixed(53, 0) },
  { name: "a progress measurement", visual: "contract", pick: "Riverside canopy", grab: handle("contract", "progress-0-0"), by: fixed(0, -27) },
  // The dot itself: the handle's box takes in its amount label as well.
  { name: "a bill's date and amount", visual: "contract", grab: (page) => page.locator('#contract [data-entrypad-handle="bill-0"] circle'), by: fixed(31, -17) },
];

async function open(page: Page, c: Case): Promise<void> {
  await page.goto("/visuals/");
  await page.locator(`#${c.visual} svg`).first().waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  if (c.pick) {
    const menu = c.visual === "contract" ? page.locator("#contract-pick") : page.locator(`#${c.visual} select`);
    await menu.selectOption({ label: c.pick });
    await expect(page.locator(`#${c.visual}`)).toContainText(c.pick);
  }
  await page.locator(`#${c.visual}`).evaluate((el) => el.scrollIntoView());
  await waitForSettled(c.grab(page));
}

/** Presses on the grab point, moves to the end point in `steps` pointer events, and lets go; returns the text it writes. */
async function dragIn(page: Page, c: Case, steps: number): Promise<{ from: Point; written: string }> {
  await open(page, c);
  const before = await text[c.visual](page);
  const from = await center(c.grab(page));
  const by = await c.by(page);
  const to = { x: from.x + by.x, y: from.y + by.y };
  assertOnScreen(page, from, to);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
  await expect.poll(() => text[c.visual](page)).not.toBe(before);
  return { from, written: await text[c.visual](page) };
}

test.describe("a drag writes the same value however many pointer events it takes", () => {
  test.use({ viewport: { width: 1280, height: 1400 } });

  for (const c of CASES) {
    test(c.name, async ({ page }) => {
      const runs: { steps: number; from: Point; written: string }[] = [];
      for (const steps of [1, 5, 20, 60]) runs.push({ steps, ...(await dragIn(page, c, steps)) });
      // Every run started from the same place, and wrote exactly the same text.
      for (const run of runs.slice(1)) {
        expect(run.from, `start with ${run.steps} moves`).toEqual(runs[0]!.from);
        expect(run.written, `text written with ${run.steps} moves`).toBe(runs[0]!.written);
      }
    });
  }
});
