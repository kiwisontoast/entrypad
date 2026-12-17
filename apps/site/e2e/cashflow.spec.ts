import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import lz from "lz-string";
import { Finger } from "./finger.js";
import { center, mouseDrag } from "./helpers.js";

const bakery = readFileSync(new URL("../../../examples/sunrise-bakery.entrypad", import.meta.url), "utf8");
const expected = JSON.parse(readFileSync(new URL("../../../examples/sunrise-bakery.expected.json", import.meta.url), "utf8"));

/** An expected figure ("-6,000.00") as the bakery shows it: whole dollars, negatives in parentheses. */
function shown(figure: string): string {
  const n = Number(figure.replace(/,/g, ""));
  const whole = Math.round(Math.abs(n)).toLocaleString("en-US");
  return n < 0 ? `(${whole})` : whole;
}
const accountId = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

async function openVisuals(page: Page): Promise<void> {
  await page.goto("/visuals/");
  await page.locator("#cash-flow svg").waitFor();
  await page.waitForFunction(() => window.__visuals !== undefined);
  await page.locator("#cash-flow").evaluate((el) => el.scrollIntoView());
}

const tags = (page: Page, entry: string) => page.evaluate((id) => window.__visuals.book().entries.find((e) => e.id === id)?.tags, entry);
const direct = (page: Page) => page.locator("#cash-flow [data-entrypad-method=direct]").click();
/** Opens a class of operating cash, by the direct method, to show its entries. */
const openClass = async (page: Page, cashClass: string) => {
  await page.locator(`#cf-class-${cashClass}`).click();
  await expect(page.locator(`#cf-class-${cashClass}`)).toHaveAttribute("aria-expanded", "true");
};
const top = async (locator: Locator) => (await locator.boundingBox())!.y;

test.describe("cash flow statement", () => {
  test.use({ viewport: { width: 1280, height: 1300 } });

  test("draws the bakery's statement by the indirect method, matching the expected figures", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await openVisuals(page);
    const cf = expected.cashFlow;
    await expect(page.locator("#cash-flow")).toContainText("For the month ended January 31, 2026");
    await expect(page.locator("#cf-net-income")).toContainText(shown(cf.indirect.netIncome));
    await expect(page.locator("#cf-adj-depreciation-expense")).toContainText(shown(cf.indirect.depreciation));
    // Footing: net income (6,287) and the operating total (5,747) keep their own rounding, so total
    // adjustments show (540), not (539). The only adjustment with cents, utilities payable (410.75),
    // takes the dollar and shows 410; the whole-dollar lines keep their own figures.
    const footed: Record<string, string> = { "Utilities Payable": "410" };
    for (const [name, amount] of Object.entries<string>(cf.indirect.currentAssets)) {
      await expect(page.locator(`#cf-ca-${accountId(name)}`)).toContainText(footed[name] ?? shown(amount));
    }
    for (const [name, amount] of Object.entries<string>(cf.indirect.currentLiabilities)) {
      await expect(page.locator(`#cf-cl-${accountId(name)}`)).toContainText(footed[name] ?? shown(amount));
    }
    await expect(page.locator("#cf-total-operating > text").first()).toHaveText("Net cash provided by operating activities");
    await expect(page.locator("#cf-total-operating")).toContainText(shown(cf.indirect.operating));
    await expect(page.locator("#cf-total-investing > text").first()).toHaveText("Net cash used in investing activities");
    await expect(page.locator("#cf-total-investing")).toContainText(shown(cf.investing));
    await expect(page.locator("#cf-total-financing")).toContainText(shown(cf.financing));
    await expect(page.locator("#cf-net-change")).toContainText(shown(cf.netChange));
    await expect(page.locator("#cf-beginning")).toContainText(shown(cf.beginningCash));
    await expect(page.locator("#cf-ending")).toContainText(shown(cf.endingCash));
    expect(errors).toEqual([]);
  });

  test("the direct method shows operating cash by class, each opening to its entries, with the same totals", async ({ page }) => {
    await openVisuals(page);
    await direct(page);
    await expect(page.locator("#cf-net-income")).toHaveCount(0);
    const classes = expected.cashFlow.direct.classes;
    await expect(page.locator("[data-entrypad-cash-class]")).toHaveCount(Object.keys(classes).length);
    await expect(page.locator("#cf-class-customers")).toContainText("Cash received from customers");
    await expect(page.locator("#cf-class-customers")).toContainText(shown(classes.customers.amount));
    await expect(page.locator("#cf-class-suppliers-and-employees")).toContainText("Cash paid to suppliers and employees");
    await expect(page.locator("#cf-class-suppliers-and-employees")).toContainText(shown(classes["suppliers-and-employees"].amount));
    await expect(page.locator("#cf-class-customers")).toHaveAttribute("aria-expanded", "false");
    // Closed, the classes list no entries: only Jan 3's ovens (half in cash) and Jan 1's investment are listed.
    await expect(page.locator("[data-entrypad-cash-item]")).toHaveCount(2);
    await expect(page.locator("#cf-item-e3")).toContainText("(6,000)");
    await expect(page.locator("#cf-item-e1")).toContainText("25,000");

    // A click opens a class; Enter on it opens or closes it from the keyboard.
    await openClass(page, "suppliers-and-employees");
    await expect(page.locator("#cf-item-e2")).toContainText("Pay January rent");
    await expect(page.locator("#cf-item-e2")).toContainText("(1,800)");
    await expect(page.locator("[data-entrypad-cash-item]")).toHaveCount(2 + classes["suppliers-and-employees"].entries);
    await page.locator("#cf-class-customers").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#cf-class-customers")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#cf-class-customers")).toBeFocused();
    await expect(page.locator("[data-entrypad-cash-item]")).toHaveCount(2 + classes["suppliers-and-employees"].entries + classes.customers.entries);
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-entrypad-cash-item]")).toHaveCount(2 + classes["suppliers-and-employees"].entries);
    // Each entry is set to the left of the class it adds up to.
    const right = async (id: string) => {
      const box = (await page.locator(`#${id} > text[text-anchor=end]`).boundingBox())!;
      return box.x + box.width;
    };
    expect(await right("cf-item-e2")).toBeLessThan((await right("cf-class-suppliers-and-employees")) - 50);

    await expect(page.locator("#cf-total-operating")).toContainText(shown(expected.cashFlow.operating));
    await expect(page.locator("#cf-ending")).toContainText(shown(expected.cashFlow.endingCash));
    // The reconciliation of net income, beneath the statement.
    await expect(page.locator("#cf-head-reconciliation")).toContainText("Reconciliation of net income to net cash provided by operating activities");
    await expect(page.locator("#cf-rec-net-income")).toContainText(shown(expected.cashFlow.indirect.netIncome));
    await expect(page.locator("#cf-rec-adj-depreciation-expense")).toContainText(shown(expected.cashFlow.indirect.depreciation));
    await expect(page.locator("#cf-rec-total")).toContainText(shown(expected.cashFlow.operating));
    expect(await top(page.locator("#cf-rec-total"))).toBeGreaterThan(await top(page.locator("#cf-ending")));

    await page.locator("#cash-flow [data-entrypad-method=indirect]").click();
    await expect(page.locator("#cf-net-income")).toBeVisible();
    await expect(page.locator("#cf-rec-total")).toHaveCount(0);
  });

  test("a line moved into operating activities by the direct method opens its class, so it stays in view", async ({ page }) => {
    await openVisuals(page);
    await direct(page);
    await page.locator("#cf-item-e3").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-entrypad-section="operating"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => tags(page, "e3")).toEqual(["operating"]);
    // Cash paid for equipment, tagged operating, is other operating cash paid.
    await expect(page.locator("#cf-class-other-payments")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#cf-item-e3")).toBeFocused();
    expect(await top(page.locator("#cf-item-e3"))).toBeGreaterThan(await top(page.locator("#cf-class-other-payments")));
    // Closing the class lets the line go.
    await page.locator("#cf-class-other-payments").click();
    await expect(page.locator("#cf-item-e3")).toHaveCount(0);
  });

  test("marks the sections that were inferred, only when diagnostics are shown", async ({ page }) => {
    await openVisuals(page);
    await direct(page);
    await openClass(page, "suppliers-and-employees");
    // Jan 2 has no tag, so its section is inferred; Jan 1 is tagged [financing].
    await expect(page.locator("#dx-cf-e2")).toHaveAttribute("data-entrypad-layer", "diagnostics");
    await expect(page.locator("#dx-cf-e2 title")).toHaveText("This entry has no cash flow tag, so it's shown under operating activities");
    await expect(page.locator("#dx-cf-e1")).toHaveCount(0);
  });

  test("steps through the adjustments with the buttons and the arrow keys", async ({ page }) => {
    await openVisuals(page);
    // The step counter; the visual's own status message for screen readers is a <p>.
    const status = page.locator('#cash-flow span[role="status"]');
    const total = page.locator("#cf-total-operating");
    await page.locator("#cash-flow [data-entrypad-step=start]").click();
    await expect(status).toHaveText("Net income");
    await expect(page.locator("#cf-total-operating > text").first()).toHaveText("Running total");
    await expect(total).toContainText("6,287");
    await expect(page.locator("#cf-adj-depreciation-expense")).toHaveAttribute("aria-hidden", "true");

    await page.locator("#cash-flow [data-entrypad-step=next]").focus();
    await page.keyboard.press("ArrowRight");
    await expect(status).toHaveText("Adjustment 1 of 6");
    await expect(page.locator("#cf-adj-depreciation-expense")).not.toHaveAttribute("aria-hidden");
    // 6,286.66 + 200.
    await expect(total).toContainText("6,487");
    await page.locator("#cash-flow [data-entrypad-step=next]").click();
    await expect(status).toHaveText("Adjustment 2 of 6");
    // Less the 710 increase in supplies.
    await expect(total).toContainText("5,777");
    await page.keyboard.press("ArrowLeft");
    await expect(status).toHaveText("Adjustment 1 of 6");
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
    await expect(status).toHaveText("Adjustment 6 of 6");
    await expect(page.locator("#cf-total-operating > text").first()).toHaveText("Net cash provided by operating activities");
    await expect(total).toContainText(shown(expected.cashFlow.operating));
    await page.locator("#cash-flow [data-entrypad-step=all]").click();
    await expect(status).toHaveCount(0);
    await expect(page.locator("#cash-flow [data-entrypad-step=start]")).toBeVisible();
  });

  test("dragging an entry's line to another section tags the entry for it", async ({ page }) => {
    await openVisuals(page);
    await direct(page);
    await openClass(page, "suppliers-and-employees");
    const rent = page.locator("#cf-item-e2");
    await mouseDrag(page, await center(rent), await center(page.locator("#cf-head-financing")));
    await expect.poll(() => tags(page, "e2")).toEqual(["financing"]);
    // 25,000 less the 1,800 of rent.
    await expect(page.locator("#cf-total-financing")).toContainText("23,200");
    expect(await top(rent)).toBeGreaterThan(await top(page.locator("#cf-head-financing")));
    await expect(page.locator("#dx-cf-e2")).toHaveCount(0);
  });

  test("so does the keyboard: Enter on the line, then a section in the picker", async ({ page }) => {
    await openVisuals(page);
    await direct(page);
    await openClass(page, "suppliers-and-employees");
    await page.locator("#cf-item-e2").focus();
    await page.keyboard.press("Enter");
    // The first section it isn't in.
    await expect(page.locator('[data-entrypad-section="investing"]')).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator('[data-entrypad-section="financing"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => tags(page, "e2")).toEqual(["financing"]);
    await expect(page.locator("#cf-picker")).toHaveCount(0);
    await expect(page.locator("#cf-item-e2")).toBeFocused();
  });

  test("Escape closes the picker without a change, and a click on a line opens it", async ({ page }) => {
    await openVisuals(page);
    await direct(page);
    await openClass(page, "suppliers-and-employees");
    await page.locator("#cf-item-e2").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#cf-picker")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#cf-picker")).toHaveCount(0);
    expect(await tags(page, "e2")).toBeUndefined();
    // Choosing the section it was inferred in writes the tag, which settles the hint.
    await page.locator("#cf-item-e2").click();
    await page.locator('[data-entrypad-section="operating"]').click();
    await expect.poll(() => tags(page, "e2")).toEqual(["operating"]);
    await expect(page.locator("#dx-cf-e2")).toHaveCount(0);
  });

  test("fits a 390 pixel phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisuals(page);
    for (const method of ["indirect", "direct"]) {
      await page.locator(`#cash-flow [data-entrypad-method=${method}]`).click();
      if (method === "direct") await openClass(page, "customers");
      const box = (await page.locator("#cash-flow svg").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
  });
});

test.describe("cash flow statement by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a finger drag moves an entry to another section", async ({ page }) => {
    await openVisuals(page);
    await direct(page);
    await page.locator("#cf-item-e3").evaluate((el) => el.scrollIntoView({ block: "center" }));
    const finger = await Finger.on(page);
    const from = await center(page.locator("#cf-item-e3"));
    const to = await center(page.locator("#cf-head-financing"));
    await finger.down(from);
    await finger.glide(from, to);
    await finger.up();
    await expect.poll(() => tags(page, "e3")).toEqual(["financing"]);
  });
});

test.describe("cash flow statement in the editor and the embed", () => {
  test.use({ viewport: { width: 1440, height: 1600 } });

  async function openEditor(page: Page): Promise<void> {
    await page.goto("/editor/");
    await page.locator("#cash-flow svg").waitFor();
    await page.waitForFunction(() => window.__editor !== undefined);
  }
  const text = (page: Page) => page.evaluate(() => window.__editor.text());

  test("a retag writes the tag into the entry's header, and nothing else", async ({ page }) => {
    await openEditor(page);
    const before = await text(page);
    await page.locator("#cash-flow [data-entrypad-method=direct]").click();
    await openClass(page, "suppliers-and-employees");
    await page.locator("#cf-item-e2").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect.poll(() => text(page)).toContain("Jan 2  Pay January rent [investing]: Rent Expense 1,800 / Cash 1,800");
    expect(await text(page)).toBe(before.replace("Pay January rent:", "Pay January rent [investing]:"));

    // By drag: the Jan 5 insurance, a multi-line entry, into financing.
    await page.locator("#cf-item-e5").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await mouseDrag(page, await center(page.locator("#cf-item-e5")), await center(page.locator("#cf-head-financing")));
    await expect.poll(() => text(page)).toContain("Jan 5  Insure the shop for a year   [financing]\n  Prepaid Insurance         1,440\n");
  });

  test("an entry whose cash is split has a line in each section, and moving one tags the whole entry", async ({ page }) => {
    await openEditor(page);
    const book = `book "Loan" period 2026-01-01..2026-12-31
open Cash 10,000
open Notes Payable 10,000

Mar 31 Loan payment
  Notes Payable      900
  Interest Expense   100
      Cash               1,000

Apr 1  Oven, half on a note
  Equipment       4,000
      Cash              2,000
      Notes Payable     2,000

show cash-flow: direct
`;
    await page.evaluate((t) => window.__editor.setText(t), book);
    await page.locator("#cash-flow [data-entrypad-method=direct]").click();
    await expect(page.locator("#cf-class-interest-paid")).toContainText("(100)");
    await openClass(page, "interest-paid");
    await expect(page.locator("#cf-item-e1-operating")).toContainText("(100)");
    await expect(page.locator("#cf-item-e1-financing")).toContainText("(900)");
    await expect(page.locator("#cf-item-e2")).toContainText("(2,000)");
    // The note paid for the other half without cash.
    await expect(page.locator("#cf-noncash-e2")).toContainText("Oven, half on a note");
    await expect(page.locator("#cf-noncash-e2")).toContainText("2,000");

    await page.locator("#cf-item-e1-operating").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-entrypad-section="investing"]')).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect.poll(() => text(page)).toMatch(/Mar 31 Loan payment\s+\[financing\]\n/);
    await expect(page.locator("#cf-item-e1")).toContainText("(1,000)");
    await expect(page.locator("#cf-item-e1-operating")).toHaveCount(0);
    await expect(page.locator("#cf-item-e1")).toBeFocused();
  });

  test("the embed player shows the statement", async ({ page }) => {
    await page.goto(`/embed/?visual=cash-flow#v1:${lz.compressToEncodedURIComponent(bakery)}`);
    await page.waitForFunction(() => window.__embed !== undefined);
    await expect(page.locator("#cf-total-operating")).toContainText(shown(expected.cashFlow.operating));
    await expect(page.locator("#cf-ending")).toContainText(shown(expected.cashFlow.endingCash));
    // No squiggles in an embed.
    await expect(page.locator('[id^="dx-cf-"]')).toHaveCount(0);
  });
});
