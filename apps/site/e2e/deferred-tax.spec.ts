import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

interface ExpectedYear {
  year: number;
  taxableIncome: string;
  currentTax: string;
  deferredExpense: string;
  total: string;
  effectiveRate: string;
}
const expected = JSON.parse(readFileSync(new URL("../../../examples/deferred-tax.expected.json", import.meta.url), "utf8")) as {
  cases: { id: string; name: string; years: ExpectedYear[] }[];
};
const caseOf = (id: string) => expected.cases.find((c) => c.id === id)!;
/** A golden figure as the visual shows it: negatives in parentheses. */
const shown = (dollars: string) => (dollars.startsWith("-") ? `(${dollars.slice(1)})` : dollars);

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#deferred-tax svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  await page.locator("#deferred-tax").evaluate((el) => el.scrollIntoView());
}

const taxText = (page: Page) => page.evaluate(() => window.__visuals.taxText());
const handle = (page: Page, name: string) => page.locator(`#deferred-tax [data-entrypad-handle="${name}"]`);
/** The first block's text, Copperline Fabrication, up to its show line. */
const copperline = async (page: Page) => {
  const text = await taxText(page);
  const from = text.indexOf('deferred-tax "Copperline Fabrication"');
  return text.slice(from, text.indexOf("show deferred-tax", from));
};
const row = (page: Page, year: number) => page.locator(`#tax-row-${year}`);
/** Cents times basis points, rounded half up, as dollars with two places: what a year's current tax should be. */
const taxOn = (dollars: number, bp: number) => {
  const cents = (BigInt(dollars) * 100n * BigInt(bp) * 2n + 10_000n) / 20_000n;
  return `${(cents / 100n).toLocaleString("en-US")}.${(cents % 100n).toString().padStart(2, "0")}`;
};

test.describe("deferred tax", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  test("shows each block's figures as the independent goldens give them", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    for (const id of ["D1", "D2", "D4", "D3 linked"]) {
      const c = caseOf(id);
      await page.locator("#tax-pick").selectOption(c.name);
      await expect(page.locator("#deferred-tax")).toContainText(`${c.name}: deferred tax`);
      for (const y of c.years) {
        // The row's <title> comes first in its text, then the cells.
        await expect(row(page, y.year), `${id} ${y.year}`).toContainText(
          [String(y.year), shown(y.taxableIncome), shown(y.currentTax), shown(y.deferredExpense), shown(y.total), y.effectiveRate].join(""),
        );
      }
    }
    // Every figure, again, in the table for screen readers.
    await expect(page.locator("#deferred-tax table tbody tr")).toHaveCount(caseOf("D3 linked").years.length);
    await expect(page.locator("#tax-dep-hit-1 title")).toContainText("2027: book depreciation 10,000.00, tax depreciation 16,000.00");
    expect(errors).toEqual([]);
  });

  test("the arrow keys change the base rate, a rate change and its first year, writing only those values", async ({ page }) => {
    await openVisuals(page);
    const before = await copperline(page);
    await handle(page, "rate-base").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => copperline(page)).toBe(before.replace("rate 21%", "rate 22%"));
    await expect(handle(page, "rate-base")).toBeFocused();
    // Each handle says its value with its unit, and a rate change its first year.
    await expect(handle(page, "rate-base")).toHaveAttribute("aria-valuetext", "22%");
    await expect(row(page, 2026)).toContainText(taxOn(110_000, 2200));

    await handle(page, "rate-1").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => copperline(page)).toContain("rate 26% from 2028 enacted 2026");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => copperline(page)).toContain("rate 26% from 2027 enacted 2026");
    await expect(handle(page, "rate-1")).toBeFocused();
    await expect(handle(page, "rate-1")).toHaveAttribute("aria-valuetext", "26% from 2027, enacted 2026");
    await expect(row(page, 2027)).toContainText(taxOn(230_000, 2600));
    // It can't move before the year it was enacted in.
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => copperline(page)).toContain("rate 26% from 2026 enacted 2026");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(() => copperline(page)).toContain("rate 16% from 2026 enacted 2026");
  });

  test("the arrow keys change a year's pretax income, and add an allowance line", async ({ page }) => {
    await openVisuals(page);
    // The largest pretax income is 200,000, so a step is $1,000 (the largest power of ten within 1%).
    await handle(page, "pretax-1").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => copperline(page)).toContain("pretax-income 200,000 201,000 200,000 200,000");
    await expect(row(page, 2027)).toContainText(taxOn(231_000, 2100));

    // The block has no allowance line; an allowance adds one, and the warning says it is above the asset.
    await handle(page, "allowance-0").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => copperline(page)).toContain('difference "Depreciation" 90,000 60,000 30,000 0\nvaluation-allowance 100 0 0 0\n');
    await expect(page.locator("#dx-tax-deferred-tax-allowance title")).toContainText("The valuation allowance at the end of 2026 ($100.00) is more than the gross deferred tax asset");
    await page.keyboard.press("ArrowDown");
    // The amount keeps its right edge, as every rewritten amount does.
    await expect.poll(() => copperline(page)).toContain("valuation-allowance   0 0 0 0");
    await expect(page.locator("#dx-tax-deferred-tax-allowance")).toHaveCount(0);
  });

  test("dragging the base rate handle up raises the rate in steps of 1%", async ({ page }) => {
    await openVisuals(page);
    const from = await center(handle(page, "rate-base"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 24 });
    await expect.poll(async () => Number(/\nrate (\d+)%\n/.exec(await copperline(page))?.[1])).toBeGreaterThan(21);
    const bp = Number(/\nrate (\d+)%\n/.exec(await copperline(page))![1]) * 100;
    await expect(row(page, 2026)).toContainText(taxOn(110_000, bp));
  });

  test("dragging a rate change across moves its first year, and up or down its rate", async ({ page }) => {
    await openVisuals(page);
    const marker = page.locator("#tax-handle-change-1 rect");
    let from = await center(marker);
    // A year is a quarter of the chart's width; one slot to the left is 2027.
    const slot = ((await page.locator("#deferred-tax svg").boundingBox())!.width - 118) / 4;
    await mouseDrag(page, from, { x: from.x - slot, y: from.y });
    await expect.poll(() => copperline(page)).toContain("rate 25% from 2027 enacted 2026");
    from = await center(marker);
    await mouseDrag(page, from, { x: from.x, y: from.y + 12 });
    await expect.poll(async () => Number(/rate (\d+)% from 2027/.exec(await copperline(page))?.[1])).toBeLessThan(25);
  });

  test("dragging a pretax bar and an allowance bar up changes them in whole steps", async ({ page }) => {
    await openVisuals(page);
    let from = await center(page.locator("#tax-pretax-2 rect").nth(1));
    await mouseDrag(page, from, { x: from.x, y: from.y - 20 });
    const pretax = async () => /pretax-income ([\d,]+) ([\d,]+) ([\d,]+)/.exec(await copperline(page))!.slice(1).map((v) => Number(v.replace(/,/g, "")));
    await expect.poll(async () => (await pretax())[2]).toBeGreaterThan(200_000);
    const now = await pretax();
    expect(now[2]! % 1_000).toBe(0);
    expect([now[0], now[1]]).toEqual([200_000, 200_000]);

    from = await center(page.locator("#tax-allowance-1 rect").nth(0));
    await mouseDrag(page, from, { x: from.x, y: from.y - 30 });
    await expect.poll(() => copperline(page)).toMatch(/valuation-allowance 0 [\d,]+ 0 0/);
    const allowance = Number(/valuation-allowance 0 ([\d,]+) 0 0/.exec(await copperline(page))![1]!.replace(/,/g, ""));
    expect(allowance).toBeGreaterThan(0);
    expect(allowance % 100).toBe(0);
  });

  test("the reversal grid shows the year end its button picks", async ({ page }) => {
    await openVisuals(page);
    await expect(page.locator("#tax-grid-head")).toContainText("at the end of 2026");
    // The row's text: its title, the name, the deferred tax, then each later year's part.
    await expect(page.locator("#tax-grid-row-0")).toContainText("Depreciation21,300.006,300.0030,000 at 21%7,500.0030,000 at 25%7,500.0030,000 at 25%");
    await page.locator('#deferred-tax button[data-entrypad-year="2027"]').click();
    await expect(page.locator('#deferred-tax button[data-entrypad-year="2027"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#tax-grid-head")).toContainText("at the end of 2027");
    await expect(page.locator("#tax-grid-row-0")).toContainText("Depreciation15,000.007,500.0030,000 at 25%7,500.0030,000 at 25%");
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    const box = (await page.locator("#deferred-tax svg").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(row(page, 2026)).toContainText("23,100.00");
  });
});

const copperlineFile = readFileSync(new URL("../../../examples/copperline-fabrication-2027.entrypad", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** The labels under the charts' years that run into their neighbours on the same line, as pairs of their texts. */
const overlappingLabels = (page: Page) =>
  page.locator("#deferred-tax svg").first().evaluate((svg) => {
    const labels = [...svg.querySelectorAll('[id^="tax-"][id*="-year-"] text')]
      .filter((t) => t.textContent)
      .map((t) => ({ text: t.textContent!, box: t.getBoundingClientRect() }));
    const out: string[] = [];
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1)) {
        // A year and the figure under it share a little of their line boxes; only labels on one line can collide.
        if (Math.abs(a.box.top - b.box.top) > 3) continue;
        // At least two pixels apart.
        if (a.box.right + 2 > b.box.left && b.box.right + 2 > a.box.left) out.push(`${a.text} | ${b.text}`);
      }
    }
    return { count: labels.length, overlaps: out };
  });

test.describe("deferred tax on a narrow screen", () => {
  for (const width of [320, 390, 450]) {
    test(`no two labels under the charts' years overlap at ${width} px wide, and each year's current tax is still given`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/editor/?example=blank&year=2026");
      await page.waitForFunction(() => window.__editor !== undefined);
      await page.evaluate((t) => window.__editor.setText(t), copperlineFile);
      await page.locator("#deferred-tax svg").first().waitFor();
      const { count, overlaps } = await overlappingLabels(page);
      expect(count).toBeGreaterThan(8);
      expect(overlaps).toEqual([]);
      // Every year's current tax, whether or not its label is drawn, is in the screen reader table.
      const rows = await page.locator("#deferred-tax table").first().locator("tbody tr").evaluateAll((trs) => trs.map((r) => [r.children[0]!.textContent, r.children[6]!.textContent]));
      expect(rows.map(([year]) => year)).toEqual(["2027", "2028", "2029", "2030", "2031", "2032", "2033", "2034"]);
      expect(rows[0]![1]).toBe("31,132.97");
      for (const [, tax] of rows) expect(tax).toMatch(/^[\d,]+\.\d\d$/);
    });
  }
});

test.describe("deferred tax by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a finger drags the base rate and a pretax bar", async ({ page }) => {
    await openVisuals(page);
    const finger = await Finger.on(page);
    await handle(page, "rate-base").evaluate((el) => el.scrollIntoView({ block: "center" }));
    let from = await center(handle(page, "rate-base"));
    await finger.down(from);
    await finger.glide(from, { x: from.x, y: from.y - 20 });
    await finger.up();
    await expect.poll(async () => Number(/\nrate (\d+)%\n/.exec(await copperline(page))?.[1])).toBeGreaterThan(21);

    await page.locator("#tax-pretax-0").evaluate((el) => el.scrollIntoView({ block: "center" }));
    from = await center(page.locator("#tax-pretax-0 rect").nth(1));
    await finger.down(from);
    await finger.glide(from, { x: from.x, y: from.y - 20 });
    await finger.up();
    await expect.poll(async () => Number(/pretax-income ([\d,]+)/.exec(await copperline(page))![1]!.replace(/,/g, ""))).toBeGreaterThan(200_000);
  });
});
