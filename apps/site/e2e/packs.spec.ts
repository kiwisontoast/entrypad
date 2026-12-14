import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import lz from "lz-string";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

/**
 * The finance pack's visuals outside the visuals page: drawn by `show`
 * name in the editor (drags write back into the text), the embed player
 * and Markdown. Figures are checked against the independent goldens.
 */

const examples = new URL("../../../examples/", import.meta.url);
const projectsText = readFileSync(new URL("projects.entrypad", examples), "utf8").replace(/\r\n/g, "\n");
const yearBook = readFileSync(new URL("sunrise-bakery-2026.entrypad", examples), "utf8").replace(/\r\n/g, "\n");
const expected = JSON.parse(readFileSync(new URL("projects.expected.json", examples), "utf8")) as { projects: { name: string; npv: string; irrs: string[] }[] };
const golden = (name: string) => expected.projects.find((p) => p.name === name)!;
/** A golden NPV as the visual shows it: negatives in parentheses. */
const shown = (npv: string) => (npv.startsWith("-") ? `(${npv.slice(1)})` : npv);

const OVEN = `project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv
`;

/** A project whose cash flows change sign twice: two IRRs, and a hint on its project line. */
const QUARRY = `project "Quarry extension" rate 8%
  2026  -50,000
  2027   40,000
  2028   40,000
  2029  -20,000
show npv
`;

/** A model linked to the full-year book, as on the visuals page's DCF section. */
const LINKED = `model "Sunrise Bakery, five years out" years 2027..2031
base-year from book "Sunrise Bakery"
revenue growth 12% 10% 8% 6% 4%
operating-margin 30% 31% 32% 32.5%
tax 21%
d&a 2.5% of revenue
capex 3% of revenue
working-capital 1.5% of revenue
wacc 11.25%
terminal growth 3%
net-debt -71,157.17
`;

async function openEditor(page: Page, text: string): Promise<void> {
  await page.goto("/editor/?example=blank");
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__editor !== undefined);
  await page.evaluate((t) => window.__editor.setText(t), text);
}

const editorText = (page: Page) => page.evaluate(() => window.__editor.text());
const handle = (page: Page, name: string) => page.locator(`#npv [data-entrypad-handle="${name}"]`);
const npvValue = (page: Page) => page.locator("#npv-value-npv");

/** The ids used more than once on the page. */
const repeatedIds = (page: Page) =>
  page.evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    return [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  });

test.describe("finance visuals in the editor", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("draws show npv with the goldens' figures, and a menu picks among the file's projects", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openEditor(page, projectsText);
    await expect(page.locator("#npv svg")).toBeVisible();
    await expect(page.locator("#npv")).toContainText("Second oven: net present value");
    await expect(npvValue(page)).toHaveText(shown(golden("Second oven").npv));
    await expect(page.locator("#npv-value-irr")).toHaveText(golden("Second oven").irrs.join(", "));

    const names = expected.projects.map((p) => p.name);
    await expect(page.locator("#npv-pick option")).toHaveText(names);
    for (const name of ["Delivery van", "Quarry extension"]) {
      await page.locator("#npv-pick").selectOption({ label: name });
      await expect(page.locator("#npv")).toContainText(`${name}: net present value`);
      await expect(npvValue(page)).toHaveText(shown(golden(name).npv));
    }
    expect(errors).toEqual([]);
  });

  test("the arrow keys and a drag write only the changed value into the text", async ({ page }) => {
    await openEditor(page, OVEN);
    await handle(page, "flow-1").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => editorText(page)).toBe(OVEN.replace("  2027   14,000", "  2027   14,100"));
    await expect(handle(page, "flow-1")).toBeFocused();

    await handle(page, "rate").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => editorText(page)).toContain('project "Second oven" rate 9.25%');

    const bar = page.locator("#npv-bar-2028 rect").nth(1);
    await bar.scrollIntoViewIfNeeded();
    const from = await center(bar);
    await mouseDrag(page, from, { x: from.x, y: from.y - 30 });
    await expect.poll(async () => /2028\s+([\d,]+)/.exec(await editorText(page))![1]).not.toBe("16,000");
    const after = await editorText(page);
    expect(after.replace(/2028\s+[\d,]+/, "2028   16,000")).toBe(OVEN.replace("14,000", "14,100").replace("rate 9%", "rate 9.25%"));
  });

  test("text typed into a project redraws it, and a hint shows as a squiggle under its title", async ({ page }) => {
    await openEditor(page, OVEN);
    await page.evaluate(() => window.__editor.setText(window.__editor.text().replace("  2030   12,000", "  2030  -60,000")));
    await expect(page.locator("#npv-bar-2030")).toContainText("(60,000)");
    await expect(page.locator("#dx-project")).toHaveCount(1);
  });

  test("a project's hint stays under its title after an edit above the project", async ({ page }) => {
    await openEditor(page, QUARRY);
    await expect(page.locator("#dx-project")).toHaveCount(1);
    await page.evaluate(() => window.__editor.setText(`; A note above the project, long enough to move it well down the text\n${window.__editor.text()}`));
    await expect.poll(() => editorText(page)).toContain("A note above");
    // Long enough for the visual to have redrawn, had it been going to.
    await page.waitForTimeout(600);
    await expect(page.locator("#dx-project")).toHaveCount(1);
  });

  test("its export menu saves an SVG and a PNG, and offers no GIF of the month", async ({ page }) => {
    await openEditor(page, OVEN);
    await page.locator("#npv .export summary").click();
    await expect(page.locator("#npv .export-gif, #npv .export-gif-link")).toHaveCount(0);
    const save = async (button: string) => {
      const [download] = await Promise.all([page.waitForEvent("download"), page.locator(`#npv .${button}`).click()]);
      return { name: download.suggestedFilename(), bytes: readFileSync((await download.path())!) };
    };
    const svg = await save("export-svg");
    expect(svg.name).toBe("second-oven-net-present-value.svg");
    const markup = svg.bytes.toString("utf8");
    expect(markup).toContain(golden("Second oven").npv);
    expect(markup).not.toContain("dx-project");
    const png = await save("export-png");
    expect(png.name).toBe("second-oven-net-present-value.png");
    expect(png.bytes.subarray(1, 4).toString()).toBe("PNG");
  });

  test("a book with no project draws no npv section", async ({ page }) => {
    await page.goto("/editor/");
    await page.waitForFunction(() => window.__editor !== undefined);
    await expect(page.locator("#t-cash")).toBeVisible();
    await expect(page.locator("#npv")).toHaveCount(0);
  });

  test("the full-year book, its loan, a DCF model and a project on one page share no element ids", async ({ page }) => {
    await openEditor(page, `${yearBook}\n${LINKED}\n${OVEN}`);
    await expect(page.locator("#npv svg")).toBeVisible();
    await expect(page.locator("#dcf svg").first()).toBeVisible();
    await expect(page.locator("#loan svg").first()).toBeVisible();
    await expect(page.locator("#cash-flow svg")).toBeVisible();
    expect(await repeatedIds(page)).toEqual([]);
  });
});

test.describe("the DCF and loan schedule in the editor", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("the full-year book draws its loan schedule, and a key press rewrites only the loan line", async ({ page }) => {
    await page.goto("/editor/?example=bakery-2026");
    await page.waitForFunction(() => window.__editor !== undefined);
    await expect(page.locator("#loan")).toContainText("Bank loan: loan schedule");
    const before = await editorText(page);
    await page.locator('#loan [data-entrypad-handle="principal"]').focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => editorText(page)).toBe(before.replace("principal 6,000 rate", "principal 6,010 rate"));
    await page.locator("#loan .export summary").click();
    // A loan follows the entries, so its GIF of the month is offered.
    await expect(page.locator("#loan .export-gif")).toHaveCount(1);
  });

  test("a model below the book draws the DCF, and a key press rewrites only its wacc line", async ({ page }) => {
    await openEditor(page, `${yearBook}\n${LINKED}`);
    await expect(page.locator("#dcf svg").first()).toBeVisible();
    const before = await editorText(page);
    await page.locator('#dcf [data-entrypad-handle="wacc"]').focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => editorText(page)).toBe(before.replace("wacc 11.25%", "wacc 11.35%"));
    await page.locator("#dcf .export summary").click();
    await expect(page.locator("#dcf .export-gif")).toHaveCount(0);
  });

  test("the embed player draws a loan and steps through the entries", async ({ page }) => {
    await page.goto(embedUrl(yearBook, "?visual=loan"));
    await page.waitForFunction(() => window.__embed !== undefined);
    await expect(page.locator(".visual")).toContainText("Bank loan: loan schedule");
    await expect(page.locator("nav.steps")).toHaveCount(1);
  });
});

async function allowClipboard(context: BrowserContext) {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
}

const embedUrl = (text: string, query = "") => `/embed/${query}#v1:${lz.compressToEncodedURIComponent(text)}`;

test.describe("finance visuals in the embed player", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("the editor's embed link shows the npv when it is the file's first show line", async ({ page, context }) => {
    await allowClipboard(context);
    await openEditor(page, OVEN);
    await page.locator("#copy-embed").click();
    await expect(page.locator("#share-status")).toContainText("copied");
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toContain("/embed/?visual=npv#v2:");
    await page.goto(link);
    await page.waitForFunction(() => window.__embed !== undefined);
    await expect(npvValue(page)).toHaveText(shown(golden("Second oven").npv));
  });

  test("draws the project a show line names, with no squiggles and no entry stepping, and drags change only what this viewer sees", async ({ page }) => {
    await page.goto(embedUrl(`${projectsText}\nshow npv: Delivery van\n`, "?visual=npv"));
    await page.waitForFunction(() => window.__embed !== undefined);
    // The first show npv line is under the Second oven.
    await expect(page.locator(".visual")).toContainText("Second oven: net present value");
    // A new hash alone doesn't reload the page.
    await page.goto("about:blank");
    await page.goto(embedUrl(projectsText.replace(/show npv/g, "show npv: Delivery van"), "?visual=npv"));
    await page.waitForFunction(() => window.__embed !== undefined);
    await expect(page.locator(".visual")).toContainText("Delivery van: net present value");
    await expect(npvValue(page)).toHaveText(shown(golden("Delivery van").npv));
    await expect(page.locator("[data-entrypad-layer='diagnostics']")).toHaveCount(0);
    await expect(page.locator("nav.steps")).toHaveCount(0);

    await page.locator("[data-entrypad-handle='rate']").focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#npv-handle-rate")).toContainText("8.25%");
    await expect(npvValue(page)).not.toHaveText(shown(golden("Delivery van").npv));
    const rate = await page.evaluate(() => (window.__embed.models().find((m) => m.name === "Delivery van")!.data as { rate: number }).rate);
    expect(rate).toBe(825);
  });
});

test.describe("finance visuals in Markdown", () => {
  test("read as finished figures without any script, and come alive with it", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/markdown/?finance&static");
    await page.waitForFunction(() => window.__markdown !== undefined);
    const figure = page.locator("figure.entrypad [data-visual='npv']");
    await expect(figure).toContainText("Second oven: net present value");
    await expect(figure).toContainText(golden("Second oven").npv);
    await expect(figure.locator("[data-entrypad-handle]")).toHaveCount(0);

    await page.goto("/markdown/?finance");
    await page.waitForFunction(() => window.__markdown !== undefined);
    expect(await page.evaluate(() => window.__markdown.live)).toBe(1);
    await page.locator("[data-entrypad-handle='rate']").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#npv-handle-rate")).toContainText("9.25%");
    await expect(npvValue(page)).not.toHaveText(golden("Second oven").npv);
    expect(errors).toEqual([]);
  });
});

test.describe("finance visuals on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  const fits = async (page: Page, selector: string) => {
    const box = (await page.locator(selector).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  };

  test("the editor fits the npv to the screen, and a finger drag writes back", async ({ page }) => {
    await openEditor(page, OVEN);
    await expect(page.locator("#npv svg")).toBeVisible();
    await fits(page, "#npv svg");
    const rate = handle(page, "rate");
    await rate.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    const from = await center(rate);
    await finger.down(from);
    await finger.glide(from, { x: from.x + 40, y: from.y });
    await finger.up();
    await expect.poll(() => editorText(page)).not.toContain("rate 9%\n");
    expect(await editorText(page)).toMatch(/project "Second oven" rate \d+(\.\d+)?%/);
  });

  test("the embed and Markdown fit the screen", async ({ page }) => {
    await page.goto(embedUrl(OVEN, "?visual=npv"));
    await page.waitForFunction(() => window.__embed !== undefined);
    await fits(page, ".visual svg");
    await page.goto("/markdown/?finance");
    await page.waitForFunction(() => window.__markdown !== undefined);
    await fits(page, "figure.entrypad svg");
  });
});

test("the components reference leaves the finance visuals out until the finance pack is published", async ({ page }) => {
  await page.goto("/docs/components/");
  await expect(page.locator("h1")).toHaveText("Entrypad components");
  await expect(page.locator("main, body").first()).toContainText("Exporting a visual");
  await expect(page.locator("body")).not.toContainText("ProjectCashFlows");
  await expect(page.locator("body")).not.toContainText("not-on-site");
});
