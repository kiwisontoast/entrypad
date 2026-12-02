# The corporate finance pack

The finance pack (`@entrypad/pack-finance`) adds three things to the shorthand: discounted cash flow models, single projects with their NPV and IRR, and loans in a book. Register it once before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";

registerPack(financePack);
```

A model or a project is a block: a keyword line, then lines of assumptions below it, up to the next blank line or directive. It sits in the same `.entrypad` file as a book and posts nothing to it. A loan is a directive in the book, like `asset`.

Every figure is worked out exactly. Rates are written to a hundredth of a percent (`8.25%`) and held as whole basis points, discount factors are exact fractions, and each figure shown is rounded to the cent once, half up.

## Discounted cash flow models

## Projects: NPV and IRR

## Loans

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |
