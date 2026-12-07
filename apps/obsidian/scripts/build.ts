// Builds the release files Obsidian needs into release/: main.js,
// manifest.json and styles.css. Run with `pnpm --filter @entrypad/obsidian build`.
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { appDir, bundle } from "./bundle.ts";

const release = join(appDir, "release");
rmSync(release, { recursive: true, force: true });
mkdirSync(release, { recursive: true });

// The manifest, versions.json and package.json must agree on the version,
// or Obsidian's updater and the release tag disagree.
const manifest = JSON.parse(readFileSync(join(appDir, "manifest.json"), "utf8")) as { version: string; minAppVersion: string };
const versions = JSON.parse(readFileSync(join(appDir, "versions.json"), "utf8")) as Record<string, string>;
const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as { version: string };
if (pkg.version !== manifest.version) throw new Error(`package.json is ${pkg.version} but manifest.json is ${manifest.version}`);
if (versions[manifest.version] !== manifest.minAppVersion) {
  throw new Error(`versions.json needs "${manifest.version}": "${manifest.minAppVersion}" to match manifest.json`);
}

await bundle({ outfile: join(release, "main.js"), write: true });
copyFileSync(join(appDir, "manifest.json"), join(release, "manifest.json"));
copyFileSync(join(appDir, "styles.css"), join(release, "styles.css"));

console.log(`Built Entrypad ${manifest.version} into ${release}`);
