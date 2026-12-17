import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/**
 * Footing: the bakery records cents but shows whole dollars, so each
 * statement column is rounded to add up to its total as shown. These tests
 * read the figures as drawn and add them up.
 */

/** A figure as drawn ("1,234", "(1,234)" or blank) as a number of dollars. */
function dollars(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t.replace(/[(),]/g, ""));
  if (!Number.isFinite(n)) throw new Error(`Not a figure: ${text}`);
  return t.startsWith("(") ? -n : n;
}

const add = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

async function openVisuals(page: Page, query = ""): Promise<void> {
  await page.goto(`/visuals/${query}`);
  await page.locator("#cash-flow svg").waitFor();
  await page.locator("#statement-flow svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
}

/** The figure drawn in a row (its right-aligned text). */
async function amountIn(row: Locator): Promise<number> {
  const value = dollars(await row.locator("text[text-anchor=end]").last().textContent() ?? "");
  if (value === null) throw new Error("No figure in the row");
  return value;
}

interface StatementRow {
  label: string;
  amount: number | null;
}

/**
 * One statement card's rows, top to bottom, read from what is drawn: every
 * text inside the card's box, grouped into lines by height. The income
 * statement's draggable figures sit outside the card's group, so they are
 * found by position like everything else.
 */
async function statementRows(page: Page, card: string): Promise<StatementRow[]> {
  const raw = await page.locator(`#${card}`).evaluate((el) => {
    const box = el.getBoundingClientRect();
    const svg = (el as SVGElement).ownerSVGElement!;
    const own = (t: Element) =>
      [...t.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent)
        .join("");
    return [...svg.querySelectorAll("text")]
      .map((t) => ({ t, r: t.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1)
      .map(({ t, r }) => ({ y: r.top + r.height / 2, end: t.getAttribute("text-anchor") === "end", middle: t.getAttribute("text-anchor") === "middle", text: own(t) }));
  });
  const texts = raw.filter((t) => !t.middle).sort((a, b) => a.y - b.y);
  const lines: (typeof texts)[] = [];
  for (const t of texts) {
    const last = lines.at(-1);
    if (last && Math.abs(last[0]!.y - t.y) < 6) last.push(t);
    else lines.push([t]);
  }
  return lines.map((line) => ({
    label: line.filter((t) => !t.end).map((t) => t.text).join(" ").trim(),
    amount: dollars(line.filter((t) => t.end).map((t) => t.text).join("")),
  }));
}

const fig = (rows: StatementRow[], label: string): number => {
  const row = rows.find((r) => r.label === label);
  if (!row || row.amount === null) throw new Error(`No figure for ${label}: ${JSON.stringify(rows)}`);
  return row.amount;
};

/**
 * Checks every "Total ..." row against the lines since the heading above it,
 * and returns how many sections it checked.
 */
function expectSectionsFoot(rows: StatementRow[]): number {
  let lines: StatementRow[] = [];
  let checked = 0;
  for (const r of rows) {
    if (r.amount === null) lines = [];
    else if (r.label.startsWith("Total ") && lines.length) {
      expect(add(lines.map((l) => l.amount!)), r.label).toBe(r.amount);
      checked++;
      lines = [];
    } else lines.push(r);
  }
  return checked;
}

/** The trial balance's debit and credit columns as drawn, and its totals. */
async function trialBalance(page: Page) {
  const rows = await page.locator("#tb-statement [id^=tb-row-]").evaluateAll((els) =>
    els.map((el) => [...el.querySelectorAll("text[text-anchor=end]")].map((t) => t.textContent ?? "")),
  );
  return {
    debits: rows.map((r) => dollars(r[0]!)).filter((n): n is number => n !== null),
    credits: rows.map((r) => dollars(r[1]!)).filter((n): n is number => n !== null),
    totalDebits: dollars((await page.locator("#tb-debits").textContent()) ?? "")!,
    totalCredits: dollars((await page.locator("#tb-credits").textContent()) ?? "")!,
  };
}

/** The figures of the rows with these ids, in the cash flow statement. */
const cashFigures = (page: Page, selector: string) =>
  page.locator(`#cash-flow ${selector}`).evaluateAll((els) => els.map((el) => el.querySelector("text[text-anchor=end]")?.textContent ?? ""));

/** The cash flow statement's rows of a kind (entries, or classes of operating cash) that lie between two other rows, by position. */
async function cashRowsBetween(page: Page, from: string, to: string, kind = "data-entrypad-cash-item"): Promise<number[]> {
  const top = (await page.locator(`#${from}`).boundingBox())!.y;
  const bottom = (await page.locator(`#${to}`).boundingBox())!.y;
  const items = page.locator(`#cash-flow [${kind}]`);
  const out: number[] = [];
  for (let i = 0; i < (await items.count()); i++) {
    const item = items.nth(i);
    const y = (await item.boundingBox())!.y;
    if (y > top && y < bottom) out.push(await amountIn(item));
  }
  return out;
}

/** Checks that every column of the cash flow statement adds up as drawn, and returns its ending cash and net income (if any). */
async function expectCashFlowFoots(page: Page, method: "indirect" | "direct") {
  const sections = ["operating", "investing", "financing"] as const;
  const totals: number[] = [];
  let netIncome: number | undefined;
  for (const s of sections) {
    const total = await amountIn(page.locator(`#cf-total-${s}`));
    totals.push(total);
    if (method === "indirect" && s === "operating") {
      netIncome = await amountIn(page.locator("#cf-net-income"));
      const adjustments = (await cashFigures(page, "[id^=cf-adj-], [id^=cf-ca-], [id^=cf-cl-]")).map((t) => dollars(t)!);
      expect(adjustments.length).toBe(6);
      const totalAdjustments = await amountIn(page.locator("#cf-total-adjustments"));
      expect(add(adjustments), "adjustments to total adjustments").toBe(totalAdjustments);
      expect(netIncome + totalAdjustments, "net income plus adjustments to operating").toBe(total);
    } else if (method === "direct" && s === "operating") {
      // The classes add up to the total, and each class, opened, to its entries.
      const ids = await page.locator("#cash-flow [data-entrypad-cash-class]").evaluateAll((els) => els.map((el) => el.id));
      expect(ids.length, "classes").toBeGreaterThan(0);
      expect(add(await cashRowsBetween(page, "cf-head-operating", "cf-total-operating", "data-entrypad-cash-class")), "classes to their total").toBe(total);
      for (const [i, id] of ids.entries()) {
        await page.locator(`#${id}`).click();
        await expect(page.locator(`#${id}`)).toHaveAttribute("aria-expanded", "true");
        const items = await cashRowsBetween(page, id, ids[i + 1] ?? "cf-total-operating");
        expect(items.length, `${id} items`).toBeGreaterThan(0);
        expect(add(items), `${id} items to the class`).toBe(await amountIn(page.locator(`#${id}`)));
      }
      // The reconciliation beneath: net income and its adjustments to the same total.
      const adjustments = (await cashFigures(page, "[id^=cf-rec-adj-], [id^=cf-rec-ca-], [id^=cf-rec-cl-]")).map((t) => dollars(t)!);
      const totalAdjustments = await amountIn(page.locator("#cf-rec-total-adjustments"));
      expect(add(adjustments), "reconciling items to total adjustments").toBe(totalAdjustments);
      expect((await amountIn(page.locator("#cf-rec-net-income"))) + totalAdjustments, "net income plus adjustments to the reconciliation's total").toBe(
        await amountIn(page.locator("#cf-rec-total")),
      );
      expect(await amountIn(page.locator("#cf-rec-total")), "the reconciliation to the operating total").toBe(total);
    } else {
      const items = await cashRowsBetween(page, `cf-head-${s}`, `cf-total-${s}`);
      expect(items.length, `${s} items`).toBeGreaterThan(0);
      expect(add(items), `${s} items to their total`).toBe(total);
    }
  }
  const netChange = await amountIn(page.locator("#cf-net-change"));
  expect(add(totals), "sections to the net change").toBe(netChange);
  const beginning = await amountIn(page.locator("#cf-beginning"));
  const ending = await amountIn(page.locator("#cf-ending"));
  expect(beginning + netChange, "beginning plus net change to ending cash").toBe(ending);
  return { ending, netIncome };
}

test.describe("footing", () => {
  test.use({ viewport: { width: 1280, height: 1300 } });

  test("the trial balance's columns add up to their totals as drawn, and the hidden table matches", async ({ page }) => {
    await openVisuals(page);
    const tb = await trialBalance(page);
    expect(tb.totalDebits).toBe(49678);
    expect(tb.totalCredits).toBe(49678);
    expect(add(tb.debits)).toBe(tb.totalDebits);
    expect(add(tb.credits)).toBe(tb.totalCredits);
    // The table for screen readers shows the same figures.
    const drawn = await page.locator("#tb-statement [id^=tb-row-]").evaluateAll((els) =>
      els.map((el) => [...el.querySelectorAll("text[text-anchor=end]")].map((t) => t.textContent ?? "")),
    );
    const table = await page.locator("#trial-balance table tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent ?? "")));
    expect(table.slice(0, -1)).toEqual(drawn);
  });

  test("every column of the three statements adds up as drawn, and carried figures agree", async ({ page }) => {
    await openVisuals(page);
    const is = await statementRows(page, "sf-is");
    const re = await statementRows(page, "sf-re");
    const bs = await statementRows(page, "sf-bs");

    // Income statement: the operating expenses, then the step-down to net income.
    expect(expectSectionsFoot(is)).toBe(1);
    expect(fig(is, "Sales Revenue") - fig(is, "Total operating expenses")).toBe(fig(is, "Operating income"));
    expect(fig(is, "Operating income") - fig(is, "Interest Expense")).toBe(fig(is, "Net income"));
    expect(fig(is, "Net income")).toBe(6287);

    // Statement of retained earnings.
    expect(fig(re, "Retained earnings, beginning") + fig(re, "Add: Net income")).toBe(fig(re, "Retained earnings, ending"));
    expect(fig(re, "Add: Net income")).toBe(fig(is, "Net income"));

    // Balance sheet: each section, then the two sides.
    expect(expectSectionsFoot(bs)).toBe(4);
    expect(fig(bs, "Total current assets") + fig(bs, "Total property, plant, and equipment")).toBe(fig(bs, "Total assets"));
    expect(fig(bs, "Total current liabilities") + fig(bs, "Total stockholders’ equity")).toBe(fig(bs, "Total liabilities and stockholders’ equity"));
    expect(fig(bs, "Total assets")).toBe(38577);
    expect(fig(bs, "Total liabilities and stockholders’ equity")).toBe(38577);
    expect(fig(bs, "Retained earnings")).toBe(fig(re, "Retained earnings, ending"));
    // A figure in whole dollars keeps its figure: the dollar goes to utilities payable (410.75), not common stock.
    expect(fig(bs, "Common Stock")).toBe(25000);
    expect(fig(bs, "Utilities Payable")).toBe(410);

    // The cash flow statement's net income and ending cash are the same figures.
    const cf = await expectCashFlowFoots(page, "indirect");
    expect(cf.netIncome).toBe(fig(is, "Net income"));
    expect(cf.ending).toBe(fig(bs, "Cash"));
  });

  test("the cash flow statement adds up as drawn by both methods", async ({ page }) => {
    await openVisuals(page);
    const indirect = await expectCashFlowFoots(page, "indirect");
    // Net income and the operating total keep their own rounding (6,287 and 5,747), so total adjustments show (540).
    expect(indirect.netIncome).toBe(6287);
    await expect(page.locator("#cf-total-adjustments")).toContainText("(540)");
    await expect(page.locator("#cf-total-operating")).toContainText("5,747");
    await page.locator("#cash-flow [data-entrypad-method=direct]").click();
    await expect(page.locator("#cf-net-income")).toHaveCount(0);
    const direct = await expectCashFlowFoots(page, "direct");
    expect(direct.ending).toBe(indirect.ending);
    expect(direct.ending).toBe(24747);
  });

  test("while stepping through the adjustments, the running total adds up as drawn", async ({ page }) => {
    await openVisuals(page);
    await page.locator("#cash-flow [data-entrypad-step=start]").click();
    for (let step = 1; step <= 6; step++) {
      await page.locator("#cash-flow [data-entrypad-step=next]").click();
      const shown = await page.locator("#cash-flow").evaluate((el) =>
        [...el.querySelectorAll("[id^=cf-adj-], [id^=cf-ca-], [id^=cf-cl-]")]
          .filter((g) => g.getAttribute("opacity") !== "0")
          .map((g) => g.querySelector("text[text-anchor=end]")?.textContent ?? ""),
      );
      expect(shown.length).toBe(step);
      const total = await amountIn(page.locator("#cf-total-adjustments"));
      expect(add(shown.map((t) => dollars(t)!))).toBe(total);
      expect((await amountIn(page.locator("#cf-net-income"))) + total).toBe(await amountIn(page.locator("#cf-total-operating")));
    }
  });

  test("the depreciation column adds up to its total as drawn, yearly and monthly", async ({ page }) => {
    await openVisuals(page);
    // Ovens costing 10,000.33 over seven years: a year's depreciation has cents in it.
    await page.evaluate(() => {
      const b = window.__visuals.book();
      window.__visuals.setBook({ ...b, assets: b.assets!.map((a) => ({ ...a, cost: 1000033, life: 84 })) });
    });
    for (const grain of ["year", "month"] as const) {
      await page.locator(`#schedule [data-entrypad-grain=${grain}]`).click();
      const column = await page.locator("#schedule text[id^=sch-row-][id$='-1']").allTextContents();
      expect(column.length).toBe(grain === "year" ? 7 : 84);
      const total = dollars((await page.locator("#sch-total text[text-anchor=end]").textContent()) ?? "")!;
      expect(total).toBe(10000);
      expect(add(column.map((t) => dollars(t)!)), grain).toBe(total);
    }
  });

  test("with footing off, each figure is rounded on its own, as before", async ({ page }) => {
    await openVisuals(page, "?foot=off");
    await expect(page.locator("#cf-net-income")).toContainText("6,287");
    await expect(page.locator("#cf-total-adjustments")).toContainText("(539)");
    await expect(page.locator("#cf-total-operating")).toContainText("5,747");
    await expect(page.locator("#cf-ca-prepaid-insurance")).toContainText("(1,320)");
    // The column no longer adds up: 6,287 less 539 is 5,748.
    expect((await amountIn(page.locator("#cf-net-income"))) + (await amountIn(page.locator("#cf-total-adjustments")))).not.toBe(
      await amountIn(page.locator("#cf-total-operating")),
    );
    const is = await statementRows(page, "sf-is");
    expect(fig(is, "Sales Revenue")).toBe(17187);
    expect(fig(is, "Operating income")).toBe(6317);
  });

  test("the editor follows the setting", async ({ page }) => {
    await page.goto("/editor/");
    await page.evaluate(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ display: { footColumns: false } })));
    await page.reload();
    await page.locator("#cash-flow svg").waitFor();
    await expect(page.locator("#cf-total-adjustments")).toContainText("(539)");
    await page.evaluate(() => localStorage.removeItem("entrypad.editor.settings"));
    await page.reload();
    await page.locator("#cash-flow svg").waitFor();
    await expect(page.locator("#cf-total-adjustments")).toContainText("(540)");
    await expect(page.locator("#settings")).toContainText("Make statement columns add up");
  });
});
