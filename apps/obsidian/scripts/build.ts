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

// The contents of the separate public repo the plugin is submitted from
// (Obsidian reads manifest.json from a repo's root): README, LICENSE,
// manifest.json and versions.json at the root, the release files in
// release/ to attach to the GitHub release, and RELEASING.md.
const publish = join(appDir, "publish");
rmSync(publish, { recursive: true, force: true });
mkdirSync(join(publish, "release"), { recursive: true });
copyFileSync(join(appDir, "README.md"), join(publish, "README.md"));
copyFileSync(join(appDir, "..", "..", "LICENSE"), join(publish, "LICENSE"));
copyFileSync(join(appDir, "RELEASING.md"), join(publish, "RELEASING.md"));
copyFileSync(join(appDir, "manifest.json"), join(publish, "manifest.json"));
copyFileSync(join(appDir, "versions.json"), join(publish, "versions.json"));
for (const file of ["main.js", "manifest.json", "styles.css"]) copyFileSync(join(release, file), join(publish, "release", file));

console.log(`Assembled the plugin repo's contents into ${publish}`);
