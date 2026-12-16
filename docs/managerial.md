# The managerial accounting pack

The managerial pack (`@entrypad/pack-managerial`) adds four things to the shorthand: cost-volume-profit analysis with break-even points, budgets, job costing, and standard cost variances. Register it once before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { managerialPack } from "@entrypad/pack-managerial";

registerPack(managerialPack);
```

It can be registered beside the finance pack. Each area is a block: a keyword line, then lines below it up to the next blank line or directive. Blocks sit in the same `.entrypad` file as a book. Job cost sheets are checked against the book's Work in Process, Finished Goods and Manufacturing Overhead accounts; the other blocks post nothing to it.

Every figure is worked out exactly. Quantities and amounts per unit are read as exact decimals, rates are held as whole basis points, and each figure shown is rounded once, half up.

## Cost-volume-profit

## Budgets

### The master budget

### Flexible budgets

## Job costing

## Standard costs and variances

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
