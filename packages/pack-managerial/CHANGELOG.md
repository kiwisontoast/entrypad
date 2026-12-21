# Changelog

## 1.0.0 (21 December 2026)

The first stable release. The README's Stability section says what the 1.0 promise covers and what it leaves out.

### Changed

- A job line's date without a year follows the line above, moving into the next year when it would otherwise go back, within the book's period, as an entry's date does, and a slash date can have a two-digit year (`1/5/27`). `writeJobDate` leaves the year out only when the period alone gives it.
- A budget's line of credit and tax rate, and a `cvp` block's tax rate and mix percentages, can be written to four decimal places of a percent (`borrow 8.375%`). Collection and payment rates, inventory and selling shares, an overhead rate on labour cost and `variance.flagShare` are shares, still read to a hundredth of a percent.

### Fixed

- A job line's date before the year 1000 is written with four digits, as it is read.
- A `budget` block whose figures come to more than $90,071,992,547,409.91 is flagged `budget-too-large` (error) on its first line and read as no budget. Before, working the master budget out threw "Cents must be a whole number", or gave totals that had lost cents.

### Breaking changes

- `BudgetInputs.tax`, `BudgetInputs.borrow.rate`, `CreditTerms.rate`, the budget statements' `taxRate` and `CvpInputs.tax` are a `Rate` from `@entrypad/core/exact` (whole millionths of one) instead of whole basis points.
- `CvpChart`, `FlexibleBudget`, `JobCostFlow`, `MasterBudget` and `VarianceAnalysis` take `animateChanges`. Off, a change is drawn at once rather than animated, as in the core visuals: for reduced motion, or a visual out of sight.
- `CvpChart` writes a negative margin of safety, in units and as a percentage, and a negative operating leverage in parentheses, as it writes money. Its tables for screen readers say a negative figure as "negative 9,200" rather than in parentheses.
- `FlexibleBudget` keeps each row's label beside its figures under shorter, three-line headings wherever they fit, and puts the labels above the figures only where they don't. At about 600 pixels wide, as in the editor in a 1,000 pixel window, they now stay inline.
- `JobCostFlow` writes "Differs by" in a darker shade of the warning colour, at 5.1:1 against the canvas (it was 3.95:1). A theme of the host's own keeps its own warning colour.
- The README lists every export of the main entry and says what the 1.0 stability promise covers: the main entry and `@entrypad/pack-managerial/react`. From 1.0.0, a breaking change to either comes only in a new major version (see the README).

### Breaking changes

- The main entry no longer exports the pack's own workings, which nothing outside the pack used: its line readers and writers, the parts its checks and visuals are built from, and their limits. They are `actualFor`, `actualOverhead`, `amountText`, `appliedOn`, `approx`, `baseUnit`, `bookApplied`, `budgetForShow`, `budgetLines`, `budgetReader`, `budgetRules`, `budgetStatements`, `controlBalance`, `cvpForShow`, `cvpReader`, `decimalText`, `defaultJobAccounts`, `disposalEntry`, `disposeOf`, `exceedsShare`, `expand`, `fixedRate`, `flaggable`, `flexibleBudgetForShow`, `flexibleBudgetReader`, `formatRate`, `isComplete`, `isDisposal`, `isJob`, `isOverheadRate`, `isStandardCost`, `jobAccountKeys`, `jobEntryKinds`, `jobReader`, `jobRules`, `jobSettings`, `jobSheet`, `lineOfCredit`, `MAX_LEVELS`, `mixBasisOf`, `moveJob`, `nudgeRate`, `operatingIncomeAt`, `overheadRateReader`, `periodCount`, `periodLabels`, `quantityText`, `roundNumberAbove`, `shownLine`, `shownUnits`, `standardCostCard`, `standardCostForShow`, `standardCostReader`, `standardCostShorthand`, `statusDate`, `unitAmountText`, `unitPlaces`, `VARIANCE_LABELS`, `varianceRules`, `wholeDollars`, `withActualUnits`, `withMinimumCash`, `withPeriodSales`, `writeJobDate`, `writeMix`, `writeUnitAmount`.
- `@entrypad/pack-managerial/react` no longer exports the visuals' own helpers: `nudgeStandardCost` and `withCorner`.

## 0.1.0

First release. `@entrypad/core` 0.2 is a peer dependency. The visuals also need `@entrypad/react` 0.2.1 (or a later 0.2 release) and React 19, which are optional peers, so the calculations install without React.

- `cvp` blocks give one product's, or a sales mix's, contribution margin, break-even in units and sales dollars, the sales a target profit needs before or after tax, the contribution format statement at a sales level, the margin of safety and operating leverage (`cvpFigures`). A mix is read as a composite unit or as shares of sales dollars (`cvp.mixBasis`), and break-even units are shown as the first whole unit to reach them unless `cvp.unitRounding` says otherwise.
- `budget` blocks work out a master budget for a calendar year by quarter or by month (`masterBudget`): sales, production, materials, labour, overhead and selling expenses, collections and payments, and a cash budget that draws on a line of credit and repays it, with interest each period or with each repayment (`budget.interest`). The budgeted income statement and balance sheet follow, by absorption or variable costing (`budget.costing`), and every schedule adds up as shown.
- `flexible-budget` blocks give revenue and costs at up to six levels of activity, and a performance report of activity variances and revenue and spending variances against the actual results (`flexibleBudget`).
- `overhead-rate` and `job` blocks keep job cost sheets beside the book (`jobCosts`): the overhead applied on each line, each job's cost and status on any date (`jobAt`), the control totals (`controlTotals`), the entries the jobs imply (`jobEntries`), and the disposal of under- or overapplied overhead to cost of goods sold or prorated (`job.disposal`, `job.prorateBasis`). `job-wip-mismatch`, `job-finished-goods-mismatch` and `job-applied-mismatch` reconcile the book's control accounts with the jobs and put a finding on the date a difference arose.
- `standard-cost` blocks give a standard cost card and, with the period's actual figures, the materials price and quantity variances, the labour rate and efficiency variances, and the overhead variances four, three or two ways (`variances`, `variance.overheadAnalysis`), with the price variance at purchase or at use (`variance.materialsPrice`) and the standard cost entries for the period (`standardCostEntries`).
- The accounts job costing and standard costs post to, such as Work in Process, Manufacturing Overhead and Labor Efficiency Variance, are in the default chart while the pack is registered.
- Visuals in `@entrypad/pack-managerial/react`: `CvpChart`, `MasterBudget`, `FlexibleBudget`, `JobCostFlow` and `VarianceAnalysis`, with `managerialVisuals` for hosts that draw `show cvp`, `show budget`, `show flexible-budget`, `show job-costs` and `show variances`.
- `cvpChanges`, `budgetChanges`, `flexibleBudgetChanges`, `jobChanges` and `standardCostChanges` write a visual's changes back into the text.
- Settings under `cvp.`, `budget.`, `job.` and `variance.`, and nineteen checks. The [managerial accounting reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/managerial.md) lists them.
