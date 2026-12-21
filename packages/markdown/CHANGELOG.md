# Changelog

## 1.0.0 (21 December 2026)

The first stable release. The README's Stability section says what the 1.0 promise covers and what it leaves out.

### Fixed

- `renderBlock` shows "This visual couldn't be drawn." in place of a visual that throws, and draws the block's other visuals, so one bad block can't stop a page from building.
### Breaking changes

- `hydrateEntrypad` takes over only figures carrying the `entrypad-figure` attribute, which `renderBlock`, and so every plugin, now writes. Figures drawn by an earlier version stay static until the page is drawn again with this one.
- `shownAccounts` is no longer exported. A block's `show` lines are in `parse(source).shows`.

### Added

- The README documents `renderBlock`, `visualsFor`, `blockVisual`, `blockVisuals` and `LANGUAGE`, for hosts that draw blocks themselves, and says what the 1.0 stability promise covers: the main entry. From 1.0.0, a breaking change to it comes only in a new major version (see the README).
- The README says what Entrypad's embed player sends when its views are counted, and that figures drawn by this package send nothing.

### Security

- A figure a page's visitors could write, such as one in a comment that a sanitiser let through with its `data-` attributes, no longer comes alive: sanitisers drop the `entrypad-figure` attribute, which has no `data-` prefix for that reason.
- A visual that fails to come alive gets back the very nodes of its plain SVG, rather than markup read out of the page and parsed again.

## 0.2.0

Needs `@entrypad/core` 0.2 and `@entrypad/react` 0.2.

### Breaking changes

- `visualsFor` returns `string[]` instead of `BlockVisual[]`, since a block can now show a registered pack's visuals as well as core's. To migrate, type the result as `string[]`, or use `isBlockVisual(name)` where you checked a name against `blockVisuals`.

### Security

- The 0.1.0 README's remark recipe let a document's own HTML, scripts included, through to the page. For any document you didn't write yourself, use the new `rehypeEntrypad` after rehype-sanitize, as the README now shows. `remarkEntrypad` is for trusted documents only.
- When markdown-it has no renderer of its own for other code blocks, the plugin's fallback escapes their text. A `width` option that isn't a positive number falls back to 720 rather than going into the HTML as written.

### Added

- `rehypeEntrypad`, a rehype plugin for sanitised pipelines.
- `registerBlockVisuals`, `unregisterBlockVisuals` and `isBlockVisual`: blocks can show a pack's visuals, such as the finance pack's `show dcf`, `show npv` and `show loan`, once the pack and its visuals are registered.

### Changed

- In a live figure, a visual that fails keeps the plain SVG it was drawn with, and the error goes to the console, rather than emptying the figure.
- Entry cards in a block show one month at a time in a book that spans several months, following `display.cardsByMonth`.
- The visuals follow `@entrypad/core` 0.2's statements: see its changelog.

## 0.1.0

First release.
