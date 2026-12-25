import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

interface ExpectedLease {
  name: string;
  liability: string;
  rows: { interest: string; payment: string; closing: string; amortization: string; asset: string; expense: string }[];
  years: { interest: string; payments: string; amortization: string; expense: string; liability: string; asset: string }[];
}
const expected = JSON.parse(readFileSync(new URL("../../../examples/leases.expected.json", import.meta.url), "utf8")) as { leases: ExpectedLease[] };
const [van, car] = expected.leases as [ExpectedLease, ExpectedLease];

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#lease svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  await page.locator("#lease").evaluate((el) => el.scrollIntoView());
}

/** The lease line for a lease, as the page's text now has it. */
const line = (page: Page, name: string) => page.evaluate((n) => window.__visuals.leaseText().split("\n").find((l) => l.startsWith(`lease "${n}"`)) ?? "", name);
const handle = (page: Page, name: string) => page.locator(`#lease [data-entrypad-handle="${name}"]`);
const rowCount = (page: Page) => page.locator('#lease [id^="lease-row-"][id$="-0"]');

test.describe("lease schedule", () => {
  test.use({ viewport: { width: 1280, height: 1400 } });

  test("draws each lease by lease year and by period, matching the generator's figures", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    await expect(page.locator("#lease")).toContainText("Delivery van: lease schedule");
    await expect(page.locator("#lease-caption")).toHaveText("Finance lease: 5 annual payments of 1,100.00 in advance from Jan 1, 2026, at 7%");
    await expect(page.locator("#lease-portions text")).toHaveText("At Dec 31, 2026: liability 3,986.75, current portion 1,100.00, long-term portion 2,886.75");
    await expect(page.locator("#lease-test-2-value")).toHaveText("Met: 83.33%");
    await expect(page.locator("#lease-test-3-value")).toHaveText("Met: 96.52%");

    await expect(rowCount(page)).toHaveCount(van.years.length);
    for (const [k, y] of van.years.entries()) {
      for (const [i, v] of [y.payments, y.interest, y.liability, y.amortization, y.asset, y.expense].entries()) {
        await expect(page.locator(`#lease-row-${k + 1}-${i}`)).toHaveText(v);
      }
    }

    await page.locator("#lease select").selectOption({ label: "Company car" });
    await expect(page.locator("#lease-caption")).toHaveText("Operating lease: 36 monthly payments of 500.00 in advance from Jan 1, 2026, at 6%");
    await expect(rowCount(page)).toHaveCount(3);
    for (const [k, y] of car.years.entries()) {
      for (const [i, v] of [y.payments, y.interest, y.liability, y.amortization, y.asset, y.expense].entries()) {
        await expect(page.locator(`#lease-row-${k + 1}-${i}`)).toHaveText(v);
      }
    }
    await page.locator("#lease [data-entrypad-grain=period]").click();
    await expect(rowCount(page)).toHaveCount(36);
    for (const [k, r] of car.rows.entries()) {
      for (const [i, v] of [r.payment, r.interest, r.closing, r.amortization, r.asset, r.expense].entries()) {
        await expect(page.locator(`#lease-row-${k + 1}-${i}`)).toHaveText(v);
      }
    }
    await expect(page.locator("#lease-row-1")).toContainText("Jan 2026");
    // The table for screen readers follows the rows shown.
    await expect(page.locator("#lease table caption")).toHaveText("Company car: lease schedule by period");
    expect(errors).toEqual([]);
  });

  test("the arrow keys move each handle, the line follows, and each handle says its value", async ({ page }) => {
    await openVisuals(page);
    const caption = page.locator("#lease-caption");

    // Payment 1,100: one step is $10 (the largest power of ten within 1%).
    await handle(page, "payment").focus();
    await expect(handle(page, "payment")).toHaveAttribute("aria-valuetext", "1,100.00");
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => line(page, "Delivery van")).toContain("payment 1,110 annually");
    await expect(handle(page, "payment")).toBeFocused();
    await expect(handle(page, "payment")).toHaveAttribute("aria-valuetext", "1,110.00");
    await expect(caption).toContainText("payments of 1,110.00");

    // The rate moves by lease.rateStep, a quarter of a percent.
    await handle(page, "rate").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => line(page, "Delivery van")).toContain("rate 7.25%");
    await expect(handle(page, "rate")).toHaveAttribute("aria-valuetext", "7.25%");
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(() => line(page, "Delivery van")).toContain("rate 4.75%");

    // The term moves a payment period at a time, never past the van's 6-year life.
    await handle(page, "term").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => line(page, "Delivery van")).toContain("term 6 years");
    await expect(handle(page, "term")).toHaveAttribute("aria-valuetext", "6 years");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => line(page, "Delivery van")).toContain("term 6 years");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => line(page, "Delivery van")).toContain("term 5 years");
    // Only the values moved: the rest of the line is as written.
    expect(await line(page, "Delivery van")).toBe(
      'lease "Delivery van" payment 1,110 annually in advance term 5 years rate 4.75% from 2026-01-01 fair-value 5,000 life 6 years',
    );
  });

  test("the switch states the type on the line, by click or by key, and the hint says when the tests disagree", async ({ page }) => {
    await openVisuals(page);
    await expect(page.locator("#lease-switch-finance")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#lease-switch-operating")).not.toHaveAttribute("aria-pressed", "true");
    await page.locator("#lease-switch-operating").click();
    await expect.poll(() => line(page, "Delivery van")).toMatch(/life 6 years type operating$/);
    await expect(page.locator("#lease-switch-operating")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#lease-caption")).toContainText("Operating lease");
    // The tests point to finance, so the classification hint shows on the switch.
    await expect(page.locator("#dx-lease-class title")).toContainText("This lease is stated as operating");

    await page.locator("#lease-switch-finance").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => line(page, "Delivery van")).toMatch(/life 6 years type finance$/);
    await expect(page.locator("#dx-lease-class")).toHaveCount(0);
  });

  test("dragging the payment handle up raises the first payment in whole steps", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "payment"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 40 });
    await expect.poll(() => line(page, "Delivery van")).not.toContain("payment 1,100 annually");
    const payment = Number(/payment ([\d,]+)/.exec(await line(page, "Delivery van"))![1]!.replace(/,/g, ""));
    expect(payment).toBeGreaterThan(1_100);
    expect(payment % 10).toBe(0);
  });

  test("dragging the rate handle up raises the rate in steps of a quarter point", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "rate"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 24 });
    await expect.poll(() => line(page, "Delivery van")).not.toContain("rate 7%");
    const rate = Number(/rate ([\d.]+)%/.exec(await line(page, "Delivery van"))![1]);
    expect(rate).toBeGreaterThan(7);
    expect((rate * 100) % 25).toBe(0);
  });

  test("dragging the term handle a period to the left shortens the term by a year", async ({ page }) => {
    await openVisuals(page);
    const period = (await center(page.locator("#lease-x-1"))).x - (await center(page.locator("#lease-x-0"))).x;
    const from = await center(handle(page, "term"));
    await mouseDrag(page, from, { x: from.x - period, y: from.y });
    await expect.poll(() => line(page, "Delivery van")).toContain("term 4 years");
    await expect(rowCount(page)).toHaveCount(4);
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    for (const grain of ["year", "period"]) {
      await page.locator(`#lease [data-entrypad-grain=${grain}]`).click();
      const box = (await page.locator("#lease svg").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
    await expect(page.locator("#lease-portions text")).toHaveText("Dec 31, 2026: current 1,100.00, long-term 2,886.75");
    // On a phone the table keeps interest, liability, asset and expense; the payments' and the
    // amortization's columns stay in place, empty.
    await page.locator("#lease [data-entrypad-grain=year]").click();
    await expect(page.locator("#lease-row-1-0")).toHaveText("");
    await expect(page.locator("#lease-row-1-1")).toHaveText(van.years[0]!.interest);
    await expect(page.locator("#lease-row-1-3")).toHaveText("");
    await expect(page.locator("#lease-row-1-5")).toHaveText(van.years[0]!.expense);
  });
});

const copperline = readFileSync(new URL("../../../examples/copperline-fabrication-2027.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** The caption's box and its drawing's, in page pixels. */
const captionBoxes = (page: Page) =>
  page.locator("#lease #lease-caption").evaluate((el) => {
    const box = (e: Element) => {
      const r = e.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    };
    const lines = [...el.querySelectorAll("text")].filter((t) => t.textContent);
    // A wrapped caption reads as one sentence, its lines joined at the spaces they were broken at.
    const text = lines.length ? lines.map((t) => t.textContent).join(" ") : el.textContent;
    return { text, lines: (lines.length ? lines : [el]).map(box), svg: box((el as SVGElement).ownerSVGElement!) };
  });

test.describe("lease schedule caption", () => {
  for (const width of [320, 390, 1280]) {
    test(`stays inside the drawing at ${width} px wide, for each of Copperline's leases`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/editor/?example=blank&year=2026");
      await page.waitForFunction(() => window.__editor !== undefined);
      await page.evaluate((t) => window.__editor.setText(t), copperline);
      for (const name of ["Workshop on Foundry Road", "Flatbed truck"]) {
        await page.locator("#lease select").selectOption({ label: name });
        await expect(page.locator("#lease")).toContainText(`${name}: lease schedule`);
        const { text, lines, svg } = await captionBoxes(page);
        expect(text, name).toMatch(/lease: \d+ monthly payments .* at \d/);
        for (const line of lines) {
          expect(line.left, `${name}: ${text}`).toBeGreaterThanOrEqual(svg.left);
          expect(line.right, `${name}: ${text}`).toBeLessThanOrEqual(svg.right);
        }
        // The lines read top to bottom, a line apart from each other and from the portions line under them.
        // (A line's box is taller than its letters, so neighbouring boxes can share a pixel or two.)
        for (let i = 1; i < lines.length; i++) expect(lines[i]!.top - lines[i - 1]!.top, name).toBeGreaterThanOrEqual(12);
        const portions = await page.locator("#lease #lease-portions").boundingBox();
        if (portions) expect(portions.y - lines[lines.length - 1]!.top, name).toBeGreaterThanOrEqual(12);
      }
    });
  }
});

test.describe("lease schedule by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  for (const [name, move, check] of [
    ["payment", { x: 0, y: -40 }, (l: string) => !l.includes("payment 1,100 annually")],
    ["rate", { x: 0, y: -24 }, (l: string) => !l.includes("rate 7%")],
    ["term", { x: -50, y: 0 }, (l: string) => l.includes("term 4 years")],
  ] as const) {
    test(`a finger drag on the ${name} handle changes it`, async ({ page }) => {
      await openVisuals(page);
      await handle(page, name).evaluate((el) => el.scrollIntoView({ block: "center" }));
      const finger = await Finger.on(page);
      const from = await center(handle(page, name));
      await finger.down(from);
      await finger.glide(from, { x: from.x + move.x, y: from.y + move.y });
      await finger.up();
      await expect.poll(async () => check(await line(page, "Delivery van"))).toBe(true);
    });
  }
});
