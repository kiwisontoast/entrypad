# Releasing the Obsidian plugin

The plugin's source lives in the Entrypad monorepo (`apps/obsidian`). Obsidian reads `manifest.json` from the root of the repository it lists, so the plugin is released from a small public repository of its own, `kiwisontoast/entrypad-obsidian`.

## Preparing the files

In the monorepo, set the new version in `apps/obsidian/package.json` and `apps/obsidian/manifest.json`, and add a line for it to `apps/obsidian/versions.json` (the version, then the `minAppVersion`). Then run:

```sh
npx -y pnpm@10.34.9 --filter @entrypad/obsidian build
```

The build stops if the three files disagree. It writes the plugin repository's contents to `apps/obsidian/publish/`:

- `README.md`, `LICENSE`, `RELEASING.md`, `manifest.json` and `versions.json`, for the repository's root.
- `release/main.js`, `release/manifest.json` and `release/styles.css`, to attach to the GitHub release.

## The first release

1. On GitHub, create the public repository `kiwisontoast/entrypad-obsidian`, with no README or licence (the files bring their own).
2. Copy everything in `publish/` apart from the `release/` folder into a local clone, commit it and push it to the default branch.
3. Create a GitHub release whose tag is the bare version, such as `0.1.0` (no `v` in front). The tag must equal `version` in `manifest.json`.
4. Attach `release/main.js`, `release/manifest.json` and `release/styles.css` to the release as files, and publish it.
5. Sign in at https://community.obsidian.md, link your GitHub account, and add the plugin from the repository. An automated review runs; if it flags anything, fix it in the monorepo and release a new version.

## Later releases

Repeat the preparation, copy the root files over the old ones, commit and push, then create a release tagged with the new bare version and attach the three files again. Obsidian picks up the new version from the release; `versions.json` tells older Obsidian apps which release they can still install.
