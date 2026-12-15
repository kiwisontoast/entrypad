import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { dcfCases, expectedDcf, linkedBase } from "../../../examples/dcf.ts";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

const yearExpected = JSON.parse(readFileSync(new URL("../../../examples/sunrise-bakery-2026.expected.json", import.meta.url), "utf8"));
const linkedCase = dcfCases.find((c) => c.linked)!;
const want = expectedDcf(linkedCase, linkedBase(yearExpected));

/** Cents as the DCF shows them: two places, parentheses when negative. */
const money = (cents: number) => {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return cents < 0 ? `(${text})` : text;
};

async function openDcf(page: Page, query = ""): Promise<void> {
  await page.goto(`/visuals/?view=dcf${query}`);
  await page.locator("#dcf svg").waitFor();
  await page.waitForFunction(() => window.__dcf !== undefined);
  await page.locator("#dcf").evaluate((el) => el.scrollIntoView());
}

const text = (page: Page) => page.evaluate(() => window.__dcf.text());
const modelLine = (page: Page, start: string) => text(page).then((t) => t.split("\n").find((l) => l.startsWith(start)));
const handle = (page: Page, name: string) => page.locator(`#dcf [data-entrypad-handle="${name}"]`);

/** Only one line of the text changed, and it's the one starting with `start`. */
async function expectOnlyLineChanged(page: Page, before: string, start: string) {
  const after = (await text(page)).split("\n");
  const was = before.split("\n");
  expect(after.length).toBe(was.length);
  const changed = after.flatMap((l, i) => (l !== was[i] ? [l] : []));
  expect(changed).toHaveLength(1);
  expect(changed[0]!.startsWith(start)).toBe(true);
}

async function scrollTo(locator: Locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: "center" }));
}

test.describe("discounted cash flow", () => {
  test.use({ viewport: { width: 1280, height: 1300 } });

  test("draws the linked model with the independently worked figures", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openDcf(page);
    const dcf = page.locator("#dcf");
    await expect(dcf).toContainText("Sunrise Bakery, five years out");
    await expect(dcf).toContainText("Base year 2026 from the Sunrise Bakery book");
    for (const [i, y] of want.years.entries()) {
      await expect(page.locator(`#dcf-bar-${i} title`)).toContainText(`${y.year}: free cash flow ${money(y.fcf)}`);
    }
    await expect(page.locator("#dcf-tv-value")).toContainText(money(want.terminalValue!));
    await expect(page.locator("#dcf-bridge-ev")).toContainText(money(want.enterpriseValue!));
    await expect(page.locator("#dcf-bridge-equity")).toContainText(money(want.equityValue!));
    // Net cash adds to enterprise value.
    await expect(page.locator("#dcf-bridge-debt")).toContainText("Net");
    await expect(page.locator("#dcf-bridge-debt")).toContainText("cash");
    // The grid's centre is the model's own equity value, marked.
    await expect(page.locator("#dcf-cell-2-2 text")).toHaveText(money(want.equityValue!));
    await expect(page.locator("#dcf-grid-current")).not.toHaveAttribute("opacity", "0");
    expect(errors).toEqual([]);
  });

  test("the arrow keys move the WACC, and only its value changes in the text", async ({ page }) => {
    await openDcf(page);
    const before = await text(page);
    await handle(page, "wacc").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => modelLine(page, "wacc")).toBe("wacc 11.35%");
    await expect(handle(page, "wacc")).toBeFocused();
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(() => modelLine(page, "wacc")).toBe("wacc 10.35%");
    await expectOnlyLineChanged(page, before, "wacc");
    // Every discount follows: year one is divided by 1.1035.
    await expect(page.locator("#dcf-bar-0")).toContainText("÷ 1.1035");
  });

  test("dragging the WACC up raises it in tenths of a percent and moves the bridge", async ({ page }) => {
    await openDcf(page);
    const before = await text(page);
    const ev = await page.locator("#dcf-bridge-ev title").textContent();
    const from = await center(handle(page, "wacc"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 40 });
    await expect.poll(() => modelLine(page, "wacc")).not.toBe("wacc 11.25%");
    const wacc = Number((await modelLine(page, "wacc"))!.replace(/^wacc |%$/g, ""));
    expect(wacc).toBeGreaterThan(11.25);
    expect(Math.round(wacc * 100) % 10).toBe(5);
    await expectOnlyLineChanged(page, before, "wacc");
    await expect(page.locator("#dcf-bridge-ev title")).not.toHaveText(ev!);
  });

  test("dragging terminal growth changes only the terminal growth", async ({ page }) => {
    await openDcf(page);
    const before = await text(page);
    const from = await center(handle(page, "terminal-growth"));
    await mouseDrag(page, from, { x: from.x, y: from.y + 20 });
    await expect.poll(() => modelLine(page, "terminal growth")).not.toBe("terminal growth 3%");
    await expectOnlyLineChanged(page, before, "terminal growth");
  });

  test("terminal growth at the WACC draws no terminal value and flags it", async ({ page }) => {
    await openDcf(page);
    await page.evaluate(() => window.__dcf.setText(window.__dcf.text().replace("terminal growth 3%", "terminal growth 11.25%")));
    await expect(page.locator("#dcf-tv")).toContainText("No value");
    await expect(page.locator('#dcf [data-code="terminal-growth-at-wacc"]')).toHaveCount(1);
    await expect(page.locator("#dcf-bridge-foot")).toContainText("No value");
  });

  test("a year's growth point moves that year and the years after it", async ({ page }) => {
    await openDcf(page);
    const before = await text(page);
    const fcf2030 = await page.locator("#dcf-bar-3 title").textContent();
    const fcf2027 = await page.locator("#dcf-bar-0 title").textContent();
    await scrollTo(handle(page, "growth.2"));
    const from = await center(handle(page, "growth.2"));
    await mouseDrag(page, from, { x: from.x, y: from.y - 30 });
    await expect.poll(() => modelLine(page, "revenue")).not.toBe("revenue growth 12% 10% 8% 6% 4%");
    expect(await modelLine(page, "revenue")).toMatch(/^revenue growth 12% 10% \d+(\.\d+)?% 6% 4%$/);
    await expectOnlyLineChanged(page, before, "revenue");
    await expect(page.locator("#dcf-bar-3 title")).not.toHaveText(fcf2030!);
    // 2027's free cash flow and discount factor stay; its present value may move a cent, as the
    // present values are footed to the bridge's total.
    expect(fcf2027).toContain("2027: free cash flow ");
    await expect(page.locator("#dcf-bar-0 title")).toContainText(fcf2027!.slice(0, fcf2027!.indexOf(", is a present value")));
  });

  test("during a growth drag the grid waits, dimmed, and is worked out again on the drop", async ({ page }) => {
    await openDcf(page);
    const centre = await page.locator("#dcf-cell-2-2 text").textContent();
    await scrollTo(handle(page, "growth.0"));
    const from = await center(handle(page, "growth.0"));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y - 6, { steps: 2 });
    await page.mouse.move(from.x, from.y - 40, { steps: 8 });
    await expect(page.locator("#dcf-grid-head")).toContainText("Recalculated when you let go");
    await expect(page.locator("#dcf-cell-2-2 text")).toHaveText(centre!);
    await page.mouse.up();
    await expect(page.locator("#dcf-grid-head")).toContainText("WACC down the side");
    // A higher first year's growth raises every later year, so the centre's value rises.
    await expect(page.locator("#dcf-cell-2-2 text")).not.toHaveText(centre!);
    await expect(page.locator("#dcf-grid-current")).not.toHaveAttribute("opacity", "0");
  });

  test("dcf.dragStep sets how far a step moves", async ({ page }) => {
    await openDcf(page);
    await page.evaluate(() => window.__dcf.setText(`set dcf.dragStep 0.25%
${window.__dcf.text()}`));
    await handle(page, "wacc").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => modelLine(page, "wacc")).toBe("wacc 11.5%");
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(() => modelLine(page, "wacc")).toBe("wacc 9%");
  });

  test("terminal growth steps over values too large to show, by key and by drag, and never fails", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openDcf(page, "&dcf=plan");
    // A $900 billion business: a few basis points of terminal growth under the WACC give values beyond the largest whole number of cents.
    // Built from the page's own text each time, so each call starts afresh.
    const plan = await text(page);
    const huge = (growth: string) =>
      page.evaluate(
        (t) => window.__dcf.setText(t),
        `set dcf.dragStep 0.01%\n\n${plan
          .replace("revenue 1,200,000", "revenue 900,000,000,000")
          .replace("shares 100,000\n", "")
          .replace("terminal growth 2.5%", `terminal growth ${growth}`)}`,
      );
    const growth = async () => Number((await modelLine(page, "terminal growth"))!.replace(/^terminal growth |%$/g, ""));

    await huge("8.8%");
    await handle(page, "terminal-growth").focus();
    const seen: number[] = [await growth()];
    for (let i = 0; i < 20 && seen.at(-1)! < 9; i++) {
      await page.keyboard.press("ArrowUp");
      await expect.poll(growth).not.toBe(seen.at(-1));
      seen.push(await growth());
      await expect(page.locator("#dcf svg")).toBeVisible();
    }
    // Somewhere below the WACC the steps jump a band of values too large to show, landing at the WACC, where there's no terminal value.
    expect(seen.at(-1)).toBe(9);
    expect(seen.some((g, i) => i > 0 && Math.round((g - seen[i - 1]!) * 100) > 1)).toBe(true);
    await expect(page.locator("#dcf-tv")).toContainText("No value");

    // A slow drag up through the same band holds or skips, and never fails.
    await huge("8.8%");
    await scrollTo(handle(page, "terminal-growth"));
    const from = await center(handle(page, "terminal-growth"));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y - 4, { steps: 2 });
    await page.mouse.move(from.x, from.y - 100, { steps: 50 });
    await page.mouse.up();
    await expect(page.locator("#dcf svg")).toBeVisible();
    expect(await growth()).toBeGreaterThan(8.8);

    // A model too large to show as written draws a notice instead.
    await huge("8.95%");
    await expect(page.locator('#dcf [role="note"]')).toContainText("too large to show");
    expect(errors).toEqual([]);
  });

  test("changing the model's years redraws without errors, and the points are named for the new years", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openDcf(page);
    await expect(handle(page, "growth.0")).toHaveAttribute("aria-label", "Revenue growth, 2027");
    await page.evaluate(() => window.__dcf.setText(window.__dcf.text().replace("years 2027..2031", "years 2028..2032")));
    await expect(page.locator("#dcf-bar-0 title")).toContainText("2028: free cash flow");
    await expect(handle(page, "growth.0")).toHaveAttribute("aria-label", "Revenue growth, 2028");
    await expect(handle(page, "margin.4")).toHaveAttribute("aria-label", "Operating margin, 2032");
    expect(errors).toEqual([]);
  });

  test("Tab goes through the assumptions, the growth and margin points, then the bars, with no empty stops", async ({ page }) => {
    await openDcf(page);
    await page.locator('#dcf [data-entrypad-method="perpetuity"]').focus();
    const stops: string[] = [];
    for (let i = 0; i < 18; i++) {
      await page.keyboard.press("Tab");
      stops.push(await page.evaluate(() => document.activeElement!.getAttribute("data-entrypad-handle") ?? document.activeElement!.id));
    }
    expect(stops).toEqual([
      "tax",
      "da",
      "capex",
      "working-capital",
      "wacc",
      "terminal-growth",
      ...[0, 1, 2, 3, 4].map((i) => `growth.${i}`),
      ...[0, 1, 2, 3, 4].map((i) => `margin.${i}`),
      "dcf-bar-0",
      "dcf-bar-1",
    ]);
  });

  test("the arrow keys move along the margin line and change a year", async ({ page }) => {
    await openDcf(page);
    await handle(page, "margin.1").focus();
    await page.keyboard.press("ArrowRight");
    await expect(handle(page, "margin.2")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    // The fifth year repeats the last rate written; setting it writes it out.
    await page.keyboard.press("ArrowRight");
    await expect(handle(page, "margin.4")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => modelLine(page, "operating-margin")).toBe("operating-margin 30% 31% 32% 32.5% 32.6%");
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => modelLine(page, "operating-margin")).toBe("operating-margin 30% 31% 32% 32.5%");
  });

  test("a free cash flow bar opens its build-up, linked to the book's cash flow statement", async ({ page }) => {
    await openDcf(page);
    const bar = page.locator("#dcf-bar-0");
    await bar.click();
    await expect(page.locator("#dcf")).toContainText("2027 free cash flow, built up");
    await expect(page.locator("#dcf-st-fcf")).toContainText(money(want.years[0]!.fcf));
    await expect(page.locator("#dcf")).toContainText("2026, from the book");

    // Working capital rises in 2027 but fell over the book's 2026, so each has its own line, labeled by its sign.
    await expect(page.locator("#dcf-st-nwc")).toContainText("Increase in working capital");
    await expect(page.locator("#dcf-st-nwc")).toContainText("(14,589.35)");
    await expect(page.locator("#dcf-st-nwc-base")).toContainText("Decrease in working capital");
    await expect(page.locator("#dcf-st-nwc-base")).toContainText("11,239.57");

    // Pointing to the base year's D&A lights the depreciation rows on the cash flow statement.
    const lit = page.locator('#dcf-cash-flow [id^="cf-adj-"] > rect[fill="#e3effb"]');
    await expect(lit).toHaveCount(0);
    await scrollTo(page.locator("#dcf-st-da"));
    await page.locator("#dcf-st-da").hover();
    await expect.poll(() => lit.count()).toBeGreaterThan(0);
    // And capital spending lights the investing section.
    await page.locator("#dcf-st-capex").hover();
    await expect(page.locator('#dcf-cash-flow #cf-total-investing > rect[fill="#e3effb"]')).toHaveCount(1);
    // Pointing to an investing entry on the statement lights capital spending in the build-up.
    await page.mouse.move(0, 0);
    const investing = page.locator('#dcf-cash-flow [id^="cf-item-"]').filter({ has: page.locator("title", { hasText: "investing activities" }) }).first();
    await scrollTo(investing);
    await investing.hover();
    await expect(page.locator('#dcf-st-capex > rect[fill="#e3effb"]')).toHaveCount(1);

    // Enter closes it again.
    await bar.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#dcf")).not.toContainText("2027 free cash flow, built up");
  });

  test("a bridge bar shows the formula behind it", async ({ page }) => {
    await openDcf(page);
    await scrollTo(page.locator("#dcf-bridge-ev"));
    await page.locator("#dcf-bridge-ev").hover();
    await expect(page.locator("#dcf-bridge-foot")).toContainText(`Enterprise value = `);
    await expect(page.locator("#dcf-bridge-foot")).toContainText(`= ${money(want.enterpriseValue!)}`);
  });

  test("a sensitivity grid cell sets the WACC and terminal growth", async ({ page }) => {
    await openDcf(page);
    const before = await text(page);
    await scrollTo(page.locator("#dcf-cell-0-4"));
    const cell = await page.locator("#dcf-cell-0-4 text").textContent();
    await page.locator("#dcf-cell-0-4").click();
    await expect.poll(() => modelLine(page, "wacc")).toBe("wacc 9.25%");
    expect(await modelLine(page, "terminal growth")).toBe("terminal growth 4%");
    // The grid stays centred on the new assumptions, and its centre is the value the cell showed.
    await expect(page.locator("#dcf-cell-2-2 text")).toHaveText(cell!);
    const after = (await text(page)).split("\n");
    expect(after.filter((l, i) => l !== before.split("\n")[i])).toEqual(["wacc 9.25%", "terminal growth 4%"]);
  });

  test("the method switch shows the exit multiple, with its own handle", async ({ page }) => {
    await openDcf(page, "&dcf=plan");
    await expect(page.locator("#dcf-tv-head")).toContainText("Perpetuity growing at 2.5%");
    await page.locator("#dcf [data-entrypad-method=multiple]").click();
    await expect(page.locator("#dcf-tv-head")).toContainText("7.5x the 2031 EBITDA");
    await handle(page, "multiple").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => modelLine(page, "terminal multiple")).toBe("terminal multiple 7.6x");
    await expect(page.locator("#dcf-grid-head")).toContainText("exit multiple across");
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDcf(page);
    await page.locator("#dcf-bar-1").click();
    const box = (await page.locator("#dcf svg").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.locator("#dcf-bridge-equity")).toContainText(money(want.equityValue!).split(".")[0]!);
  });
});

test.describe("discounted cash flow by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a finger drag on the WACC changes it, and a finger elsewhere scrolls", async ({ page }) => {
    await openDcf(page);
    await scrollTo(handle(page, "wacc"));
    const finger = await Finger.on(page);
    const from = await center(handle(page, "wacc"));
    await finger.down(from);
    await finger.glide(from, { x: from.x, y: from.y - 40 });
    await finger.up();
    await expect.poll(() => modelLine(page, "wacc")).not.toBe("wacc 11.25%");
    expect(await page.evaluate(() => window.__dcf.status())).toBe("idle");

    // A finger on the grid scrolls the page instead.
    const before = await text(page);
    await scrollTo(page.locator("#dcf-cell-2-2"));
    const y0 = await page.evaluate(() => scrollY);
    const at = await center(page.locator("#dcf-grid-head"));
    await finger.down(at);
    await finger.glide(at, { x: at.x, y: at.y - 200 });
    await finger.up();
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y0);
    expect(await text(page)).toBe(before);
  });
});

test.describe("discounted cash flow performance", () => {
  test.use({ viewport: { width: 1280, height: 1300 } });

  // At 1x and at 4x CPU slowdown (a mid-range tablet). The counts (states
  // drawn, elements Dragology walks per state) don't depend on the machine's
  // load, so they are always checked. Frame times do: other work on the
  // machine stretches them, so the 4x targets (p95 within two frames, none
  // over 100 ms, drops included) are checked with PERF_FULL=1, on a quiet
  // machine.
  for (const cpu of [1, 4]) {
    test(`dragging the WACC and a growth point, ${cpu}x CPU slowdown`, async ({ page }, testInfo) => {
      test.setTimeout(120_000);
      await openDcf(page);
      // Dragology walks and blends every element it lifts (it marks them with
      // data-path); the memoised parts it doesn't. Before they were parts it
      // walked 375 elements per state.
      const walked = await page.locator("#dcf svg [data-path]").count();
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Performance.enable");
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
      // Every frame's interval, with whether a drag was under way when it ended.
      await page.evaluate(() => {
        const w = window as unknown as { __frames: [number, boolean][]; __stop: boolean };
        w.__frames = [];
        w.__stop = false;
        let last = performance.now();
        const tick = (now: number) => {
          w.__frames.push([now - last, window.__dcf.status() === "dragging"]);
          last = now;
          if (!w.__stop) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const script = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "ScriptDuration")!.value;
      const renders0 = await page.evaluate(() => window.__dcf.renders);
      let dragScript = 0;
      const drag = async (name: string, dy: number) => {
        const from = await center(handle(page, name));
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        const before = await script();
        await page.mouse.move(from.x, from.y - 4, { steps: 2 });
        // Up and back down over the same values, so previews are reused.
        await page.mouse.move(from.x, from.y - dy, { steps: 30 });
        await page.mouse.move(from.x, from.y + dy, { steps: 30 });
        await page.mouse.move(from.x, from.y, { steps: 15 });
        dragScript += (await script()) - before;
        await page.mouse.up();
        await page.waitForTimeout(800);
      };
      await drag("wacc", 60);
      await drag("growth.2", 40);
      const frames: [number, boolean][] = await page.evaluate(() => {
        const w = window as unknown as { __frames: [number, boolean][]; __stop: boolean };
        w.__stop = true;
        return w.__frames.slice(1);
      });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const renders = (await page.evaluate(() => window.__dcf.renders)) - renders0;
      const stats = (list: number[]) => {
        const sorted = [...list].sort((a, b) => a - b);
        const at = (q: number) => Math.round((sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0) * 10) / 10;
        return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) };
      };
      const dragging = stats(frames.filter(([, d]) => d).map(([f]) => f));
      // The frames after each drop: the page writes the change into the text, reads it again and redraws.
      const all = stats(frames.map(([f]) => f));
      const row = { component: "Dcf", cpu, renders, walked, dragScriptMs: Math.round(dragScript * 1000), dragFrames: dragging, allFrames: all };
      console.log(`[perf] ${JSON.stringify(row)}`);
      await testInfo.attach("perf.json", { body: JSON.stringify(row, null, 2), contentType: "application/json" });
      mkdirSync("test-results", { recursive: true });
      writeFileSync(`test-results/perf-dcf-${cpu}x.json`, JSON.stringify(row, null, 2));
      expect(await page.evaluate(() => window.__dcf.status())).toBe("idle");
      // Each distinct value is drawn once as a preview, so far fewer states than pointer moves.
      expect(renders).toBeLessThan(150);
      expect(walked).toBeLessThanOrEqual(80);
      if (cpu === 4 && process.env.PERF_FULL === "1") {
        expect(dragging.p95).toBeLessThanOrEqual(34);
        expect(dragging.max).toBeLessThanOrEqual(100);
        // Including the frames after each drop, where the page writes the change into its text.
        expect(all.max).toBeLessThanOrEqual(100);
      }
    });
  }
});

/** The lines of the sensitivity grid's heading that run outside the drawing, and the heading's text. */
const gridHeadOutside = (page: Page) =>
  page.locator("#dcf-grid-head").evaluate((head) => {
    const svg = (head as SVGElement).ownerSVGElement!.getBoundingClientRect();
    const lines = [...head.querySelectorAll("text")].filter((t) => t.textContent);
    return {
      text: lines.map((t) => t.textContent).join(" "),
      outside: lines.flatMap((t) => {
        const r = t.getBoundingClientRect();
        return r.left < svg.left - 0.5 || r.right > svg.right + 0.5 ? [`${Math.round(r.left - svg.left)} to ${Math.round(r.right - svg.left)} of ${Math.round(svg.width)}: ${t.textContent}`] : [];
      }),
    };
  });

test.describe("discounted cash flow on a narrow screen", () => {
  for (const width of [320, 390, 1280]) {
    test(`the sensitivity grid's heading stays inside the drawing at ${width} px wide`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openDcf(page);
      const { text, outside } = await gridHeadOutside(page);
      expect(text).toContain("WACC down the side, terminal growth across. Click a cell to use it.");
      expect(outside).toEqual([]);
    });
  }
});
