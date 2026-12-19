# @entrypad/pack-managerial

The managerial accounting pack for [Entrypad](https://entrypad.devshroff.com). It adds five kinds of block to Entrypad's shorthand:

- `cvp` blocks, for cost-volume-profit analysis of one product or a sales mix: the contribution margin, break-even in units and in sales dollars, the sales a target profit needs before or after tax, the contribution format statement at a sales level, the margin of safety and operating leverage.
- `budget` blocks, for a master budget by quarter or by month: sales, production, materials, labour, overhead and selling expenses, collections and payments, a cash budget that draws on a line of credit and repays it, and the budgeted income statement and balance sheet, by absorption or variable costing.
- `flexible-budget` blocks, for revenue and costs at any level of activity, with a performance report that splits the gap between the planning budget and the actual results into activity variances and revenue and spending variances.
- `overhead-rate` and `job` blocks, for job costing: a predetermined overhead rate, each job's cost sheet, the overhead applied to it, and the account its cost sits in on any date. The cost sheets are reconciled with the book's Work in Process, Finished Goods and Manufacturing Overhead, and the pack works out how under- or overapplied overhead is disposed of.
- `standard-cost` blocks, for a standard cost card and, given the period's actual figures, the price and quantity variances for materials and labour and the overhead variances, analysed four, three or two ways.

None of them posts anything to the book, and only the job cost sheets are checked against it. Every figure is worked out exactly: quantities and amounts per unit are read as exact decimals, interest and tax rates go to four decimal places of a percent, and each figure shown is rounded once, half up. This is the pack's first release, and its shorthand may still change before 1.0.

```sh
npm install @entrypad/pack-managerial @entrypad/core
```

The visuals need `@entrypad/react` and React as well:

```sh
npm install @entrypad/react react react-dom
```

`@entrypad/core` is a peer dependency, so the pack registers with the same copy of core the rest of your app uses. `@entrypad/react` and React are optional peers: the calculations install and run without them.

## Registering the pack

```ts
import { registerPack } from "@entrypad/core";
import { managerialPack } from "@entrypad/pack-managerial";

registerPack(managerialPack);
```

Do this once, before reading any text. From then on `parse` reads the blocks into `models`, `diagnoseModels` runs the pack's checks, and `set` lines take its settings. While the pack is registered, the accounts job costing and standard costs post to are in the default chart: Raw Materials, Work in Process, Finished Goods, Manufacturing Overhead and an account for each variance, such as Labor Efficiency Variance. A book can post to them without `account` lines. The pack can be registered beside `@entrypad/pack-finance` and `@entrypad/pack-intermediate`. With `entrypad` installed, `registerPack` comes from there too.

## An example

A furniture maker's Windsor chair line and its custom shop, in one file:

```entrypad
book "Fieldstone Chairs" period 2027-03-01..2027-03-31

cvp "Windsor chair"
  price 250
  variable-cost 150
  fixed-costs 300,000
  sales 4,000 units
  target-profit 90,000 after-tax
  tax 25%

budget "Fieldstone Chairs 2027" 2027 by quarter
  sales 900 1,000 1,200 900 next 1,000
  price 250
  finished-goods ending 10% of next sales opening 90
  material "Oak" 12 board-feet per unit at 4.50
  labor 2.5 hours per unit at 20
  overhead 10 per labor-hour fixed 54,000 depreciation 12,000
  selling 21 per unit fixed 21,000 depreciation 3,000
  collections 70% 30%
  purchases-paid 60% 40%
  opening cash 40,000 receivables 60,000 payables 12,000 equipment 400,000
  minimum-cash 30,000
  borrow 10% multiple 5,000
  capex 0 150,000 0 0
  tax 25%

flexible-budget "Fieldstone Chairs, March 2027"
  revenue 250 per unit
  cost "Manufacturing" 129 per unit fixed 18,000
  cost "Selling and administrative" 21 per unit fixed 7,000
  planned 360
  actual 380 revenue 94,050
  actual "Manufacturing" 69,242
  actual "Selling and administrative" 15,100

overhead-rate "Custom shop, 2027" estimated 480,000 over 12,000 labor-hours

job "F-101" "Dining table and six chairs"
  Mar 2   materials 3,200
  Mar 9   labor 2,400 hours 80
  Mar 16  finished
  Mar 23  sold for 14,000

job "F-102" "Library table"
  Mar 18  materials 1,800
  Mar 26  labor 900 hours 30

standard-cost "Windsor chairs, March 2027" output 380
  materials "Oak" 12 board-feet at 4.50
  labor "Assembly" 2.5 hours at 20
  variable-overhead 10 per labor-hour
  fixed-overhead 18,000 over 900 labor-hours
  actual materials "Oak" bought 5,000 for 23,000 used 4,620
  actual labor "Assembly" 980 hours for 20,090
  actual variable-overhead 9,500
  actual fixed-overhead 18,400

show cvp
show budget
show flexible-budget
show job-costs
show variances
```

```ts
import { diagnoseModels, parse } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { budgetSettings, cvpFigures, flexibleBudget, formatUnits, formatVariance, jobCosts, jobSetOf, masterBudget, variances, varianceSettings } from "@entrypad/pack-managerial";
import type { BudgetInputs, CvpInputs, FlexibleInputs, StandardCostInputs } from "@entrypad/pack-managerial";

const { book, models, resolved, diagnostics } = parse(text);
diagnostics; // []
diagnoseModels(models, book, resolved); // []
const block = <T>(kind: string) => models.find((m) => m.kind === kind) as Model<T>;

const cvp = cvpFigures(block<CvpInputs>("cvp").data, resolved);
formatUnits(cvp.breakEven!.units); // "3,000" chairs
cvp.breakEven!.sales; // 75000000, in cents: $750,000.00
formatUnits(cvp.target!.units); // "4,200": 90,000 after a 25% tax is 120,000 before it
cvp.level!.statement.income; // 10000000, operating income at 4,000 chairs
cvp.marginOfSafety!.dollars; // 25000000

const budget = masterBudget(block<BudgetInputs>("budget").data, budgetSettings(resolved));
budget.endingCash; // [6886600, 3403700, 3402200, 4374100], one for each quarter
budget.statements.figures.operatingIncome; // 10053900
budget.statements.figures.netIncome; // 7156000

const flexible = flexibleBudget(block<FlexibleInputs>("flexible-budget").data, budgetSettings(resolved));
flexible.report!.flexible.figures.operatingIncome; // 1300000 at the 380 chairs sold
flexible.report!.activity.operatingIncome; // { amount: 200000, label: "F" }
flexible.report!.spending.operatingIncome; // { amount: 329200, label: "U" }

const { rate, jobs } = jobSetOf(models);
const costs = jobCosts(jobs.map((j) => j.data), rate!.data, book, resolved);
costs.atEnd.workInProcess; // 390000: F-102
costs.atEnd.costOfGoodsSold; // 880000: F-101
costs.applied; // 440000: 110 hours at $40.00

const standard = variances(block<StandardCostInputs>("standard-cost").data, varianceSettings(resolved));
standard.card.cents; // 17900: $179.00 a chair
standard.standardCostOfOutput; // 6802000 for the 380 chairs made
standard.all.map((v) => formatVariance(v, "letters", 0)); // ["500 U", "270 U", "490 U", "600 U", "300 F", "300 U", "400 U", "1,000 F"]
```

Each chair contributes $100.00, so $300,000 of fixed costs breaks even at 3,000 chairs. The equipment bought in the second quarter would take cash below the $30,000 minimum, so the budget borrows $85,000 at the start of that quarter and repays it by the end of the year, $50,000 in the third quarter and $35,000 in the fourth, with $5,125 of interest. Its operating income of $100,539 is $539 more than the cvp block's $100,000 at the same 4,000 chairs: under absorption costing, the 10 more chairs in finished goods at the end of the year than at the start carry $538.65 of fixed overhead forward, and with `set budget.costing variable` the two agree.

In March the line sold 20 more chairs than planned, worth $2,000 F of operating income at $100.00 a chair, but sold at less than list price and spent more than the flexible budget allows, so operating income came in $3,292 U against it. The eight variances come to $1,260 U. The volume variance is favourable because the 380 chairs were allowed 950 standard hours against a denominator of 900.

The custom shop's rate is $480,000 over 12,000 labour hours, $40.00 an hour. F-101 cost $8,800.00 and sold for $14,000.00, and F-102 is still in process at $3,900.00. This book has no entries, so the job checks have nothing to compare. Once it has, its Work in Process, Finished Goods and Manufacturing Overhead are reconciled with the jobs at the opening and at the end of the period, and a finding sits on the date a difference arose. `jobEntries(costs)` lists the entries the jobs imply.

`cvpFigures` takes the resolved settings or `cvpSettings(resolved)`, and `masterBudget` and `flexibleBudget` take `budgetSettings(resolved)`. `jobAt` gives one job's cost and status on any date, and `controlTotals` the jobs' side of each control account. The main entry doesn't import React, so the calculations also run on a server. The exact arithmetic underneath, in exact rates and fractions, is core's, in `@entrypad/core/exact`.

## The main entry

| Export | What it gives |
| --- | --- |
| `managerialPack` | The pack, for `registerPack` |
| `cvpFigures(inputs, resolved)` | A `cvp` block's break-even point, target, margin of safety and operating leverage; `cvpSettings(resolved)` gives its settings |
| `masterBudget(inputs, budgetSettings(resolved))` | A `budget` block's schedules, cash budget and budgeted statements |
| `flexibleBudget(inputs, budgetSettings(resolved))` | A `flexible-budget` block's budget at each level of activity, and its performance report |
| `jobSetOf(models)` | A file's overhead rate and jobs |
| `jobCosts(jobs, rate, book, resolved)` | The job cost sheets, the overhead applied and the control totals |
| `jobAt(sheet, date)` and `controlTotals(sheets, date)` | One job's cost and status on a date, and the jobs' side of each control account |
| `jobEntries(costs)` | The entries the jobs imply |
| `variances(inputs, varianceSettings(resolved))` | A `standard-cost` block's card and variances; `standardCostEntries(figures)` gives the entries that record them |
| `formatUnits` and `formatVariance` | Units and variances written as the visuals write them |
| `cvpChanges`, `budgetChanges`, `flexibleBudgetChanges`, `jobChanges` and `standardCostChanges` | The changes that write a visual's new inputs into the text |

## Settings and checks

Each area has its own settings, written in a file with `set`, and its own checks:

| Area | Settings | Checks |
| --- | --- | --- |
| Cost-volume-profit | `cvp.unitRounding`, `cvp.mixBasis`, `cvp.chart`, `cvp.ratioDecimals`, `cvp.priceStep`, `cvp.fixedStep`, `cvp.unitStep` | `cvp-no-break-even`, `cvp-negative-margin`, `cvp-below-break-even`, `cvp-over-capacity`, `cvp-too-large` |
| Budgets | `budget.decimals`, `budget.costing`, `budget.interest`, `budget.wholeUnits`, `budget.repayInMultiples`, `budget.unitStep`, `budget.cashStep` | `budget-collections-total`, `budget-payments-total`, `budget-negative-production`, `budget-below-minimum`, `budget-loan-outstanding`, `budget-too-large` |
| Job costing | `job.disposal`, `job.prorateBasis`, `job.materialShare`, `job.rateStep`, `job.percentStep` | `job-wip-mismatch`, `job-finished-goods-mismatch`, `job-applied-mismatch`, `job-overhead-open`, `job-misapplied-share`, `job-no-rate`, `job-no-hours` |
| Standard costs | `variance.materialsPrice`, `variance.style`, `variance.overheadAnalysis`, `variance.flagShare`, `variance.priceStep`, `variance.quantityStep` | `variance-large`, `variance-missing-actual` |

`cvp-no-break-even`, `cvp-too-large`, `budget-too-large` and `job-no-rate` are errors: each means a figure can't be worked out. The three `job-...-mismatch` checks, the four budget checks on rates, production and cash, `cvp-negative-margin` and `cvp-over-capacity` are warnings, and the rest are hints; `set diagnostics.<code> <severity>` changes any of them. Where it can, a job check offers a fix: the entries missing on the date a difference arose, or the entry that disposes of overhead. The settings ending in `Step` set how far a drag or an arrow key moves a handle in the visuals.

## Visuals

`@entrypad/pack-managerial/react` has five visuals, and a `show` line names each one:

| Component | Shown by | What it draws |
| --- | --- | --- |
| `CvpChart` | `show cvp` | Revenue, total cost and fixed costs against units, with break-even, the loss and profit areas, the sales level and the target, or the profit-volume chart; the contribution format statement, the margin of safety and operating leverage; and with several products, the mix, with handles for the price, the variable cost, the fixed costs, the sales level and the mix |
| `MasterBudget` | `show budget` | Units sold by period and ending cash against the minimum, with each period's borrowing and repayment; then every schedule, the unit cost, the income statement and the balance sheet, where hovering a figure lights up those it is worked out from, with handles for each period's sales and the minimum cash |
| `FlexibleBudget` | `show flexible-budget` | The budget at each level of activity; the performance report, with its activity variances and its revenue and spending variances; and operating income against activity, with a handle for the actual activity |
| `JobCostFlow` | `show job-costs` | Raw Materials, Work in Process, Finished Goods and Cost of Goods Sold, the jobs' totals beside the book's, with a card for each job that opens its cost sheet; and Manufacturing Overhead, actual against applied. A card dragged on finishes or sells its job, and a handle changes the rate |
| `VarianceAnalysis` | `show variances` | The price and quantity diagram for each material and kind of labour, with a handle at the corner of the actual rectangle for the actual quantity and price; the overhead variances in columns; the standard cost card; and the standard cost entries, to copy as shorthand |

```tsx
import { applyChanges, parse } from "@entrypad/core";
import type { Model, TextChange } from "@entrypad/core";
import { budgetChanges, cvpChanges, flexibleBudgetChanges, jobChanges, jobSetOf, standardCostChanges } from "@entrypad/pack-managerial";
import type { BudgetInputs, CvpInputs, FlexibleInputs, StandardCostInputs } from "@entrypad/pack-managerial";
import { CvpChart, FlexibleBudget, JobCostFlow, MasterBudget, VarianceAnalysis } from "@entrypad/pack-managerial/react";
import { useState } from "react";

export function Managerial({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  const { book, models, resolved } = parse(text);
  const write = (changes: TextChange[]) => setText(applyChanges(text, changes));
  const cvp = models.find((m) => m.kind === "cvp") as Model<CvpInputs>;
  const budget = models.find((m) => m.kind === "budget") as Model<BudgetInputs>;
  const flexible = models.find((m) => m.kind === "flexible-budget") as Model<FlexibleInputs>;
  const standard = models.find((m) => m.kind === "standard-cost") as Model<StandardCostInputs>;
  return (
    <>
      <CvpChart model={cvp} settings={resolved} onChange={(next) => write(cvpChanges(text, cvp, next))} />
      <MasterBudget model={budget} settings={resolved} onChange={(next) => write(budgetChanges(text, budget, next))} />
      <FlexibleBudget model={flexible} settings={resolved} onChange={(next) => write(flexibleBudgetChanges(text, flexible, next))} />
      <JobCostFlow book={book} models={models} settings={resolved} onChange={(next) => write(jobChanges(text, jobSetOf(models), next, book, resolved))} />
      <VarianceAnalysis model={standard} settings={resolved} onChange={(next) => write(standardCostChanges(text, standard, next))} />
    </>
  );
}
```

A drag comes back as new inputs for the block, or for `JobCostFlow` the jobs and rate as a whole, and the matching `...Changes` function writes only the values that changed into the text, in the form they were written. Leave out `onChange` and a visual is read-only. With `staticRender`, each draws plain SVG with no browser APIs, for rendering on a server. Every drag has a keyboard equivalent.

## Markdown and other hosts

`managerialVisuals` maps each `show` name (`cvp`, `budget`, `flexible-budget`, `job-costs` and `variances`) to its visual, in the shape `@entrypad/react` calls a `PackVisual`, so a host can draw them without knowing the pack. To draw them in `entrypad` code blocks with `@entrypad/markdown`:

```ts
import { registerPack } from "@entrypad/core";
import { registerBlockVisuals } from "@entrypad/markdown";
import { managerialPack } from "@entrypad/pack-managerial";
import { managerialVisuals } from "@entrypad/pack-managerial/react";

registerPack(managerialPack);
registerBlockVisuals(managerialVisuals);
```

Do both wherever blocks are drawn: on the server, before the Markdown plugins run, and in the browser bundle that calls `hydrateEntrypad`. A `show` line's option picks a block by name when a file has several of a kind, as in `show cvp: Windsor chair`. `show job-costs` draws the file's rate and all of its jobs together.

## Reference

The [managerial accounting reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/managerial.md) covers the shorthand for each block, how each figure is worked out and rounded, the accounts the pack adds, and its settings and checks.

## Stability

From version 1.0.0, this package follows semantic versioning. A breaking change to its main entry, `@entrypad/pack-managerial`, or to its `@entrypad/pack-managerial/react` entry comes only in a new major version. Anything those two entries don't export is internal and may change in any release.

## Licence

MIT
