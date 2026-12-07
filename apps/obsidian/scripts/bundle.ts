import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

/** The plugin's folder (apps/obsidian). */
export const appDir = fileURLToPath(new URL("..", import.meta.url));

/**
 * The modules Obsidian provides at runtime, so they stay as `require` calls.
 * Same list as Obsidian's sample plugin. Node's built-ins are listed so a
 * stray import fails loudly in the check rather than being bundled; the
 * plugin runs on mobile, where none of them exist.
 */
export const external = [
  "obsidian",
  "electron",
  "@codemirror/autocomplete",
  "@codemirror/collab",
  "@codemirror/commands",
  "@codemirror/language",
  "@codemirror/lint",
  "@codemirror/search",
  "@codemirror/state",
  "@codemirror/view",
  "@lezer/common",
  "@lezer/highlight",
  "@lezer/lr",
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];

const banner = `/*
Entrypad for Obsidian. This file is generated; the source is at
https://github.com/kiwisontoast/entrypad/tree/main/apps/obsidian
*/`;

/**
 * Bundles src/main.ts into the CommonJS `main.js` Obsidian loads. With
 * `write: false` the output stays in memory, for the tests.
 */
export function bundle(options: { outfile: string; write: boolean }) {
  return esbuild.build({
    absWorkingDir: appDir,
    entryPoints: ["src/main.ts"],
    bundle: true,
    format: "cjs",
    platform: "browser",
    // Obsidian's oldest supported mobile WebViews; BigInt (used for exact
    // arithmetic) needs ES2020.
    target: "es2020",
    external,
    alias: { "react-dom/server": "./src/no-server.ts" },
    // React reads process.env.NODE_ENV, and `process` doesn't exist on mobile.
    define: { "process.env.NODE_ENV": '"production"' },
    banner: { js: banner },
    treeShaking: true,
    minify: true,
    legalComments: "inline",
    sourcemap: false,
    logLevel: "warning",
    outfile: options.outfile,
    write: options.write,
  });
}
