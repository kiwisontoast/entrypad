import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import lz from "lz-string";
import { PNG } from "pngjs";
import { COUNT_SCRIPT, GOATCOUNTER_ORIGIN } from "../src/metrics.js";

/**
 * The site under the security headers in netlify.toml. A preview server
 * can't send them, so these tests serve the built site from a small server
 * that applies the [[headers]] rules as Netlify does: every rule whose path
 * matches, with values of the same header from different rules joined by
 * commas. Pages are loaded from localhost, and a page on 127.0.0.1, another
 * origin, frames them.
 */

const site = resolve(import.meta.dirname, "../dist-profile");

interface Rule {
  path: string;
  pattern: RegExp;
  values: Record<string, string>;
}

/** The [[headers]] rules of netlify.toml, which uses only `for = "..."` and `Name = "value"` lines in them. */
function headerRules(): Rule[] {
  const toml = readFileSync(resolve(import.meta.dirname, "../../../netlify.toml"), "utf8").replace(/\r\n/g, "\n");
  return toml
    .split(/^\[\[headers\]\]$/m)
    .slice(1)
    .map((block) => {
      const body = block.split(/^\[(?!headers\.values\])/m)[0]!;
      const path = /^\s*for\s*=\s*"([^"]+)"/m.exec(body)![1]!;
      const values: Record<string, string> = {};
      const valueLines = body.split(/^\s*\[headers\.values\]\s*$/m)[1] ?? "";
      for (const m of valueLines.matchAll(/^\s*([A-Za-z-]+)\s*=\s*"([^"]*)"\s*$/gm)) values[m[1]!] = m[2]!;
      const pattern = new RegExp(`^${path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
      return { path, pattern, values };
    });
}

const rules = headerRules();
const matching = (path: string) => rules.filter((r) => r.pattern.test(path));

function headersFor(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of matching(path)) {
    for (const [name, value] of Object.entries(rule.values)) out[name] = out[name] ? `${out[name]}, ${value}` : value;
  }
  return out;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".txt": "text/plain",
  ".xml": "application/xml",
  ".json": "application/json",
};

let server: Server;
let local: string;
let other: string;

test.beforeAll(async () => {
  expect(existsSync(join(site, "editor", "index.html")), "the site is built into dist-profile").toBe(true);
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = decodeURIComponent(url.pathname);
    // A page on another origin that opens windows, as a test tells it to.
    if (path === "/opener-host") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Opener</title>");
      return;
    }
    // A page on another origin that frames the address it is given.
    if (path === "/frame-host") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><iframe id="framed" src="${url.searchParams.get("src")}" width="900" height="700"></iframe>`);
      return;
    }
    let file = normalize(join(site, path));
    if (!file.startsWith(site)) {
      res.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!path.endsWith("/")) {
        res.writeHead(301, { Location: `${path}/` }).end();
        return;
      }
      file = join(file, "index.html");
    }
    if (!existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", ...headersFor(path) });
    res.end(readFileSync(file));
  });
  // All interfaces, so both localhost (which may be ::1) and 127.0.0.1 reach it.
  await new Promise<void>((done) => server.listen(0, done));
  const { port } = server.address() as AddressInfo;
  local = `http://localhost:${port}`;
  other = `http://127.0.0.1:${port}`;
});

test.afterAll(async () => {
  await new Promise((done) => server.close(done));
});

/** Records every policy violation the page reports, from its first script on. */
async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  const logged: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) logged.push(m.text());
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: string[] };
    w.__violations = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return async () => [...logged, ...(await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations))];
}

const PAGES = ["/", "/index.html", "/editor/", "/embed/", "/docs/", "/docs/components/", "/docs/finance/", "/docs/intermediate/", "/docs/managerial/"];
/** Every header any rule sets. */
const HEADER_NAMES = [...new Set(rules.flatMap((r) => Object.keys(r.values)))];

test.describe("security headers", () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test("never set one header from two rules on any path, since Netlify would join their values", async () => {
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(readFileSync(join(site, "editor", "index.html"), "utf8"))![1]!;
    for (const path of [...PAGES, "/editor/index.html", "/embed/index.html", "/docs/finance/index.html", script, COUNT_SCRIPT, "/robots.txt"]) {
      for (const name of HEADER_NAMES) expect(matching(path).filter((r) => r.values[name] !== undefined).length, `${name} on ${path}`).toBeLessThanOrEqual(1);
    }
  });

  test("cut a page's tie to a window on another site that opened it, except the embed's", async () => {
    for (const path of PAGES) {
      const res = await fetch(`${local}${path}`);
      expect(res.headers.get("cross-origin-opener-policy"), path).toBe(path === "/embed/" ? null : "same-origin");
    }
  });

  test("leave a site that opens the editor in a new window no way to swap its book", async ({ page, context }) => {
    const book = "Jan 2 Owner invests\n  Cash 5,000\n      Common Stock 5,000\n";
    const other_book = "Jan 3 Swapped\n  Cash 1\n      Common Stock 1\n";
    await page.goto(`${other}/opener-host`);
    const opened = context.waitForEvent("page");
    await page.evaluate((url) => {
      (window as unknown as { opened: Window | null }).opened = window.open(url);
    }, `${local}/editor/#v1:${lz.compressToEncodedURIComponent(book)}`);
    const editor = await opened;
    await editor.waitForFunction(() => window.__editor !== undefined);
    expect(await editor.evaluate(() => window.opener)).toBeNull();
    // The opener's handle is to a window it can no longer reach: it reads as closed, and a new address goes nowhere.
    expect(await page.evaluate(() => (window as unknown as { opened: Window }).opened.closed)).toBe(true);
    await page.evaluate((url) => {
      try {
        (window as unknown as { opened: Window }).opened.location.href = url;
      } catch {
        // Refused outright: as good as ignored.
      }
    }, `${local}/editor/#v1:${lz.compressToEncodedURIComponent(other_book)}`);
    await editor.waitForTimeout(500);
    expect(await editor.evaluate(() => window.__editor.text())).toBe(book);
  });

  test("give each page exactly one policy, and every file nosniff and a referrer policy", async () => {
    for (const path of PAGES) {
      expect(matching(path).filter((r) => r.values["Content-Security-Policy"]), path).toHaveLength(1);
      const res = await fetch(`${local}${path}`);
      const policy = res.headers.get("content-security-policy")!;
      expect(policy, path).toContain("default-src 'self'; script-src 'self';");
      // The usage counts may go to GoatCounter, and that address appears nowhere else in the policy.
      expect(policy, path).toContain(`connect-src 'self' ${GOATCOUNTER_ORIGIN};`);
      expect(
        policy
          .split(";")
          .filter((d) => d.includes("goatcounter"))
          .map((d) => d.trim().split(" ")[0]),
        path,
      ).toEqual(["connect-src"]);
      if (path === "/embed/") expect(policy, path).not.toContain("frame-ancestors");
      else expect(policy, path).toMatch(/frame-ancestors 'none'$/);
      expect(res.headers.get("x-content-type-options"), path).toBe("nosniff");
      expect(res.headers.get("referrer-policy"), path).toBe("strict-origin-when-cross-origin");
    }
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(await (await fetch(`${local}/editor/`)).text())![1]!;
    const asset = await fetch(`${local}${script}`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("x-content-type-options")).toBe("nosniff");
    expect(asset.headers.get("content-security-policy")).toBeNull();
    const counter = await fetch(`${local}${COUNT_SCRIPT}`);
    expect(counter.status).toBe(200);
    expect(counter.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("let the usage counts reach GoatCounter from the pages and a framed embed, with nothing blocked", async ({ page }) => {
    const violations = await watchViolations(page);
    // Counting runs only on the live site; the test build turns it on here.
    await page.addInitScript(() => {
      window.__entrypadMetricsHost = true;
    });
    const counted: string[] = [];
    await page.route(`${GOATCOUNTER_ORIGIN}/**`, async (route) => {
      counted.push(new URL(route.request().url()).searchParams.get("p") ?? "");
      await route.fulfill({ status: 200, contentType: "image/gif", body: "" });
    });
    for (const path of ["/", "/docs/"]) {
      await page.goto(`${local}${path}`);
      await expect.poll(() => counted).toContain(path);
    }
    const book = "Jan 2 Owner invests\n  Cash 5,000\n      Common Stock 5,000\n";
    await page.goto(`${local}/editor/#v1:${lz.compressToEncodedURIComponent(book)}`);
    await page.waitForFunction(() => window.__editor !== undefined);
    await expect.poll(() => counted).toContain("/editor/");
    await page.locator("#t-accounts .export summary").click();
    await Promise.all([page.waitForEvent("download"), page.locator("#t-accounts .export-svg").click()]);
    await expect.poll(() => counted).toContain("export:svg");

    const embed = `${local}/embed/?visual=t-accounts#v1:${lz.compressToEncodedURIComponent(book)}`;
    await page.goto(`${other}/frame-host?src=${encodeURIComponent(embed)}`);
    await expect(page.frameLocator("#framed").locator("svg").first()).toBeVisible();
    await expect.poll(() => counted).toEqual(["/", "/docs/", "/editor/", "export:svg", "/embed/", "embed:t-accounts"]);
    expect(await violations()).toEqual([]);
  });

  test("let the landing page and the docs run with nothing blocked", async ({ page }) => {
    const violations = await watchViolations(page);
    await page.goto(`${local}/`);
    await expect(page.locator("svg").first()).toBeVisible();
    // The pack galleries load their code once they come near. The figures above them grow as they mount, so step down the page.
    for (let y = 0; y < (await page.evaluate(() => document.documentElement.scrollHeight)); y += 600) {
      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
      await page.waitForTimeout(50);
    }
    for (const id of ["finance-gallery", "intermediate-gallery", "managerial-gallery"]) await expect(page.locator(`#${id} svg`).first()).toBeVisible();
    for (const path of ["/docs/", "/docs/components/", "/docs/finance/", "/docs/intermediate/", "/docs/managerial/"]) {
      await page.goto(`${local}${path}`);
      await expect(page.locator("h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
    }
    expect(await violations()).toEqual([]);
  });

  test("let the editor open a share link and export PNG, SVG and GIF files and copy a PNG", async ({ page, context }) => {
    test.setTimeout(180_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const violations = await watchViolations(page);
    const book = 'book "Shared" period 2026-01-01..2026-01-31\n\nJan 2 Owner invests\n  Cash 5,000\n      Common Stock 5,000\n';
    await page.goto(`${local}/editor/#v1:${lz.compressToEncodedURIComponent(book)}`);
    await page.waitForFunction(() => window.__editor !== undefined);
    expect(await page.evaluate(() => window.__editor.text())).toBe(book);

    const save = async (section: string, button: string) => {
      await page.locator(`#${section} .export summary`).click();
      const [download] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), page.locator(`#${section} .${button}`).click()]);
      return readFileSync(await download.path());
    };
    const png = PNG.sync.read(await save("t-accounts", "export-png"));
    const colours = new Set<number>();
    for (let i = 0; i < png.data.length; i += 4 * 97) colours.add(png.data.readUInt32BE(i));
    expect(colours.size).toBeGreaterThan(3);
    expect((await save("cards", "export-svg")).toString("utf8")).toContain("@font-face");
    expect((await save("equation", "export-gif")).subarray(0, 6).toString("latin1")).toBe("GIF89a");

    await page.locator("#trial-balance .export summary").click();
    await page.locator("#trial-balance .export-copy").click();
    await expect(page.locator("#trial-balance .export-status")).toHaveText("Copied. Paste it into a slide.", { timeout: 30_000 });
    expect(await violations()).toEqual([]);
  });

  test("let another site frame the embed, and nothing else", async ({ page }) => {
    const book = "Jan 2 Owner invests\n  Cash 5,000\n      Common Stock 5,000\n";
    const embed = `${local}/embed/?visual=t-accounts#v1:${lz.compressToEncodedURIComponent(book)}`;
    await page.goto(`${other}/frame-host?src=${encodeURIComponent(embed)}`);
    const frame = page.frameLocator("#framed");
    await expect(frame.locator("svg").first()).toBeVisible();
    const embedded = page.frames().find((f) => f.url().startsWith(`${local}/embed/`))!;
    expect(await embedded.evaluate(() => window.__embed.book().entries.length)).toBe(1);

    for (const path of ["/editor/", "/docs/", "/", "/index.html"]) {
      const refused = page.waitForEvent("console", (m) => /frame-ancestors/.test(m.text()));
      await page.goto(`${other}/frame-host?src=${encodeURIComponent(`${local}${path}`)}`);
      await refused;
      // Chrome shows its own error page in place of a refused frame.
      const framed = page.frames().filter((f) => f !== page.mainFrame());
      expect(framed.map((f) => f.url()), path).toEqual(["chrome-error://chromewebdata/"]);
    }
  });
});
