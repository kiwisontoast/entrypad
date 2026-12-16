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

A `cvp` block works out where a product breaks even, how many units reach a target profit, and how far sales sit above break-even:

```
cvp "Ridgeline Snowshoes"
  price 120
  variable-cost 78
  fixed-costs 210,000
  sales 7,000 units
  target-profit 45,000 after-tax
  tax 25%
  capacity 9,000 units
show cvp
```

The block's line gives a name in double quotes. The lines below it can come in any order, each once:

| Line | Meaning |
| --- | --- |
| `price 120` | The selling price per unit, for a block with one product. |
| `variable-cost 78` | The variable cost per unit, for a block with one product. |
| `product "Pillar" price 18 variable-cost 7.50 mix 4` | One product of several, in place of `price` and `variable-cost`. A block lists two or more, and the three options on each line can come in any order. |
| `fixed-costs 210,000` | Total fixed costs for the period. Required. |
| `sales 7,000 units` or `sales 840,000` | The sales level, in units or in sales dollars, for the statement, the margin of safety and operating leverage. Optional. With several products, the units are those of every product together. |
| `target-profit 45,000` | A profit to reach, before tax. `target-profit 45,000 after-tax` is after tax and needs a `tax` line. Optional. |
| `tax 25%` | The income tax rate, at least 0% and below 100%, used only to turn an after-tax target into a before-tax one. |
| `capacity 9,000 units` | The most units the business can make and sell in the period, every product together. Optional; it also sets the chart's width. |

Prices and variable costs are amounts per unit, read exactly to four decimal places (`$0.8425` is fine), with or without a dollar sign; a price must be above zero. Fixed costs, sales dollars and the target are read like any amount in an entry, and can't be negative. Units are whole.

For Ridgeline the block reports:

- **Contribution margin**: price less variable cost, 42.00 a unit, and its ratio to the price, 35%.
- **Break-even**: fixed costs over the contribution margin, 5,000 units, and over the ratio, $600,000 of sales. Units are shown as the first whole unit at or past the exact figure, since a partial unit can't be sold; `cvp.unitRounding` shows the nearest whole unit or two decimal places instead. Sales dollars are the exact figure rounded once to the cent.
- **Target profit**: the same with the target added to fixed costs. An after-tax target is first divided by one less the tax rate, so 45,000 after a 25% tax is 60,000 before it. That needs 270,000 / 42 = 6,428.57 units, shown as 6,429 (the first whole unit to reach the target), and sales of $771,428.57. The tax rate is used for nothing else: every other figure is before tax.
- **The statement at the sales level**, in the contribution format: for 7,000 units, sales 840,000, variable costs 546,000, contribution margin 294,000, fixed costs 210,000 and operating income 84,000. Operating income is rounded once and the lines above it are footed to it, so the statement adds up as shown.
- **Margin of safety**, how far sales sit above break-even: in units, sales units less break-even units as shown (2,000); in dollars, sales as shown less break-even sales as shown ($240,000), so the figures foot on the page; and as a share of sales, from the exact figures (28.57%). Below break-even all three are negative.
- **Operating leverage**: contribution margin over operating income at the sales level, 294,000 / 84,000 = 3.50, shown to `cvp.ratioDecimals` places. It isn't shown when operating income is zero or negative.

Without a `sales` line the block reports the break-even point and the target only.

### Several products

With several products, each `product` line gives the product's weight in the mix. By default the weights are whole units, which together make a composite unit:

```
cvp "Fernwood Candles"
  product "Pillar" price 18 variable-cost 7.50 mix 4
  product "Jar" price 24 variable-cost 11 mix 3
  product "Tealight set" price 9 variable-cost 4.25 mix 1
  fixed-costs 182,000
  sales 20,800 units
show cvp
```

Fernwood's composite unit is four pillars, three jars and one tealight set. It sells for 153.00 and contributes 85.75, a weighted contribution margin ratio of 56.05%. Break-even is 182,000 / 85.75 = 2,122.45 composite units. Since the business sells whole composite units, that is shown as 2,123, and each product's break-even units are its weight times 2,123: 8,492 pillars, 6,369 jars and 2,123 tealight sets, 16,984 units in all. Rounding the composite rather than each product keeps the mix, and the units shown always cover fixed costs, even when one product of the mix sells below its variable cost. Break-even sales are fixed costs over the weighted ratio, rounded once to $324,734.69, and the products' shares are footed to that figure by largest remainder. Here the three shares round to $324,734.70, a cent too many; pillars and jars both rounded up by the same amount, so the cent comes off the product listed first. Pillars show $152,816.32, jars $152,816.33 and tealight sets $19,102.04.

A sales level in units is split by the mix: 20,800 units are 2,600 composite units, so 10,400 pillars, 7,800 jars and 2,600 tealight sets. One in dollars is divided by the composite unit's price. The statement has a column for each product, footed to that product's contribution margin rounded once, and a total column that adds the product columns up. The weights needn't add up to anything in particular, since they are used in proportion.

With `set cvp.mixBasis sales` the weights are shares of sales dollars instead, written as percentages or as plain weights (all one or all the other):

```
set cvp.mixBasis sales

cvp "Northgate Print Shop"
  product "Posters" price 25 variable-cost 15 mix 60%
  product "Banners" price 80 variable-cost 36 mix 40%
  fixed-costs 92,000
  sales 180,000
show cvp
```

Each product's contribution margin ratio is weighted by its share of sales: 60% of 40% plus 40% of 55% is 46%. Break-even sales are 92,000 / 46% = $200,000, of which posters are $120,000 (4,800 units) and banners $80,000 (1,000 units). At $180,000 of sales the print shop makes an operating loss of 9,200, so its margin of safety is negative: -$20,000, -11.11% and -580 units. Operating leverage isn't shown, and a `cvp-below-break-even` hint points at the sales line. With this basis, a sales level in units is split by the unit mix that the shares imply.

### Checks on a cvp block

- `cvp-no-break-even` (error): the contribution margin is zero or negative, whether the product's own, the composite unit's or the weighted ratio, so no sales level breaks even. Break-even, the target and the margin of safety aren't shown.
- `cvp-negative-margin` (warning): one of several products sells at or below its variable cost. With one product, the error above covers it.
- `cvp-below-break-even` (hint): the sales level is below break-even, so there is an operating loss.
- `cvp-over-capacity` (warning): break-even, target or sales units are above `capacity`. One finding on the capacity line names each of them.
- `cvp-too-large` (error): a figure is too large to work out to the cent, beyond $90,071,992,547,409.91, such as the break-even sales of a product whose contribution margin is a hundredth of a cent. The figures that are too large aren't shown; the rest still are.

### The chart

`show cvp` draws the `CvpChart` visual for the block above it, or for the block named in its option, as in `show cvp: Fernwood Candles`. It plots total revenue, total cost and fixed costs against units sold, from zero to the capacity or, without one, to a round number past 1.5 times break-even units and 1.2 times sales units. The break-even point is labelled in units and dollars, the loss and profit areas either side of it are shaded and labelled, and markers show the sales level, with its margin of safety, and the target. Beside the chart are the contribution format statement, the contribution margin ratio, the margin of safety and operating leverage. With several products the bottom axis counts units of every product together at the mix, a bar under the chart shows the mix, and a table gives each product's break-even point and its share of the statement.

Handles change the block: the price (the right end of the revenue line) and the variable cost (the right end of the total cost line) for a block with one product, the fixed costs (the cost lines' left end), the sales level (its marker along the bottom), and the dividers between products in the mix bar. Every handle can also be reached with Tab and moved with the arrow keys: the price and variable cost by `cvp.priceStep`, the fixed costs by `cvp.fixedStep`, and the sales level by `cvp.unitStep` units (or by `cvp.fixedStep` when it is written in dollars). A mix divider moves one unit of weight, or one percentage point of a share, from one product to its neighbour. Shift moves ten steps, and Home and End go to the ends of a handle's range where it has one: no variable cost or fixed costs, one step of sales or the chart's width, and a mix divider as far as it goes. P, or the switch above the chart, changes between the cost-volume-profit chart and the profit-volume chart, which plots operating income against units and crosses zero at break-even; `cvp.chart` sets which one comes first. In the profit-volume chart the right end of the line is the price handle, the fixed costs handle sits at minus fixed costs on the left, and there is no variable cost handle. A drag rewrites only the value it changes, in the form it was written. A table of every figure is there for screen readers, and each handle announces its value.

## Budgets

### The master budget

### Flexible budgets

## Job costing

## Standard costs and variances

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |
| `cvp.unitRounding` | `up` | How break-even and target units are shown: `up` to the first whole unit that reaches them, `nearest` whole unit, or `exact` to two decimal places. |
| `cvp.mixBasis` | `units` | How product lines' mix weights are read: `units` makes a composite unit; `sales` makes them shares of sales dollars. |
| `cvp.chart` | `cost-volume-profit` | The chart `show cvp` draws first: `cost-volume-profit` or `profit-volume`. |
| `cvp.ratioDecimals` | `2` | Decimal places for operating leverage, 0 to 4. |
| `cvp.priceStep` | `0.05` | The price and variable cost handles' step, in dollars per unit: `0.01`, `0.05`, `0.10`, `0.25` or `1.00`. |
| `cvp.fixedStep` | `1,000` | The fixed costs handle's step, in dollars, and a sales level's in dollars: `100`, `500`, `1,000`, `5,000` or `10,000`. |
| `cvp.unitStep` | `10` | The sales handle's step, in units: `1`, `10`, `100` or `1000`. |
| `budget.decimals` | `0` | Rounds money in master and flexible budgets to whole dollars (`0`) or keeps cents (`2`). Amounts per unit are always shown to the cent. |
| `budget.costing` | `absorption` | How the budgeted income statement costs units: `absorption` applies overhead at the year's predetermined rate and shows a gross margin; `variable` keeps only variable manufacturing costs in inventory, expenses fixed overhead and shows a contribution margin. |
| `budget.interest` | `each-period` | How the line of credit charges interest: `each-period` pays it every period on the balance outstanding during it; `with-repayment` pays simple interest with each repayment, from the start of the period it was borrowed to the end of the period it is repaid, and accrues interest on what is still owed at year end. |
| `budget.wholeUnits` | `on` | Rounds ending finished goods targets up to whole units. Material quantities and labor hours are always exact. |
| `budget.repayInMultiples` | `on` | Repays the line of credit in multiples of the borrow line's `multiple`; `off` repays any amount the cash above the minimum allows. The whole balance can always be repaid. |
| `budget.unitStep` | `10` | How many units a period's sales bar, or a flexible budget's actual activity, moves for each arrow key press: `1`, `10`, `50` or `100`. |
| `budget.cashStep` | `1,000` | How many dollars the minimum cash line moves for each arrow key press: `100`, `500`, `1,000` or `5,000`. |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |
| `cvp-no-break-even` | error | A cvp block's contribution margin is zero or negative, so no sales level breaks even. |
| `cvp-negative-margin` | warning | One of several products sells at or below its variable cost. |
| `cvp-below-break-even` | hint | A cvp block's sales level is below break-even. |
| `cvp-over-capacity` | warning | Break-even, target or sales units are above the block's capacity. |
| `cvp-too-large` | error | A cvp block's figure is too large to work out to the cent. |
| `budget-collections-total` | warning | A budget's `collections` rates don't add up to 100%. What is never collected stays in receivables. |
| `budget-payments-total` | warning | A budget's `purchases-paid` rates don't add up to 100%. What is never paid stays in payables. |
| `budget-negative-production` | warning | A period's production, or a material's purchases, come out negative: opening inventory is more than the period needs. |
| `budget-below-minimum` | warning | With no `borrow` line, a period's cash ends below `minimum-cash`, or below zero when the budget has no minimum. |
| `budget-loan-outstanding` | hint | The line of credit isn't repaid by the end of the year. |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
