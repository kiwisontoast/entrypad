import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

const expected = JSON.parse(readFileSync(new URL("../../../examples/projects.expected.json", import.meta.url), "utf8"));
const oven = expected.projects[0];

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#project svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  await page.locator("#project").evaluate((el) => el.scrollIntoView());
}

const projectText = (page: Page) => page.evaluate(() => window.__visuals.projectText());
const handle = (page: Page, name: string) => page.locator(`#project [data-entrypad-handle="${name}"]`);

/** The Second oven block as it stands in the page's text: its rate in basis points and its cash flows in cents. */
async function oven$(page: Page): Promise<{ rate: number; flows: [number, bigint][] }> {
  const text = await projectText(page);
  const block = text.slice(text.indexOf('project "Second oven"'));
  const rate = /rate (\d+)(?:\.(\d+))?%/.exec(block)!;
  const flows = [...block.split("show npv")[0]!.matchAll(/^\s+(\d{4})\s+(-?[\d,]+)$/gm)].map(
    (m) => [Number(m[1]), BigInt(m[2]!.replace(/,/g, "")) * 100n] as [number, bigint],
  );
  return { rate: Number(rate[1]) * 100 + Number((rate[2] ?? "").padEnd(2, "0")), flows };
}

/** NPV worked out here with BigInt, as "711.32": every term over the common denominator (10000 + rate)^T. */
function npvOf({ rate, flows }: { rate: number; flows: [number, bigint][] }): string {
  const first = flows[0]![0];
  const T = BigInt(flows[flows.length - 1]![0] - first);
  const up = BigInt(10_000 + rate);
  let num = 0n;
  for (const [year, cents] of flows) {
    const t = BigInt(year - first);
    num += cents * 10_000n ** t * up ** (T - t);
  }
  const den = up ** T;
  const a = num < 0n ? -num : num;
  const q = (2n * a + den) / (2n * den);
  const whole = (q / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const text = `${whole}.${(q % 100n).toString().padStart(2, "0")}`;
  return num < 0n && q > 0n ? `(${text})` : text;
}

const stat = (page: Page, key: string) => page.locator(`#npv-value-${key}`);

test.describe("project cash flows", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  test("shows the second oven's figures as the independent goldens give them", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    await expect(page.locator("#project")).toContainText("Second oven: net present value");
    await expect(stat(page, "npv")).toHaveText(oven.npv);
    await expect(stat(page, "irr")).toHaveText(oven.irrs.join(", "));
    await expect(stat(page, "payback")).toHaveText(`${oven.payback} years`);
    await expect(stat(page, "discounted-payback")).toHaveText(`${oven.discountedPayback} years`);
    const years = [2026, 2027, 2028, 2029, 2030];
    for (const [i, year] of years.entries()) {
      const pv = oven.presentValues[i] as string;
      await expect(page.locator(`#npv-row-${year}-1`)).toHaveText(pv.startsWith("-") ? `(${pv.slice(1)})` : pv);
    }
    await expect(page.locator("#npv-irr-0")).toContainText(`IRR ${oven.irrs[0]}`);
    expect(errors).toEqual([]);
  });

  test("the arrow keys change a year's cash flow and the rate, writing only that value into the text", async ({ page }) => {
    await openVisuals(page);
    const before = await projectText(page);
    // The largest flow is 48,000, so a step is $100 (the largest power of ten within 1%).
    await handle(page, "flow-1").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => projectText(page)).toBe(before.replace("  2027   14,000", "  2027   14,100"));
    await expect(handle(page, "flow-1")).toBeFocused();
    await expect(stat(page, "npv")).toHaveText(npvOf(await oven$(page)));

    await handle(page, "rate").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => projectText(page)).toContain('project "Second oven" rate 9.25%');
    await expect(stat(page, "npv")).toHaveText(npvOf(await oven$(page)));
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(() => projectText(page)).toContain('project "Second oven" rate 6.75%');
    await expect(stat(page, "npv")).toHaveText(npvOf(await oven$(page)));
    // The IRR doesn't depend on the rate.
    await expect(stat(page, "irr")).toHaveText(/%$/);
  });

  test("dragging a bar up raises that year's cash flow in whole steps", async ({ page }) => {
    await openVisuals(page);
    const from = await center(page.locator("#npv-bar-2028 rect").nth(1));
    await mouseDrag(page, from, { x: from.x, y: from.y - 30 });
    await expect.poll(async () => (await oven$(page)).flows[2]![1]).toBeGreaterThan(1_600_000n);
    const now = await oven$(page);
    expect(now.flows[2]![1] % 10_000n).toBe(0n);
    expect(now.flows.map(([, c]) => c)).toEqual([-4_800_000n, 1_400_000n, now.flows[2]![1], 1_800_000n, 1_200_000n]);
    await expect(stat(page, "npv")).toHaveText(npvOf(now));
  });

  test("dragging the rate handle right raises the rate in steps of 0.25%", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "rate"));
    await mouseDrag(page, from, { x: from.x + 60, y: from.y });
    await expect.poll(async () => (await oven$(page)).rate).toBeGreaterThan(900);
    const now = await oven$(page);
    expect(now.rate % 25).toBe(0);
    await expect(stat(page, "npv")).toHaveText(npvOf(now));
    await expect(page.locator("#npv-handle-rate")).toContainText(/%$/);
  });

  test("a project whose NPV is zero at two rates shows both IRRs, with a hint", async ({ page }) => {
    await openVisuals(page);
    await page.locator("#project-pick").selectOption("Quarry extension");
    await expect(page.locator("#project")).toContainText("Quarry extension: net present value");
    const quarry = expected.projects.find((p: { name: string }) => p.name === "Quarry extension");
    await expect(stat(page, "npv")).toHaveText(quarry.npv);
    await expect(stat(page, "irr")).toHaveText(quarry.irrs.join(", "));
    await expect(page.locator('[id^="npv-irr-"]')).toHaveCount(2);
    await expect(page.locator("#dx-project title")).toContainText("NPV is zero at 2 rates (-58.32%, 18.98%)");

    await page.locator("#project-pick").selectOption("Recipe license");
    await expect(stat(page, "irr")).toHaveText("None");
    await expect(page.locator('[id^="npv-irr-"]')).toHaveCount(0);
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    const box = (await page.locator("#project svg").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(stat(page, "npv")).toHaveText(oven.npv);
  });
});

test.describe("project cash flows by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a finger drags a bar and the rate handle", async ({ page }) => {
    await openVisuals(page);
    await page.locator("#npv-bar-2029").evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    let from = await center(page.locator("#npv-bar-2029 rect").nth(1));
    await finger.down(from);
    await finger.glide(from, { x: from.x, y: from.y - 30 });
    await finger.up();
    await expect.poll(async () => (await oven$(page)).flows[3]![1]).toBeGreaterThan(1_800_000n);

    await handle(page, "rate").evaluate((el) => el.scrollIntoView({ block: "center" }));
    from = await center(handle(page, "rate"));
    await finger.down(from);
    await finger.glide(from, { x: from.x + 40, y: from.y });
    await finger.up();
    await expect.poll(async () => (await oven$(page)).rate).toBeGreaterThan(900);
    await expect(stat(page, "npv")).toHaveText(npvOf(await oven$(page)));
  });
});
