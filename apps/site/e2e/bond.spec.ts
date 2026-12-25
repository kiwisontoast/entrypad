import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

interface ExpectedRow {
  opening: string;
  interest: string;
  coupon: string;
  amortization: string;
  closing: string;
}
const expected = JSON.parse(readFileSync(new URL("../../../examples/bonds.expected.json", import.meta.url), "utf8")).bonds as {
  name: string;
  line: string;
  price: string;
  totalInterest: string;
  rows: ExpectedRow[];
  straightLine: { rows: ExpectedRow[] } | null;
}[];
const seriesA = expected.find((b) => b.name === "Series A notes")!;
const original = readFileSync(new URL("../../../examples/bonds.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#bond svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  await page.locator("#bond").evaluate((el) => el.scrollIntoView());
}

/** The text the visual writes back into, and one bond's line in it. */
const text = (page: Page) => page.evaluate(() => window.__visuals.bondText());
const line = async (page: Page, name: string) => (await text(page)).split("\n").find((l) => l.startsWith(`bond "${name}" `))!;
const lineOf = (name: string) => original.split("\n").find((l) => l.startsWith(`bond "${name}" `))!;
const handle = (page: Page, name: string) => page.locator(`#bond [data-entrypad-handle="${name}"]`);
const marker = (page: Page, which: number | "new") => page.locator(`#bond [data-entrypad-retire="${which}"]`);
const pick = (page: Page, name: string) => page.locator("#bond select").selectOption({ label: name });
/** Pixels per month on the time axis: the ticks are a year apart. */
const month = async (page: Page) => ((await center(page.locator("#bond-x-1"))).x - (await center(page.locator("#bond-x-0"))).x) / 12;

test.describe("bond schedule", () => {
  test.use({ viewport: { width: 1280, height: 1300 } });

  test("draws the Series A notes, matching the generator's figures, with a table for screen readers", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    await expect(page.locator("#bond")).toContainText("Series A notes: bond schedule");
    await expect(page.locator("#bond-caption")).toHaveText("100,000.00 face at 8%: 10 semiannual coupons of 4,000.00 from Jul 1, 2026");
    await expect(page.locator("#bond-price")).toHaveText("Issued at 92,278.27, 92.28% of face to yield 10%: a discount of 7,721.73");
    await expect(page.locator("#bond-rate")).toHaveText(`Effective rate 10.00% a year; total interest cost ${seriesA.totalInterest}`);
    for (const [k, r] of seriesA.rows.entries()) {
      for (const [i, v] of [r.opening, r.interest, r.coupon, r.amortization, r.closing].entries()) {
        await expect(page.locator(`#bond-row-${k + 1}-${i}`)).toHaveText(v);
      }
    }
    await expect(page.locator("#bond-total-0")).toHaveText(seriesA.totalInterest);
    await expect(page.locator("#bond table caption")).toContainText("Series A notes: bond schedule");
    await expect(page.locator("#bond table tbody tr")).toHaveCount(10);
    expect(errors).toEqual([]);
  });

  test("the arrow keys move the yield, coupon and term, and only the changed value is rewritten", async ({ page }) => {
    await openVisuals(page);
    const before = lineOf("Series A notes");

    await handle(page, "yield").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => line(page, "Series A notes")).toBe(before.replace("yield 10%", "yield 10.25%"));
    await expect(handle(page, "yield")).toBeFocused();
    // Each handle says its value with its unit.
    await expect(handle(page, "yield")).toHaveAttribute("aria-valuetext", "10.25%");
    await expect(page.locator("#bond-price")).not.toContainText("92,278.27");
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(() => line(page, "Series A notes")).toBe(before.replace("yield 10%", "yield 7.75%"));
    // Below the coupon rate the bonds sell at a premium.
    await expect(page.locator("#bond-price")).toContainText("a premium of");
    await page.keyboard.press("Shift+ArrowUp");
    await expect.poll(() => line(page, "Series A notes")).toBe(before.replace("yield 10%", "yield 10.25%"));
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => line(page, "Series A notes")).toBe(before);

    await handle(page, "coupon").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => line(page, "Series A notes")).toBe(before.replace("coupon 8%", "coupon 8.25%"));
    await page.keyboard.press("ArrowDown");

    await handle(page, "term").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => line(page, "Series A notes")).toBe(before.replace("term 5 years", "term 6 years"));
    await expect(handle(page, "term")).toHaveAttribute("aria-valuetext", "6 years");
    await expect(page.locator('#bond [id^="bond-row-"][id$="-0"]')).toHaveCount(12);
    // Everything else in the file is as it was.
    expect((await text(page)).replace(before.replace("term 5 years", "term 6 years"), before)).toBe(original);
  });

  test("dragging the yield handle up raises the yield a step at a time", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "yield"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 24 });
    await expect.poll(() => line(page, "Series A notes")).not.toBe(lineOf("Series A notes"));
    const bp = Math.round(Number(/yield ([\d.]+)%/.exec(await line(page, "Series A notes"))![1]) * 100);
    expect(bp).toBeGreaterThan(1000);
    expect(bp % 25).toBe(0);
  });

  test("dragging the term handle a year to the right adds a year", async ({ page }) => {
    await openVisuals(page);
    const year = (await month(page)) * 12;
    const from = await center(handle(page, "term"));
    await mouseDrag(page, from, { x: from.x + year, y: from.y });
    await expect.poll(() => line(page, "Series A notes")).toContain("term 6 years");
  });

  test("dragging a retirement two months later moves its date and shows the new loss", async ({ page }) => {
    await openVisuals(page);
    await pick(page, "Series A notes, called");
    await expect(page.locator("#bond-retire-label-0")).toHaveText("Loss 2,329.47");
    const step = await month(page);
    const from = await center(marker(page, 0));
    await mouseDrag(page, from, { x: from.x + 2 * step, y: from.y });
    await expect.poll(() => line(page, "Series A notes, called")).toContain("retire 100,000 on 2028-09-01 for 98,000");
    await expect(page.locator("#bond-retire-label-0")).toHaveText("Loss 2,068.29");
  });

  test("the arrow keys move a retirement, and add one at the carrying amount", async ({ page }) => {
    await openVisuals(page);
    await pick(page, "Series A notes, called");
    await marker(page, 0).focus();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => line(page, "Series A notes, called")).toContain("retire 100,000 on 2028-06-01 for 98,000");
    await expect(marker(page, 0)).toBeFocused();

    await pick(page, "Series A notes");
    await marker(page, "new").focus();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => line(page, "Series A notes")).toMatch(/ retire 100,000 on 2030-12-01 for [\d,.]+$/);
    await expect(page.locator("#bond-retire-label-0")).toHaveText("No gain or loss");
    await expect(marker(page, 0)).toBeFocused();
    // Moved to maturity, it is gone again.
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => line(page, "Series A notes")).toBe(lineOf("Series A notes"));
  });

  test("a bond sold at a price has a price handle instead of a yield handle", async ({ page }) => {
    await openVisuals(page);
    await pick(page, "Term bonds");
    await expect(handle(page, "yield")).toHaveCount(0);
    await expect(page.locator("#bond-rate")).toContainText("Effective rate 6.62% a year");
    await handle(page, "price").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => line(page, "Term bonds")).toBe(lineOf("Term bonds").replace("price 194,000", "price 195,000"));
    await expect(page.locator("#bond-rate")).not.toContainText("6.62%");
  });

  test("the straight-line switch shows straight-line interest with the effective interest bars as outlines", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    await page.locator("#bond [data-entrypad-method=straight-line]").click();
    await expect(page.locator("#bond-row-1-1")).toHaveText(seriesA.straightLine!.rows[0]!.interest);
    await expect(page.locator('#bond-bars-1 rect[stroke-dasharray][stroke-opacity="1"]')).toHaveCount(1);
    await page.locator("#bond [data-entrypad-method=effective-interest]").click();
    await expect(page.locator("#bond-row-1-1")).toHaveText(seriesA.rows[0]!.interest);
    // Switching bonds and methods blends one drawing into the next without errors.
    await pick(page, "Series A notes, partly called");
    await pick(page, "Term bonds");
    await pick(page, "Mortgage bonds");
    await expect(page.locator("#bond-price")).toContainText("at par");
    expect(errors).toEqual([]);
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    const box = (await page.locator("#bond svg").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // On a phone the table leaves out the opening carrying amount, whose column stays in place, empty:
    // interest, coupon, amortization, closing.
    await expect(page.locator("#bond-row-1-0")).toHaveText("");
    await expect(page.locator("#bond-row-1-1")).toHaveText(seriesA.rows[0]!.interest);
    await expect(page.locator("#bond-row-1-4")).toHaveText(seriesA.rows[0]!.closing);
  });
});

test.describe("bond schedule by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  for (const [name, move, changed] of [
    ["yield", { x: 0, y: -24 }, (l: string) => !l.includes("yield 10%")],
    ["coupon", { x: 0, y: -24 }, (l: string) => !l.includes("coupon 8%")],
    ["term", { x: 60, y: 0 }, (l: string) => !l.includes("term 5 years")],
  ] as const) {
    test(`a finger drag on the ${name} handle changes it`, async ({ page }) => {
      await openVisuals(page);
      await handle(page, name).evaluate((el) => el.scrollIntoView({ block: "center" }));
      const finger = await Finger.on(page);
      const from = await center(handle(page, name));
      await finger.down(from);
      await finger.glide(from, { x: from.x + move.x, y: from.y + move.y });
      await finger.up();
      await expect.poll(async () => changed(await line(page, "Series A notes"))).toBe(true);
    });
  }
});

const copperline = readFileSync(new URL("../../../examples/copperline-fabrication-2027.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** The lines under the bond's title and in its bars' key: their texts, their tops, and any that run outside the drawing. */
const headLines = (page: Page) =>
  page
    .locator("#bond svg")
    .first()
    .evaluate((svg) => {
      const s = svg.getBoundingClientRect();
      const lines = (id: string) => {
        const el = svg.querySelector(`#${id}`)!;
        return (el.tagName === "text" ? [el] : [...el.querySelectorAll("text")]).filter((t) => t.textContent);
      };
      const head = ["bond-caption", "bond-price", "bond-rate", "bond-position"].map((id) => ({ id, lines: lines(id) }));
      const outside = [...head.flatMap((h) => h.lines), ...lines("bond-bars-axis")].flatMap((t) => {
        const r = t.getBoundingClientRect();
        return r.left < s.left - 0.5 || r.right > s.right + 0.5 ? [`${Math.round(r.left - s.left)} to ${Math.round(r.right - s.left)} of ${Math.round(s.width)}: ${t.textContent}`] : [];
      });
      return {
        texts: Object.fromEntries(head.map((h) => [h.id, h.lines.map((t) => t.textContent).join(" ")])),
        tops: head.flatMap((h) => h.lines.map((t) => t.getBoundingClientRect().top)),
        outside,
      };
    });

test.describe("bond schedule on a narrow screen", () => {
  for (const width of [320, 390, 1280]) {
    test(`the lines under the title and the bars' key stay inside the drawing at ${width} px wide, under both methods`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/editor/?example=blank&year=2026");
      await page.waitForFunction(() => window.__editor !== undefined);
      await page.evaluate((t) => window.__editor.setText(t), copperline);
      await page.locator("#bond svg").first().waitFor();
      for (const method of ["effective-interest", "straight-line"]) {
        await page.locator(`#bond [data-entrypad-method="${method}"]`).click();
        await expect(page.locator("#bond-bars-axis")).toContainText(method === "straight-line" ? /straight-line/i : /Interest expense/);
        const { texts, tops, outside } = await headLines(page);
        expect(texts["bond-caption"]).toBe("200,000.00 face at 6%: 10 semiannual coupons of 6,000.00 from Jul 1, 2027");
        expect(texts["bond-price"]).toMatch(/^Issued at [\d,]+\.\d\d, [\d.]+% of face to yield 7%: a discount of [\d,]+\.\d\d$/);
        expect(texts["bond-position"]).toMatch(/^At Dec 31, 2027: carrying amount [\d,]+\.\d\d, coupon interest accrued 6,000\.00$/);
        // One line under another, a line apart.
        for (let i = 1; i < tops.length; i++) expect(tops[i]! - tops[i - 1]!, `line ${i}`).toBeGreaterThanOrEqual(12);
        expect(outside, method).toEqual([]);
      }
    });
  }
});
