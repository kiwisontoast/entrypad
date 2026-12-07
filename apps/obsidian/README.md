# Entrypad for Obsidian

Draws Entrypad visuals in your notes. Write journal entries in an `entrypad` code block and the note shows T-accounts, entry cards, the accounting equation, a trial balance, statements, a cash flow statement or a depreciation schedule in their place.

````markdown
```entrypad
Jan 1  Owner invests cash
  Cash                    10,000
      Common Stock                 10,000

Jan 3  Buy equipment for cash
  Equipment                4,000
      Cash                          4,000

show t-accounts: Cash, Equipment
show equation
```
````

A block with no `show` line draws T-accounts. The shorthand is described at https://entrypad.devshroff.com/docs/.

## What it does

- Draws the visuals in reading view and in live preview, on desktop and on mobile.
- Follows your theme, light or dark, including community themes.
- Lets you drag amounts and cards to explore a block. Drags change only what you see: the note itself is never edited.
- Lists any errors in a block, with their line numbers, under its visuals.

The plugin works offline. It makes no network requests, collects nothing and reads no files apart from the note being shown.

## Installing by hand

1. Build the release files (see below), or download `main.js`, `manifest.json` and `styles.css` from a release.
2. Copy the three files into `<your vault>/.obsidian/plugins/entrypad/`.
3. In Obsidian, open Settings, then Community plugins, and turn on Entrypad.

## Building

The plugin's source lives in `apps/obsidian` of the [Entrypad repository](https://github.com/kiwisontoast/entrypad). From the root of that repository:

```sh
pnpm install
pnpm --filter @entrypad/obsidian build
```

The files land in `apps/obsidian/release/`. `pnpm --filter @entrypad/obsidian test` runs the tests.

## Licence

MIT. See `LICENSE`.
