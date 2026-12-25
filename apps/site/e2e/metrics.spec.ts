import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import lz from "lz-string";
import { COUNT_SCRIPT, COUNT_SCRIPT_INTEGRITY, GOATCOUNTER_ORIGIN } from "../src/metrics.js";
import { Finger } from "./finger.js";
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
    expect(Object.keys(count.fields).every((f) => ["p", "r", "t", "e", "s", "b", "ns", "rnd"].includes(f)), count.url).toBe(true);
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
  if (!(await page.locator("#t-accounts details.export").evaluate((d) => (d as HTMLDetailsElement).open))) await page.locator("#t-accounts .export summary").click();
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

  test("load count.js with its pinned integrity, and count nothing when the script served isn't the pinned one", async ({ page }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    await page.goto("/docs/");
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/docs/"]);
    expect(await page.locator(`script[src="${COUNT_SCRIPT}"]`).getAttribute("integrity")).toBe(COUNT_SCRIPT_INTEGRITY);

    // The same script with one byte changed: the browser refuses to run it, so nothing is sent.
    await page.route(`**${COUNT_SCRIPT}`, async (route) => {
      const original = await route.fetch();
      await route.fulfill({ response: original, body: `${await original.text()}\n// changed` });
    });
    counts.length = 0;
    await page.goto("/docs/components/");
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    expect(counts).toEqual([]);
    expect(await page.evaluate(() => typeof window.goatcounter?.count)).toBe("undefined");
  });

  test("count the editor opened from a share link by its path alone, each export and drag by name, and a held key once", async ({ page }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    await openEditor(page, `/editor/?example=bikes${hash}`);
    expect(await editorText(page)).toBe(book);
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/"]);
    expect([counts[0]!.fields.e, counts[0]!.fields.ns]).toEqual([undefined, undefined]);

    await exportSvg(page);
    // A held arrow key on a posting: a dozen moves in quick succession count as one drag.
    const before = await editorText(page);
    await page.locator("#p-e4-0").focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowUp");
    await expect.poll(() => editorText(page)).not.toBe(before);
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/", "export:svg", "drag:t-accounts"]);

    // The same export more than two seconds after the first counts again, and so does a drag.
    await page.waitForTimeout(2_100);
    await exportSvg(page);
    await dragAPosting(page);
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/", "export:svg", "drag:t-accounts", "export:svg", "drag:t-accounts"]);
    // Each event goes with no_session, so GoatCounter counts it every time rather than once a visitor.
    expect(counts.slice(1).map((c) => [c.fields.e, c.fields.ns])).toEqual(Array(4).fill(["true", "true"]));
    expectNothingFromTheBook(counts, ["example", "bikes"]);
  });

  test("count a saved hledger journal by the export's fixed name alone", async ({ page }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    await openEditor(page, `/editor/${hash}`);
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#save-journal").click()]);
    expect(download.suggestedFilename()).toBe("quillfeather-private-ledger.journal");
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/", "export:hledger"]);
    expectNothingFromTheBook(counts, ["quillfeather", "journal"]);
  });

  test("count a journal opened with the Open file button, and a copied embed link", async ({ page }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    await openEditor(page, "/editor/?example=blank&year=2026");
    const journal = ["; Quillfeather Private Ledger", "2026-01-03 Buy oven", "    assets:equipment     $8,000", "    assets:cash         $-8,000", ""].join("\n");
    await page.locator('input[type="file"]').setInputFiles({ name: "quillfeather.journal", mimeType: "text/plain", buffer: Buffer.from(journal) });
    await page.locator("#import-insert").click();
    await expect.poll(() => editorText(page)).toContain("Buy oven");
    await page.locator("#copy-embed").click();
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/", "file-open", "import-journal", "embed-link"]);
    expectNothingFromTheBook(counts, ["oven", "equipment", "quillfeather"]);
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

  test("count a gallery card's Open in the editor and the Try it link on the landing page", async ({ page }) => {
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
    // Two clicks in quick succession count once.
    await open.click();
    await open.click();
    await page.locator("#try").scrollIntoViewIfNeeded();
    await page.locator("#try a.open").click();
    await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/", "home-open:t-accounts", "home-try-it"]);
    expectNothingFromTheBook(counts);
  });
});

/** Opens the editor on the shared book with a touch layout, and waits for its first counts. */
async function openTouchEditor(page: Page, counts: Count[], layout: string): Promise<void> {
  await page.goto(`/editor/${hash}`);
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
  await expect.poll(() => counts.map((c) => c.fields.p)).toEqual(["/editor/", `touch-layout:${layout}`]);
}

/** A finger tap on an element in a visual, as a person's would land. */
async function fingerTap(page: Page, target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  const finger = await Finger.on(page);
  await finger.down(await center(target));
  await finger.up();
}

test.describe("usage counts on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("count the touch layout once, the entry form, the action bar and the key bar by name, and nothing typed", async ({ page }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    await openTouchEditor(page, counts, "phone");

    // The form: a new entry saved, then an entry deleted. The memo typed in it is never sent.
    await page.locator("#new-entry").tap();
    await page.locator("#entry-memo").fill("Quillfeather secret memo");
    await page.locator("#entry-save").tap();
    await expect.poll(() => editorText(page)).toContain("Quillfeather secret memo");
    await page.locator('.entry-row[data-entry="e2"]').tap();
    await page.locator("#entry-delete").tap();
    await expect(page.locator(".entry-form")).toHaveCount(0);

    // The action bar: a card line flipped, then another opened in the form and the form closed.
    await page.locator("#tab-visuals").tap();
    await fingerTap(page, page.locator("#cl-e3-1"));
    await page.locator("#action-flip").tap();
    await expect(page.locator(".action-bar")).toHaveCount(0);
    await fingerTap(page, page.locator("#cl-e3-0"));
    await page.locator("#action-edit").tap();
    await page.locator("#entry-cancel").tap();

    // The key bar, then typing straight into the text.
    await page.locator("#tab-text").tap();
    await page.locator(".cm-line").first().click();
    await page.locator("#key-dr").tap();
    await page.keyboard.type(" Quillfeather typed");

    await expect
      .poll(() => counts.map((c) => c.fields.p))
      .toEqual(["/editor/", "touch-layout:phone", "entry-form:new", "entry-form:save", "entry-form:delete", "action-bar:flip", "action-bar:edit", "key-bar"]);
    expectNothingFromTheBook(counts, ["secret", "memo", "typed"]);
  });
});

test.describe("usage counts on a tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });

  test("count the tablet layout once a page load", async ({ page }) => {
    await countHere(page);
    const counts = await catchCounts(page);
    await openTouchEditor(page, counts, "tablet");
    // Turning the tablet doesn't count the layout again.
    await page.setViewportSize({ width: 1180, height: 820 });
    await page.waitForTimeout(500);
    expect(counts.map((c) => c.fields.p)).toEqual(["/editor/", "touch-layout:tablet"]);
  });
});
