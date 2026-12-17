import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { PNG } from "pngjs";

async function openEditor(page: Page): Promise<void> {
  await page.goto("/editor/");
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__editor !== undefined);
}

/** Opens a visual's export menu and saves what one of its buttons downloads. */
async function exportFile(page: Page, section: string, button: string): Promise<{ name: string; bytes: Buffer }> {
  await page.locator(`#${section} .export summary`).click();
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), page.locator(`#${section} .${button}`).click()]);
  const path = await download.path();
  return { name: download.suggestedFilename(), bytes: readFileSync(path) };
}

/** Graphic Control Extensions, one per GIF frame. */
const gifFrames = (bytes: Buffer) => {
  let n = 0;
  for (let i = 0; i + 2 < bytes.length; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04) n++;
  return n;
};

test.describe("editor export", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("saves an entry cards SVG with its fonts and without squiggles", async ({ page }) => {
    await openEditor(page);
    // The bakery has an inferred amount, so the editor draws a hint squiggle.
    expect(await page.locator('#cards [data-entrypad-layer="diagnostics"]').count()).toBeGreaterThan(0);
    const { name, bytes } = await exportFile(page, "cards", "export-svg");
    expect(name).toBe("sunrise-bakery-entries.svg");
    const svg = bytes.toString("utf8");
    expect(svg.startsWith("<?xml")).toBe(true);
    expect(svg).toContain("@font-face");
    expect(svg).not.toContain('data-entrypad-layer="diagnostics"');
  });

  test("saves a PNG at the resolution setting, 2x by default", async ({ page }) => {
    await openEditor(page);
    const svg = page.locator("#t-accounts svg").first();
    const width = Number(await svg.getAttribute("width"));
    const height = Number(await svg.getAttribute("height"));
    const { name, bytes } = await exportFile(page, "t-accounts", "export-png");
    expect(name).toBe("sunrise-bakery-t-accounts.png");
    const png = PNG.sync.read(bytes);
    expect(png.width).toBe(Math.round(width * 2));
    expect(png.height).toBe(Math.round(height * 2));
    // Not blank: the canvas colour and dark ink both appear.
    const colours = new Set<number>();
    for (let i = 0; i < png.data.length; i += 4 * 97) colours.add(png.data.readUInt32BE(i));
    expect(colours.size).toBeGreaterThan(3);
  });

  test("copies a PNG to the clipboard", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEditor(page);
    await page.locator("#equation .export summary").click();
    await page.locator("#equation .export-copy").click();
    await expect(page.locator("#equation .export-status")).toHaveText("Copied. Paste it into a slide.", { timeout: 30_000 });
    const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
    expect(types).toContain("image/png");
  });

  test("saves a step-through GIF, one frame per entry plus the empty books", async ({ page }) => {
    test.setTimeout(120_000);
    await openEditor(page);
    const count = await page.evaluate(() => window.__editor.book().entries.length);
    await expect(page.locator("#equation .export-gif")).toHaveText("Download GIF of the month");
    const { name, bytes } = await exportFile(page, "equation", "export-gif");
    expect(name).toBe("sunrise-bakery-equation.gif");
    expect(bytes.subarray(0, 6).toString("latin1")).toBe("GIF89a");
    expect(gifFrames(bytes)).toBe(count + 1);
    // The live visual wasn't touched by the step-through.
    await expect(page.locator("#position")).toHaveText(`All ${count} entries`);
  });

  test("captures each entry card frame once the cards have settled", async ({ page }) => {
    test.setTimeout(120_000);
    await openEditor(page);
    const svgs = await recordSvgs(page);
    await exportFile(page, "cards", "export-gif");
    const frames = await svgs();
    // A card still fading in carries an opacity; frame n is the first to show entry n.
    for (let n = 2; n < 6; n++) expect(frames[n], `frame ${n}`).not.toMatch(new RegExp(`<g[^>]*id="frame-e${n}"[^>]*opacity=`));
  });

  test("the cash flow GIF uses the method chosen on screen", async ({ page }) => {
    test.setTimeout(120_000);
    await openEditor(page);
    await page.locator('#cash-flow [data-entrypad-method="direct"]').click();
    const svgs = await recordSvgs(page);
    await exportFile(page, "cash-flow", "export-gif");
    const last = (await svgs()).at(-1)!;
    // Operating cash by class, with the reconciliation of net income beneath rather than in the operating section.
    expect(last).toContain('id="cf-class-customers"');
    expect(last).not.toContain('id="cf-net-income"');
    expect(last).toContain('id="cf-rec-net-income"');
  });

  test("the schedule GIF shows the asset and the rows chosen on screen", async ({ page }) => {
    test.setTimeout(120_000);
    await openEditor(page);
    await page.evaluate(() =>
      window.__editor.setText(
        'book "Two assets" period 2026-01-01..2026-01-31\nasset "Ovens" account Equipment cost 12,000 salvage 0 life 5 years method straight-line from 2026-01-03\nasset "Mixer" account Equipment cost 3,600 salvage 0 life 3 years method straight-line from 2026-01-08\n\nJan 3  Buy ovens: Equipment 12,000 / Cash 12,000\nJan 8  Buy a mixer: Equipment 3,600 / Cash 3,600\n',
      ),
    );
    await page.locator("#schedule select").selectOption({ label: "Mixer" });
    await page.locator('#schedule [data-entrypad-grain="month"]').click();
    const svgs = await recordSvgs(page);
    await exportFile(page, "schedule", "export-gif");
    const first = (await svgs())[0]!;
    expect(first).toContain("Mixer: depreciation schedule");
    expect(first).toContain(">Month<");
  });

  test("the year book's balance sheet splits the loan between current and long-term liabilities, on screen and in its SVG", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/editor/?example=bakery-2026");
    await page.locator(".cm-content").waitFor();
    await page.waitForFunction(() => window.__editor !== undefined);
    // At 31 December 2026 the loan's 4,279.60 is 1,987.66 due within a year and 2,291.94 after, shown in whole dollars.
    const sheet = page.locator("#statement-flow #sf-bs");
    await expect(sheet).toContainText("Current portion of long-term debt1,988");
    await expect(sheet).toContainText("Total current liabilities18,049");
    await expect(sheet).toContainText("Long-term liabilities");
    await expect(sheet).toContainText("Long-term debt, less current portion2,292");
    await expect(sheet).toContainText("Total liabilities20,341");
    await expect(sheet).not.toContainText("Notes Payable");
    const svg = (await exportFile(page, "statement-flow", "export-svg")).bytes.toString("utf8");
    expect(svg).toContain("Current portion of long-term debt");
    expect(svg).toContain("Long-term debt, less current portion");
  });

  test.describe("a book longer than the GIF limit", () => {
    async function openYear(page: Page, limit: number) {
      await openEditor(page);
      await page.evaluate((n) => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ export: { gifMaxEntries: n } })), limit);
      await page.goto("/editor/?example=bakery-2026");
      await page.locator(".cm-content").waitFor();
      await page.waitForFunction(() => window.__editor !== undefined);
    }
    test.afterEach(async ({ page }) => page.evaluate(() => localStorage.clear()));

    test("steps through only the first entries, and the menu says so", async ({ page }) => {
      test.setTimeout(120_000);
      await openYear(page, 10);
      const count = await page.evaluate(() => window.__editor.book().entries.length);
      expect(count).toBeGreaterThan(10);
      await expect(page.locator("#equation .export-gif")).toHaveText("Download GIF of the first 10 entries");
      const { bytes } = await exportFile(page, "equation", "export-gif");
      expect(gifFrames(bytes)).toBe(11);
      await expect(page.locator("#equation .export-status")).toContainText(`the first 10 of ${count} entries`);
    });

    test("shows its progress and can be cancelled", async ({ page }) => {
      test.setTimeout(120_000);
      await openYear(page, 250);
      const count = await page.evaluate(() => window.__editor.book().entries.length);
      await expect(page.locator("#t-accounts .export-gif")).toHaveText(`Download GIF of all ${count} entries`);
      let downloads = 0;
      page.on("download", () => downloads++);
      await page.locator("#t-accounts .export summary").click();
      await page.locator("#t-accounts .export-gif").click();
      const progress = page.locator("#t-accounts .export-progress");
      await expect.poll(() => progress.evaluate((el) => (el as HTMLProgressElement).value), { timeout: 30_000 }).toBeGreaterThan(0);
      await page.locator("#t-accounts .export-cancel").click();
      await expect(page.locator("#t-accounts .export-status")).toHaveText("GIF canceled.");
      await expect(progress).toHaveCount(0);
      await expect(page.locator("#t-accounts .export-gif")).not.toHaveAttribute("aria-disabled");
      // The cancel button has gone, so the focus moves back to the button that started the GIF.
      expect(await page.evaluate(() => document.activeElement?.className)).toBe("export-gif");
      await page.waitForTimeout(500);
      expect(downloads).toBe(0);
    });
  });

  test("an export by keyboard leaves the focus on its button", async ({ page }) => {
    await openEditor(page);
    await page.locator("#t-accounts .export summary").focus();
    await page.keyboard.press("Enter");
    await page.locator("#t-accounts .export-svg").focus();
    const download = page.waitForEvent("download");
    await page.keyboard.press("Enter");
    await download;
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.activeElement?.className)).toBe("export-svg");
  });
});

/** Records every SVG the export serialises, in order. */
async function recordSvgs(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const w = window as unknown as { __svgs: string[] };
    w.__svgs = [];
    const serialize = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function (node: Node) {
      const s = serialize.call(this, node);
      w.__svgs.push(s);
      return s;
    };
  });
  return () => page.evaluate(() => (window as unknown as { __svgs: string[] }).__svgs);
}
