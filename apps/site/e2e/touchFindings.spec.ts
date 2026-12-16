import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { touchViewports } from "./keyboard.js";

/**
 * The entries list a month at a time, and findings without hover
 * (decisions 104 and 108), on a phone.
 */

async function openEditor(page: Page, query = ""): Promise<void> {
  await page.goto(`/editor/${query}`);
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());

/** Two entries, each with an account the chart doesn't have. */
const TYPOS = `book "Shop" period 2026-01-01..2026-01-31

Jan 1 Owner invests
  Cash 10,000
      Comon Stock 10,000

Jan 2 Buy supplies
  Supplise 300
      Cash 300
`;

async function openTypos(page: Page): Promise<void> {
  await openEditor(page, "?example=blank");
  await page.evaluate((t) => window.__editor.setText(t), TYPOS);
  await expect(page.locator("#status")).toHaveText("2 errors, 0 warnings");
}

test.describe("findings and the entries list on a phone", () => {
  test.use({ viewport: touchViewports.phone, hasTouch: true, isMobile: true });

  test("each entry's dot shows its worst finding", async ({ page }) => {
    await openEditor(page);
    const worst = await page.evaluate(() => {
      const rank = { hint: 1, warning: 2, error: 3 } as const;
      const out: Record<string, string> = {};
      for (const f of window.__editor.analysis().findings) {
        const e = f.target.entry;
        if (!e) continue;
        if (!out[e] || rank[f.severity] > rank[out[e] as keyof typeof rank]) out[e] = f.severity;
      }
      return out;
    });
    const dots = await page.locator(".entry-row").evaluateAll((rows) =>
      Object.fromEntries(rows.flatMap((r) => {
        const dot = r.querySelector(".entry-dot");
        return dot ? [[r.getAttribute("data-entry")!, dot.getAttribute("data-severity")!]] : [];
      })),
    );
    expect(Object.keys(worst).length).toBeGreaterThan(0);
    expect(dots).toEqual(worst);
    // Screen readers hear it too.
    await expect(page.locator('.entry-row[data-entry="e10"] .visually-hidden')).toHaveText(`. Has a note`);
  });

  test("the Problems sheet lists every finding and opens the right entry", async ({ page }) => {
    await openEditor(page);
    const count = await page.evaluate(() => window.__editor.analysis().findings.length);
    await page.locator("#status").tap();
    await expect(page.locator(".problems")).toBeVisible();
    await expect(page.locator(".problems-list > li")).toHaveCount(count);
    await page.locator('.problems-list > li[data-entry="e2"] .problem-go').tap();
    await expect(page.locator(".problems")).toHaveCount(0);
    await expect(page.locator("#entry-form-title")).toHaveText("Edit entry");
    await expect(page.locator("#entry-memo")).toHaveValue("Pay January rent");
  });

  test("a fix from the sheet and one from the form each change only their entry", async ({ page }) => {
    await openTypos(page);
    await page.locator("#status").tap();
    await page.locator('.problems-list > li[data-entry="e1"] .problem-fix', { hasText: "Change to Common Stock" }).tap();
    await expect.poll(() => text(page)).not.toBe(TYPOS);
    const afterSheet = await text(page);
    expect(afterSheet.slice(afterSheet.indexOf("Jan 2"))).toBe(TYPOS.slice(TYPOS.indexOf("Jan 2")));
    expect(afterSheet).toContain("Common Stock");
    // The other error is left; the notes about cash flow sections stay too.
    await expect(page.locator(".problems-list > li[data-severity=error]")).toHaveCount(1);
    await page.locator("#problems-close").tap();

    await page.locator('.entry-row[data-entry="e2"]').tap();
    await page.locator(".finding-fix", { hasText: "Change to Supplies" }).first().tap();
    await page.locator("#entry-save").tap();
    await expect.poll(() => text(page)).not.toBe(afterSheet);
    const afterForm = await text(page);
    expect(afterForm.slice(0, afterForm.indexOf("Jan 2"))).toBe(afterSheet.slice(0, afterSheet.indexOf("Jan 2")));
    await expect(page.locator("#status")).toHaveText("No problems");
  });

  test("a finding outside any entry goes to its line in the text", async ({ page }) => {
    await openEditor(page, "?example=blank");
    await page.evaluate(() => window.__editor.setText('book "Shop" period 2026-01-01..2026-01-31\nshow t-acounts\n'));
    await page.locator("#status").tap();
    await page.locator(".problems-list > li .problem-go").first().tap();
    await expect(page.locator("#tab-text")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".cm-content")).toBeVisible();
  });

  test("the full-year book's list pages by month", async ({ page }) => {
    await openEditor(page, "?example=bakery-2026");
    const months = await page.evaluate(() => {
      const by: Record<string, number> = {};
      for (const e of window.__editor.book().entries) if (e.date && e.id !== "opening") by[e.date.slice(0, 7)] = (by[e.date.slice(0, 7)] ?? 0) + 1;
      return by;
    });
    // It opens on the latest month, where new entries usually go.
    await expect(page.locator("#entries-month")).toHaveValue("2026-12");
    await expect(page.locator(".entry-row")).toHaveCount(months["2026-12"]!);
    await page.locator("#entries-month").selectOption("2026-01");
    await expect(page.locator(".entry-row").first()).toContainText("Jan");
    const january = months["2026-01"]! + (await page.evaluate(() => (window.__editor.book().entries[0]?.id === "opening" ? 1 : 0)));
    await expect(page.locator(".entry-row")).toHaveCount(january);
    await page.locator("#entries-next-month").tap();
    await expect(page.locator("#entries-month")).toHaveValue("2026-02");
    await page.locator(".entry-row").first().focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#entries-month")).toHaveValue("2026-01");
    await expect(page.locator("#entries-prev-month")).toBeDisabled();
  });

  test("the list follows the month of an entry just saved", async ({ page }) => {
    await openEditor(page, "?example=bakery-2026");
    await page.locator("#entries-month").selectOption("2026-01");
    await page.locator("#new-entry").tap();
    await page.locator("#entry-date").fill("2026-06-15");
    await page.locator("#entry-memo").fill("Mid-year check");
    await page.locator("#entry-save").tap();
    await expect(page.locator("#entries-month")).toHaveValue("2026-06");
    await expect(page.locator(".entry-row", { hasText: "Mid-year check" })).toHaveCount(1);
  });
});

test.describe("findings with squiggles off", () => {
  test.use({ viewport: touchViewports.phone, hasTouch: true, isMobile: true });

  test("the Problems sheet says the findings are hidden, and the list shows no dots", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ display: { showDiagnostics: false } })));
    await openEditor(page);
    await expect(page.locator(".entry-dot")).toHaveCount(0);
    await page.locator("#status").tap();
    await expect(page.locator(".problems-list > li")).toHaveCount(0);
    await expect(page.locator(".problems-empty")).toContainText("Show squiggles is off");
  });
});
