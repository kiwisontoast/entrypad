import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import lz from "lz-string";
import { crc32, decodeBook, encodeBook } from "../src/share.js";
import { allowClipboard, copiedText } from "./helpers.js";

async function openEditor(page: Page, url = "/editor/"): Promise<void> {
  await page.goto(url);
  // Attached rather than visible: on a touch screen the text waits in its own tab.
  await page.locator(".cm-content").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.__editor !== undefined);
}

const text = (page: Page) => page.evaluate(() => window.__editor.text());

/** Clicks a copy button and returns what it put on the clipboard. */
async function copied(page: Page, button: string): Promise<string> {
  // On a touch screen the share buttons are in the More menu.
  if (await page.locator("#more").isVisible()) await page.locator("#more").click();
  await page.locator(button).click();
  await expect(page.locator("#share-status")).toContainText("copied");
  return copiedText(page);
}

/** The book in a link, read by hand from the format described in share.ts: `#v2:<check>.<book>`. */
function bookIn(link: string): string {
  const [, check, book] = /^#v2:([0-9a-f]{8})\.(.+)$/.exec(new URL(link).hash)!;
  expect(crc32(book!)).toBe(check);
  return lz.decompressFromEncodedURIComponent(book!);
}

const bakery = readFileSync(new URL("../../../examples/sunrise-bakery.entrypad", import.meta.url), "utf8").replace(/\r\n?/g, "\n");

async function openEmbed(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => window.__embed !== undefined);
}

test.describe("sharing", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("a link opens the editor on exactly the same text", async ({ page, context }) => {
    await allowClipboard(context);
    await openEditor(page);
    await page.evaluate(() => window.__editor.setText(window.__editor.text() + "\nJan 31 Owner draws cash\n  Dividends   500\n      Cash        500\n"));
    const before = await text(page);
    const link = await copied(page, "#copy-link");
    expect(link).toMatch(/\/editor\/#v2:/);
    expect(bookIn(link)).toBe(before);

    const other = await context.newPage();
    await openEditor(other, link);
    expect(await text(other)).toBe(before);
    await expect(other.locator("#example")).toHaveValue("shared");
  });

  test("a link carries the reader's own file settings as set lines", async ({ page, context }) => {
    await allowClipboard(context);
    await openEditor(page);
    await page.evaluate(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ autofix: { inferBlankAmount: false } })));
    await openEditor(page);
    const shared = bookIn(await copied(page, "#copy-link"));
    expect(shared.split("\n")[0]).toMatch(/^set autofix\.inferBlankAmount /);
    expect(shared.endsWith(await text(page))).toBe(true);
    await page.evaluate(() => localStorage.clear());
  });

  test("suggests a file when the link is longer than the setting allows", async ({ page, context }) => {
    await allowClipboard(context);
    await openEditor(page);
    await page.evaluate(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ sharing: { linkWarningLength: 1000 } })));
    await openEditor(page);
    await copied(page, "#copy-link");
    await expect(page.locator("#share-status")).toContainText("saving a file may be safer");
    await page.evaluate(() => localStorage.clear());
  });

  test("saves the book as a .entrypad file and opens it again", async ({ page }) => {
    await openEditor(page);
    const before = await text(page);
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#save-file").click()]);
    expect(download.suggestedFilename()).toBe("sunrise-bakery.entrypad");
    const saved = readFileSync(await download.path(), "utf8");
    expect(saved).toBe(before);

    await page.locator("#example").selectOption("bikes");
    await expect.poll(() => text(page)).not.toBe(before);
    await page.locator('input[type="file"]').setInputFiles({ name: "bakery.entrypad", mimeType: "text/plain", buffer: Buffer.from(saved) });
    await expect.poll(() => text(page)).toBe(before);
    await expect(page.locator("#share-status")).toHaveText("Opened bakery.entrypad.");
  });
});

test.describe("embed", () => {
  test.use({ viewport: { width: 1000, height: 700 } });

  async function embedLink(page: Page, context: BrowserContext): Promise<string> {
    await allowClipboard(context);
    await openEditor(page);
    return copied(page, "#copy-embed");
  }

  test("shows one visual without squiggles and steps through by key and button", async ({ page, context }) => {
    const link = await embedLink(page, context);
    expect(link).toContain("/embed/?visual=t-accounts#v2:");
    await openEmbed(page, link);
    await expect(page.locator("#t-cash")).toBeVisible();
    await expect(page.locator('[id^="dx-"]')).toHaveCount(0);
    await expect(page.locator("#position")).toHaveText("All 20 entries");
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#position")).toHaveText("19 of 20");
    await page.keyboard.press("Home");
    await expect(page.locator("#position")).toHaveText("0 of 20");
    await page.locator("#next").click();
    await expect(page.locator("#position")).toHaveText("1 of 20");
    // After the owner's investment only.
    await expect(page.locator("#t-cash")).toContainText("25,000");
  });

  test("works inside an iframe", async ({ page, context }) => {
    const link = await embedLink(page, context);
    const host = await context.newPage();
    await host.setContent(`<!doctype html><title>Host</title><iframe src="${link.replace("t-accounts", "equation")}" width="760" height="460" style="border:0"></iframe>`);
    const frame = host.frameLocator("iframe");
    await expect(frame.locator("#equation, svg").first()).toBeVisible();
    await expect(frame.locator("body")).toContainText("Assets = Liabilities + Equity");
    await frame.locator("#prev").click();
    await expect(frame.locator("#position")).toHaveText("19 of 20");
  });

  test("Previous and Next keep the focus at either end", async ({ page, context }) => {
    await openEmbed(page, await embedLink(page, context));
    const lost = () => page.evaluate(() => document.activeElement === document.body || document.activeElement === null);
    await page.locator("#prev").focus();
    for (let i = 0; i < 25 && !(await page.locator("#prev").isDisabled()); i++) await page.keyboard.press("Enter");
    await expect(page.locator("#position")).toHaveText("0 of 20");
    await expect(page.locator("#prev")).toHaveAttribute("aria-disabled", "true");
    expect(await lost()).toBe(false);
    // Enter on the end button does nothing more.
    await page.keyboard.press("Enter");
    await expect(page.locator("#position")).toHaveText("0 of 20");

    await page.locator("#next").focus();
    for (let i = 0; i < 25 && !(await page.locator("#next").isDisabled()); i++) await page.keyboard.press("Enter");
    await expect(page.locator("#position")).toHaveText("All 20 entries");
    expect(await lost()).toBe(false);
    await expect(page.locator("#prev")).not.toHaveAttribute("aria-disabled");
  });

  test("explains itself when the link has no book", async ({ page }) => {
    await page.goto("/embed/");
    await expect(page.locator("h1")).toHaveText("No book to show");
  });

  test("shows the statement of cash flows by the method the editor shows", async ({ page, context }) => {
    await allowClipboard(context);
    // The bakery with one show line, for the cash flow statement, naming no method.
    const book = `${bakery.replace(/^show .*\n?/gm, "")}\nshow cash-flow\n`;
    const classes = (p: Page) => p.locator("[data-entrypad-cash-class]");
    const linkFor = async (setup: () => Promise<void>) => {
      await openEditor(page);
      await page.evaluate((t) => window.__editor.setText(t), book);
      await setup();
      return copied(page, "#copy-embed");
    };

    // The reader's setting says direct: the link says so too, and the embed draws the direct method's classes.
    await page.goto("/editor/");
    await page.evaluate(() => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ display: { cashFlowMethod: "direct" } })));
    const bySetting = await linkFor(async () => expect(page.locator("#cash-flow [data-entrypad-cash-class]").first()).toBeAttached());
    expect(new URL(bySetting).searchParams.get("method")).toBe("direct");
    await openEmbed(page, bySetting);
    await expect(classes(page).first()).toBeAttached();
    await page.evaluate(() => localStorage.clear());

    // The statement's own switch, with the default setting: the same.
    const bySwitch = await linkFor(() => page.locator("#cash-flow [data-entrypad-method=direct]").click());
    expect(new URL(bySwitch).searchParams.get("method")).toBe("direct");
    await openEmbed(page, bySwitch);
    await expect(classes(page).first()).toBeAttached();

    // Shown by the indirect method, as the embed draws it anyway: the link names no method, as before.
    const indirect = await linkFor(async () => expect(page.locator("#cash-flow svg").first()).toBeAttached());
    expect(new URL(indirect).searchParams.has("method")).toBe(false);
    await openEmbed(page, indirect);
    await expect(page.locator("svg").first()).toBeVisible();
    await expect(classes(page)).toHaveCount(0);
    // A link from before the method was carried still opens, drawn as the book says.
    const old = new URL(bySwitch);
    old.searchParams.delete("method");
    await openEmbed(page, old.href);
    await expect(page.locator("svg").first()).toBeVisible();
    await expect(classes(page)).toHaveCount(0);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

    test("a swipe steps through and the visual fits the screen", async ({ page, context, browserName }) => {
      const desktop = await context.newPage();
      await desktop.setViewportSize({ width: 1440, height: 1100 });
      const link = await embedLink(desktop, context);
      await openEmbed(page, link);
      const box = (await page.locator("svg").first().boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(391);

      // Chromium takes a finger's touches through its DevTools protocol. WebKit
      // has no such channel, so there the touch events come from a script in
      // the page (they reach the same handlers) and a tap from the touchscreen.
      const cdp = browserName === "chromium" ? await context.newCDPSession(page) : undefined;
      const touch = async (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) => {
        if (cdp) return void (await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, radiusX: 8, radiusY: 8, force: 1 }] }));
        await page.evaluate(
          ([kind, px, py]) => {
            const point = { identifier: 1, clientX: px, clientY: py, pageX: px, pageY: py, screenX: px, screenY: py };
            const held = kind === "touchEnd" ? [] : [point];
            const event = new Event(kind.toLowerCase(), { bubbles: true, cancelable: true });
            Object.defineProperties(event, { touches: { value: held }, targetTouches: { value: held }, changedTouches: { value: [point] } });
            (document.elementFromPoint(px, py) ?? document.body).dispatchEvent(event);
          },
          [type, x, y] as const,
        );
      };
      const tap = async (x: number, y: number) => {
        if (!cdp) return page.touchscreen.tap(x, y);
        await touch("touchStart", x, y);
        await touch("touchEnd", x, y);
      };
      // The buttons answer a tap. (Tapped first: the first touch after a fast
      // swipe only stops the browser's fling, as on a real phone.)
      const prev = (await page.locator("#prev").boundingBox())!;
      await tap(prev.x + prev.width / 2, prev.y + prev.height / 2);
      await expect(page.locator("#position")).toHaveText("19 of 20");
      // Swiping right to left, from the empty canvas below the visual, goes forward.
      const y = Math.min(box.y + box.height + 40, 760);
      await touch("touchStart", 330, y);
      for (const x of [290, 230, 170, 110]) await touch("touchMove", x, y);
      await touch("touchEnd", 110, y);
      await expect(page.locator("#position")).toHaveText("All 20 entries");
      // And left to right goes back.
      await touch("touchStart", 60, y);
      for (const x of [100, 160, 220, 280]) await touch("touchMove", x, y);
      await touch("touchEnd", 280, y);
      await expect(page.locator("#position")).toHaveText("19 of 20");
    });
  });
});

test.describe("share links that can't be read", () => {
  test("decodeBook doesn't throw on a malformed link (the editor reads the hash before it draws)", () => {
    expect(() => decodeBook("#v1:z")).not.toThrow();
    expect(decodeBook("#v1:z")).toEqual({ kind: "broken" });
    expect(decodeBook("#v1:zz")).toEqual({ kind: "broken" });
  });

  test("decodeBook never throws, on 3,000 random hashes", () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$.%";
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    for (let n = 0; n < 3000; n++) {
      let hash = n % 2 ? "#v1:" : "#v2:";
      for (let i = next() % 40; i > 0; i--) hash += alphabet[next() % alphabet.length];
      expect(() => decodeBook(hash), hash).not.toThrow();
    }
  });

  test("tells an ordinary address from a share link", () => {
    for (const hash of ["", "#", "#top", "#v", "#version"]) expect(decodeBook(hash), hash).toEqual({ kind: "none" });
    for (const hash of ["#v1", "#v1:", "#v2", "#v2:", "#v9:abc"]) expect(decodeBook(hash), hash).toEqual({ kind: "broken" });
  });

  test("writes a checked link and reads it back", () => {
    const hash = encodeBook(bakery);
    expect(hash).toMatch(/^v2:[0-9a-f]{8}\.[A-Za-z0-9+$-]+$/);
    expect(decodeBook(`#${hash}`)).toEqual({ kind: "book", text: bakery });
    // The check is the standard CRC-32.
    expect(crc32("123456789")).toBe("cbf43926");
  });

  test("reports every cut of a link instead of opening part of the book", () => {
    const hash = `#${encodeBook(bakery)}`;
    for (let n = 1; n < hash.length; n++) expect(decodeBook(hash.slice(0, n)).kind, `cut to ${n}`).not.toBe("book");
  });

  test("still reads version 1 links", () => {
    expect(decodeBook(`#v1:${lz.compressToEncodedURIComponent(bakery)}`)).toEqual({ kind: "book", text: bakery });
  });

  test("reads a link whose characters were percent-encoded on the way", () => {
    const [version, rest] = encodeBook(bakery).split(":");
    expect(decodeBook(`#${version}:${encodeURIComponent(rest!).replace(/\$/g, "%24")}`)).toEqual({ kind: "book", text: bakery });
  });

  test("a malformed link opens the editor, with a message and the default example", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openEditor(page, "/editor/#v1:z");
    await expect(page.locator("#link-note")).toContainText("This link couldn't be read");
    await expect(page.locator("#link-note")).toContainText("The Sunrise Bakery (January) example is open instead.");
    await expect(page.locator("#example")).toHaveValue("bakery");
    expect(await text(page)).toBe(bakery);
    // The broken hash is gone, so a reload opens the editor as usual.
    expect(await page.evaluate(() => location.hash)).toBe("");
    await page.locator("#link-note button").click();
    await expect(page.locator("#link-note")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a second link opened in the same tab opens its book, and undo brings back the text before", async ({ page }) => {
    await openEditor(page);
    const before = `${bakery}\n# an edit\n`;
    await page.evaluate((t) => window.__editor.setText(t), before);
    const other = 'book "Second" period 2026-01-01..2026-01-31\n';
    await page.evaluate((hash) => (location.hash = hash), encodeBook(other));
    await expect.poll(() => text(page)).toBe(other);
    await expect(page.locator("#example")).toHaveValue("shared");
    await expect(page.locator("#share-status")).toHaveText("Opened the shared book. Undo brings back the text you had before.");
    await page.locator(".cm-content").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => text(page)).toBe(before);
  });

  test("a malformed link opened in the same tab leaves the book as it was", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openEditor(page);
    const before = `${bakery}\n# an edit\n`;
    await page.evaluate((t) => window.__editor.setText(t), before);
    await page.evaluate(() => (location.hash = "v1:z"));
    await expect(page.locator("#link-note")).toContainText("The book you had open is unchanged.");
    expect(await text(page)).toBe(before);
    expect(await page.evaluate(() => location.hash)).toBe("");
    expect(errors).toEqual([]);
  });

  test("a link that was cut off says so too", async ({ page }) => {
    const hash = encodeBook("book \"Cut\" period 2026-01-01..2026-01-31\n\nJan 5 Rent\n  Rent Expense 500\n      Cash 500\n");
    await openEditor(page, `/editor/#${hash.slice(0, -3)}`);
    await expect(page.locator("#link-note")).toContainText("This link couldn't be read");
    await expect(page.locator("h1")).not.toHaveText("Cut");
  });

  test("an embed with a malformed link explains itself", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/embed/?visual=t-accounts#v1:z");
    await expect(page.locator("h1")).toHaveText("This link couldn't be read");
    expect(errors).toEqual([]);
  });
});
