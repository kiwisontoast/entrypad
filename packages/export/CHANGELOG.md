# Changelog

## 0.1.1

- The package loads in plain Node. In 0.1.0, importing it outside a bundler, in Node itself or in a server build that leaves dependencies external, failed with "The requested module 'gifenc' does not provide an export named 'GIFEncoder'". Bundled code was unaffected.
- Corrected the README and the `GifFrame` type's description: `encodeGif` takes an `ImageData`'s `data`, with its width, height and how long the frame shows, not an `ImageData` as it is. The README has an example.

## 0.1.0

First release.
