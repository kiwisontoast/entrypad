# The intermediate accounting pack

The intermediate pack (`@entrypad/pack-intermediate`) adds four things to the shorthand: leases a book carries as the lessee (ASC 842), bonds a book has issued, deferred tax (ASC 740) and revenue from contracts with customers (ASC 606). Register it once before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { intermediatePack } from "@entrypad/pack-intermediate";

registerPack(intermediatePack);
```

A lease or a bond is a directive in the book, like `asset` and `loan`: one line that describes the instrument. Deferred tax and a contract are blocks: a keyword line, then lines below it up to the next blank line or directive. None of them posts anything. Each works out its schedule as a view, and a hint flags an entry in the book that differs from it.

Every figure is worked out exactly, as in the finance pack. Rates are written to a hundredth of a percent (`8.25%`) and held as whole basis points, present values are exact fractions, and each figure shown is rounded to the cent once, half up.

## Leases

## Bonds

## Deferred tax

## Revenue from contracts

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
