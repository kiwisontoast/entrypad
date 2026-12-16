import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, dragInSteps, mouseDrag, waitForSettled } from "./helpers.js";

const expected = JSON.parse(readFileSync(new URL("../../../examples/variances.expected.json", import.meta.url), "utf8"));
const summit = expected.cases[0];

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#variances svg").first().waitFor();
  await page.waitForFunction(() => window.__variances !== undefined);
  await page.locator("#variances").evaluate((el) => el.scrollIntoView());
}

const text = (page: Page) => page.evaluate(() => window.__variances.text());
const corner = (page: Page, handle: string) => page.locator(`#variances [data-entrypad-handle="${handle}"]`);
const gap = (page: Page, handle: string, which: string) => page.locator(`#var-${handle}-gap-${which}`);
/** Whole dollars from the golden's "1,250.00 F", as the visual shows them. */
const whole = (shown: string) => shown.replace(".00", "");

/** The nylon line as it stands in the text: quantity used, and what the 25,000 yards cost, in cents. */
async function nylon(page: Page): Promise<{ used: bigint; cost: bigint }> {
  const m = /actual materials "Nylon" bought 25,000 for ([\d,]+(?:\.\d\d)?) used ([\d,]+)/.exec(await text(page))!;
  const cents = (s: string) => BigInt(s.replace(/[,.]/g, "")) * (s.includes(".") ? 1n : 100n);
  return { cost: cents(m[1]!), used: BigInt(m[2]!.replace(/,/g, "")) };
}

/** A cost less standard in cents as the visual writes it with whole dollars: "1,000 F". */
function letters(cents: bigint): string {
  const a = cents < 0n ? -cents : cents;
  const dollars = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return cents === 0n ? "0" : `${dollars} ${cents > 0n ? "U" : "F"}`;
}

test.describe("variance analysis", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  test("shows Summit Trail Packs' variances as the independent goldens give them", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    await expect(page.locator("#variances")).toContainText("Summit Trail Packs, May 2027: standard cost variances");
    await expect(gap(page, "materials-0", "price")).toHaveText(`Price ${whole(summit.materials[0].atPurchase.price.shown)}`);
    await expect(gap(page, "materials-0", "quantity")).toHaveText(`Quantity ${whole(summit.materials[0].atPurchase.quantity.shown)}`);
    await expect(gap(page, "labor-0", "price")).toHaveText(`Rate ${whole(summit.labor[0].rate.shown)}`);
    await expect(gap(page, "labor-0", "quantity")).toHaveText(`Efficiency ${whole(summit.labor[0].efficiency.shown)}`);
    await expect(page.locator("#var-overhead-total")).toHaveText(`Underapplied overhead ${whole(summit.overhead.total)} U`);
    await expect(page.locator("#var-value-net")).toHaveText(whole(summit.net.atPurchase.shown));
    await expect(page.locator("#var-value-output")).toHaveText(whole(summit.card.output));
    expect(errors).toEqual([]);
  });

  test("the arrow keys move the nylon corner, writing only the changed values into the text", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openVisuals(page);
    const before = await text(page);
    await corner(page, "materials-0").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => text(page)).toBe(before.replace("used 24,100", "used 24,110"));
    await expect(corner(page, "materials-0")).toBeFocused();
    // 360 yards over standard at 6.40.
    await expect(gap(page, "materials-0", "quantity")).toHaveText("Quantity 2,304 U");
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => text(page)).toContain("bought 25,000 for 159,000 used 24,110");
    await expect(gap(page, "materials-0", "price")).toHaveText(`Price ${letters((await nylon(page)).cost - 25_000n * 640n)}`);
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(() => text(page)).toContain("bought 25,000 for 156,500 used 24,110");
    await expect(gap(page, "materials-0", "price")).toHaveText("Price 3,500 F");
    await expect(corner(page, "materials-0")).toHaveAttribute("aria-valuetext", "24,110 yards at 6.26");
    await expect(corner(page, "materials-0")).toHaveAttribute("aria-label", "Nylon: actual quantity used and price");
    expect(errors).toEqual([]);
  });

  test("dragging the labor corner right and up raises the hours and keeps whole steps", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openVisuals(page);
    const from = await center(corner(page, "labor-0"));
    await mouseDrag(page, from, { x: from.x + 40, y: from.y - 30 });
    await expect.poll(async () => /actual labor "Sewing" ([\d,]+) hours/.exec(await text(page))![1]).not.toBe("11,600");
    const m = /actual labor "Sewing" ([\d,]+) hours for ([\d,]+(?:\.\d\d)?)/.exec(await text(page))!;
    const hours = BigInt(m[1]!.replace(/,/g, ""));
    expect(hours > 11_600n).toBe(true);
    expect(hours % 10n).toBe(0n);
    // Efficiency is (AH - 11,400) x 22: whole dollars, shown with cents when the new pay has them.
    const efficiency = `Efficiency ${letters((hours - 11_400n) * 2_200n)}`;
    await expect(gap(page, "labor-0", "quantity")).toHaveText(m[2]!.includes(".") ? efficiency.replace(" U", ".00 U") : efficiency);
    expect(errors).toEqual([]);
  });

  test("a corner ends where the drag ends, however many pointer events it takes", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openVisuals(page);
    const before = await text(page);
    for (const [handle, line] of [["labor-0", /actual labor "Sewing" .*/], ["materials-0", /actual materials "Nylon" .*/]] as const) {
      const seen: string[] = [];
      for (const steps of [1, 5, 20, 60]) {
        await page.evaluate((t) => window.__variances.setText(t), before);
        await waitForSettled(corner(page, handle));
        const from = await center(corner(page, handle));
        await dragInSteps(page, from, { x: from.x + 40, y: from.y - 30 }, steps);
        await waitForSettled(corner(page, handle));
        seen.push(line.exec(await text(page))![0]);
      }
      expect(new Set(seen).size, seen.join(" / ")).toBe(1);
      expect(seen[0]).not.toBe(line.exec(before)![0]);
    }
    expect(errors).toEqual([]);
  });

  test("changing the overhead analysis or the price basis redraws without an error", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openVisuals(page);
    await page.locator("#variance-pick").selectOption("Ashbrook Kettles");
    await expect(page.locator("#variances")).toContainText("Ashbrook Kettles: standard cost variances");
    await expect(gap(page, "materials-0", "price")).toHaveText("Price (1,680)");
    await expect(page.locator("#var-overhead-total")).toHaveText("Overapplied overhead 590");
    await page.evaluate(() => window.__variances.setText(window.__variances.text().replace("set variance.style signed", "set variance.style letters")));
    await expect(gap(page, "materials-0", "price")).toHaveText("Price 1,680 U");
    await page.locator("#variance-pick").selectOption("Lakeview Pottery, mugs");
    await expect(page.locator("#var-overhead-gap-1")).toContainText("40.62 U");
    expect(errors).toEqual([]);
  });

  test("lists the standard cost entries and copies them as shorthand", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openVisuals(page);
    const toggle = page.locator("#variances button", { hasText: "standard cost entries" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const table = page.locator("#variances table", { hasText: "Standard cost entries" });
    await expect(table).toContainText("Materials Price Variance");
    await expect(table).toContainText("Close overhead to its variances");
    await page.locator("#variances button", { hasText: "Copy as shorthand" }).click();
    await expect(page.locator("#variances [role=status]")).toHaveText("Copied the entries as shorthand.");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("-      Buy Nylon at standard price");
    expect(copied).toContain("      Accounts Payable                   158,750");
  });

  test("has no serious accessibility problems", async ({ page }) => {
    await openVisuals(page);
    const results = await new AxeBuilder({ page }).include("#variances").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });

  test("fits a 390 pixel phone screen, and switches between blocks there without an error", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    const box = (await page.locator("#variances svg").first().boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(gap(page, "materials-0", "price")).toHaveText("Price 1,250 F");
    // Two blocks with the same settings: the visual redraws rather than blending one block's names into the other's.
    await page.locator("#variance-pick").selectOption("Lakeview Pottery, mugs");
    await expect(gap(page, "materials-0", "price")).toHaveText("Price 440.00 F");
    await expect(corner(page, "materials-0")).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});

test.describe("variance analysis by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a finger drag on the nylon corner moves the quantity used", async ({ page }) => {
    await openVisuals(page);
    await corner(page, "materials-0").evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    const from = await center(corner(page, "materials-0"));
    await finger.down(from);
    await finger.glide(from, { x: from.x + 40, y: from.y });
    await finger.up();
    await expect.poll(async () => (await nylon(page)).used).toBeGreaterThan(24_100n);
    expect((await nylon(page)).used % 10n).toBe(0n);
  });
});
