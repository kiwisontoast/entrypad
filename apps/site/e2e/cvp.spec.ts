import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, dragInSteps, mouseDrag, waitForSettled } from "./helpers.js";

interface Golden {
  name: string;
  breakEven: { units: string; sales: string };
  target: { units: string; sales: string; beforeTax: string } | null;
  level: { sales: string; variableCosts: string; margin: string; fixedCosts: string; income: string } | null;
  marginOfSafety: { units: string; dollars: string; percent: string } | null;
  leverage: string | null;
  marginRatio: string;
}
const expected = JSON.parse(readFileSync(new URL("../../../examples/cvp.expected.json", import.meta.url), "utf8")) as { cases: Golden[] };
const golden = (name: string) => expected.cases.find((c) => c.name === name)!;

type FileKey = "units" | "sales" | "five";

/** Opens the visuals page at the CVP section, with a block picked, and collects any errors the page logs. */
async function openCvp(page: Page, pick = "units:Ridgeline Snowshoes"): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/visuals/");
  await page.locator("#cvp svg").waitFor();
  await page.waitForFunction(() => window.__cvp !== undefined);
  await page.locator("#cvp-pick").selectOption(pick);
  await page.locator("#cvp").evaluate((el) => el.scrollIntoView());
  return errors;
}

const cvpText = (page: Page, file: FileKey = "units") => page.evaluate((f) => window.__cvp.text(f), file);

/**
 * Waits until the chart has drawn nothing new for 300 ms: the last change
 * has finished animating, so what is counted or measured next belongs to
 * what the test does next.
 */
async function settled(page: Page): Promise<void> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await page.evaluate(() => window.__cvp.renders);
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [300] },
    )
    .toBe(true);
}
const value = (page: Page, key: string) => page.locator(`#cvp-value-${key}`);
const handle = (page: Page, name: string) => page.locator(`#cvp [data-entrypad-handle="${name}"]`);
/** Money as the panel shows it: whole dollars without ".00", negatives in parentheses. */
const shown = (golden: string, whole = false) => {
  const text = whole ? golden.replace(/\.00$/, "") : golden;
  return text.startsWith("-") ? `(${text.slice(1)})` : text;
};

/** A block's line value in the page's text, for the block that starts with `cvp "<name>"`. */
async function line(page: Page, name: string, key: string, file: FileKey = "units"): Promise<string> {
  const text = await cvpText(page, file);
  const block = text.slice(text.indexOf(`cvp "${name}"`)).split("show cvp")[0]!;
  return new RegExp(`^\\s+${key} (.+)$`, "m").exec(block)![1]!.trim();
}

/** Dollars written in a block (120.05, 210,000) as ten-thousandths of a dollar. */
const tenThousandths = (text: string) => {
  const [whole, decimals = ""] = text.replace(/[$,]/g, "").split(".");
  return BigInt(whole!) * 10_000n + BigInt(decimals.padEnd(4, "0"));
};
const grouped = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Ridgeline's break-even worked out here from its text: units rounded up, sales to the cent. */
async function breakEvenOf(page: Page): Promise<{ units: string; sales: string }> {
  const p = tenThousandths(await line(page, "Ridgeline Snowshoes", "price"));
  const v = tenThousandths(await line(page, "Ridgeline Snowshoes", "variable-cost"));
  const f = tenThousandths(await line(page, "Ridgeline Snowshoes", "fixed-costs"));
  const cm = p - v;
  const units = (f + cm - 1n) / cm;
  // Sales in cents: F * p / cm, over 100 ten-thousandths a cent, half up.
  const num = f * p;
  const den = cm * 100n;
  const cents = (2n * num + den) / (2n * den);
  return { units: grouped(units), sales: `${grouped(cents / 100n)}.${(cents % 100n).toString().padStart(2, "0")}` };
}

test.describe("cost-volume-profit chart", () => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  test("shows Ridgeline's figures as the independent goldens give them", async ({ page }) => {
    const errors = await openCvp(page);
    const g = golden("Ridgeline Snowshoes");
    await expect(page.locator("#cvp")).toContainText("Ridgeline Snowshoes: cost-volume-profit");
    await expect(value(page, "break-even-units")).toHaveText(g.breakEven.units);
    await expect(value(page, "break-even-sales")).toHaveText(g.breakEven.sales);
    await expect(value(page, "ratio")).toHaveText(g.marginRatio);
    await expect(value(page, "target-before-tax")).toHaveText(shown(g.target!.beforeTax, true));
    await expect(value(page, "target-units")).toHaveText(g.target!.units);
    await expect(value(page, "target-sales")).toHaveText(g.target!.sales);
    for (const [key, field] of [["sales", "sales"], ["variable-costs", "variableCosts"], ["margin", "margin"], ["fixed-costs", "fixedCosts"], ["income", "income"]] as const) {
      await expect(value(page, key)).toHaveText(shown(g.level![field], true));
    }
    await expect(value(page, "safety")).toHaveText(g.marginOfSafety!.percent);
    await expect(value(page, "safety-units")).toHaveText(g.marginOfSafety!.units);
    await expect(value(page, "safety-dollars")).toHaveText(shown(g.marginOfSafety!.dollars));
    await expect(value(page, "leverage")).toHaveText(g.leverage!);
    await expect(page.locator("#cvp-break-even")).toContainText(`Break-even ${g.breakEven.units} units`);
    await expect(handle(page, "price")).toHaveAttribute("aria-valuetext", "120.00 dollars a unit");
    expect(errors).toEqual([]);
  });

  test("the arrow keys move each handle by its step, writing only that value into the text", async ({ page }) => {
    const errors = await openCvp(page);
    const before = await cvpText(page);
    await handle(page, "price").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => cvpText(page)).toBe(before.replace("  price 120\n", "  price 120.05\n"));
    await expect(handle(page, "price")).toBeFocused();
    let be = await breakEvenOf(page);
    await expect(value(page, "break-even-units")).toHaveText(be.units);
    await expect(value(page, "break-even-sales")).toHaveText(be.sales);
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(() => line(page, "Ridgeline Snowshoes", "price")).toBe("119.55");
    await expect(handle(page, "price")).toHaveAttribute("aria-valuetext", "119.55 dollars a unit");

    await handle(page, "variable-cost").focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => line(page, "Ridgeline Snowshoes", "variable-cost")).toBe("77.95");
    await handle(page, "fixed").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => line(page, "Ridgeline Snowshoes", "fixed-costs")).toBe("211,000");
    be = await breakEvenOf(page);
    await expect(value(page, "break-even-units")).toHaveText(be.units);
    await expect(value(page, "break-even-sales")).toHaveText(be.sales);

    await handle(page, "sales").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => line(page, "Ridgeline Snowshoes", "sales")).toBe("7,010 units");
    await page.keyboard.press("End");
    await expect.poll(() => line(page, "Ridgeline Snowshoes", "sales")).toBe("9,000 units");
    await expect(handle(page, "sales")).toBeFocused();
    // Nothing but those four values changed.
    const after = await cvpText(page);
    expect(after.split("\n").filter((l, i) => l !== before.split("\n")[i])).toEqual(["  price 119.55", "  variable-cost 77.95", "  fixed-costs 211,000", "  sales 9,000 units"]);
    expect(errors).toEqual([]);
  });

  test("dragging the price handle up raises the price in steps of 0.05, and break-even follows", async ({ page }) => {
    const errors = await openCvp(page);
    const from = await center(handle(page, "price"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 40 });
    await expect.poll(async () => Number(await line(page, "Ridgeline Snowshoes", "price"))).toBeGreaterThan(120);
    const price = tenThousandths(await line(page, "Ridgeline Snowshoes", "price"));
    expect(price % 500n).toBe(0n);
    const be = await breakEvenOf(page);
    await expect(value(page, "break-even-units")).toHaveText(be.units);
    await expect(value(page, "break-even-sales")).toHaveText(be.sales);
    expect(errors).toEqual([]);
  });

  test("dragging the fixed costs and sales handles changes them in whole steps", async ({ page }) => {
    const errors = await openCvp(page);
    let from = await center(handle(page, "fixed"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 45 });
    await expect.poll(async () => tenThousandths(await line(page, "Ridgeline Snowshoes", "fixed-costs"))).toBeGreaterThan(2_100_000_000n);
    expect(tenThousandths(await line(page, "Ridgeline Snowshoes", "fixed-costs")) % 10_000_000n).toBe(0n);

    from = await center(handle(page, "sales"));
    await mouseDrag(page, from, { x: from.x - 30, y: from.y });
    await expect.poll(async () => Number((await line(page, "Ridgeline Snowshoes", "sales")).replace(/,| units/g, ""))).toBeLessThan(7_000);
    expect(Number((await line(page, "Ridgeline Snowshoes", "sales")).replace(/,| units/g, "")) % 10).toBe(0);
    expect(errors).toEqual([]);
  });

  test("P switches to the profit-volume chart and back, and its fixed costs handle drags down to raise them", async ({ page }) => {
    const errors = await openCvp(page);
    await handle(page, "fixed").focus();
    await page.keyboard.press("p");
    await expect(page.locator("#cvp-income-line")).toHaveCount(1);
    await expect(page.locator("#cvp-revenue-line")).toHaveCount(0);
    await expect(page.locator('#cvp button[data-entrypad-chart="profit-volume"]')).toHaveAttribute("aria-pressed", "true");
    await expect(handle(page, "variable-cost")).toHaveCount(0);
    await expect(page.locator("#cvp-break-even")).toContainText("Break-even 5,000 units");

    const from = await center(handle(page, "fixed"));
    await mouseDrag(page, from, { x: from.x, y: from.y + 30 });
    await expect.poll(async () => tenThousandths(await line(page, "Ridgeline Snowshoes", "fixed-costs"))).toBeGreaterThan(2_100_000_000n);

    await page.locator('#cvp button[data-entrypad-chart="cost-volume-profit"]').click();
    await expect(page.locator("#cvp-revenue-line")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test("Fernwood's mix dividers move whole units between neighbours, by key and by drag", async ({ page }) => {
    const errors = await openCvp(page, "units:Fernwood Candles");
    const g = golden("Fernwood Candles");
    await expect(value(page, "break-even-sales")).toHaveText(g.breakEven.sales);
    await expect(page.locator("#cvp-product-0")).toContainText("152,816.32");
    await expect(page.locator("#cvp-product-1")).toContainText("152,816.33");
    await expect(page.locator("#cvp-product-2")).toContainText("19,102.04");

    await handle(page, "mix-0").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => line(page, "Fernwood Candles", 'product "Pillar"')).toBe("price 18 variable-cost 7.50 mix 5");
    expect(await line(page, "Fernwood Candles", 'product "Jar"')).toBe("price 24 variable-cost 11 mix 2");
    // 5:2:1 is 147.00 a composite unit contributing 83.25: 182,000 x 147 / 83.25 = 321,369.37.
    await expect(value(page, "break-even-sales")).toHaveText("321,369.37");
    await expect(handle(page, "mix-0")).toBeFocused();
    await page.keyboard.press("End");
    await expect.poll(() => line(page, "Fernwood Candles", 'product "Jar"')).toBe("price 24 variable-cost 11 mix 1");

    // The divider slides to its new place; grab it where it comes to rest.
    await waitForSettled(handle(page, "mix-0"));
    const from = await center(handle(page, "mix-0"));
    const width = (await page.locator("#cvp-mix-0 rect").boundingBox())!.width;
    // Pillar now holds 6 of 8 units; drag the divider back two units' width.
    await mouseDrag(page, from, { x: from.x - (2 * width) / 6, y: from.y });
    await expect.poll(() => line(page, "Fernwood Candles", 'product "Pillar"')).toBe("price 18 variable-cost 7.50 mix 4");
    expect(await line(page, "Fernwood Candles", 'product "Jar"')).toBe("price 24 variable-cost 11 mix 3");
    expect(errors).toEqual([]);
  });

  test("Northgate's sales mix shows its loss, a negative margin of safety and a hint, and moves a percentage point at a time", async ({ page }) => {
    const errors = await openCvp(page, "sales:Northgate Print Shop");
    const g = golden("Northgate Print Shop");
    await expect(value(page, "ratio")).toHaveText(g.marginRatio);
    await expect(value(page, "income")).toHaveText(shown(g.level!.income, true));
    // Every negative figure in parentheses, the percentage and the units as well as the money.
    await expect(value(page, "safety")).toHaveText(shown(g.marginOfSafety!.percent));
    await expect(value(page, "safety-units")).toHaveText(shown(g.marginOfSafety!.units));
    await expect(value(page, "safety-dollars")).toHaveText(shown(g.marginOfSafety!.dollars));
    await expect(value(page, "leverage")).toHaveText("N/A");
    // The screen reader's table says the loss as a negative figure rather than in parentheses.
    const said = (label: string) => page.locator("#cvp tr").filter({ has: page.locator(`th:text-is("${label}")`) }).locator("td").first();
    await expect(said("Operating income")).toHaveText(`negative ${g.level!.income.slice(1).replace(/\.00$/, "")}`);
    await expect(said("Margin of safety")).toHaveText(`negative ${g.marginOfSafety!.percent.slice(1)}`);
    await expect(page.locator("#cvp-dx title")).toContainText("are below break-even sales of 200,000");

    await handle(page, "mix-0").focus();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => line(page, "Northgate Print Shop", 'product "Posters"', "sales")).toBe("price 25 variable-cost 15 mix 59%");
    expect(await line(page, "Northgate Print Shop", 'product "Banners"', "sales")).toBe("price 80 variable-cost 36 mix 41%");
    expect(errors).toEqual([]);
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = await openCvp(page, "units:Fernwood Candles");
    const box = (await page.locator("#cvp svg").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(value(page, "break-even-sales")).toHaveText(golden("Fernwood Candles").breakEven.sales);
    expect(errors).toEqual([]);
  });

  test("a drag on five products previews each value it passes once, however many pointer events it takes", async ({ page }) => {
    const errors = await openCvp(page, "five:Kestrel Outfitters");
    const before = await cvpText(page, "five");
    for (const steps of [1, 5, 20, 60]) {
      await page.evaluate((t) => window.__cvp.setText("five", t), before);
      // Count only what the drag draws, not the frames of the last change's animation.
      await settled(page);
      await page.evaluate(() => (window.__cvp.renders = 0));
      const from = await center(handle(page, "mix-2"));
      const width = (await page.locator("#cvp-mix-2 rect").boundingBox())!.width;
      // The sleeping bag holds 3 of 18 units: drag the divider after it three units' width to the right, then back one.
      const unit = width / 3;
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 6, from.y, { steps: 2 });
      await page.mouse.move(from.x + 3 * unit, from.y, { steps });
      await page.mouse.move(from.x + 2 * unit, from.y, { steps: Math.ceil(steps / 2) });
      const during = await page.evaluate(() => window.__cvp.renders);
      await page.mouse.up();
      await expect.poll(() => line(page, "Kestrel Outfitters", 'product "Sleeping bag"', "five")).toBe("price 120 variable-cost 61 mix 5");
      await settled(page);
      const total = await page.evaluate(() => window.__cvp.renders);
      console.log(`Five products, one divider drag over four values in ${steps} moves: ${during} drawings during the drag, ${total - during} for the drop's animation`);
      // Four values (3 to 6 units), each previewed once, and the starting state.
      expect(during, `${steps} moves`).toBeLessThanOrEqual(6);
      // Dragology animates every change of state from its props, drawing each frame (about a fifth of a second); nothing should keep drawing after it.
      expect(total - during, `${steps} moves`).toBeLessThanOrEqual(30);
    }
    expect(errors).toEqual([]);
  });

  test("where a drag ends decides the value, however many pointer events it takes to get there", async ({ page }) => {
    const errors = await openCvp(page);
    const before = await cvpText(page);
    const ends = async (name: string, to: (from: { x: number; y: number }) => { x: number; y: number }, key: string) => {
      const seen: string[] = [];
      for (const steps of [1, 5, 20, 60]) {
        await page.evaluate((t) => window.__cvp.setText("units", t), before);
        await settled(page);
        const from = await center(handle(page, name));
        await dragInSteps(page, from, to(from), steps);
        await settled(page);
        seen.push(await line(page, "Ridgeline Snowshoes", key));
      }
      return seen;
    };
    // Far past the top of the chart: the price stops at the most the chart can show.
    const price = await ends("price", (f) => ({ x: f.x, y: Math.max(5, f.y - 300) }), "price");
    expect(new Set(price).size, price.join(", ")).toBe(1);
    expect(price[0]).not.toBe("120");
    // Within the range: two steps of the fixed costs handle down.
    const fixed = await ends("fixed", (f) => ({ x: f.x, y: f.y + 25 }), "fixed-costs");
    expect(new Set(fixed).size, fixed.join(", ")).toBe(1);
    expect(fixed[0]).not.toBe("210,000");
    // Fernwood's first divider, two units to the left.
    await page.locator("#cvp-pick").selectOption("units:Fernwood Candles");
    const mixes: string[] = [];
    for (const steps of [1, 5, 20, 60]) {
      await page.evaluate((t) => window.__cvp.setText("units", t), before);
      await settled(page);
      const from = await center(handle(page, "mix-0"));
      const width = (await page.locator("#cvp-mix-0 rect").boundingBox())!.width;
      await dragInSteps(page, from, { x: from.x - (2 * width) / 4, y: from.y }, steps);
      await settled(page);
      mixes.push(await line(page, "Fernwood Candles", 'product "Pillar"'));
    }
    expect(mixes).toEqual(Array(4).fill("price 18 variable-cost 7.50 mix 2"));
    expect(errors).toEqual([]);
  });
});

test.describe("cost-volume-profit chart by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a finger drags the sales level and the price", async ({ page }) => {
    const errors = await openCvp(page);
    await handle(page, "sales").evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    let from = await center(handle(page, "sales"));
    await finger.down(from);
    await finger.glide(from, { x: from.x + 30, y: from.y });
    await finger.up();
    await expect.poll(async () => Number((await line(page, "Ridgeline Snowshoes", "sales")).replace(/,| units/g, ""))).toBeGreaterThan(7_000);

    await handle(page, "price").evaluate((el) => el.scrollIntoView({ block: "center" }));
    from = await center(handle(page, "price"));
    await finger.down(from);
    await finger.glide(from, { x: from.x, y: from.y - 30 });
    await finger.up();
    await expect.poll(async () => Number(await line(page, "Ridgeline Snowshoes", "price"))).toBeGreaterThan(120);
    const be = await breakEvenOf(page);
    await expect(value(page, "break-even-units")).toHaveText(be.units);
    expect(errors).toEqual([]);
  });
});
