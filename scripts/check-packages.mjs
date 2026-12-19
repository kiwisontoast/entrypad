// Checks every package as npm would install it, before it is published.
//
// Run it from the repo root after `pnpm build`: `node scripts/check-packages.mjs`. It packs each
// package with `pnpm pack` (which applies publishConfig and swaps workspace: versions for real
// ones), unpacks the tarballs into a scratch node_modules, and then checks, in plain Node with no
// bundler:
//
// - that the packed package.json names no workspace: version and that its exports are
//   publishConfig.exports, each pointing at a file in the tarball;
// - that every entry imports;
// - that each package's README names, in backticks, every runtime export of the entries the
//   stability promise covers (every main entry, each pack's /react entry and
//   @entrypad/core/exact), and has a Stability section.
//
// Dependencies outside Entrypad (React, Dragology, gifenc) are linked from the workspace, so it
// needs no network. Set PNPM to the command that runs pnpm if `pnpm` isn't on PATH, for example
// PNPM="npx -y pnpm@10.34.9".

import { execSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const pnpm = process.env.PNPM ?? "pnpm";
/** Entries outside the stability promise, whose exports the README needn't list. */
const UNCOVERED = new Set(["@entrypad/react/pack-kit", "@entrypad/markdown/client"]);
/** Packages whose README doesn't list each export: `entrypad` re-exports core, react and export, whose READMEs do. */
const REEXPORTS = new Set(["entrypad"]);

const problems = [];
const problem = (text) => problems.push(text);

/** The files in a .tgz, by path, as an npm tarball lays them out (under package/). */
function untar(file) {
  const data = gunzipSync(readFileSync(file));
  const files = new Map();
  let longName;
  for (let at = 0; at + 512 <= data.length; ) {
    const header = data.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const text = (from, length) => header.subarray(from, from + length).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(text(124, 12).trim() || "0", 8);
    const type = text(156, 1);
    const prefix = text(345, 155);
    const name = longName ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
    longName = undefined;
    const body = data.subarray(at + 512, at + 512 + size);
    if (type === "x") {
      // A pax header: a long path for the next file.
      const path = /\d+ path=([^\n]*)\n/.exec(body.toString("utf8"));
      if (path) longName = path[1];
    } else if (type === "0" || type === "") {
      files.set(name.replace(/^package\//, ""), body);
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const scratch = mkdtempSync(join(tmpdir(), "entrypad-packages-"));
const modules = join(scratch, "node_modules");
mkdirSync(join(scratch, "tarballs"), { recursive: true });

try {
  const dirs = readdirSync(join(root, "packages")).filter((d) => existsSync(join(root, "packages", d, "package.json")));
  const packages = [];
  for (const dir of dirs) {
    const source = JSON.parse(readFileSync(join(root, "packages", dir, "package.json"), "utf8"));
    if (source.private) continue;
    const before = new Set(readdirSync(join(scratch, "tarballs")));
    execSync(`${pnpm} pack --pack-destination "${join(scratch, "tarballs")}"`, { cwd: join(root, "packages", dir), stdio: "pipe" });
    const tarball = readdirSync(join(scratch, "tarballs")).find((f) => !before.has(f));
    const files = untar(join(scratch, "tarballs", tarball));
    const packed = JSON.parse(files.get("package.json").toString("utf8"));
    packages.push({ dir, source, packed, files });

    const target = join(modules, ...packed.name.split("/"));
    for (const [path, body] of files) {
      mkdirSync(dirname(join(target, path)), { recursive: true });
      writeFileSync(join(target, path), body);
    }
    if (JSON.stringify(packed).includes("workspace:")) problem(`${packed.name}: the packed package.json still names a workspace: version`);
    if (JSON.stringify(packed.exports) !== JSON.stringify(source.publishConfig?.exports)) problem(`${packed.name}: the packed exports aren't publishConfig.exports`);
    for (const [entry, conditions] of Object.entries(packed.exports ?? {})) {
      for (const path of Object.values(conditions)) {
        if (!files.has(path.replace(/^\.\//, ""))) problem(`${packed.name}: exports["${entry}"] points at ${path}, which isn't in the tarball`);
      }
    }
    if ([...files.keys()].some((f) => f.startsWith("src/"))) problem(`${packed.name}: the tarball holds source files`);
  }

  // Dependencies outside Entrypad come from the workspace, as each package resolves them there.
  for (const { dir, packed } of packages) {
    for (const name of Object.keys({ ...packed.dependencies, ...packed.peerDependencies })) {
      if (name.startsWith("@entrypad/") || name === "entrypad" || existsSync(join(modules, ...name.split("/")))) continue;
      const from = [join(root, "packages", dir, "node_modules", name), join(root, "node_modules", name)].find((p) => existsSync(p));
      if (!from) {
        problem(`${packed.name}: can't find its dependency ${name} in the workspace`);
        continue;
      }
      mkdirSync(dirname(join(modules, ...name.split("/"))), { recursive: true });
      symlinkSync(realpathSync(from), join(modules, ...name.split("/")), "junction");
    }
  }

  // Import every entry in plain Node and list its runtime exports.
  const specifiers = packages.flatMap(({ packed }) => Object.keys(packed.exports).map((e) => (e === "." ? packed.name : `${packed.name}${e.slice(1)}`)));
  writeFileSync(
    join(scratch, "imports.mjs"),
    `const out = {};\nfor (const s of ${JSON.stringify(specifiers)}) {\n  try { out[s] = Object.keys(await import(s)); } catch (e) { out[s] = { error: String(e) }; }\n}\nconsole.log(JSON.stringify(out));\n`,
  );
  const imported = JSON.parse(execFileSync(process.execPath, [join(scratch, "imports.mjs")], { cwd: scratch, encoding: "utf8" }));

  for (const { packed } of packages) {
    const readme = packed.name === "entrypad" ? "" : (readFileSync(join(root, "packages", packed.name.replace("@entrypad/", ""), "README.md"), "utf8"));
    if (packed.name !== "entrypad" && !/^## Stability$/m.test(readme.replace(/\r\n/g, "\n"))) problem(`${packed.name}: the README has no Stability section`);
    // The inline code in its prose and tables: a name that is only in a code block isn't explained anywhere.
    const spans = [...readme.replace(/\r\n/g, "\n").replace(/^```[^\n]*\n[\s\S]*?^```$/gm, "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
    for (const entry of Object.keys(packed.exports)) {
      const specifier = entry === "." ? packed.name : `${packed.name}${entry.slice(1)}`;
      const names = imported[specifier];
      if (!Array.isArray(names)) {
        problem(`${specifier} doesn't import in plain Node: ${names.error}`);
        continue;
      }
      if (UNCOVERED.has(specifier) || REEXPORTS.has(packed.name)) continue;
      const missing = names.filter((name) => !spans.some((span) => new RegExp(`(^|[^\\w$])${name.replace(/\$/g, "\\$")}($|[^\\w$])`).test(span)));
      if (missing.length) problem(`${specifier}: the README doesn't name ${missing.join(", ")}`);
    }
  }
  console.log(`Checked ${packages.length} packages and ${specifiers.length} entries.`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (problems.length) {
  console.error(problems.map((p) => `- ${p}`).join("\n"));
  process.exit(1);
}
