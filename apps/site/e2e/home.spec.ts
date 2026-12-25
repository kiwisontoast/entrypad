import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { HILLTOP, RIDGELINE, SUMMIT } from "../src/samples.js";
import { center, grabPoint, mouseDrag } from "./helpers.js";

const examples = new URL("../../../examples/", import.meta.url);
const example = (name: string) => readFileSync(new URL(name, examples), "utf8").replace(/\r\n/g, "\n");
const golden = (name: string) => JSON.parse(example(name));

/**
 * Figures below the fold mount as they come near; scroll through the page so
 * all of them do. The page grows as they mount, so its height is read again
 * at each step, and the pack galleries, which load their code first, are
 * waited for.
 */
async function scrollThrough(page: Page): Promise<void> {
  for (let y = 0; y < (await page.evaluate(() => document.documentElement.scrollHeight)); y += 600) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(50);
  }
  await page.locator("#managerial-gallery svg").first().waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
}

// The landing page. Several demos share
// account ids, so every locator is scoped to its section.

test.describe("landing page", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("Try it links to a blank book for this year in the editor", async ({ page }) => {
    await page.goto("/");
    const link = page.locator("section[aria-labelledby='try-title']").getByRole("link", { name: "open a blank book" });
    await expect(link).toHaveAttribute("href", "/editor/?example=blank");
    // Opened by its address rather than a click: the demo above it grows as it mounts, so the link can move
    // between Playwright finding it and clicking it.
    await page.goto("/editor/?example=blank");
    await page.locator(".cm-content").waitFor();
    const year = new Date().getFullYear();
    await expect(page.locator(".cm-content")).toContainText(`book "My company" period ${year}-01-01..${year}-12-31`);
  });

  test("loads without errors, with every section in place", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto("/");
    await expect(page.locator("h1")).toHaveText("Accounting visuals that move with the books.");
    await expect(page.locator("#hero-demo svg")).toBeVisible();
    await expect(page.locator("#step-text")).toContainText("Owner invests cash");
    await scrollThrough(page);
    await expect(page.locator("#gallery .card")).toHaveCount(7);
    await expect(page.locator("#finance-gallery .card h3")).toHaveText(["Discounted cash flow", "Project NPV and IRR", "Loan schedule"]);
    await expect(page.locator("#intermediate-gallery .card h3")).toHaveText(["Lease schedule", "Bond schedule", "Deferred tax", "Contract revenue"]);
    await expect(page.locator("#managerial-gallery .card h3")).toHaveText(["Cost-volume-profit", "Master budget", "Flexible budget", "Job costs", "Standard cost variances"]);
    await expect(page.locator("#dev-example")).toContainText('import { parse, TAccount } from "entrypad";');
    expect(errors).toEqual([]);
  });

  test("names the shorthand reference in its menu as the reference pages do", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('nav[aria-label="Site"] a[href="/docs/"]')).toHaveText("Shorthand");
    await page.goto("/docs/components/");
    await expect(page.locator('nav[aria-label="Site"] a[href="/docs/"]')).toHaveText("Shorthand");
  });

  test("the hero posts a card dropped on an account, and starts over", async ({ page }) => {
    await page.goto("/");
    const hero = page.locator("#hero-demo");
    await hero.locator("svg").waitFor();
    await mouseDrag(page, await grabPoint(hero.locator("#hero-card-rent")), await center(hero.locator("#hero-t-rent-expense")));
    await expect(hero.locator("#hero-t-rent-expense")).toContainText("1,200");
    await expect(hero.locator("#hero-t-cash")).toContainText("8,800");
    await page.locator("#hero-reset").click();
    await expect(hero.locator("#hero-t-cash")).toContainText("10,000");
    await expect(hero.locator("#hero-card-rent")).toHaveCount(1);
  });

  test("the third step's T-accounts take an amount change from the keyboard", async ({ page }) => {
    await page.goto("/");
    const step = page.locator("#step-drag");
    await step.scrollIntoViewIfNeeded();
    // Jan 9 cash sales, 3,654: one step is $10.
    await step.locator("#drag-p-e3-1").focus();
    await page.keyboard.press("ArrowUp");
    await expect(step.locator("#drag-t-sales-revenue")).toContainText("3,664");
    await expect(step.locator("#drag-t-cash")).toContainText("22,664");
  });

  test("the sample books read with no problems and balance, in Try it and in the editor", async ({ page }) => {
    await page.goto("/");
    const tryIt = page.locator("#try");
    await tryIt.scrollIntoViewIfNeeded();
    await expect(tryIt.locator("#try-t-accumulated-depreciation-equipment")).toContainText("200");
    const href = await tryIt.locator("a.open").getAttribute("href");
    await page.goto(href!);
    await expect(page.locator("#status")).toHaveText("No problems");
  });

  test("Try it redraws the books as the text changes, and links to the editor", async ({ page }) => {
    await page.goto("/");
    await page.locator("#try").scrollIntoViewIfNeeded();
    const box = page.locator("#try-text");
    await box.fill("Jan 1 Owner invests: Cash 5,000 / Common Stock 5,000\n");
    const tryIt = page.locator("#try");
    await expect(tryIt.locator("#try-t-cash")).toContainText("5,000");
    await expect(tryIt.locator("#try-t-equipment")).toHaveCount(0);
    const href = await tryIt.locator("a.open").getAttribute("href");
    expect(href).toMatch(/\/editor\/#v2:/);
  });

  test("the finance and intermediate galleries draw their figures, and each card opens its file in the editor", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await scrollThrough(page);
    const finance = page.locator("#finance-gallery");
    // The finance reference's first model, and its own figures.
    await expect(finance.locator("#dcf-bridge-equity")).toContainText("1,973,444.81");
    await expect(finance.locator("#npv-value-npv")).toHaveText("711.32");
    await expect(finance.locator("#npv-value-irr")).toHaveText("9.68%");
    await expect(finance).toContainText("Bank loan: loan schedule");
    const intermediate = page.locator("#intermediate-gallery");
    await expect(intermediate).toContainText("Workshop on Foundry Road: lease schedule");
    await expect(intermediate.locator("#bond-price")).toContainText("191,683.39");
    await expect(intermediate).toContainText("31,132.97");
    await expect(intermediate.locator("#contract-allocated-0")).toHaveText("80,000.00");

    // A key press changes only what this page shows.
    await finance.locator(".card").nth(1).locator('[data-entrypad-handle="rate"]').focus();
    await page.keyboard.press("ArrowRight");
    await expect(finance.locator("#npv-value-npv")).not.toHaveText("711.32");

    const links = async (gallery: string) => page.locator(`#${gallery} .card a.open`).evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
    const [dcf, ...rest] = await links("finance-gallery");
    expect(dcf).toMatch(/\/editor\/#v2:/);
    expect(rest.map((href) => new URL(href, page.url()).pathname + new URL(href, page.url()).search)).toEqual(["/editor/?example=second-oven", "/editor/?example=bakery-2026"]);
    expect(new Set(await links("intermediate-gallery"))).toEqual(new Set(["/editor/?example=copperline-2027"]));

    // The DCF card's link opens the same model in the editor, with no problems.
    await page.goto(dcf!);
    await page.waitForFunction(() => window.__editor !== undefined);
    expect(await page.evaluate(() => window.__editor.text())).toContain('model "Sunrise Bakery DCF" years 2027..2031');
    await expect(page.locator("#status")).toHaveText("No problems");
    await expect(page.locator("#dcf-bridge-equity")).toContainText("1,973,444.81");
    expect(errors).toEqual([]);
  });

  test("the managerial gallery draws the goldens' figures, and each card opens its file in the editor with no problems", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await scrollThrough(page);
    const gallery = page.locator("#managerial-gallery");
    const ridgeline = golden("cvp.expected.json").cases[0];
    const hilltop = golden("budgets.expected.json");
    const cedar = golden("jobs.expected.json").cases[0];
    const summit = golden("variances.expected.json").cases[0];
    await expect(gallery.locator("#cvp-value-break-even-units")).toHaveText(ridgeline.breakEven.units);
    await expect(gallery.locator("#cvp-value-break-even-sales")).toHaveText(ridgeline.breakEven.sales);
    await expect(gallery.locator("#mb-value-net-income")).toHaveText(hilltop.budgets[0].statements.netIncome);
    await expect(gallery.locator("#fb-report-operatingIncome text").last()).toHaveText(hilltop.flexible[0].report.operatingIncome[4]);
    await expect(gallery.locator("#jc-head-0 > title")).toHaveText(`Work in Process: jobs ${cedar.atEnd.workInProcess.replace(/\.00$/, "")}, book ${cedar.atEnd.workInProcess.replace(/\.00$/, "")}, in agreement`);
    await expect(gallery.locator("#var-value-net")).toHaveText(summit.net.atPurchase.shown.replace(".00", ""));

    // The master budget card draws the key figures and the two charts, with no schedule or statement.
    const budget = hilltop.budgets[0];
    for (const [key, want] of [
      ["sales", budget.statements.sales],
      ["ending-cash", budget.statements.cash],
      ["unit-cost", budget.unitCost.total],
    ]) {
      await expect(gallery.locator(`#mb-value-${key}`), key).toHaveText(want);
    }
    for (const [k, period] of (budget.periods as string[]).entries()) {
      await expect(gallery.locator(`#mb-sales-${k} text`).first()).toHaveText(budget.rows["sales.units"][k]);
      const moves = [["borrowed", budget.rows["cash.borrowing"][k]], ["repaid", budget.rows["cash.repayment"][k]]].filter(([, v]) => v !== "0").map(([w, v]) => `; ${w} ${v}`).join("");
      await expect(gallery.locator(`#mb-cash-${k} > title`)).toHaveText(`${period}: ending cash ${budget.rows["cash.ending"][k]}${moves}`);
    }
    await expect(gallery.locator('[data-entrypad-handle="sales-1"]')).toHaveCount(1);
    await expect(gallery.locator('[data-entrypad-handle="minimum"]')).toHaveCount(1);
    await expect(gallery.locator("#mb-tables")).toHaveCount(0);
    await expect(gallery.locator("[data-entrypad-toggle]")).toHaveCount(0);
    await expect(gallery.locator("text[data-entrypad-cell]")).toHaveCount(0);
    await expect(gallery).not.toContainText("Budgeted income statement");
    // The variances card leaves out the button that lists the standard cost entries; the editor keeps it.
    await expect(gallery.locator("#var-value-net")).toBeVisible();
    await expect(gallery.getByRole("button", { name: /standard cost entries/ })).toHaveCount(0);

    // A key press changes only what this page shows: 210,000 over a margin of 42.05 is 4,994.05 units, so 4,995.
    await gallery.locator('[data-entrypad-handle="price"]').focus();
    await page.keyboard.press("ArrowUp");
    await expect(gallery.locator("#cvp-value-break-even-units")).toHaveText("4,995");

    // The CVP card opens the editor's example; the others open their file as a share link, the two budgets the same one.
    const links = await gallery.locator(".card a.open").evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
    expect(new URL(links[0]!, page.url()).pathname + new URL(links[0]!, page.url()).search).toBe("/editor/?example=ridgeline");
    expect(links[1]).toBe(links[2]);
    const opens: [string, string, string][] = [
      [links[0]!, RIDGELINE, "cvp"],
      [links[1]!, HILLTOP, "budget"],
      [links[3]!, example("cedar-and-pine-cabinetry.entrypad"), "job-costs"],
      [links[4]!, SUMMIT, "variances"],
    ];
    for (const [href, text, section] of opens) {
      if (section !== "cvp") expect(href, section).toMatch(/\/editor\/#v2:/);
      await page.goto(href);
      await page.waitForFunction(() => window.__editor !== undefined);
      expect(await page.evaluate(() => window.__editor.text()), section).toBe(text);
      await expect(page.locator(`section#${section} svg`).first()).toBeVisible();
      await expect(page.locator("#status"), section).toHaveText("No problems");
      // The full budget: its schedules, with the cash budget open, and its statements.
      if (section === "budget") {
        await expect(page.locator("#mb-head-cash")).toHaveAttribute("aria-expanded", "true");
        await expect(page.locator('#budget text[data-entrypad-cell="statement.netIncome"]')).toHaveText(golden("budgets.expected.json").budgets[0].statements.netIncome);
      }
      if (section === "variances") await expect(page.getByRole("button", { name: "Show standard cost entries" })).toHaveCount(1);
    }
    expect(errors).toEqual([]);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

    test("fits the screen with no sideways scrolling", async ({ page }) => {
      await page.goto("/");
      await scrollThrough(page);
      await page.locator("#gallery svg").first().waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      for (const svg of await page.locator("main svg").all()) {
        const b = (await svg.boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(391);
      }
    });
  });
});
