import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import lz from "lz-string";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

/**
 * The finance and intermediate packs' visuals outside the visuals page:
 * drawn by `show` name in the editor (drags write back into the text), the
 * embed player and Markdown. Figures are checked against the independent
 * goldens.
 */

const examples = new URL("../../../examples/", import.meta.url);
const projectsText = readFileSync(new URL("projects.entrypad", examples), "utf8").replace(/\r\n/g, "\n");
const yearBook = readFileSync(new URL("sunrise-bakery-2026.entrypad", examples), "utf8").replace(/\r\n/g, "\n");
const copperline = readFileSync(new URL("copperline-fabrication-2027.entrypad", examples), "utf8").replace(/\r\n/g, "\n");
const copperlineExpected = JSON.parse(readFileSync(new URL("copperline-fabrication-2027.expected.json", examples), "utf8")) as {
  bond: { price: string };
  contracts: { name: string; obligations: { allocated: string }[] }[];
  deferredTax: { currentTax: string };
};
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

/** A model on its own, not linked to the book. */
const MODEL = `model "Shop DCF" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
wacc 9%
terminal growth 2.5%
show dcf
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
  await page.goto("/editor/?example=blank&year=2026");
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
  await page.evaluate((t) => window.__editor.setText(t), text);
  // A phone shows one pane at a time: the visuals have a tab of their own.
  if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").click();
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
    // Every visual has drawn the new text, so the squiggle is where it will stay.
    await expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
    await expect(page.locator("#dx-project")).toHaveCount(1);
  });

  test("a keystroke outside a model's block redraws neither the DCF nor the npv, and one inside a block redraws only its own", async ({ page }) => {
    const book = `book "Shop" period 2026-01-01..2026-12-31\n\nJan 2 Owner invests\n  Cash             5,000\n    Common Stock   5,000\n`;
    await openEditor(page, `${book}\n${MODEL}\n${OVEN}`);
    await expect(page.locator("#dcf svg").first()).toBeVisible();
    await expect(page.locator("#npv svg")).toBeVisible();
    // The two pack visuals' draws: the book's own visuals redraw for a change to the book, as they should.
    const renders = async () => {
      const { dcf, npv } = await page.evaluate(() => window.__editor.renders());
      return { dcf, npv };
    };
    /** Replaces the characters of `find` from `from` to `to` by typing `keys`, as a reader would. */
    const typeOver = async (find: string, from: number, to: number, keys: string) => {
      await page.evaluate(
        ([f, a, b]) => {
          const at = window.__editor.text().indexOf(f);
          window.__editor.select(at + a, at + b);
        },
        [find, from, to] as const,
      );
      await page.keyboard.type(keys);
    };
    // Until every visual, out of sight or not, has drawn the text as it now reads: a redraw would have happened by then.
    // Then until neither visual is still drawing: an animation counts every frame it draws, and one still running
    // would count against the next step.
    const settle = async () => {
      await expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
      let last = "";
      await expect
        .poll(
          async () => {
            const now = JSON.stringify(await renders());
            const still = now === last;
            last = now;
            return still;
          },
          { intervals: [400] },
        )
        .toBe(true);
    };
    await settle();
    const start = await renders();
    expect(start.dcf).toBeGreaterThan(0);
    expect(start.npv).toBeGreaterThan(0);

    // An amount in the book: the entry no longer balances, so the book and its findings change.
    await typeOver("Cash             5,000", 17, 17, "1");
    await expect.poll(() => editorText(page)).toContain("Cash             15,000");
    // A line above everything, which moves both blocks down the text.
    await typeOver("", 0, 0, "; A note\n");
    await expect.poll(() => editorText(page)).toMatch(/^; A note\n/);
    await settle();
    expect(await renders()).toEqual(start);

    // The DCF's WACC: only the DCF redraws.
    await typeOver("wacc 9%", 5, 6, "8");
    await expect.poll(async () => (await renders()).dcf).toBeGreaterThan(start.dcf!);
    await settle();
    const afterModel = await renders();
    expect(afterModel.npv).toBe(start.npv);
    // The project's rate: only the npv redraws.
    await typeOver("rate 9%", 5, 6, "8");
    await expect.poll(async () => (await renders()).npv).toBeGreaterThan(start.npv!);
    await settle();
    expect((await renders()).dcf).toBe(afterModel.dcf);

    // A key press in each, with both blocks moved since they were last drawn afresh, writes back to the right place.
    const before = await editorText(page);
    await typeOver("", 0, 0, "; Another note\n");
    await expect.poll(() => editorText(page)).toBe(`; Another note\n${before}`);
    await page.locator('#dcf [data-entrypad-handle="wacc"]').focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => editorText(page)).toBe(`; Another note\n${before}`.replace("wacc 8%", "wacc 8.1%"));
    await handle(page, "rate").focus();
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => editorText(page)).toBe(`; Another note\n${before}`.replace("wacc 8%", "wacc 8.1%").replace("rate 8%", "rate 8.25%"));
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
    // 8.25%, in millionths.
    expect(rate).toBe(82_500);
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

test.describe("intermediate visuals in the editor and the embed player", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });
  const section = (page: Page, name: string) => page.locator(`section#${name}`);

  test("the full year draws a lease, the bond, deferred tax and a contract with the goldens' figures, and no id twice", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openEditor(page, copperline);
    for (const name of ["lease", "bond", "deferred-tax", "contract"]) await expect(section(page, name).locator("svg").first()).toBeVisible();
    await expect(section(page, "lease")).toContainText("Workshop on Foundry Road: lease schedule");
    await expect(section(page, "bond")).toContainText(copperlineExpected.bond.price);
    await expect(section(page, "deferred-tax")).toContainText(copperlineExpected.deferredTax.currentTax);
    await expect(section(page, "contract")).toContainText(copperlineExpected.contracts[0]!.obligations[0]!.allocated);
    // Each section is a named region, and the contracts have a menu to pick between them.
    await expect(page.getByRole("region", { name: "Lease schedule" })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Contract revenue" })).toHaveCount(1);
    await expect(page.locator("#contract-pick option")).toHaveText(copperlineExpected.contracts.map((c) => c.name));
    // The book follows every schedule, so none of the four draws a squiggle.
    for (const name of ["lease", "bond", "deferred-tax", "contract"]) await expect(section(page, name).locator("[data-entrypad-layer='diagnostics']")).toHaveCount(0);
    expect(await repeatedIds(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a key press on each visual rewrites only the value it changes", async ({ page }) => {
    await openEditor(page, copperline);
    const press = async (name: string, handleName: string, key: string) => {
      const target = section(page, name).locator(`[data-entrypad-handle="${handleName}"]`).first();
      await target.scrollIntoViewIfNeeded();
      await target.focus();
      await page.keyboard.press(key);
    };
    const leaseRate = (text: string) => text.replace("rate 6% from 2027-01-01", "rate 6.25% from 2027-01-01");
    await press("lease", "rate", "ArrowUp");
    await expect.poll(() => editorText(page)).toBe(leaseRate(copperline));
    await press("bond", "yield", "ArrowUp");
    await expect.poll(() => editorText(page)).toBe(leaseRate(copperline).replace("yield 7%", "yield 7.25%"));
    await press("deferred-tax", "rate-base", "ArrowUp");
    await expect.poll(() => editorText(page)).toBe(leaseRate(copperline).replace("yield 7%", "yield 7.25%").replace("\nrate 21%\n", "\nrate 22%\n"));
    await press("contract", "price", "ArrowRight");
    const price = /contract "Dockside gantry" price ([\d,]+) from/;
    await expect.poll(async () => price.exec(await editorText(page))![1]).not.toBe("96,000");
    const after = (await editorText(page)).replace(price, 'contract "Dockside gantry" price 96,000 from');
    expect(after).toBe(leaseRate(copperline).replace("yield 7%", "yield 7.25%").replace("\nrate 21%\n", "\nrate 22%\n"));
  });

  test("their export menus name the file for what they draw, and offer a GIF of the month only for those that follow the entries", async ({ page }) => {
    await openEditor(page, copperline);
    await section(page, "lease").locator(".export summary").click();
    await expect(section(page, "lease").locator(".export-gif")).toHaveCount(1);
    const [download] = await Promise.all([page.waitForEvent("download"), section(page, "lease").locator(".export-svg").click()]);
    expect(download.suggestedFilename()).toBe("workshop-on-foundry-road-lease-schedule.svg");
    await section(page, "contract").locator(".export summary").click();
    await expect(section(page, "contract").locator(".export-gif, .export-gif-link")).toHaveCount(0);
  });

  test("the indirect cash flow statement names deferred tax and the operating lease's noncash cost on lines of their own", async ({ page }) => {
    await openEditor(page, copperline.replace("show cash-flow\n", "show cash-flow: indirect\n"));
    const statement = page.locator("#cash-flow");
    await expect(statement).toContainText("Deferred income taxes");
    await expect(statement).toContainText("Noncash lease expense");
    await expect(statement).not.toContainText("Operating Lease Right-of-Use Asset");
  });

  test("a line typed above everything redraws none of the four, and a contract's hint stays under its title", async ({ page }) => {
    // The stairs' bonus has two outcomes but names the expected value, so the contract has a hint.
    const hinted = copperline.replace('variable "Early finish bonus" 2,000 70%', 'variable "Early finish bonus" 2,000 70% method expected-value');
    await openEditor(page, hinted);
    await page.locator("#contract-pick").selectOption({ label: "Mill stairs and railings" });
    await expect(page.locator("#dx-contract")).toHaveCount(1);
    for (const name of ["lease", "bond", "deferred-tax", "contract"]) await expect(section(page, name).locator("svg").first()).toBeVisible();
    const renders = () => page.evaluate(() => window.__editor.renders());
    // Until every visual, out of sight or not, has drawn the text as it now reads: a redraw would have happened by then.
    const settle = () => expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
    await settle();
    const start = await renders();
    for (const name of ["lease", "bond", "deferred-tax", "contract"]) expect(start[name], name).toBeGreaterThan(0);
    // Typed as a reader would, at the start of the text.
    await page.evaluate(() => window.__editor.select(0, 0));
    await page.keyboard.type("; A note above everything\n");
    await expect.poll(() => editorText(page)).toMatch(/^; A note above everything\n/);
    await settle();
    const after = await renders();
    for (const name of ["lease", "bond", "deferred-tax", "contract"]) expect(after[name], name).toBe(start[name]);
    await expect(page.locator("#dx-contract")).toHaveCount(1);
  });

  test("the embed player draws a lease stepping through the entries, and a contract without", async ({ page }) => {
    await page.goto(embedUrl(copperline, "?visual=lease"));
    await page.waitForFunction(() => window.__embed !== undefined);
    await expect(page.locator(".visual")).toContainText("Workshop on Foundry Road: lease schedule");
    await expect(page.locator("nav.steps")).toHaveCount(1);
    await page.goto("about:blank");
    await page.goto(embedUrl(copperline, "?visual=contract"));
    await page.waitForFunction(() => window.__embed !== undefined);
    await expect(page.locator(".visual")).toContainText("Dockside gantry");
    await expect(page.locator("nav.steps")).toHaveCount(0);
    await expect(page.locator("[data-entrypad-layer='diagnostics']")).toHaveCount(0);
  });
});

test("the components reference documents the finance, intermediate and managerial visuals", async ({ page }) => {
  await page.goto("/docs/components/");
  await expect(page.locator("h1")).toHaveText("Entrypad components");
  await expect(page.locator(".contents")).toContainText("Finance visuals");
  await expect(page.locator(".contents")).toContainText("Intermediate visuals");
  await expect(page.locator(".contents")).toContainText("Managerial visuals");
  for (const name of ["ProjectCashFlows", "Dcf", "LoanSchedule", "LeaseSchedule", "BondSchedule", "DeferredTax", "ContractRevenue"]) {
    await expect(page.locator(`h3#${name.toLowerCase()}`), name).toHaveText(name);
  }
  // The managerial visuals are in a table, with a link to the pack's reference for what each draws.
  const managerial = page.locator("table").filter({ hasText: "CvpChart" }).first();
  for (const name of ["CvpChart", "MasterBudget", "FlexibleBudget", "JobCostFlow", "VarianceAnalysis"]) await expect(managerial, name).toContainText(name);
  await expect(page.locator('.reference a[href="/docs/managerial/"]')).toHaveText("managerial pack's reference");
  await expect(page.locator("main, body").first()).toContainText("Exporting a visual");
  await expect(page.locator("body")).not.toContainText("not-on-site");
});

test.describe("managerial visuals in the editor between keystrokes", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("a line typed above every managerial block redraws none of the five visuals", async ({ page }) => {
    const read = (name: string) => readFileSync(new URL(name, examples), "utf8").replace(/\r\n/g, "\n");
    await openEditor(page, [read("cedar-and-pine-cabinetry.entrypad"), read("cvp.entrypad"), read("budgets.entrypad"), read("variances.entrypad")].join("\n"));
    const names = ["cvp", "budget", "flexible-budget", "job-costs", "variances"];
    for (const name of names) await expect(page.locator(`#${name} svg`).first()).toBeVisible();
    const renders = () => page.evaluate(() => window.__editor.renders());
    // Until every visual, out of sight or not, has drawn the text as it now reads: a redraw would have happened by then.
    const settle = () => expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
    await settle();
    const start = await renders();
    for (const name of names) expect(start[name], name).toBeGreaterThan(0);
    // Typed as a reader would, at the start of the text.
    await page.evaluate(() => window.__editor.select(0, 0));
    await page.keyboard.type("; A note above everything\n");
    await expect.poll(() => editorText(page)).toMatch(/^; A note above everything\n/);
    await settle();
    const after = await renders();
    for (const name of names) expect(after[name], name).toBe(start[name]);
  });
});
