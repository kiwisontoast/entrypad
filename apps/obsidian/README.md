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

## The packs

The plugin also reads what Entrypad's three packs add to the shorthand: the corporate finance pack's models, projects and loans; the intermediate accounting pack's leases, bonds, deferred tax blocks and contracts; and the managerial accounting pack's cost-volume-profit, budget, flexible budget, job costing and standard cost blocks. It draws each where a `show` line names it:

| `show` line | What it draws |
| --- | --- |
| `show dcf` | A `model` block valued by discounted cash flow: the assumptions, free cash flow year by year, the terminal value, the bridge to equity value and a sensitivity grid |
| `show npv` | A `project` block's cash flows, with NPV, IRR, payback and NPV plotted against the rate |
| `show loan` | A loan's schedule, from the book's `loan` line |
| `show lease` | A lease's classification and schedule, from the book's `lease` line |
| `show bond` | A bond's carrying amount, interest and retirements, from the book's `bond` line |
| `show deferred-tax` | A `deferred-tax` block's current and deferred tax, year by year |
| `show contract` | A `contract` block's five steps of revenue recognition and the contract balance |
| `show cvp` | A `cvp` block's cost-volume-profit chart with its break-even point, the contribution format statement, the margin of safety and operating leverage |
| `show budget` | A `budget` block's master budget: units sold and ending cash by period, every schedule, and the budgeted income statement and balance sheet |
| `show flexible-budget` | A `flexible-budget` block's budget at each level of activity, and its performance report with the variances |
| `show job-costs` | The jobs from the book's `overhead-rate` and `job` blocks: raw materials, work in process, finished goods and cost of goods sold, each job's cost sheet, and overhead applied against actual |
| `show variances` | A `standard-cost` block's price and quantity variances, its overhead variances and the standard cost card |

An option picks one by name when a note has several, as in `show loan: Bank loan`. The [finance reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/finance.md), the [intermediate accounting reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/intermediate.md) and the [managerial accounting reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/managerial.md) describe the shorthand for each.

## What it does

- Draws the visuals in reading view and in live preview, on desktop and on mobile.
- Follows your theme, light or dark, including community themes.
- Lets you drag amounts, cards and the packs' visuals' handles to explore a block. Drags change only what you see: the note itself is never edited.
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
