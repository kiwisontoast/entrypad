import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import lz from "lz-string";
import { Finger } from "./finger.js";
import { center, waitForSettled } from "./helpers.js";

/**
 * The managerial pack's visuals outside the visuals page: drawn by `show`
 * name in the editor (drags and keys write back into the text), the embed
 * player and Markdown. Figures are checked against the independent goldens.
 */

const examples = new URL("../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, examples), "utf8").replace(/\r\n/g, "\n");
const json = (name: string) => JSON.parse(read(name));

const cvpText = read("cvp.entrypad");
const budgetsText = read("budgets.entrypad");
const cedarText = read("cedar-and-pine-cabinetry.entrypad");
const variancesText = read("variances.entrypad");

const cvpGolden = (name: string) => (json("cvp.expected.json").cases as { name: string; breakEven: { units: string; sales: string } }[]).find((c) => c.name === name)!;
const hilltop = json("budgets.expected.json").budgets[0];
const cedar = (json("jobs.expected.json").cases as { slug: string; atEnd: { workInProcess: string } }[]).find((c) => c.slug === "cedar-and-pine-cabinetry")!;
const summit = json("variances.expected.json").cases[0];

/** A golden's "6,400.00" as a whole-dollar visual shows it. */
const whole = (figure: string) => figure.replace(/\.00\b/, "");

const SHOW_NAMES = ["cvp", "budget", "flexible-budget", "job-costs", "variances"];

async function openEditor(page: Page, text: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/editor/?example=blank");
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
  await page.evaluate((t) => window.__editor.setText(t), text);
  // A phone shows one pane at a time: the visuals have a tab of their own.
  if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").click();
  return errors;
}

const editorText = (page: Page) => page.evaluate(() => window.__editor.text());

/** The lines of the editor's text that differ from `before`, line for line. */
async function changedLines(page: Page, before: string): Promise<string[]> {
  const was = before.split("\n");
  return (await editorText(page)).split("\n").filter((l, i) => l !== was[i]);
}

const repeatedIds = (page: Page) =>
  page.evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    return [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  });

const embedUrl = (text: string, query = "") => `/embed/${query}#v1:${lz.compressToEncodedURIComponent(text)}`;

test.describe("managerial visuals in the editor", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("draws show cvp with the goldens' break-even, and a menu picks among the file's cvp blocks", async ({ page }) => {
    const errors = await openEditor(page, cvpText);
    await expect(page.locator("#cvp svg").first()).toBeVisible();
    await expect(page.locator("#cvp")).toContainText("Ridgeline Snowshoes: cost-volume-profit");
    await expect(page.locator("#cvp-value-break-even-units")).toHaveText(cvpGolden("Ridgeline Snowshoes").breakEven.units);
    await expect(page.locator("#cvp-value-break-even-sales")).toHaveText(cvpGolden("Ridgeline Snowshoes").breakEven.sales);
    await expect(page.locator("#cvp-pick option")).toHaveText(["Ridgeline Snowshoes", "Fernwood Candles"]);
    await page.locator("#cvp-pick").selectOption({ label: "Fernwood Candles" });
    await expect(page.locator("#cvp")).toContainText("Fernwood Candles: cost-volume-profit");
    await expect(page.locator("#cvp-value-break-even-sales")).toHaveText(cvpGolden("Fernwood Candles").breakEven.sales);
    expect(errors).toEqual([]);
  });

  test("a key press on the cvp price writes only that value, and break-even follows", async ({ page }) => {
    await openEditor(page, cvpText);
    const before = await editorText(page);
    const price = page.locator('#cvp [data-entrypad-handle="price"]');
    await price.focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => changedLines(page, before)).toEqual(["  price 120.05"]);
    await expect(price).toBeFocused();
    // 210,000 over a margin of 42.05 is 4,994.05 units, so the first whole unit is 4,995.
    await expect(page.locator("#cvp-value-break-even-units")).toHaveText("4,995");
  });

  test("the master and flexible budgets write a quarter's sales and the actual activity back into their own lines", async ({ page }) => {
    const errors = await openEditor(page, budgetsText);
    await expect(page.locator("#budget")).toContainText("Hilltop Trainers 2027: master budget");
    await expect(page.locator("#mb-value-net-income")).toHaveText(hilltop.statements.netIncome);
    await expect(page.locator("#budget-pick option")).toHaveText(["Hilltop Trainers 2027", "Hilltop Trainers 2028"]);
    const before = await editorText(page);
    await page.locator('#budget [data-entrypad-handle="sales-2"]').focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => changedLines(page, before)).toEqual(["  sales 1,000 1,200 1,810 1,400 next 1,100"]);

    const after = await editorText(page);
    await expect(page.locator("#flexible-budget")).toContainText("Hilltop assembly, March 2027: flexible budget");
    await page.locator('#flexible-budget [data-entrypad-handle="actual"]').first().focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => changedLines(page, after)).toEqual(["  actual 10,410 revenue 724,880"]);
    expect(errors).toEqual([]);
  });

  test("moving a job card a stage writes its finished line, and the column shows the book is out of step", async ({ page }) => {
    const errors = await openEditor(page, cedarText);
    await expect(page.locator("#job-costs")).toContainText("Cedar & Pine Cabinetry: job costs");
    await expect(page.locator("#jc-head-0")).toContainText(whole(cedar.atEnd.workInProcess));
    const before = await editorText(page);
    await page.locator('#job-costs [data-entrypad-job="2"]').focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => editorText(page)).toBe(before.replace("  Mar 27  labor 1,500 hours 60\n", "  Mar 27  labor 1,500 hours 60\n  Mar 31  finished\n"));
    await expect(page.locator("#jc-head-0")).toContainText("Differs by 6,400");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => editorText(page)).toBe(before);
    await expect(page.locator("#jc-head-0")).toContainText("Agrees with the book");
    expect(errors).toEqual([]);
  });

  test("the nylon corner's arrow keys write only the quantity used, and its variance follows", async ({ page }) => {
    await openEditor(page, variancesText);
    await expect(page.locator("#variances")).toContainText("Summit Trail Packs, May 2027: standard cost variances");
    await expect(page.locator("#var-materials-0-gap-quantity")).toHaveText(`Quantity ${whole(summit.materials[0].atPurchase.quantity.shown)}`);
    const before = await editorText(page);
    await page.locator('#variances [data-entrypad-handle="materials-0"]').focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => editorText(page)).toBe(before.replace("used 24,100", "used 24,110"));
    // 360 yards over standard at 6.40.
    await expect(page.locator("#var-materials-0-gap-quantity")).toHaveText("Quantity 2,304 U");
  });

  test("its export menu saves an SVG named for the block, and offers no GIF of the month", async ({ page }) => {
    await openEditor(page, cvpText);
    await page.locator("#cvp .export summary").click();
    await expect(page.locator("#cvp .export-gif, #cvp .export-gif-link")).toHaveCount(0);
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#cvp .export-svg").click()]);
    expect(download.suggestedFilename()).toBe("ridgeline-snowshoes-cost-volume-profit.svg");
    const markup = readFileSync((await download.path())!, "utf8");
    expect(markup).toContain(cvpGolden("Ridgeline Snowshoes").breakEven.sales);
  });

  test("a file with every area draws each visual once, as a named region with its own Export menu name, sharing no element ids", async ({ page }) => {
    const errors = await openEditor(page, [cedarText, cvpText, budgetsText, variancesText].join("\n"));
    for (const name of SHOW_NAMES) await expect(page.locator(`#${name} svg`).first()).toBeVisible();
    for (const label of ["Cost-volume-profit", "Master budget", "Flexible budget", "Job costs", "Standard cost variances"]) {
      await expect(page.getByRole("region", { name: label, exact: true })).toHaveCount(1);
    }
    const names = await page.locator(".export summary").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent));
    expect(new Set(names).size).toBe(names.length);
    expect(await repeatedIds(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a file with a block from each of the finance, intermediate and managerial packs draws all three, sharing no element ids", async ({ page }) => {
    const text = `book "Harbor Marine" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years

project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv

cvp "Ridgeline Snowshoes"
  price 120
  variable-cost 78
  fixed-costs 210,000
  sales 7,000 units
show cvp
show lease
`;
    const errors = await openEditor(page, text);
    for (const [name, label] of [["npv", "Net present value"], ["cvp", "Cost-volume-profit"], ["lease", "Lease schedule"]]) {
      await expect(page.locator(`#${name} svg`).first()).toBeVisible();
      await expect(page.getByRole("region", { name: label, exact: true })).toHaveCount(1);
    }
    await expect(page.locator("#cvp-value-break-even-units")).toHaveText(cvpGolden("Ridgeline Snowshoes").breakEven.units);
    expect(await repeatedIds(page)).toEqual([]);
    // A key press in one pack's visual rewrites only its own block.
    const price = page.locator('#cvp [data-entrypad-handle="price"]');
    await waitForSettled(price);
    await price.focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => changedLines(page, text)).toEqual(["  price 120.05"]);
    expect(errors).toEqual([]);
  });

  test("a book with no managerial blocks draws none of their sections", async ({ page }) => {
    await page.goto("/editor/");
    await page.waitForFunction(() => window.__editor !== undefined);
    await expect(page.locator("#t-cash")).toBeVisible();
    for (const name of SHOW_NAMES) await expect(page.locator(`#${name}`)).toHaveCount(0);
  });
});

test.describe("managerial visuals in the embed player", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("draws the cvp block a show line names, with no entry stepping, and a key press changes only what this viewer sees", async ({ page }) => {
    // The first show cvp line, under Ridgeline, names Fernwood.
    await page.goto(embedUrl(cvpText.replace("show cvp\n", "show cvp: Fernwood Candles\n"), "?visual=cvp"));
    await page.waitForFunction(() => window.__embed !== undefined);
    await expect(page.locator(".visual")).toContainText("Fernwood Candles: cost-volume-profit");
    await expect(page.locator("#cvp-value-break-even-sales")).toHaveText(cvpGolden("Fernwood Candles").breakEven.sales);
    await expect(page.locator("[data-entrypad-layer='diagnostics']")).toHaveCount(0);
    await expect(page.locator("nav.steps")).toHaveCount(0);
    await page.locator("[data-entrypad-handle='fixed']").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => page.evaluate(() => (window.__embed.models().find((m) => m.name === "Fernwood Candles")!.data as { fixedCosts: number }).fixedCosts)).toBe(18_300_000);
  });

  test("draws the job costs, and a card moved by key stays moved in this viewer", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(embedUrl(cedarText, "?visual=job-costs"));
    await page.waitForFunction(() => window.__embed !== undefined);
    await expect(page.locator(".visual")).toContainText("Cedar & Pine Cabinetry: job costs");
    await page.locator('[data-entrypad-job="2"]').focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => page.evaluate(() => (window.__embed.models().find((m) => m.name === "J-303")!.data as { lines: { kind: string }[] }).lines.map((l) => l.kind).pop())).toBe("finished");
    expect(errors).toEqual([]);
  });
});

test.describe("managerial visuals in Markdown", () => {
  test("read as finished figures without any script, and come alive with it", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/markdown/?managerial&static");
    await page.waitForFunction(() => window.__markdown !== undefined);
    const figure = page.locator("figure.entrypad [data-visual='cvp']");
    await expect(figure).toContainText("Ridgeline Snowshoes: cost-volume-profit");
    await expect(figure).toContainText(cvpGolden("Ridgeline Snowshoes").breakEven.sales);
    await expect(figure.locator("[data-entrypad-handle]")).toHaveCount(0);

    await page.goto("/markdown/?managerial");
    await page.waitForFunction(() => window.__markdown !== undefined);
    expect(await page.evaluate(() => window.__markdown.live)).toBe(1);
    await page.locator("[data-entrypad-handle='price']").focus();
    await page.keyboard.press("ArrowUp");
    await expect(page.locator("#cvp-value-break-even-units")).toHaveText("4,995");
    expect(errors).toEqual([]);
  });
});

test.describe("managerial visuals on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  const fits = async (page: Page, selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  };

  test("the editor fits the cvp chart to the screen, and a finger drag writes back", async ({ page }) => {
    await openEditor(page, cvpText);
    await expect(page.locator("#cvp svg").first()).toBeVisible();
    await fits(page, "#cvp svg");
    const sales = page.locator('#cvp [data-entrypad-handle="sales"]');
    await sales.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    const from = await center(sales);
    await finger.down(from);
    await finger.glide(from, { x: from.x + 40, y: from.y });
    await finger.up();
    await expect.poll(() => editorText(page)).not.toContain("  sales 7,000 units\n");
    expect(await editorText(page)).toMatch(/cvp "Ridgeline Snowshoes"\n {2}price 120\n {2}variable-cost 78\n {2}fixed-costs 210,000\n {2}sales [\d,]+ units\n/);
  });

  test("the embed and Markdown fit the screen", async ({ page }) => {
    await page.goto(embedUrl(cvpText, "?visual=cvp"));
    await page.waitForFunction(() => window.__embed !== undefined);
    await fits(page, ".visual svg");
    await page.goto("/markdown/?managerial");
    await page.waitForFunction(() => window.__markdown !== undefined);
    await fits(page, "figure.entrypad svg");
  });
});

test("the components reference leaves the managerial visuals out until the pack is published", async ({ page }) => {
  await page.goto("/docs/components/");
  await expect(page.locator("h1")).toHaveText("Entrypad components");
  await expect(page.locator("main, body").first()).toContainText("Exporting a visual");
  for (const name of ["Managerial visuals", "CvpChart", "managerialVisuals"]) await expect(page.locator("body")).not.toContainText(name);
  await expect(page.locator("body")).not.toContainText("not-on-site");
});
