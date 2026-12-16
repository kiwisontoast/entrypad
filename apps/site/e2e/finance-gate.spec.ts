import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { dcfCases, expectedDcf, linkedBase } from "../../../examples/dcf.ts";
import type { DcfCase, DcfExpected } from "../../../examples/dcf.ts";
import { expectedFor as projectFigures } from "../../../examples/projects.ts";
import type { ExpectedProject } from "../../../examples/projects.ts";
import { Finger } from "./finger.js";
import { center, dragInSteps, waitForSettled } from "./helpers.js";

/**
 * A DCF demo on a full year of books, from end to end. The bakery's 2026
 * opens from the editor's example list, a model linked to it and a project
 * are added below it, and every figure the DCF, the project and the loan
 * schedule show is checked against the generators' goldens, which are
 * worked out without Entrypad's code. The WACC and a year's growth are then
 * dragged, and every figure is checked again against the goldens for the
 * values the drags wrote. On a phone, the same with a finger.
 */

const examples = new URL("../../../examples/", import.meta.url);
const yearExpected = JSON.parse(readFileSync(new URL("sunrise-bakery-2026.expected.json", examples), "utf8"));
const base = linkedBase(yearExpected);
const linked = dcfCases.find((c) => c.linked)!;
const bankLoan = yearExpected.loans[0] as {
  payment: string;
  totalInterest: string;
  atBookEnd: { balance: string; current: string; longTerm: string };
  rows: { date: string; opening: string; payment: string; interest: string; principal: string; closing: string }[];
};

const OVEN_FLOWS: [number, number][] = [
  [2026, -4_800_000],
  [2027, 1_400_000],
  [2028, 1_600_000],
  [2029, 1_800_000],
  [2030, 1_200_000],
];
const OVEN = `project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv
`;

/** What is typed below the year's books: the linked model and its show line, then the project. */
const ADDED = `\n${linked.text}show dcf\n\n${OVEN}`;

/** Cents as the DCF shows them: two places, parentheses when negative. */
const money = (cents: number) => {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return cents < 0 ? `(${text})` : text;
};
/** A golden figure as the project visual shows it: negatives in parentheses. */
const shown = (dollars: string) => (dollars.startsWith("-") ? `(${dollars.slice(1)})` : dollars);
/** "6,000.00" to cents. */
const cents = (figure: string) => Math.round(Number(figure.replace(/,/g, "")) * 100);
/** "11.35%" to basis points. */
const bp = (rate: string) => Math.round(Number(rate.replace(/%$/, "")) * 100);

const text = (page: Page) => page.evaluate(() => window.__editor.text());
const line = (page: Page, start: string) => text(page).then((t) => t.split("\n").find((l) => l.startsWith(start)) ?? "");
const handle = (page: Page, name: string) => page.locator(`#dcf [data-entrypad-handle="${name}"]`);

async function openYear(page: Page): Promise<void> {
  await page.goto("/editor/?example=bakery-2026");
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
  // A phone shows one pane at a time: the visuals have a tab of their own.
  if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").click();
  await expect(page.locator("#loan")).toContainText("Bank loan: loan schedule");
}

/** Every figure the DCF shows outside its statement panel, against the goldens. */
async function expectDcf(page: Page, want: DcfExpected): Promise<void> {
  for (const [i, y] of want.years.entries()) {
    await expect(page.locator(`#dcf-bar-${i} title`), `${y.year}`).toContainText(`${y.year}: free cash flow ${money(y.fcf)}`);
  }
  await expect(page.locator("#dcf-tv-value")).toContainText(money(want.terminalValue));
  await expect(page.locator("#dcf-bridge-ev")).toContainText(money(want.enterpriseValue));
  await expect(page.locator("#dcf-bridge-equity")).toContainText(money(want.equityValue));
  // With no shares, the grid's centre is the model's own equity value.
  await expect(page.locator("#dcf-cell-2-2 text")).toHaveText(money(want.equityValue));
}

/** Each year's statement panel, opened by its bar: revenue, operating income and free cash flow. */
async function expectPanels(page: Page, want: DcfExpected): Promise<void> {
  for (const [i, y] of want.years.entries()) {
    await page.locator(`#dcf-bar-${i}`).click();
    await expect(page.locator("#dcf")).toContainText(`${y.year} free cash flow, built up`);
    await expect(page.locator("#dcf-st-revenue"), `${y.year} revenue`).toContainText(money(y.revenue));
    await expect(page.locator("#dcf-st-ebit"), `${y.year} operating income`).toContainText(money(y.ebit));
    await expect(page.locator("#dcf-st-fcf"), `${y.year} free cash flow`).toContainText(money(y.fcf));
  }
}

/** The linked case with the inputs the text now has. */
async function caseNow(page: Page): Promise<DcfCase> {
  const wacc = bp((await line(page, "wacc ")).replace(/^wacc /, ""));
  const growth = (await line(page, "revenue growth ")).replace(/^revenue growth /, "").split(" ").map(bp);
  return { ...linked, inputs: { ...linked.inputs, wacc, growth } };
}

/** Drags a handle by `dy` pixels in a set number of pointer moves, once it has stopped moving. */
async function drag(page: Page, target: Locator, dy: number, steps = 12): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await waitForSettled(target);
  const from = await center(target);
  await dragInSteps(page, from, { x: from.x, y: from.y + dy }, steps);
}

/** Only one line of the text changed, and it starts with `start`. */
function expectOnlyLine(before: string, after: string, start: string): void {
  const was = before.split("\n");
  const now = after.split("\n");
  expect(now.length).toBe(was.length);
  const changed = now.filter((l, i) => l !== was[i]);
  expect(changed).toHaveLength(1);
  expect(changed[0]!.startsWith(start)).toBe(true);
}

async function expectProject(page: Page, want: ExpectedProject): Promise<void> {
  await expect(page.locator("#npv-value-npv")).toHaveText(shown(want.npv));
  await expect(page.locator("#npv-value-irr")).toHaveText(want.irrs.join(", "));
  await expect(page.locator("#npv-value-payback")).toHaveText(`${want.payback} years`);
  await expect(page.locator("#npv-value-discounted-payback")).toHaveText(`${want.discountedPayback} years`);
  for (const [i, [year]] of OVEN_FLOWS.entries()) await expect(page.locator(`#npv-row-${year}-1`)).toHaveText(shown(want.presentValues[i]!));
}

test.describe("a DCF on a full year of books", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("the year's DCF, a project and the loan match the goldens, before and after dragging the WACC and a year's growth", async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openYear(page);

    // Typed below the books, as a reader would add them.
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText(ADDED);
    await expect.poll(() => text(page)).toContain(`${linked.text}show dcf\n`);
    await expect(page.locator("#dcf svg").first()).toBeVisible();
    await expect(page.locator("#npv svg")).toBeVisible();
    await expect(page.locator("#status")).toHaveText("No problems");
    // The book follows its loan's schedule, so the loan has nothing to say.
    const codes = await page.evaluate(() => window.__editor.analysis().findings.map((f) => f.code));
    expect(codes).not.toContain("loan-mismatch");

    // The DCF, against the goldens for the year as written.
    await expect(page.locator("#dcf")).toContainText("Base year 2026 from the Sunrise Bakery book");
    let want = expectedDcf(linked, base);
    await expectDcf(page, want);
    await expectPanels(page, want);

    // Drag the WACC up: only its line changes, and every figure follows the goldens for the new rate.
    let before = await text(page);
    await drag(page, handle(page, "wacc"), -40);
    await expect.poll(() => line(page, "wacc ")).not.toBe("wacc 11.25%");
    expectOnlyLine(before, await text(page), "wacc ");
    let now = await caseNow(page);
    expect(now.inputs.wacc).toBeGreaterThan(1125);
    want = expectedDcf(now, base);
    await expectDcf(page, want);

    // Drag the third year's growth up: that year and the ones after it move, and only the revenue line changes.
    before = await text(page);
    await drag(page, handle(page, "growth.2"), -30);
    await expect.poll(() => line(page, "revenue growth ")).not.toBe("revenue growth 12% 10% 8% 6% 4%");
    expectOnlyLine(before, await text(page), "revenue growth ");
    now = await caseNow(page);
    expect(now.inputs.growth[2]).toBeGreaterThan(800);
    expect(now.inputs.growth.filter((_, i) => i !== 2)).toEqual([1200, 1000, 600, 400]);
    want = expectedDcf(now, base);
    await expectDcf(page, want);
    await expectPanels(page, want);

    // A free cash flow bar opens its build-up beside the base year from the book, and leads to the book's cash flow statement.
    await page.locator("#dcf-bar-0").click();
    await expect(page.locator("#dcf")).toContainText("2026, from the book");
    await expect(page.locator("#dcf-st-fcf")).toContainText(money(want.years[0]!.fcf));
    const statement = page.locator("section#cash-flow");
    const lit = statement.locator('[id^="cf-adj-"] > rect[fill="#e3effb"]');
    await expect(lit).toHaveCount(0);
    const da = page.locator("#dcf-st-da");
    await da.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await da.hover();
    await expect.poll(() => lit.count()).toBeGreaterThan(0);
    await page.locator("#dcf-st-capex").hover();
    await expect(statement.locator('#cf-total-investing > rect[fill="#e3effb"]')).toHaveCount(1);

    // The project: NPV, IRR and both paybacks, then a year's bar dragged and checked again.
    await page.mouse.move(0, 0);
    await expect(page.locator("#npv")).toContainText("Second oven: net present value");
    await expectProject(page, projectFigures({ name: "Second oven", rate: 900, flows: OVEN_FLOWS, note: "" }));
    before = await text(page);
    await drag(page, page.locator("#npv-bar-2028 rect").nth(1), -30);
    await expect.poll(async () => /\n {2}2028\s+([\d,]+)\n/.exec(await text(page))?.[1]).not.toBe("16,000");
    expectOnlyLine(before, await text(page), "  2028");
    const flow2028 = cents(/\n {2}2028\s+([\d,]+)\n/.exec(await text(page))![1]!);
    await expectProject(page, projectFigures({ name: "Second oven", rate: 900, flows: OVEN_FLOWS.map(([y, c]) => [y, y === 2028 ? flow2028 : c]), note: "" }));

    // The loan schedule, by calendar year, with its portions at the year's end.
    const loan = page.locator("#loan");
    await loan.evaluate((el) => el.scrollIntoView());
    await expect(page.locator("#loan-caption")).toHaveText(`6,000.00 at 6%: 36 monthly payments of ${bankLoan.payment} from Feb 3, 2026`);
    const end = bankLoan.atBookEnd;
    await expect(page.locator("#loan-portions text")).toHaveText(`At Dec 31, 2026: balance ${end.balance}, current portion ${end.current}, long-term portion ${end.longTerm}`);
    await loan.locator("[data-entrypad-grain=payment]").click();
    for (const [k, r] of bankLoan.rows.entries()) {
      for (const [i, v] of [r.opening, r.payment, r.interest, r.principal, r.closing].entries()) {
        await expect(page.locator(`#loan-row-${k + 1}-${i}`)).toHaveText(v);
      }
    }
    await expect(page.locator("#loan-total-1")).toHaveText(bankLoan.totalInterest);
    expect(errors).toEqual([]);
  });
});

test.describe("a DCF on a full year of books, on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  /** A visual's drawing fits the screen's width. */
  const fits = async (page: Page, selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!;
    expect(box.x, selector).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, selector).toBeLessThanOrEqual(390);
  };

  test("the DCF, the project and the loan fit the screen and match the goldens, and a finger drag on the WACC is checked again", async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openYear(page);
    await page.evaluate((added) => window.__editor.setText(`${window.__editor.text()}${added}`), ADDED);
    await expect(page.locator("#dcf svg").first()).toBeVisible();
    await fits(page, "#dcf svg");
    await fits(page, "#npv svg");
    await fits(page, "#loan svg");
    await expectDcf(page, expectedDcf(linked, base));
    await expect(page.locator("#npv-value-npv")).toHaveText("711.32");
    // The narrow layout words the portions more briefly.
    await expect(page.locator("#loan-portions text")).toHaveText(`Dec 31, 2026: current ${bankLoan.atBookEnd.current}, long-term ${bankLoan.atBookEnd.longTerm}`);

    const wacc = handle(page, "wacc");
    await wacc.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await waitForSettled(wacc);
    const finger = await Finger.on(page);
    const from = await center(wacc);
    await finger.down(from);
    await finger.glide(from, { x: from.x, y: from.y - 40 });
    await finger.up();
    await expect.poll(() => line(page, "wacc ")).not.toBe("wacc 11.25%");
    await expectDcf(page, expectedDcf(await caseNow(page), base));
    await fits(page, "#dcf svg");
    expect(errors).toEqual([]);
  });
});
