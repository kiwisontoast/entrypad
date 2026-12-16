import { expect, test } from "@playwright/test";
import { britishLeft } from "../src/docs/american.js";

test.describe("shorthand reference", () => {
  test("is the spec in American English, with working contents and links", async ({ page }) => {
    await page.goto("/docs/");
    await expect(page.locator("h1")).toHaveText("The Entrypad shorthand");
    await expect(page.locator(".contents li").first()).toHaveText("A complete example");
    const prose = await page.locator(".reference").evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("pre, code").forEach((c) => c.remove());
      return copy.textContent ?? "";
    });
    expect(britishLeft(prose)).toEqual([]);
    expect(prose).toContain("journalize");
    // Code keeps its own spelling: setting keys and shorthand are never changed.
    await expect(page.locator(".reference pre").first()).toContainText('book "Sunrise Bakery" period 2026-01-01..2026-01-31');
    const broken = await page.evaluate(() =>
      [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href")!.slice(1)).filter((id) => !document.getElementById(id)),
    );
    expect(broken).toEqual([]);
  });

  test("the component reference renders, in American English", async ({ page }) => {
    await page.goto("/docs/components/");
    await expect(page.locator("h1")).toHaveText("Entrypad components");
    await expect(page.locator(".contents")).toContainText("Props every visual takes");
    await expect(page.locator(".reference pre").first()).toContainText('import { parse, TAccount } from "entrypad";');
    const prose = await page.locator(".reference").evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("pre, code").forEach((c) => c.remove());
      return copy.textContent ?? "";
    });
    expect(britishLeft(prose)).toEqual([]);
    expect(prose).toContain("Colors and fonts");
  });

  for (const pack of [
    { path: "/docs/finance/", title: "The corporate finance pack", first: "Discounted cash flow models", code: "registerPack(financePack);", converted: "neighboring" },
    { path: "/docs/intermediate/", title: "The intermediate accounting pack", first: "Accounts", code: "registerPack(intermediatePack);", converted: "amortization" },
    { path: "/docs/managerial/", title: "The managerial accounting pack", first: "Cost-volume-profit", code: "registerPack(managerialPack);", converted: "favorable" },
  ]) {
    test(`the reference at ${pack.path} renders in American English, its links working on the site`, async ({ page }) => {
      await page.goto(pack.path);
      await expect(page.locator("h1")).toHaveText(pack.title);
      await expect(page.locator(".contents li").first()).toHaveText(pack.first);
      await expect(page.locator(`nav[aria-label="Site"] a[href="${pack.path}"]`)).toHaveAttribute("aria-current", "page");
      await expect(page.locator(".reference pre").first()).toContainText(pack.code);
      const prose = await page.locator(".reference").evaluate((el) => {
        const copy = el.cloneNode(true) as HTMLElement;
        copy.querySelectorAll("pre, code").forEach((c) => c.remove());
        return copy.textContent ?? "";
      });
      expect(britishLeft(prose)).toEqual([]);
      expect(prose).toContain(pack.converted);
      // Dates read month first.
      expect(prose).toMatch(/December 31, 2017|January 1, 2027|December 31, 2027/);
      const broken = await page.evaluate(() =>
        [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href")!.slice(1)).filter((id) => !document.getElementById(id)),
      );
      expect(broken).toEqual([]);
      // A link to another document goes to its page on the site, never to a Markdown file.
      const links = await page.locator(".reference a").evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
      expect(links.filter((href) => href.endsWith(".md") || href.includes(".md#"))).toEqual([]);
      expect(links).toContain("/docs/");
    });
  }

  test("every reference page links to the others", async ({ page }) => {
    for (const path of ["/docs/", "/docs/components/", "/docs/finance/", "/docs/intermediate/", "/docs/managerial/"]) {
      await page.goto(path);
      const nav = page.locator('nav[aria-label="Site"]');
      for (const [href, name] of [["/docs/", "Shorthand"], ["/docs/components/", "Components"], ["/docs/finance/", "Finance"], ["/docs/intermediate/", "Intermediate"], ["/docs/managerial/", "Managerial"]]) {
        await expect(nav.locator(`a[href="${href}"]`), `${path} ${name}`).toHaveText(name!);
      }
    }
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test("fits the screen; wide tables and code scroll inside themselves", async ({ page }) => {
      for (const path of ["/docs/", "/docs/finance/", "/docs/intermediate/", "/docs/managerial/"]) {
        await page.goto(path);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
      }
    });
  });
});
