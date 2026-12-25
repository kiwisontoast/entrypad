import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import lz from "lz-string";

// Accessibility (WCAG 2.2 AA). Each test states the behaviour a keyboard or
// screen reader user needs.

const example = (file: string) => readFileSync(new URL(`../../../examples/${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const bakery = example("sunrise-bakery.entrypad");
const embedUrl = (visual: string) => `/embed/?visual=${visual}#v1:${lz.compressToEncodedURIComponent(bakery)}`;

/** The full-year book with its loan, a DCF model linked to it and a project: every finance visual. */
const financeFile = `${example("sunrise-bakery-2026.entrypad")}show loan

model "Sunrise Bakery, five years out" years 2027..2031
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
show dcf

project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv
`;

async function openEditor(page: Page, query = "") {
  await page.goto(`/editor/${query}`);
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__editor !== undefined);
  await page.waitForTimeout(300);
}
const text = (page: Page) => page.evaluate(() => window.__editor.text());
const focusIsLost = (page: Page) => page.evaluate(() => document.activeElement === document.body || document.activeElement === null);
const focusedTitle = (page: Page) => page.evaluate(() => document.activeElement?.querySelector(":scope > title")?.textContent ?? "");
const focused = (page: Page, attribute: string) => page.evaluate((a) => document.activeElement?.getAttribute(a) ?? null, attribute);

/** Scrolls the landing page top to bottom, so every island mounts. */
async function mountLanding(page: Page) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  // The page grows as its figures mount, so its height is read again at each step.
  for (let y = 0; y < (await page.evaluate(() => document.documentElement.scrollHeight)); y += 400) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(40);
  }
  // The pack galleries load their code as they come near.
  await page.locator("#managerial-gallery svg").first().waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** Tabs through the page and returns any stop inside a drawing that has no role. */
async function ghostStops(page: Page, presses: number) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const ghosts: string[] = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press("Tab");
    const g = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return "END";
      return e instanceof SVGElement && !e.getAttribute("role") ? `<${e.tagName}> ${(e.textContent ?? "").slice(0, 30)}` : "";
    });
    if (g === "END") break;
    if (g) ghosts.push(g);
  }
  return ghosts;
}

/**
 * Tabs through one section of the page, from its start until the focus
 * leaves it, and returns the stops inside its drawing that lack a role or an
 * accessible name, with the number of stops it made.
 */
async function ghostStopsIn(page: Page, section: string, presses = 300) {
  // A section can take the focus from a script only, so the next Tab goes to its first control.
  await page.locator(section).evaluate((el) => {
    el.setAttribute("tabindex", "-1");
    (el as HTMLElement).focus();
  });
  const ghosts: string[] = [];
  let stops = 0;
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press("Tab");
    const g = await page.evaluate((sel) => {
      const e = document.activeElement;
      if (!e || !document.querySelector(sel)!.contains(e)) return "OUT";
      if (!(e instanceof SVGElement)) return "";
      const name = (e.getAttribute("aria-label") ?? e.querySelector(":scope > title")?.textContent ?? "").trim();
      return e.getAttribute("role") && name ? "" : `<${e.tagName}${e.id ? ` id="${e.id}"` : ""}> ${(e.textContent ?? "").slice(0, 40)}`;
    }, section);
    if (g === "OUT") break;
    stops++;
    if (g) ghosts.push(g);
  }
  await page.locator(section).evaluate((el) => el.removeAttribute("tabindex"));
  return { ghosts, stops };
}

/** WCAG contrast of a text colour against a rect's fill, blended over the canvas. */
function contrastOn(page: Page, labels: string[]) {
  return page.evaluate((wanted) => {
    const rgb = (c: string) => c.match(/\d+(\.\d+)?/g)!.map(Number).slice(0, 3);
    const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const canvas = hex("#f6f7f9");
    const out: Record<string, number> = {};
    for (const t of document.querySelectorAll("svg text")) {
      const label = t.textContent ?? "";
      if (!wanted.includes(label)) continue;
      const rect = t.previousElementSibling;
      if (!rect || rect.tagName !== "rect") continue;
      const fill = hex(rect.getAttribute("fill")!);
      const o = Number(rect.getAttribute("fill-opacity") ?? 1);
      const bg = fill.map((v, i) => o * v + (1 - o) * canvas[i]!);
      out[label] = Math.round(ratio(rgb(getComputedStyle(t).fill), bg) * 100) / 100;
    }
    return out;
  }, labels);
}

test.describe("keyboard", () => {
  test("the landing page's demo posts a card from the keyboard, and moves on to the next card", async ({ page }) => {
    await page.goto("/");
    const hero = page.locator("#hero-demo");
    await hero.locator("svg").waitFor();
    await expect(hero.locator('[tabindex="0"][role]')).not.toHaveCount(0);
    await hero.locator('[data-entrypad-card="rent"]').focus();
    await page.keyboard.press("Enter");
    // The focus moves to the first account the card can go to.
    await expect.poll(() => focusedTitle(page)).toMatch(/^Post to /);
    await hero.locator('[data-entrypad-account="rent-expense"]').focus();
    await page.keyboard.press("Enter");
    await expect(hero.locator("#hero-t-rent-expense")).toContainText("1,200");
    await expect(hero.locator("#hero-t-cash")).toContainText("8,800");
    await expect.poll(() => focused(page, "data-entrypad-card")).toBe("supplies");
    await expect(hero.locator('[role="status"]')).toContainText("Posted Pay January rent");
  });

  test("the demo's posted amounts move to another account from the keyboard, and Escape puts one back", async ({ page }) => {
    await page.goto("/");
    const hero = page.locator("#hero-demo");
    await hero.locator("svg").waitFor();
    const posting = hero.locator('[data-entrypad-posting="e1:0"]');
    await posting.focus();
    await page.keyboard.press("Enter");
    await expect(posting).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(posting).not.toHaveAttribute("aria-pressed");
    await expect.poll(() => focused(page, "data-entrypad-posting")).toBe("e1:0");
    await page.keyboard.press("Enter");
    await hero.locator('[data-entrypad-account="supplies"]').focus();
    await page.keyboard.press("Enter");
    await expect(hero.locator("#hero-t-supplies")).toContainText("10,000");
    await expect.poll(() => focused(page, "data-entrypad-posting")).toBe("e1:0");
  });

  test("a click on a demo card and then on an account posts it too", async ({ page }) => {
    await page.goto("/");
    const hero = page.locator("#hero-demo");
    await hero.locator("svg").waitFor();
    await hero.locator("#hero-card-supplies").click();
    await hero.locator("#hero-t-supplies").click();
    await expect(hero.locator("#hero-t-supplies")).toContainText("450");
    await expect(hero.locator("#hero-card-supplies")).toHaveCount(0);
  });

  test("no Tab stop inside a drawing on the landing page lacks a role", async ({ page }) => {
    test.setTimeout(120_000);
    await mountLanding(page);
    expect(await ghostStops(page, 140)).toEqual([]);
  });

  test("every Tab stop inside each gallery on the landing page has a role and a name", async ({ page }) => {
    test.setTimeout(180_000);
    await mountLanding(page);
    // Each gallery from its first control to its last, so none sits past the presses the test above makes.
    for (const id of ["#gallery", "#finance-gallery", "#intermediate-gallery", "#managerial-gallery"]) {
      const { ghosts, stops } = await ghostStopsIn(page, id);
      expect(stops, id).toBeGreaterThan(5);
      expect.soft(ghosts, id).toEqual([]);
    }
  });

  test("no Tab stop inside a drawing in the editor lacks a role", async ({ page }) => {
    test.setTimeout(120_000);
    await openEditor(page);
    expect(await ghostStops(page, 160)).toEqual([]);
  });

  test("every Tab stop inside the finance and intermediate drawings in the editor has a role and a name", async ({ page }) => {
    test.setTimeout(240_000);
    await openEditor(page, "?example=blank&year=2026");
    await page.evaluate((t) => window.__editor.setText(t), financeFile);
    for (const id of ["#dcf", "#loan", "#npv"]) await page.locator(`${id} svg`).first().waitFor();
    // A year's build-up opens the DCF's statement panel, whose linked lines take the focus too.
    await page.locator('#dcf [data-entrypad-year="0"]').focus();
    await page.keyboard.press("Enter");
    await page.locator('#dcf [data-entrypad-dcf-link]').first().waitFor();
    for (const id of ["#dcf", "#loan", "#npv"]) {
      const { ghosts, stops } = await ghostStopsIn(page, id);
      expect(stops, id).toBeGreaterThan(2);
      expect.soft(ghosts, id).toEqual([]);
    }
    await page.evaluate((t) => window.__editor.setText(t), example("copperline-fabrication-2027.entrypad"));
    for (const id of ["#lease", "#bond", "#deferred-tax", "#contract"]) {
      await page.locator(`${id} svg`).first().waitFor();
      const { ghosts, stops } = await ghostStopsIn(page, id);
      expect(stops, id).toBeGreaterThan(2);
      expect.soft(ghosts, id).toEqual([]);
    }
  });

  test("every Tab stop inside the managerial drawings in the editor has a role and a name", async ({ page }) => {
    test.setTimeout(240_000);
    await openEditor(page, "?example=blank&year=2026");
    // Each file draws one or two of the five; the fewest stops each visual has.
    for (const [file, sections] of [
      ["cvp.entrypad", { "#cvp": 4 }],
      ["budgets.entrypad", { "#budget": 5, "#flexible-budget": 1 }],
      ["cedar-and-pine-cabinetry.entrypad", { "#job-costs": 4 }],
      ["variances.entrypad", { "#variances": 2 }],
    ] as const) {
      await page.evaluate((t) => window.__editor.setText(t), example(file));
      for (const [id, fewest] of Object.entries(sections)) {
        await page.locator(`${id} svg`).first().waitFor();
        const { ghosts, stops } = await ghostStopsIn(page, id);
        expect(stops, id).toBeGreaterThanOrEqual(fewest);
        expect.soft(ghosts, id).toEqual([]);
      }
    }
  });

  test("after picking up a posting the focus is on a 'Move to' target, and the move keeps the focus on the posting", async ({ page }) => {
    await openEditor(page);
    const posting = page.locator("#t-accounts [data-entrypad-posting]").nth(1);
    const key = await posting.getAttribute("data-entrypad-posting");
    await posting.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => focusedTitle(page)).toMatch(/^Move to /);
    await page.keyboard.press("Tab");
    expect(await focusedTitle(page)).toMatch(/^Move to /);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    expect(await focusIsLost(page)).toBe(false);
    expect(await focused(page, "data-entrypad-posting")).toBe(key);
    await expect(page.locator('#t-accounts p[role="status"]')).toContainText("Moved to");
  });

  test("a picked-up posting is put down when the book changes, so the next click moves nothing", async ({ page }) => {
    await openEditor(page);
    await page.locator('#t-accounts [data-entrypad-posting="e3:0"]').click();
    await page.locator("#example").selectOption("bikes");
    await page.waitForTimeout(400);
    const before = await text(page);
    await page.locator("#t-inventory").click();
    await page.waitForTimeout(400);
    expect(await text(page)).toBe(before);
  });

  test("an open cash flow section picker closes when the book changes", async ({ page }) => {
    await openEditor(page);
    await page.locator("#cash-flow [data-entrypad-cash-item]").first().focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#cf-picker")).toHaveCount(1);
    await page.locator("#example").selectOption("bikes");
    await expect(page.locator("#cf-picker")).toHaveCount(0);
  });

  test("choosing a cash flow section by keyboard keeps the focus on the line", async ({ page }) => {
    await openEditor(page);
    // The direct method lists every section's lines, so the line stays on the statement.
    await page.locator('#cash-flow [data-entrypad-method="direct"]').click();
    const item = page.locator("#cash-flow [data-entrypad-cash-item]").last();
    const entry = await item.getAttribute("data-entrypad-cash-item");
    await item.focus();
    await expect(item).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(item).toHaveAttribute("aria-expanded", "true");
    await page.waitForTimeout(500);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(900);
    expect(await focusIsLost(page)).toBe(false);
    expect(await focused(page, "data-entrypad-cash-item")).toBe(entry);
  });

  test("a line moved into operating activities under the indirect method hands the focus to the next line", async ({ page }) => {
    await openEditor(page);
    const item = page.locator("#cash-flow [data-entrypad-cash-item]").first();
    const entry = await item.getAttribute("data-entrypad-cash-item");
    await item.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => focused(page, "data-entrypad-section")).toBe("operating");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(900);
    expect(await focusIsLost(page)).toBe(false);
    const now = await focused(page, "data-entrypad-cash-item");
    expect(now).not.toBeNull();
    expect(now).not.toBe(entry);
    await expect(page.locator('#cash-flow p[role="status"]')).toContainText("Moved to operating activities");
  });

  test("the cash flow step buttons keep the focus when they swap or reach an end", async ({ page }) => {
    await openEditor(page);
    await page.locator('#cash-flow [data-entrypad-step="start"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    expect(await focusIsLost(page)).toBe(false);
    expect(await focused(page, "data-entrypad-step")).toBe("next");
    for (let i = 0; i < 12 && (await page.locator('#cash-flow [data-entrypad-step="next"]').getAttribute("aria-disabled")) !== "true"; i++) {
      await page.keyboard.press("Enter");
    }
    expect(await focused(page, "data-entrypad-step")).toBe("next");
    await page.locator('#cash-flow [data-entrypad-step="all"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    expect(await focused(page, "data-entrypad-step")).toBe("start");
  });

  test("the embed's Previous button keeps the focus at the first entry", async ({ page }) => {
    await page.goto(embedUrl("t-accounts"));
    await page.locator("svg").first().waitFor();
    await page.locator("#prev").focus();
    for (let i = 0; i < 25 && !(await page.locator("#prev").isDisabled()); i++) await page.keyboard.press("Enter");
    await expect(page.locator("#position")).toHaveText("0 of 20");
    expect(await focusIsLost(page)).toBe(false);
  });

  test("an export by keyboard leaves the focus on the menu", async ({ page }) => {
    await openEditor(page);
    await page.locator("#t-accounts .export summary").focus();
    await page.keyboard.press("Enter");
    await page.locator("#t-accounts .export-svg").focus();
    const download = page.waitForEvent("download");
    await page.keyboard.press("Enter");
    await download;
    await page.waitForTimeout(300);
    expect(await focusIsLost(page)).toBe(false);
  });

  test("controls inside the drawings show a visible focus", async ({ page }) => {
    await openEditor(page);
    await page.locator("#t-accounts [data-entrypad-posting]").first().focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
    expect(outline).toBe("solid");
  });
});

test.describe("screen readers", () => {
  test("the editor's entry position and problem count are status messages", async ({ page }) => {
    await openEditor(page);
    for (const id of ["#position", "#status"]) await expect(page.locator(id), id).toHaveAttribute("role", "status");
  });

  test("amounts that take the arrow keys are spin buttons with their value in words", async ({ page }) => {
    await openEditor(page);
    const posting = page.locator("#t-accounts [data-entrypad-posting]").first();
    await expect(posting).toHaveAttribute("role", "spinbutton");
    await expect(posting).toHaveAttribute("aria-valuetext", /^\$[\d,]+$/);
    const before = await posting.getAttribute("aria-valuetext");
    await posting.focus();
    await page.keyboard.press("ArrowUp");
    await expect(posting).not.toHaveAttribute("aria-valuetext", before!);
    await expect(page.locator('#t-accounts p[role="status"]')).toContainText(" balance ");
    await expect(page.locator("#statement-flow [data-entrypad-scrub]").first()).toHaveAttribute("role", "spinbutton");
    await expect(page.locator("#statement-flow [data-entrypad-scrub]").first()).toHaveAttribute("aria-valuetext", /^\$/);
  });

  test("the schedule's sliders give their value with its unit", async ({ page }) => {
    await openEditor(page);
    const life = page.locator('#schedule [data-entrypad-handle="life"]');
    await expect(life).toHaveAttribute("aria-valuetext", /years?|months?/);
    await expect(page.locator('#schedule [data-entrypad-handle="cost"]')).toHaveAttribute("aria-valuetext", /^\$[\d,]+$/);
    const before = await life.getAttribute("aria-valuetext");
    await life.focus();
    await page.keyboard.press("ArrowRight");
    await expect(life).not.toHaveAttribute("aria-valuetext", before!);
    await expect(life).toHaveAttribute("aria-valuetext", /years?|months?/);
  });

  test("read-only T-accounts, the statements, the schedule and a project give screen readers tables", async ({ page }) => {
    await mountLanding(page);
    await expect(page.locator("#step-books table")).toHaveCount(1);
    await expect(page.locator("#step-books table")).toContainText("Owner invests cash");
    await openEditor(page);
    await expect(page.locator("#statement-flow table")).toHaveCount(3);
    await expect(page.locator("#statement-flow table").first()).toContainText("Net income");
    await expect(page.locator("#schedule table")).not.toHaveCount(0);
    await page.goto("/visuals/");
    await page.locator("#project svg").waitFor();
    await expect(page.locator("#project table")).toHaveCount(2);
  });

  test("the loan schedule gives screen readers a table with the drawing's rows and figures, by year or by payment", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.evaluate((t) => window.__editor.setText(t), financeFile);
    const loan = page.locator("#loan");
    await loan.locator("svg").first().waitFor();
    const table = loan.locator("table");
    await expect(table).toHaveCount(1);
    await expect(table.locator("caption")).toHaveText("Bank loan: loan schedule by year");
    await expect(table.locator("thead th")).toHaveText(["Year", "Opening balance", "Payment", "Interest", "Principal", "Closing balance"]);
    /** The drawn rows: each row's label, then its five figures (the figures have ids of their own). */
    const drawn = () =>
      loan.evaluate((el) =>
        [...el.querySelectorAll("g[id^='loan-row-']")]
          .filter((g) => /^loan-row-\d+$/.test(g.id))
          .map((g) => [g.querySelector("text")!.textContent, ...[0, 1, 2, 3, 4].map((j) => el.querySelector(`#${g.id}-${j}`)?.textContent ?? "")]),
      );
    const tabled = () => table.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent)));
    const rows = await drawn();
    expect(rows.length).toBe(4);
    const cells = await tabled();
    expect(cells.slice(0, -1)).toEqual(rows);
    const totals = await loan.evaluate((el) => [0, 1, 2].map((i) => el.querySelector(`#loan-total-${i}`)!.textContent));
    expect(cells.at(-1)).toEqual(["Total", "", ...totals, ""]);
    await loan.locator('[data-entrypad-grain="payment"]').click();
    await expect(table.locator("caption")).toHaveText("Bank loan: loan schedule by payment");
    await expect(table.locator("thead th").first()).toHaveText("Payment date");
    await expect.poll(async () => (await tabled()).length).toBe(37);
    // Each payment's figures as drawn, under its full date where the drawing shows only the month.
    const byPayment = await tabled();
    const drawnByPayment = await drawn();
    expect(byPayment.slice(0, -1).map((r) => r.slice(1))).toEqual(drawnByPayment.map((r) => r.slice(1)));
    byPayment.slice(0, -1).forEach((r, i) => expect(r[0]!.replace(/ \d+,/, "")).toBe(drawnByPayment[i]![0]));
  });

  test("the master budget's and the deferred tax tables say a negative figure as negative, not in parentheses", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    const cells = (section: string) => page.locator(`${section} td`).evaluateAll((els) => els.map((e) => e.textContent ?? ""));
    await page.evaluate((t) => window.__editor.setText(t), example("budgets.entrypad"));
    await page.locator("#budget table").first().waitFor({ state: "attached" });
    const budget = await cells("#budget");
    expect(budget.filter((c) => /\(.*\)/.test(c))).toEqual([]);
    expect(budget).toEqual(expect.arrayContaining(["negative 8,240", "negative 480"]));
    await page.evaluate((t) => window.__editor.setText(t), example("copperline-fabrication-2027.entrypad"));
    await page.locator("#deferred-tax table").first().waitFor({ state: "attached" });
    const tax = await cells("#deferred-tax");
    expect(tax.filter((c) => /\(.*\)/.test(c))).toEqual([]);
    expect(tax).toEqual(expect.arrayContaining(["negative 316.77", "negative 944.74"]));
  });

  test("a project's NPV is announced when a cash flow is nudged", async ({ page }) => {
    await page.goto("/visuals/");
    await page.locator("#project svg").waitFor();
    const status = page.locator('#project [role="status"]');
    await expect(status).toContainText("NPV");
    const before = await status.textContent();
    await page.locator('#project [data-entrypad-handle="flow-1"]').focus();
    await page.keyboard.press("ArrowUp");
    await expect(status).not.toHaveText(before!);
  });

  test("a negative balance is read as negative, not as a figure in parentheses", async ({ page }) => {
    await openEditor(page, "?example=blank&year=2026");
    await page.evaluate(() => window.__editor.setText('book "Overdrawn" period 2026-01-01..2026-01-31\n\nJan 2 Pay rent\n  Rent Expense 500\n      Cash 500\n'));
    await expect(page.locator("#t-cash > title")).toHaveText(/balance negative 500/);
  });

  test("each editor visual is a named region with its own Export menu name", async ({ page }) => {
    await openEditor(page);
    await expect(page.getByRole("region", { name: /T-accounts/ })).toHaveCount(1);
    const names = await page.locator(".export summary").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent));
    expect(new Set(names).size).toBe(names.length);
  });

  test("everything on the public pages sits inside a landmark", async ({ page }) => {
    for (const path of ["/", "/docs/", "/docs/components/", "/docs/finance/", "/docs/intermediate/", "/docs/managerial/", "/editor/"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const r = await new AxeBuilder({ page }).withRules(["region"]).analyze();
      expect(r.violations, path).toEqual([]);
    }
  });

  test("an embed has a heading and a title that say what it shows", async ({ page }) => {
    await page.goto(embedUrl("cash-flow"));
    await page.locator("svg").first().waitFor();
    await expect(page.locator("h1")).toHaveText("Statement of cash flows, Sunrise Bakery");
    await expect(page).toHaveTitle("Statement of cash flows, Sunrise Bakery | Entrypad");
  });

  test("ids are unique on the landing page", async ({ page }) => {
    await mountLanding(page);
    const dupes = await page.evaluate(() => {
      const seen = new Map<string, number>();
      for (const e of document.querySelectorAll("[id]")) seen.set(e.id, (seen.get(e.id) ?? 0) + 1);
      return [...seen].filter(([, n]) => n > 1).map(([id]) => id);
    });
    expect(dupes).toEqual([]);
  });
});

test.describe("seeing and pointing", () => {
  test("figures that can be dragged or pressed are targets at least 24 px tall", async ({ page }) => {
    await openEditor(page);
    for (const sel of ["#t-accounts [data-entrypad-posting]", "#cards [data-entrypad-line]", "#statement-flow [data-entrypad-scrub]", '#schedule [data-entrypad-handle="life"]']) {
      const box = (await page.locator(sel).first().boundingBox())!;
      expect(box.height, sel).toBeGreaterThanOrEqual(24);
    }
  });

  test("the landing page and an entry cards embed fit a 320 px screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await page.locator("#hero-demo svg").waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.goto(embedUrl("entry-cards"));
    await page.locator("svg").first().waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });

  test("the editor's text wraps on a narrow screen", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openEditor(page);
    await expect(page.locator(".cm-content")).toHaveClass(/cm-lineWrapping/);
  });

  test("the equation's bar labels read at 4.5:1", async ({ page }) => {
    await page.goto(embedUrl("equation"));
    await page.locator("svg").first().waitFor();
    const ratios = await contrastOn(page, ["Liabilities", "Equity"]);
    expect(Object.keys(ratios)).toEqual(expect.arrayContaining(["Liabilities", "Equity"]));
    for (const [label, r] of Object.entries(ratios)) expect(r, label).toBeGreaterThanOrEqual(4.5);
    await expect(page.locator("svg")).toContainText("Including net income");
  });

  test("the import dialog passes colour contrast", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEditor(page);
    await page.locator("#example").selectOption("blank");
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.evaluate((tsv) => navigator.clipboard.writeText(tsv), "Date\tAccount\tParticulars\tDebit\tCredit\n1/9\tRent Expense\tPay January rent\t1,200\t\n1/9\tCash\t\t\t1,200");
    await page.keyboard.press("Control+V");
    await page.locator("dialog.import-dialog").waitFor();
    const r = await new AxeBuilder({ page }).include("dialog.import-dialog").withRules(["color-contrast"]).analyze();
    expect(r.violations.flatMap((v) => v.nodes.map((n) => n.target.join(" ")))).toEqual([]);
  });

  test("the cash flow step-through dims rows without losing contrast", async ({ page }) => {
    await openEditor(page);
    await page.locator('#cash-flow [data-entrypad-step="start"]').click();
    await page.waitForTimeout(400);
    const r = await new AxeBuilder({ page }).include("#cash-flow").withRules(["color-contrast"]).analyze();
    expect(r.violations.flatMap((v) => v.nodes.map((n) => n.target.join(" ")))).toEqual([]);
    const faded = await page.locator('#cash-flow g[id^="cf-"]').evaluateAll((els) => els.filter((e) => e.getAttribute("opacity") === "0.35").length);
    expect(faded).toBe(0);
  });
});
