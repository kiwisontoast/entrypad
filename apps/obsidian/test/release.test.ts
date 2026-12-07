import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { appDir, bundle } from "../scripts/bundle.ts";

let main = "";
beforeAll(async () => {
  const result = await bundle({ outfile: join(appDir, "release", "main.js"), write: false });
  main = result.outputFiles![0]!.text;
}, 60_000);

const json = (file: string) => JSON.parse(readFileSync(join(appDir, file), "utf8"));

describe("the bundled main.js", () => {
  it("is CommonJS and requires only obsidian", () => {
    // Bare require calls are the bundle's real imports.
    const bare = [...main.matchAll(/(?<![\w$.])require\("([^"]+)"\)/g)].map((m) => m[1]);
    expect([...new Set(bare)]).toEqual(["obsidian"]);
    expect(main).toMatch(/module\.exports\s*=|exports\.default|__toCommonJS/);
  });

  it("never requires a Node built-in, which would break the plugin on mobile", () => {
    const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
    const calls = [...main.matchAll(/(\.?)require\("([^"]+)"\)/g)].filter((m) => builtins.has(m[2]!));
    // The only one allowed is lodash's probe, `module.require("util")` inside
    // a try block, which finds nothing outside Node and falls back.
    for (const call of calls) {
      expect(call[1], `require("${call[2]}") at ${call.index}`).toBe(".");
      expect(call[2]).toBe("util");
      expect(main.slice(Math.max(0, call.index! - 80), call.index!)).toContain("try{");
    }
  });

  it("has no lookbehind in its regular expressions, which older iOS can't run", () => {
    expect(main).not.toMatch(/\(\?<[=!]/);
  });

  it("leaves no process.env lookups for React", () => {
    expect(main).not.toContain("process.env.NODE_ENV");
  });

  it("leaves react-dom/server out", () => {
    expect(main).not.toContain("renderToPipeableStream");
    expect(main).not.toContain("renderToReadableStream");
  });
});

describe("the plugin's source", () => {
  it("never sets HTML from strings", () => {
    const src = join(appDir, "src");
    for (const file of readdirSync(src)) {
      const text = readFileSync(join(src, file), "utf8");
      expect(text, file).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML/);
    }
  });
});

describe("the manifest", () => {
  const manifest = json("manifest.json");

  it("follows Obsidian's rules for the id and name", () => {
    expect(manifest.id).toBe("entrypad");
    expect(manifest.id).toMatch(/^[a-z-]+$/);
    expect(manifest.id).not.toMatch(/obsidian/i);
    expect(manifest.id).not.toMatch(/plugin$/);
    expect(manifest.name).toBe("Entrypad");
    expect(manifest.name).not.toMatch(/obsidian|plugin/i);
  });

  it("has every required field, and runs on mobile", () => {
    for (const key of ["id", "name", "version", "minAppVersion", "description", "author", "isDesktopOnly"]) expect(manifest).toHaveProperty(key);
    expect(manifest.isDesktopOnly).toBe(false);
    expect(manifest.description).not.toMatch(/obsidian/i);
  });

  it("agrees with package.json and versions.json on the version", () => {
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(json("package.json").version).toBe(manifest.version);
    expect(json("versions.json")[manifest.version]).toBe(manifest.minAppVersion);
  });
});
