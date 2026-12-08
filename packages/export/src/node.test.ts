import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Vitest runs the source through Vite, which smooths over how a dependency exports its
// functions. Node doesn't, so these tests build the package as it is published and load
// it in a plain Node process, as a server or a static site generator would.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
// Inside node_modules, so the built file finds gifenc the way an installed copy would.
const outDir = join(packageDir, "node_modules", ".cache", "node-check");
const tsup = createRequire(join(packageDir, "package.json")).resolve("tsup/dist/cli-default.js");

function runInNode(script: string): string {
  return execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", cwd: packageDir });
}

beforeAll(() => {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  execFileSync(process.execPath, [tsup, "src/index.ts", "--format", "esm", "--out-dir", outDir, "--silent"], { cwd: packageDir, stdio: "pipe" });
}, 60_000);

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

describe("the built package in plain Node", () => {
  it("loads", () => {
    const entry = pathToFileURL(join(outDir, "index.js")).href;
    expect(runInNode(`const m = await import(${JSON.stringify(entry)}); console.log(typeof m.encodeGif);`).trim()).toBe("function");
  });

  it("encodes a two-frame GIF", () => {
    const entry = pathToFileURL(join(outDir, "index.js")).href;
    const script = `
      const { encodeGif } = await import(${JSON.stringify(entry)});
      const frame = (r) => ({ data: new Uint8Array(4 * 4 * 4).map((_, i) => (i % 4 === 0 ? r : 255)), width: 4, height: 4, delayMs: 100 });
      const bytes = encodeGif([frame(0), frame(200)]);
      console.log(new TextDecoder().decode(bytes.slice(0, 6)), bytes.length > 30);
    `;
    expect(runInNode(script).trim()).toBe("GIF89a true");
  });
});
