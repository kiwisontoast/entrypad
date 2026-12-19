import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Finger } from "./finger.js";
import { center, waitForSettled } from "./helpers.js";
import { touchViewports } from "./keyboard.js";

/**
 * The touch editing gate: a month of books entered on a
 * phone and on a tablet, by taps, finger drags and typed text only, with no
 * keyboard shortcuts. The ten entries are the ones `gate.spec.ts` types on
 * the desktop.
 */

const expectedFile = new URL("./touchGate.expected.entrypad", import.meta.url);
const EXPECTED = existsSync(expectedFile) ? readFileSync(expectedFile, "utf8").replace(/\r\n/g, "\n") : "";

type Side = "dr" | "cr";
interface Spec {
  date: string;
  memo: string;
  tags?: string[];
  /** Search text, account id, amount ("" for blank) and side. */
  lines: [string, string, string, Side][];
}

const ENTRIES: Spec[] = [
  { date: "2026-01-01", memo: "Owner invests", lines: [["cash", "cash", "20,000", "dr"], ["common", "common-stock", "20,000", "cr"]] },
  { date: "2026-01-02", memo: "Pay rent", lines: [["rent", "rent-expense", "1,500", "dr"], ["cash", "cash", "1,500", "cr"]] },
  {
    date: "2026-01-03",
    memo: "Buy an oven, part on a note",
    tags: ["investing"],
    lines: [["equip", "equipment", "9,000", "dr"], ["cash", "cash", "4,000", "cr"], ["notes", "notes-payable", "5,000", "cr"]],
  },
  { date: "2026-01-05", memo: "Supplies on account", lines: [["supplies", "supplies", "800", "dr"], ["payable", "accounts-payable", "800", "cr"]] },
  { date: "2026-01-07", memo: "Cash sales", lines: [["cash", "cash", "2,600", "dr"], ["sales", "sales-revenue", "2,600", "cr"]] },
  { date: "2026-01-10", memo: "Bill a catering client", lines: [["A/R", "accounts-receivable", "1,200", "dr"], ["sales", "sales-revenue", "", "cr"]] },
  { date: "2026-01-15", memo: "Pay wages", lines: [["wages", "wages-expense", "1,900", "dr"], ["cash", "cash", "1,900", "cr"]] },
  { date: "2026-01-20", memo: "Pay the supplier", lines: [["payable", "accounts-payable", "500", "dr"], ["cash", "cash", "500", "cr"]] },
  { date: "2026-01-25", memo: "Collect from the catering client", lines: [["cash", "cash", "1,200", "dr"], ["receivable", "accounts-receivable", "1,200", "cr"]] },
  { date: "2026-01-31", memo: "Supplies used", tags: ["adjusting"], lines: [["supplies exp", "supplies-expense", "350", "dr"], ["supplies", "supplies", "350", "cr"]] },
];

const text = (page: Page) => page.evaluate(() => window.__editor.text());

/** Adds one entry through the form, by taps and typed text. */
async function addEntry(page: Page, spec: Spec): Promise<void> {
  await page.locator("#new-entry").tap();
  await expect(page.locator(".entry-form")).toBeVisible();
  await page.locator("#entry-date").fill(spec.date);
  await page.locator("#entry-memo").fill(spec.memo);
  for (const tag of spec.tags ?? []) await page.locator(`.tag[data-tag="${tag}"]`).tap();
  for (const [i, [search, id, amount, side]] of spec.lines.entries()) {
    if (i >= (await page.locator(".form-line").count())) await page.locator("#add-line").tap();
    await page.locator(".line-account").nth(i).tap();
    await page.locator("#picker-search").fill(search);
    await page.locator(`.picker-list [data-account="${id}"]`).tap();
    await expect(page.locator(".account-picker")).toHaveCount(0);
    if (amount) await page.locator(".line-amount").nth(i).fill(amount);
    await page.locator(`.form-line[data-line="${i}"] .side-switch [data-side="${side}"]`).tap();
  }
  await page.locator("#entry-save").tap();
  await expect(page.locator(".entry-form")).toHaveCount(0);
}

/** Shows the visuals: a phone has a tab for them, a tablet always shows them. */
async function showVisuals(page: Page): Promise<void> {
  if (await page.locator("#tab-visuals").count()) await page.locator("#tab-visuals").tap();
}

async function showEntries(page: Page): Promise<void> {
  await page.locator("#tab-entries").tap();
}

for (const [name, viewport] of [
  ["phone", touchViewports.phone],
  ["tablet", touchViewports.tablet],
] as const) {
  test.describe(`touch editing gate, ${name}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("a month of books entered, checked, fixed, rearranged, undone and shared by touch", async ({ page, context }) => {
      test.setTimeout(600_000);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));

      // Start from the blank book, chosen in the More menu.
      await page.goto("/editor/");
      await page.locator(".cm-content").waitFor({ state: "attached" });
      await page.waitForFunction(() => window.__editor !== undefined);
      await page.locator("#more").tap();
      await page.locator("#example").selectOption("blank");
      await page.locator(".more-backdrop").tap({ position: { x: 10, y: 10 } });
      await expect(page.locator("h1")).toHaveText("My company");

      // The ten entries `gate.spec.ts` types, through the form.
      for (const spec of ENTRIES) await addEntry(page, spec);
      await expect.poll(() => page.evaluate(() => window.__editor.book().entries.length)).toBe(10);
      await expect(page.locator("#status")).toHaveText("No problems");
      await expect(page.locator(".entry-row")).toHaveCount(10);
      // Cash: 20,000 - 1,500 - 4,000 + 2,600 - 1,900 - 500 + 1,200.
      await expect(page.locator("#t-cash")).toContainText("15,900");
      // Assets 25,350 = liabilities 5,300 + equity 20,050 (net income 50).
      await expect(page.locator("#eq-assets")).toContainText("25,350");
      await expect(page.locator("#equation")).toContainText("5,300 + 20,050");
      const entered = await text(page);

      // Make the wages entry unbalanced, then find it in the Problems sheet and fix it by tap.
      await showEntries(page);
      await page.locator(".entry-row", { hasText: "Pay wages" }).tap();
      await page.locator(".line-amount").nth(1).fill("1,800");
      await page.locator("#entry-save").tap();
      await expect(page.locator("#status")).toHaveText("1 error, 0 warnings");
      await page.locator("#status").tap();
      await page.locator(".problems-list > li[data-code=unbalanced-entry] .problem-go").tap();
      await expect(page.locator("#entry-memo")).toHaveValue("Pay wages");
      await page.locator(".line-amount").nth(1).tap();
      await page.locator("#balance").tap();
      await expect(page.locator(".line-amount").nth(1)).toHaveValue("1,900");
      await page.locator("#entry-save").tap();
      await expect(page.locator("#status")).toHaveText("No problems");
      expect(await text(page)).toBe(entered);

      // Reclassify the supplies by finger, onto Equipment.
      await showVisuals(page);
      const posting = page.locator("#p-e4-0");
      await posting.evaluate((el) => el.scrollIntoView({ block: "center" }));
      // Measured once the visuals have finished redrawing after the save, not while they move.
      await waitForSettled(posting);
      await waitForSettled(page.locator("#t-equipment"));
      const finger = await Finger.on(page);
      const from = await center(posting);
      const to = await center(page.locator("#t-equipment"));
      await finger.down(from);
      await finger.glide(from, to);
      await finger.up();
      const supplies = () => page.evaluate(() => window.__editor.book().entries[3]!.lines[0]!.account);
      await expect.poll(supplies).toBe("equipment");
      const dragged = await text(page);

      // And back again by Move to account, once the posting has settled in its new account.
      await page.locator("#p-e4-0").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await waitForSettled(page.locator("#p-e4-0"));
      const at = await center(page.locator("#p-e4-0"));
      await finger.down(at);
      await finger.up();
      await page.locator("#action-move").tap();
      await page.locator("#picker-search").fill("supplies");
      await page.locator('.picker-list [data-account="supplies"]').tap();
      await expect.poll(supplies).toBe("supplies");
      const movedBack = await text(page);
      expect(movedBack).toBe(entered);

      // A new account through the picker, with the entry that uses it.
      await page.locator("#new-entry").tap();
      await page.locator("#entry-date").fill("2026-01-31");
      await page.locator("#entry-memo").fill("Buy a delivery van");
      await page.locator(".line-account").nth(0).tap();
      await page.locator("#picker-search").fill("Delivery Van");
      await page.locator("#picker-add").tap();
      await page.locator('.picker-types [data-type="asset"]').tap();
      await expect(page.locator(".picker-confirm")).toContainText('account "Delivery Van" asset');
      await page.locator("#picker-confirm-add").tap();
      await page.locator(".line-amount").nth(0).fill("3,000");
      await page.locator(".line-account").nth(1).tap();
      await page.locator("#picker-search").fill("notes");
      await page.locator('.picker-list [data-account="notes-payable"]').tap();
      await page.locator("#entry-save").tap();
      await expect.poll(() => text(page)).toContain('account "Delivery Van" asset');
      const withVan = await text(page);
      expect(await page.evaluate(() => window.__editor.analysis().findings.filter((f) => f.severity === "error"))).toEqual([]);

      // Undo three times and redo once, checking the text each time.
      await page.locator("#undo").tap();
      await expect.poll(() => text(page)).toBe(movedBack);
      await page.locator("#undo").tap();
      await expect.poll(() => text(page)).toBe(dragged);
      await page.locator("#undo").tap();
      await expect.poll(() => text(page)).toBe(entered);
      await page.locator("#redo").tap();
      await expect.poll(() => text(page)).toBe(dragged);
      expect(withVan).not.toBe(dragged);

      // Copy a share link and open it: the same text.
      await page.locator("#more").tap();
      await page.locator("#copy-link").tap();
      await expect(page.locator("#share-status")).toContainText("copied");
      const link = await page.evaluate(() => navigator.clipboard.readText());
      const other = await context.newPage();
      await other.goto(link);
      await other.waitForFunction(() => window.__editor !== undefined);
      expect(await other.evaluate(() => window.__editor.text())).toBe(dragged);

      // The final text is exactly the one expected. A different one is kept for review.
      if (dragged !== EXPECTED) {
        mkdirSync("test-results", { recursive: true });
        writeFileSync(`test-results/touchGate.${name}.actual.entrypad`, dragged);
      }
      expect(dragged).toBe(EXPECTED);
      expect(errors).toEqual([]);
    });
  });
}
