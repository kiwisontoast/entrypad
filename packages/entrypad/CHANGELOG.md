# Changelog

## 0.2.0

- Brings `@entrypad/core` 0.2, `@entrypad/react` 0.2 and `@entrypad/export` 0.1.1, and re-exports everything they add. Their changelogs list the changes, including core's breaking changes to `ParseResult` and the cash flow types, and the figures that can differ from 0.1.0.
- Loads in plain Node. 0.1.0 failed to import outside a bundler, because of how `@entrypad/export` loaded gifenc; export 0.1.1 fixes that.
- `@entrypad/core/exact` and `@entrypad/react/pack-kit`, which are for packs, stay in their own packages.
- The corporate finance pack isn't included. Install [`@entrypad/pack-finance`](https://www.npmjs.com/package/@entrypad/pack-finance) alongside this package and register it with `registerPack(financePack)`.

## 0.1.0

First release.
