import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import lz from "lz-string";
import { COUNT_SCRIPT, GOATCOUNTER_ORIGIN } from "../src/metrics.js";
import { center, mouseDrag } from "./helpers.js";

/**
 * The usage counts (src/metrics.ts). They run only on the live site, so a
 * test turns them on for its pages with the flag the test build reads, and
 * catches every request to GoatCounter before it leaves the machine.
 */

const SECRET = "Quillfeather Private Ledger";
const book = readFileSync(new URL("../../../examples/sunrise-bakery.entrypad", import.meta.url), "utf8")
  .replace(/\r\n?/g, "\n")
  .replace('book "Sunrise Bakery"', `book "${SECRET}"`);
const payload = lz.compressToEncodedURIComponent(book);
const hash = `#v1:${payload}`;

/** Words from the book and its link that must never reach GoatCounter. */
const BOOK_WORDS = ["Quillfeather", "Private", "Ledger", "Bakery", "Flour", "Owner invests", "v1:", payload.slice(0, 24), payload.slice(-24)];

interface Count {
  url: string;
  body: string | null;
  fields: Record<string, string>;
}

/** Catches every request to GoatCounter, answering it as GoatCounter would, so nothing leaves the machine. */
async function catchCounts(page: Page): Promise<Count[]> {
  const counts: Count[] = [];
  await page.route(`${GOATCOUNTER_ORIGIN}/**`, async (route) => {
    const request = route.request();
    counts.push({ url: request.url(), body: request.postData(), fields: Object.fromEntries(new URL(request.url()).searchParams) });
    await route.fulfill({ status: 200, contentType: "image/gif", body: "" });
  });
  return counts;
}

/** Turns counting on for every page and frame the test opens, as if they were on the live site. Only the test build reads the flag. */
async function countHere(page: Page): Promise<void> {
  test.skip(!!process.env.ENTRYPAD_E2E_URL, "Only the test build can turn the counts on away from the live site");
  await page.addInitScript(() => {
    window.__entrypadMetricsHost = true;
  });
}

/** Every request a page makes, by address. */
function watchRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  return urls;
}

/** Nothing in a count names the book, its link, or anything after the page's path. */
function expectNothingFromTheBook(counts: Count[], more: string[] = []): void {
  for (const count of counts) {
    const sent = decodeURIComponent(`${count.url} ${count.body ?? ""}`);
    for (const word of [...BOOK_WORDS, ...more]) expect(sent, word).not.toContain(word);
    expect(Object.keys(count.fields).every((f) => ["p", "r", "t", "e", "s", "b", "rnd"].includes(f)), count.url).toBe(true);
    expect(count.body ?? "").toBe("");
  }
}

async function openEditor(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => window.__editor !== undefined);
}

const editorText = (page: Page) => page.evaluate(() => window.__editor.text());

/** Moves the Jan 4 supplies purchase from Supplies to Equipment, and waits for the text to change. */
async function dragAPosting(page: Page): Promise<void> {
  const before = await editorText(page);
  await mouseDrag(page, await center(page.locator("#p-e4-0")), await center(page.locator("#t-equipment")));
  await expect.poll(() => editorText(page)).not.toBe(before);
}

async function exportSvg(page: Page): Promise<void> {
  await page.locator("#t-accounts .export summary").click();
  await Promise.all([page.waitForEvent("download"), page.locator("#t-accounts .export-svg").click()]);
  await expect(page.locator("#t-accounts .export-status")).toHaveText("SVG saved");
}

test.describe("usage counts", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("send nothing at all from a test run, nor load count.js", async ({ page }) => {
    const urls = watchRequests(page);
    await openEditor(page, `/editor/?example=bikes${hash}`);
    await exportSvg(page);
    await dragAPosting(page);
    await page.goto("/");
    await page.locator("#hero-demo svg").waitFor();
    await page.goto(`/embed/?visual=t-accounts${hash}`);
    await page.locator("svg").first().waitFor();
    await page.goto("/docs/");
    await page.waitForLoadState("networkidle");
    expect(urls.filter((u) => u.startsWith(GOATCOUNTER_ORIGIN) || u.includes(COUNT_SCRIPT))).toEqual([]);
    expect(await page.evaluate(() => window.goatcounter)).toBeUndefined();
  });

  test("count the editor opened from a share link by its path alone, and an export and a drag by their names, once each", async ({ page }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    await openEditor(page, `/editor/?example=bikes${hash}`);
    expect(await editorText(page)).toBe(book);
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/"]);
    expect(counts[0]!.fields.e).toBeUndefined();

    await exportSvg(page);
    await dragAPosting(page);
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/", "export:svg", "drag:t-accounts"]);
    expect(counts.slice(1).map((c) => c.fields.e)).toEqual(["true", "true"]);

    // The same again counts nothing more on this page load.
    await page.locator("#t-accounts .export summary").click();
    await exportSvg(page);
    await page.locator("#t-accounts .export summary").click();
    await page.locator("#cl-e1-0").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/", "export:svg", "drag:t-accounts", "drag:entry-cards"]);
    expectNothingFromTheBook(counts, ["example", "bikes"]);
  });

  test("count the embed's load with the framing page's origin only, and the visual it shows", async ({ page, baseURL }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    // A page on another origin that sends its whole address as the referrer, to check only its origin is kept. It is
    // served from this machine, as the browser lets only a local page frame one on localhost.
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta name="referrer" content="unsafe-url"><iframe id="framed" src="${baseURL}/embed/?visual=t-accounts${hash}" width="1200" height="1000"></iframe>`);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await page.goto(`${host}/courses/acct-301/private-notes?student=12345`);
      const frame = page.frameLocator("#framed");
      await expect(frame.locator("svg").first()).toBeVisible();
      const referrer = await page.frames()[1]!.evaluate(() => document.referrer);
      expect(referrer).toBe(`${host}/courses/acct-301/private-notes?student=12345`);
      await expect
        .poll(() => counts.map((c) => c.fields))
        .toEqual([
          expect.objectContaining({ p: "/embed/", r: host }),
          expect.objectContaining({ p: "embed:t-accounts", r: host, e: "true" }),
        ]);

      // A drag and a step through the entries send nothing more.
      const embed = page.frames()[1]!;
      const before = await embed.evaluate(() => JSON.stringify(window.__embed.book().entries));
      await mouseDrag(page, await center(frame.locator("#p-e4-0")), await center(frame.locator("#t-equipment")));
      await expect.poll(() => embed.evaluate(() => JSON.stringify(window.__embed.book().entries))).not.toBe(before);
      await frame.locator("#prev").click();
      await expect.poll(() => embed.evaluate(() => window.__embed.at())).toBeLessThan(await embed.evaluate(() => window.__embed.book().entries.length));
      await page.waitForTimeout(500);
      expect(counts).toHaveLength(2);
      expectNothingFromTheBook(counts, ["courses", "private-notes", "student", "12345", "visual"]);
    } finally {
      await new Promise((done) => server.close(done));
    }
  });

  test("send nothing when the browser asks not to be tracked", async ({ browser }) => {
    for (const [name, value] of [
      ["doNotTrack", "1"],
      ["globalPrivacyControl", true],
    ] as const) {
      const page = await browser.newPage();
      await countHere(page);
      await page.addInitScript(([key, v]) => Object.defineProperty(Navigator.prototype, key, { get: () => v, configurable: true }), [name, value] as const);
      const urls = watchRequests(page);
      await openEditor(page, `/editor/${hash}`);
      await exportSvg(page);
      await page.goto("/docs/");
      await page.waitForLoadState("networkidle");
      expect(urls.filter((u) => u.startsWith(GOATCOUNTER_ORIGIN) || u.includes(COUNT_SCRIPT)), name).toEqual([]);
      await page.close();
    }
  });

  test("count a gallery card's Open in the editor on the landing page", async ({ page }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    // Stays on the page, so the test reads what the click sent rather than following the link.
    await page.addInitScript(() =>
      addEventListener(
        "click",
        (e) => {
          if (e.target instanceof Element && e.target.closest("a.open")) e.preventDefault();
        },
        true,
      ),
    );
    await page.goto("/");
    await page.locator("#gallery").scrollIntoViewIfNeeded();
    const open = page.locator("#gallery .card a.open").first();
    await open.click();
    await open.click();
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/", "home-open:t-accounts"]);
    expectNothingFromTheBook(counts);
  });
});
