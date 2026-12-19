import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import lz from "lz-string";

/**
 * The site as it is published. Every other browser test runs the test build
 * (ENTRYPAD_PROFILE=1), which has the development pages and the switches the
 * tests use; this one builds the site as Netlify does, into dist, and checks
 * what that build leaves out and that its pages still load.
 */

const app = resolve(import.meta.dirname, "..");
const site = join(app, "dist");
/** The development pages, which only the test build and the dev site have (vite.config.ts). */
const INTERNAL = ["spike", "fonts", "visuals", "dev", "markdown", "touch-probe"];
/** What only the test build may hold: the fault hook (src/faults.ts) and the switch that counts away from the live site (src/metrics.ts). */
const TEST_ONLY = ["# fault:", "__ENTRYPAD_FAULTS__", "__entrypadMetricsHost", "__ENTRYPAD_E2E__"];

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain",
  ".xml": "application/xml",
};

let server: Server;
let base: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const env = { ...process.env };
  delete env.ENTRYPAD_PROFILE;
  delete env.ENTRYPAD_INTERNAL;
  execFileSync(process.execPath, ["./node_modules/vite/bin/vite.js", "build"], { cwd: app, env, stdio: "pipe" });
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    let file = normalize(join(site, path));
    if (!file.startsWith(site)) return void res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, done));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((done) => server?.close(done));
});

test.describe("the production build", () => {
  test("leaves out the development pages", async () => {
    for (const page of INTERNAL) {
      expect(existsSync(join(site, page)), page).toBe(false);
      expect((await fetch(`${base}/${page}/`)).status, page).toBe(404);
    }
    for (const page of ["", "editor", "embed", "docs", "docs/components", "docs/finance", "docs/intermediate", "docs/managerial"]) {
      expect(existsSync(join(site, page, "index.html")), page || "/").toBe(true);
    }
  });

  test("compiles out the fault hook and the switch that counts away from the live site", () => {
    const scripts = readdirSync(join(site, "assets")).filter((f) => f.endsWith(".js"));
    expect(scripts.length).toBeGreaterThan(0);
    const found = scripts.flatMap((f) => {
      const text = readFileSync(join(site, "assets", f), "utf8");
      return TEST_ONLY.filter((s) => text.includes(s)).map((s) => `${s} in ${f}`);
    });
    expect(found).toEqual([]);
  });

  test("loads every public page with no errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && errors.push(`${page.url()}: ${m.text()}`));
    const book = "Jan 2 Owner invests\n  Cash 5,000\n      Common Stock 5,000\n";
    const pages: [string, string][] = [
      ["/", "#hero-demo svg"],
      [`/editor/#v1:${lz.compressToEncodedURIComponent(book)}`, "#t-accounts svg"],
      [`/embed/?visual=t-accounts#v1:${lz.compressToEncodedURIComponent(book)}`, "svg"],
      ["/docs/", ".reference h1"],
      ["/docs/components/", ".reference h1"],
      ["/docs/finance/", ".reference h1"],
      ["/docs/intermediate/", ".reference h1"],
      ["/docs/managerial/", ".reference h1"],
    ];
    for (const [path, ready] of pages) {
      await page.goto(`${base}${path}`);
      await expect(page.locator(ready).first(), path).toBeVisible();
    }
    await page.goto(`${base}/editor/#v1:${lz.compressToEncodedURIComponent(book)}`);
    await expect(page.locator(".cm-content")).toContainText("Owner invests");
    expect(errors).toEqual([]);
  });
});
