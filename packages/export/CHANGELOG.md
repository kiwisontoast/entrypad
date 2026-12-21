# Changelog

## 1.0.0 (21 December 2026)

The first stable release. The README's Stability section says what the 1.0 promise covers and what it leaves out.

### Changed

- The README lists every export and says what the 1.0 stability promise covers: everything the package exports. From 1.0.0, a breaking change to it comes only in a new major version (see the README).

### Breaking changes

- These are no longer exported, being the workings of `serializeSvgWithFonts` and `serializeSvg`: `documentFontFaces`, `fontsUsed`, `inlineFontFaceCss`, `parseUnicodeRange`, `pickSource`, `selectFaces`, `DIAGNOSTICS_LAYER_SELECTOR` and the `FontUse` type.

## 0.1.1

- The package loads in plain Node. In 0.1.0, importing it outside a bundler, in Node itself or in a server build that leaves dependencies external, failed with "The requested module 'gifenc' does not provide an export named 'GIFEncoder'". Bundled code was unaffected.
- Corrected the README and the `GifFrame` type's description: `encodeGif` takes an `ImageData`'s `data`, with its width, height and how long the frame shows, not an `ImageData` as it is. The README has an example.

## 0.1.0

First release.
