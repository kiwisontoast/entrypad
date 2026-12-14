import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

const expected = JSON.parse(readFileSync(new URL("../../../examples/contracts.expected.json", import.meta.url), "utf8"));
const golden = (name: string) => expected.contracts.find((c: { name: string }) => c.name === name);

async function openVisuals(page: Page, contract?: string): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#contract svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  if (contract) {
    await page.locator("#contract-pick").selectOption(contract);
    await expect(page.locator("#contract")).toContainText(contract);
  }
  await page.locator("#contract").evaluate((el) => el.scrollIntoView());
}

const contractText = (page: Page) => page.evaluate(() => window.__visuals.contractText());
const handle = (page: Page, name: string) => page.locator(`#contract [data-entrypad-handle="${name}"]`);

/** One contract block as it stands in the page's text. */
async function block(page: Page, name: string): Promise<string> {
  const text = await contractText(page);
  const start = text.indexOf(`contract "${name}"`);
  return text.slice(start, text.indexOf("show contract", start));
}

/** Cents written in a block, as a number: "5,100" is 510000. */
const cents = (written: string) => {
  const [whole, frac = ""] = written.replace(/,/g, "").split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
};

/** Splits a price over selling prices by largest remainder, worked here in BigInt: [price, ssps] in cents. */
function allocation(price: number, ssps: number[]): string[] {
  const sum = BigInt(ssps.reduce((a, b) => a + b, 0));
  const shares = ssps.map((s) => (BigInt(price) * BigInt(s)) / sum);
  const rest = ssps.map((s) => (BigInt(price) * BigInt(s)) % sum);
  let left = BigInt(price) - shares.reduce((a, b) => a + b, 0n);
  const order = ssps.map((_, i) => i).sort((i, j) => (rest[j]! > rest[i]! ? 1 : rest[j]! < rest[i]! ? -1 : ssps[j]! - ssps[i]! || i - j));
  for (const i of order) if (left-- > 0n) shares[i]! += 1n;
  return shares.map((c) => `${(c / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${(c % 100n).toString().padStart(2, "0")}`);
}

test.describe("contract revenue", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  test("shows the boat and mooring as the independent goldens give them", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    const boat = golden("Boat and mooring");
    await expect(page.locator("#contract")).toContainText("Boat and mooring");
    for (const [i, o] of boat.obligations.entries()) await expect(page.locator(`#contract-allocated-${i}`)).toHaveText(o.allocated);
    await expect(page.locator("#contract-tp-value")).toHaveText(boat.transactionPrice);
    const dec31 = boat.positions.find((p: { date: string }) => p.date === "2026-12-31");
    await expect(page.locator("#contract-position-0")).toContainText("Dec 31, 2026");
    await expect(page.locator("#contract-position-0")).toContainText(dec31.revenue);
    await expect(page.locator("#contract-position-0")).toContainText(`Liability ${dec31.contractLiability}`);
    expect(errors).toEqual([]);
  });

  test("shows each other contract's transaction price and allocation", async ({ page }) => {
    await openVisuals(page);
    for (const name of ["Riverside canopy", "Workshop series", "Shop software", "Fleet maintenance"]) {
      await page.locator("#contract-pick").selectOption(name);
      const c = golden(name);
      await expect(page.locator("#contract-tp-value")).toHaveText(c.transactionPrice);
      for (const [i, o] of c.obligations.entries()) await expect(page.locator(`#contract-allocated-${i}`)).toHaveText(o.allocated);
    }
  });

  test("the arrow keys change a selling price and a date, writing only that value into the text", async ({ page }) => {
    await openVisuals(page);
    const before = await contractText(page);
    // The largest amount is 32,500, so a step is $100.
    await handle(page, "ssp-1").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => contractText(page)).toBe(before.replace('obligation "Mooring" ssp 5,000', 'obligation "Mooring" ssp 5,100'));
    await expect(handle(page, "ssp-1")).toBeFocused();
    // Each handle says its value: an amount, or a date.
    await expect(handle(page, "ssp-1")).toHaveAttribute("aria-valuetext", "5,100.00");
    const shares = allocation(3_250_000, [3_000_000, 510_000]);
    await expect(page.locator("#contract-allocated-0")).toHaveText(shares[0]!);
    await expect(page.locator("#contract-allocated-1")).toHaveText(shares[1]!);

    await handle(page, "at-0").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => block(page, "Boat and mooring")).toContain('obligation "Boat" ssp 30,000 at 2026-03-11');
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => block(page, "Boat and mooring")).toContain("at 2026-03-10");
    await expect(handle(page, "at-0")).toHaveAttribute("aria-valuetext", "Mar 10, 2026");

    await handle(page, "price").focus();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => block(page, "Boat and mooring")).toContain('contract "Boat and mooring" price 32,400 from 2026-03-01');
  });

  test("Enter on an obligation moves to its handle", async ({ page }) => {
    await openVisuals(page);
    await page.locator("#contract-obligation-1").focus();
    await page.keyboard.press("Enter");
    await expect(handle(page, "ssp-1")).toBeFocused();
  });

  test("dragging a selling price right raises it in whole steps, and the allocation follows", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "ssp-0"));
    await mouseDrag(page, from, { x: from.x + 40, y: from.y });
    await expect.poll(async () => cents(/obligation "Boat" ssp ([\d,.]+)/.exec(await block(page, "Boat and mooring"))![1]!)).toBeGreaterThan(3_000_000);
    const ssp = cents(/obligation "Boat" ssp ([\d,.]+)/.exec(await block(page, "Boat and mooring"))![1]!);
    expect(ssp % 10_000).toBe(0);
    await expect(page.locator("#contract-allocated-0")).toHaveText(allocation(3_250_000, [ssp, 500_000])[0]!);
  });

  test("dragging the end of the mooring's range moves its date and the year-end position with it", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "end-1"));
    await mouseDrag(page, from, { x: from.x + 50, y: from.y });
    await expect.poll(async () => /over 2026-03-01\.\.(\d{4}-\d{2}-\d{2})/.exec(await block(page, "Boat and mooring"))![1]!).not.toBe("2027-02-28");
    const end = /over 2026-03-01\.\.(\d{4}-\d{2}-\d{2})/.exec(await block(page, "Boat and mooring"))![1]!;
    expect(end > "2027-02-28").toBe(true);
    // A longer range recognises less of the mooring by the year end, so the liability grows.
    const days = (a: string, b: string) => (Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86_400_000;
    const total = BigInt(days("2026-03-01", end) + 1);
    const mooring = (2n * 464_286n * 306n + total) / (2n * total);
    const liability = 3_250_000n - 2_785_714n - mooring;
    const shown = `${(liability / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${(liability % 100n).toString().padStart(2, "0")}`;
    await expect(page.locator("#contract-position-0")).toContainText(`Liability ${shown}`);
  });

  test("a progress point moves up in whole percents by drag and by key", async ({ page }) => {
    await openVisuals(page, "Riverside canopy");
    await handle(page, "progress-0-0").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => block(page, "Riverside canopy")).toContain("progress 31% at 2026-12-31, 80% at 2027-06-30");
    const from = await center(handle(page, "progress-0-1"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 14 });
    await expect.poll(async () => Number(/, (\d+)% at 2027-06-30/.exec(await block(page, "Riverside canopy"))![1])).toBeGreaterThan(80);
    const now = Number(/, (\d+)% at 2027-06-30/.exec(await block(page, "Riverside canopy"))![1]);
    expect(now).toBeLessThanOrEqual(100);
    const revenue = (147_500 * now) / 100;
    await expect(page.locator("#contract")).toContainText(revenue.toLocaleString("en-US", { minimumFractionDigits: 2 }));
  });

  test("a bill moves by date with left and right, by amount with up and down, and by drag", async ({ page }) => {
    await openVisuals(page, "Riverside canopy");
    await handle(page, "bill-0").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => block(page, "Riverside canopy")).toContain("bill 50,000 on 2026-10-02");
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => block(page, "Riverside canopy")).toContain("bill 51,000 on 2026-10-02");
    // The dot itself (the handle's one circle): the handle's box takes in its amount label as well.
    const from = await center(handle(page, "bill-1").locator("circle"));
    await mouseDrag(page, from, { x: from.x - 30, y: from.y });
    await expect.poll(async () => /bill 50,000 on (\d{4}-\d{2}-\d{2})\nbill 47,500/.exec(await block(page, "Riverside canopy"))?.[1]).not.toBe("2027-04-01");
    const date = /bill 50,000 on (\d{4}-\d{2}-\d{2})\nbill 47,500/.exec(await block(page, "Riverside canopy"))![1]!;
    expect(date < "2027-04-01").toBe(true);
  });

  test("fits a 390 pixel phone screen, the steps stacked", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    const box = (await page.locator("#contract svg").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.locator("#contract-allocated-0")).toHaveText(golden("Boat and mooring").obligations[0].allocated);
  });

  test("screen readers get the allocation and positions as tables", async ({ page }) => {
    await openVisuals(page);
    const table = page.locator("#contract table").first();
    await expect(table.locator("caption")).toHaveText("Boat and mooring: transaction price 32,500.00, allocated by standalone selling price");
    await expect(table.locator("tbody tr").nth(1)).toContainText("4,642.86");
    const positions = page.locator("#contract table").nth(1);
    await expect(positions.locator("tbody tr", { hasText: "Dec 31, 2026" })).toContainText("31,749.51");
    await expect(positions.locator("tbody tr", { hasText: "Dec 31, 2026" })).toContainText("750.49");
  });
});

test.describe("contract revenue by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a finger drag on a selling price changes it", async ({ page }) => {
    await openVisuals(page);
    await handle(page, "ssp-1").evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    const from = await center(handle(page, "ssp-1"));
    await finger.down(from);
    await finger.glide(from, { x: from.x + 40, y: from.y });
    await finger.up();
    await expect.poll(async () => cents(/obligation "Mooring" ssp ([\d,.]+)/.exec(await block(page, "Boat and mooring"))![1]!)).toBeGreaterThan(500_000);
  });
});
