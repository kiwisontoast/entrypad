# The managerial accounting pack

The managerial pack (`@entrypad/pack-managerial`) adds four things to the shorthand: cost-volume-profit analysis with break-even points, budgets, job costing, and standard cost variances. Register it once before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { managerialPack } from "@entrypad/pack-managerial";

registerPack(managerialPack);
```

It can be registered beside the finance and intermediate packs. Each area is a block: a keyword line, then lines below it up to the next blank line or directive. Blocks sit in the same `.entrypad` file as a book. Job cost sheets are checked against the book's Work in Process, Finished Goods and Manufacturing Overhead accounts; the other blocks post nothing to it.

Every figure is worked out exactly. Quantities and amounts per unit are read as exact decimals, and each figure shown is rounded once, half up. An interest or tax rate can be written to four decimal places of a percent (`6.875%`); a share, such as a collection rate or an overhead rate on labour cost, to two (`92.5%`).

The blocks have five visuals, which `show` lines ask for: `show cvp`, `show budget`, `show flexible-budget`, `show job-costs` and `show variances`. The editor reads the blocks, underlines what the checks below find in them, and draws every visual the file has something for, those the `show` lines name first; a drag in the editor is written back into the text. In a file with no entries and no opening balances, the editor draws only these; the book's own visuals return with its first entry or opening balance. The embed player draws the one its link or the file's first `show` line names. `@entrypad/markdown`, once the visuals are registered with `registerBlockVisuals(managerialVisuals)` from `@entrypad/pack-managerial/react`, and the Obsidian plugin draw the ones the `show` lines name. A drag in any of those three changes only what the reader sees.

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
| `tax 25%` | The income tax rate, at least 0% and below 100% and to four decimal places of a percent at most, used only to turn an after-tax target into a before-tax one. |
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

Handles change the block: the price (the right end of the revenue line) and the variable cost (the right end of the total cost line) for a block with one product, the fixed costs (the cost lines' left end), the sales level (its marker along the bottom), and the dividers between products in the mix bar. Every handle can also be reached with Tab and moved with the arrow keys: the price and variable cost by `cvp.priceStep`, the fixed costs by `cvp.fixedStep`, and the sales level by `cvp.unitStep` units (or by `cvp.fixedStep` when it is written in dollars). A mix divider moves one unit of weight, or one percentage point of a share, from one product to its neighbour. Shift moves ten steps, and Home and End go to the ends of a handle's range where it has one: no variable cost or fixed costs, one step of sales or the chart's width, and a mix divider as far as it goes. A click on a handle shows minus and plus buttons that step it, or left and right arrows for a mix divider. P, or the switch above the chart, changes between the cost-volume-profit chart and the profit-volume chart, which plots operating income against units and crosses zero at break-even; `cvp.chart` sets which one comes first. In the profit-volume chart the right end of the line is the price handle, the fixed costs handle sits at minus fixed costs on the left, and there is no variable cost handle. A drag rewrites only the value it changes, in the form it was written. A table of every figure is there for screen readers, and each handle announces its value.

## Budgets

Two blocks plan a business's year. A `budget` block is a master budget: sales, production and costs by period, the cash budget with its borrowing, and the budgeted income statement and balance sheet for the year. A `flexible-budget` block restates revenue and costs at any level of activity, and sets a period's actual results against it. Neither posts anything to the book.

### The master budget

A `budget` block plans one calendar year by quarter or by month:

```
budget "Hilltop Trainers 2027" 2027 by quarter
  sales 1,000 1,200 1,800 1,400 next 1,100
  price 80
  finished-goods ending 20% of next sales opening 200
  material "Steel" 4 lb per unit at 2.50 ending 10% of next needs opening 440 closing 460
  labor 0.5 hours per unit at 24
  overhead 6 per labor-hour fixed 15,000 depreciation 4,000
  selling 3 per unit fixed 12,000 depreciation 1,000
  collections 60% 40%
  purchases-paid 50% 50%
  opening cash 20,000 receivables 30,000 payables 6,000 equipment 150,000
  minimum-cash 15,000
  borrow 12% multiple 1,000
  capex 0 70,000 0 0
  dividends 0 0 0 10,000
  tax 25%
show budget
```

The budget line gives a name in double quotes, the year, and `by quarter` (Q1 to Q4) or `by month` (Jan to Dec). A budget always covers a calendar year. Each line below it starts with its keyword and is written once, except `material`, which is written once for each material. Only `sales` and `price` are required.

| Line | What it says |
| --- | --- |
| `sales 1,000 1,200 1,800 1,400 next 1,100` | Whole units sold in each period. `next` is the units sold in the first period after the year, which the last period's ending inventory target needs. |
| `price 80` | The selling price per unit, or a price for each period. |
| `finished-goods ending 20% of next sales opening 200` | Ending finished goods as a share of the next period's sales, or `ending` followed by the units for each period. `opening` is the units on hand at the start of the year (0 if left out). `cost 7,000` gives the opening units' cost when it differs from the budget's unit cost, and `closing 220` sets the last period's ending units instead of a share of `next`. |
| `material "Steel" 4 lb per unit at 2.50 ending 10% of next needs opening 440 closing 460` | A direct material: the quantity in each unit made, a word for its unit (which can be left out), its price, its ending inventory as a share of the next period's needs (or `ending` followed by a quantity for each period), the quantity on hand at the start, and the last period's ending quantity, which a share of next needs requires. |
| `labor 0.5 hours per unit at 24` | Direct labour hours for each unit made, and the rate per hour. |
| `overhead 6 per labor-hour fixed 15,000 depreciation 4,000` | Variable overhead per direct labour hour (or `per unit` made), fixed overhead for each period, and how much of the fixed overhead is depreciation, which isn't paid in cash. |
| `selling 3 per unit fixed 12,000 depreciation 1,000` | Selling and administrative expenses: a variable part per unit sold (or a share of sales, as in `selling 5% of sales`), a fixed part for each period, and its depreciation. |
| `collections 60% 40%` | The share of each period's sales collected in that period, the next, and so on. Without it, every sale is collected in the period it is made. |
| `purchases-paid 50% 50%` | The same for purchases of materials. |
| `opening cash 20,000 receivables 30,000 payables 6,000 equipment 150,000` | The balance sheet at the start of the year. `loan` and `tax-payable` can be given too, and anything left out is 0. `equipment` is property and equipment, net. |
| `minimum-cash 15,000` | The cash balance to keep at the end of every period. |
| `borrow 12% multiple 1,000` | A line of credit at an annual rate, to four decimal places of a percent at most (`borrow 8.375%`), drawn in multiples of the amount given. Without `multiple`, it is drawn in any amount. A period's interest must be less than what it borrows, so the rate must be below 400% a year by quarter and 1200% by month. |
| `capex 0 70,000 0 0`, `dividends 0 0 0 10,000`, `tax-payments 0 0 0 40,000` | Cash paid each period for equipment, for dividends and for income tax. |
| `tax 25%` | The income tax rate on the year's income before taxes, to four decimal places of a percent at most. |

Quantities and amounts per unit are read exactly and can have up to four decimal places, so a material can take 1.75 lb a unit at $0.8425 a pound. Money totals are read as amounts in entries are. A list of figures by period can stop short, in which case its last figure carries on to the end of the year: `capex 0 70,000` would spend 70,000 in each of Q2, Q3 and Q4. A list longer than the year is flagged.

#### The schedules

The schedules follow one another, each starting from the figures of those before it.

1. Sales are units sold times the price: 432,000 for Hilltop's year.
2. Each period produces what it sells, plus its ending finished goods target, less what it starts with. A target given as a share of next period's sales is rounded up to a whole unit (`budget.wholeUnits`). Hilltop's Q1 target is 20% of 1,200, so Q1 makes 1,000 + 240 - 200 = 1,040 units, and the year 5,420.
3. A material is bought for what production needs, plus its ending target, less its opening inventory, at the material's price. Quantities are never rounded. Hilltop buys 21,700 lb of steel for 54,250.
4. Direct labour is the hours for the units made, at the rate. Hilltop's 2,710 hours cost 65,040.
5. Manufacturing overhead is the variable rate on labour hours (or units made) plus the fixed amount, all of it paid in the period except depreciation. Hilltop's overhead is 76,260, of which 60,260 is paid in cash.
6. Selling and administrative expenses work the same way, on units sold or on sales. Hilltop's are 64,200.
7. Each period's sales are collected, and its purchases paid, over that period and those after it by the rates given. Opening receivables are collected and opening payables paid in the first period. What the rates leave over at the end of the year stays in receivables or payables.
8. In the cash budget, opening cash plus collections, less what is paid out (materials, labour, overhead and selling costs paid in cash, equipment, dividends and income tax), gives the period's excess or deficiency of cash. Financing comes next, and then the ending cash, which opens the next period.

Money is shown in whole dollars, which `budget.decimals 2` changes to cents; amounts per unit are always shown to the cent. Every figure is worked out exactly and rounded once, half up. Where a period's figure is made up of several lines (two materials, or variable and fixed overhead), the period's total is rounded once and the lines are made to add up to it, the dollar going to the line whose rounding went furthest the other way. Collections and payments are rounded by the sale or purchase instead: each instalment is rounded on its own, and the last one in the year takes whatever is left of the share due in the year, so a period's sales are collected to the dollar (1,001 of sales collected half and half comes in as 501 and 500), and a period's collections are the sum of its instalments. The year column is the sum of the periods as shown. Each schedule then starts from the figures of those before it as they are shown, so every schedule adds up as printed and the balance sheet balances to the dollar. A spreadsheet that carries unrounded figures from one schedule to the next can end a dollar or two away.

#### Borrowing and repaying

When a period's excess of cash, less the interest the period owes, falls below `minimum-cash`, the line of credit is drawn at the start of the period. It is drawn in multiples of the borrow line's `multiple`, and just enough for the period to end at or above the minimum after the interest on what it borrows. Hilltop's Q2 has an excess of 8,180. Borrowing 7,000 would cost 210 of interest and leave 14,970, short of 15,000, so it borrows 8,000, pays 240 and ends Q2 with 15,940.

Cash above the minimum repays the line at the end of a period, the oldest borrowing first and never in the period it was drawn. Repayments come in multiples too (`budget.repayInMultiples`), but the whole balance can always be repaid. Hilltop's Q3 has 72,330 before financing: it pays 240 of interest, repays all 8,000 and ends with 64,090.

`budget.interest` sets how interest is charged:

- `each-period` (the default): the annual rate, divided by the number of periods in the year, on the balance outstanding during the period, paid that period.
- `with-repayment`: simple interest on each repayment, from the start of the period it was borrowed to the end of the period it is repaid, paid with it. Interest still owed at the end of the year is accrued as interest payable. Under this setting Hilltop borrows 7,000 in Q2 (no interest is due that period) and repays it in Q3 with 7,000 x 12% x 2 / 4 = 420 of interest.

An opening `loan` is treated as drawn at the start of the year, and needs a borrow line for its rate. Without `minimum-cash` nothing is borrowed or repaid, though interest on an opening loan is still charged.

| Hilltop Trainers 2027 | Q1 | Q2 | Q3 | Q4 |
| --- | --- | --- | --- | --- |
| Opening cash | 20,000 | 46,090 | 15,940 | 64,090 |
| Collections | 78,000 | 89,600 | 124,800 | 124,800 |
| Disbursements | 51,910 | 127,510 | 68,410 | 71,315 |
| Excess (deficiency) of cash | 46,090 | 8,180 | 72,330 | 117,575 |
| Borrowing | 0 | 8,000 | 0 | 0 |
| Repayment | 0 | 0 | 8,000 | 0 |
| Interest | 0 | 240 | 240 | 0 |
| Ending cash | 46,090 | 15,940 | 64,090 | 117,575 |

#### The budgeted income statement and balance sheet

Both are for the year. By default units are costed by absorption costing: overhead is applied at a predetermined rate, the year's overhead over the year's direct labour hours (or units made, when overhead is budgeted per unit), so the year's applied overhead is exactly its budgeted overhead. Hilltop's rate is 76,260 / 2,710 = 28.14 an hour, or 14.07 a unit at half an hour each, so a unit costs 10.00 of steel, 12.00 of labour and 14.07 of overhead: 36.07. Each part is shown to the cent and the parts add up to the total.

Cost of goods sold is opening finished goods, plus the cost of goods manufactured (materials used, labour and overhead for the year), less ending finished goods. Finished goods are valued at the unit cost, or at `cost` for the opening units when it is given. For Hilltop that is 7,214 + 195,500 - 7,935 = 194,779, leaving a gross margin of 237,221. After selling and administrative expenses of 64,200, interest of 480 and income tax of 43,135 (25% of 172,541), net income is 129,406.

Income tax is the rate on the year's income before taxes, worked out once for the year. A quarter or month that makes a loss isn't taxed on its own, so its loss lowers the income the year's profitable periods are taxed on, with nothing to carry forward within the year and no limit on how much it offsets. A loss for the year gets no tax benefit: nothing is refunded, and since a budget covers one year, it records no deferred tax asset for the loss carried forward to the next. Tax is paid only as `tax-payments` says; the rest is income tax payable at the end of the year.

The balance sheet is the year's last ending cash, the receivables and payables the collections and payments leave, the ending inventories, and property and equipment after the year's equipment purchases and depreciation. Equity at the start of the year is whatever balances the opening balance sheet, with its inventories valued as above; net income is added to it and dividends taken off. Hilltop's balance sheet at 31 December 2027 balances at 371,460:

| Assets | Amount | Liabilities and equity | Amount |
| --- | --- | --- | --- |
| Cash | 117,575 | Accounts payable | 6,605 |
| Accounts receivable | 44,800 | Line of credit | 0 |
| Raw materials | 1,150 | Income tax payable | 43,135 |
| Finished goods | 7,935 | Stockholders' equity | 321,720 |
| Property and equipment, net | 200,000 | | |
| Total assets | 371,460 | Total liabilities and stockholders' equity | 371,460 |

`set budget.costing variable` costs units by variable costing instead. Inventory then carries only materials, labour and variable overhead (25.00 a unit for Hilltop), fixed overhead is an expense of the year, and the income statement takes the contribution format: sales, variable cost of goods sold and variable selling expenses give the contribution margin (280,800), and fixed overhead and fixed selling expenses come off it. Hilltop's operating income is 172,800, which is 221 less than under absorption costing: the 20 more units in finished goods at the end of the year than at the start carry 20 x 30,000 / 2,710 = 221.40 of fixed overhead forward under absorption costing. Opening finished goods are valued at the variable unit cost, since a `cost` written for them is an absorption cost.

#### Checks on a master budget

Five checks look at what the figures mean:

- `budget-collections-total` (warning): the `collections` rates don't add up to 100%. Whatever is never collected stays in receivables.
- `budget-payments-total` (warning): the same for `purchases-paid`.
- `budget-negative-production` (warning): a period's production, or a material's purchases, come out negative, because opening inventory is more than the period needs.
- `budget-below-minimum` (warning): a period ends below `minimum-cash` when there is no borrow line to cover it, or below zero when there is no minimum. A borrow line without `minimum-cash` is never drawn, so it doesn't silence the warning.
- `budget-loan-outstanding` (hint): the line of credit isn't repaid by the end of the year.

A budget whose figures would come to more than $90,071,992,547,409.91, the most Entrypad can show exactly, is flagged `budget-too-large` on its first line, and nothing is worked out from it.

This budget collects only 95% of its sales, so a warning says so:

```
budget "Hilltop outlet store 2027" 2027 by quarter
  sales 500 600 700 800
  price 45
  collections 70% 25%
  opening cash 2,000
```

#### The visual

`show budget` draws the `MasterBudget` visual for the budget above it, or for a budget named in its option, as in `show budget: Hilltop Trainers 2027`. It shows units sold by period as bars and ending cash against the minimum balance, with each period's borrowing (+) and repayment (in parentheses) under its bar. Below are the schedules, each closed to its key lines until its heading is clicked, and then the unit cost, the income statement and the balance sheet. Hovering a figure lights up the figures it is worked out from and those it feeds.

Drag a period's sales bar up or down, or the minimum cash line, and every schedule follows; the drag rewrites only the figure it changes in the block's text, writing out a short list as far as it needs to. With a bar or the line focused, the arrow keys move it by `budget.unitStep` units or `budget.cashStep` dollars, Shift with an arrow by ten steps, and Home and End to the ends of the scale. A click on a bar or the line shows minus and plus buttons that step it. On a phone the schedules show one period beside the year, with buttons to choose the period.

### Flexible budgets

A `flexible-budget` block gives revenue and costs as formulas, an amount per unit of activity and a fixed amount, and works them out at each level of activity it lists:

```
flexible-budget "Hilltop assembly, March 2027"
  levels 9,000 10,000 11,000
  revenue 70 per unit
  cost "Direct materials" 18 per unit
  cost "Direct labor" 12 per unit
  cost "Variable overhead" 4.50 per unit
  cost "Selling, variable" 2.50 per unit
  cost "Fixed overhead" fixed 60,000
  cost "Fixed selling and administrative" fixed 40,000
  planned 10,000
  actual 10,400 revenue 724,880
  actual "Direct materials" 189,000
  actual "Direct labor" 123,500
  actual "Variable overhead" 47,900
  actual "Selling, variable" 25,400
  actual "Fixed overhead" 61,000
  actual "Fixed selling and administrative" 39,500
show flexible-budget
```

| Line | What it says |
| --- | --- |
| `levels 9,000 10,000 11,000` | Up to six levels of activity, in units, to show the budget at. |
| `revenue 70 per unit` | Revenue per unit. Required. |
| `cost "Direct materials" 18 per unit` | A cost: an amount per unit, a fixed amount (`fixed 60,000`), or both (`cost "Utilities" 0.10 per unit fixed 1,200`). Written once for each cost, in the order the budget lists them. |
| `planned 10,000` | The activity the planning budget was set at. |
| `actual 10,400 revenue 724,880` | The actual activity, and the actual revenue. |
| `actual "Direct materials" 189,000` | A cost's actual amount, naming a cost line. |

A flexible budget needs `levels`, or `planned` and `actual` lines, or both. At each level the budget is in contribution format: revenue, the variable costs, the contribution margin, the fixed costs and operating income. A cost with both parts is split between the two: its amount per unit among the variable costs and its fixed amount among the fixed costs. Each column is worked out exactly. Operating income is rounded once, and since fixed costs are shown as written, the contribution margin is operating income plus the fixed costs; revenue and the variable costs are made to add up to it as the master budget's lines are. A fixed cost never moves to make a column add up.

| Hilltop assembly | 9,000 units | 10,000 units | 11,000 units |
| --- | --- | --- | --- |
| Revenue | 630,000 | 700,000 | 770,000 |
| Variable costs | 333,000 | 370,000 | 407,000 |
| Contribution margin | 297,000 | 330,000 | 363,000 |
| Fixed costs | 100,000 | 100,000 | 100,000 |
| Operating income | 197,000 | 230,000 | 263,000 |

With `planned` and `actual` lines the visual adds a performance report. The planning budget is the budget at the planned activity, the flexible budget is the budget at the actual activity, and beside them are the actual results. Activity variances are the flexible budget less the planning budget: what the change in activity alone should have done. Revenue and spending variances are the actual results less the flexible budget: how well revenue and costs were managed at the activity reached. Each variance is shown as an amount with F (favourable) when it raises operating income or U (unfavourable) when it lowers it, so a cost above its flexible budget is unfavourable and revenue above it favourable. The report lists each cost on one row, as written, with its whole formula: a cost with both a per-unit and a fixed part has one actual amount, so it is compared whole, and only the levels split it. A cost with no `actual` line shows no variance, and then the report's total costs and operating income have no actual figure either.

At 10,400 units Hilltop's flexible budget earns 243,200, against an actual 238,580:

| Hilltop assembly | Planning budget | Activity variances | Flexible budget | Revenue and spending variances | Actual results |
| --- | --- | --- | --- | --- | --- |
| Revenue | 700,000 | 28,000 F | 728,000 | 3,120 U | 724,880 |
| Direct materials | 180,000 | 7,200 U | 187,200 | 1,800 U | 189,000 |
| Direct labor | 120,000 | 4,800 U | 124,800 | 1,300 F | 123,500 |
| Variable overhead | 45,000 | 1,800 U | 46,800 | 1,100 U | 47,900 |
| Selling, variable | 25,000 | 1,000 U | 26,000 | 600 F | 25,400 |
| Fixed overhead | 60,000 | 0 | 60,000 | 1,000 U | 61,000 |
| Fixed selling and administrative | 40,000 | 0 | 40,000 | 500 F | 39,500 |
| Total costs | 470,000 | 14,800 U | 484,800 | 1,500 U | 486,300 |
| Operating income | 230,000 | 13,200 F | 243,200 | 4,620 U | 238,580 |

The activity variance on operating income is the 400 extra units at a contribution margin of 33 a unit: 13,200 F.

`show flexible-budget` draws the `FlexibleBudget` visual for the block above it, or the one named in its option. Below its tables, a chart shows operating income against activity, with the levels, the planned activity and the actual activity marked. Drag the actual marker left or right, focus it and use the arrow keys (by `budget.unitStep` units), or click it for minus and plus buttons, and the flexible budget and every variance follow; the drag rewrites the actual activity in the block's text.

## Job costing

Job costing keeps a cost sheet for each job alongside the book. An `overhead-rate` block sets the plant-wide predetermined overhead rate, and each `job` block is one job's cost sheet: the materials requisitioned for it, its direct labour, and the dates it was finished and sold. The pack works out the overhead applied to each job, what each job has cost, and which account it sits in on any date. The book keeps the control accounts, Work in Process, Finished Goods and Manufacturing Overhead, and the job cost sheets are the subsidiary record behind them.

```entrypad
book "Cedar & Pine Cabinetry" period 2027-03-01..2027-03-31

overhead-rate "Plant, 2027" estimated 480,000 over 16,000 labor-hours

job "J-301" "Kitchen, Alder Street"
  Mar 3   materials 8,000
  Mar 10  materials 2,500
  Mar 13  labor 6,000 hours 240
  Mar 20  finished
  Mar 25  sold for 40,000

job "J-302" "Vanities, Ridge Road"
  Mar 10  materials 5,200
  Mar 27  labor 4,400 hours 176
  Mar 28  finished

job "J-303" "Library shelving"
  Mar 24  materials 3,100
  Mar 27  labor 1,500 hours 60

show job-costs
```

The rate is $480,000 over 16,000 labour hours, $30.00 an hour, so each job's `labor` line applies $30.00 for each of its hours:

| Job | Materials | Labour | Applied overhead | Cost | At 31 March |
| --- | --- | --- | --- | --- | --- |
| J-301 | 10,500.00 | 6,000.00 | 7,200.00 | 23,700.00 | Sold |
| J-302 | 5,200.00 | 4,400.00 | 5,280.00 | 14,880.00 | Finished |
| J-303 | 3,100.00 | 1,500.00 | 1,800.00 | 6,400.00 | In process |

At the end of March, Work in Process is $6,400.00 (J-303), Finished Goods $14,880.00 (J-302) and the cost of jobs sold $23,700.00 (J-301), and $14,280.00 of overhead has been applied. The pack adds Raw Materials, Work in Process, Finished Goods and Manufacturing Overhead to the default chart, so a book needs no `account` lines for them. The full month, with every entry, is `examples/cedar-and-pine-cabinetry.entrypad`.

### The overhead rate

One `overhead-rate` block per file sets the rate every job uses. Its name is in double quotes, and the rest of its line takes one of three forms:

| Form | Example | The rate |
| --- | --- | --- |
| `<amount> per labor-hour` or `per machine-hour` | `overhead-rate "Shop" 33.50 per machine-hour` | An amount per hour, to four decimal places at most, with or without `$` |
| `<rate> of labor-cost` | `overhead-rate "Signs" 150% of labor-cost` | A share of direct labour cost, to a hundredth of a percent |
| `estimated <amount> over <quantity> labor-hours`, `machine-hours`, or `over <amount> labor-cost` | `overhead-rate "Plant" estimated 250,000 over 7,500 machine-hours` | Estimated overhead over the estimated base |

An estimated rate is kept as the exact fraction, so $250,000 over 7,500 machine hours is $33.333... an hour, not $33.33, and is shown to the cent per hour ($33.33). A rate on labour cost is shown to a hundredth of a percent.

The implied entries (below) post to the pack's accounts and core's: Raw Materials, Wages Payable, Work in Process, Manufacturing Overhead, Finished Goods, Cost of Goods Sold, Accounts Receivable and Sales Revenue. Lines under the `overhead-rate` line can name others, each once:

```entrypad
book "Brightwater Signs" period 2027-04-01..2027-04-30

overhead-rate "Sign shop, 2027" 150% of labor-cost
  overhead "Factory Overhead"
  raw-materials "Materials Inventory"
```

The lines are `raw-materials`, `work-in-process`, `finished-goods`, `overhead`, `cost-of-goods-sold`, `wages`, `receivables` and `sales`, each followed by an account name, in double quotes or not. A name the chart doesn't have is kept as written and flagged `unknown-account`, as in a posting.

### Job cost sheets

A `job` line gives the job's number in double quotes and, optionally, a description in double quotes. Each line below it starts with a date, written as an entry's date is (`Mar 3`, `3/3`, `3/3/27` or `2027-03-03`). A date without a year takes it as an entry's does: from the line above in the same job, moving into the next year when it would otherwise go back, within the book's period. Then one of:

| Line | What it records |
| --- | --- |
| `<date> materials <amount>` | Direct materials requisitioned for the job. |
| `<date> labor <amount> [hours <quantity>]` | Direct labour. The hours are needed when the rate is per labour hour: without them the line applies no overhead, and the `job-no-hours` hint says so. |
| `<date> machine-hours <quantity>` | Machine time, for a rate per machine hour. |
| `<date> finished` | The job is finished and moves to Finished Goods. |
| `<date> sold [for <amount>]` | The job is sold and its cost moves to Cost of Goods Sold. `for` gives the sale price, which adds the sale to the implied entries. |
| `<date> opening materials <amount> labor <amount> overhead <amount>` | Cost brought forward from an earlier period, on the job's first line only. Any of the three parts can be left out. |

The lines are in date order. A job's costs come before its `finished` line, and a job is sold only once it is finished, so `sold` needs a `finished` line above it. With a book period, an `opening` line is dated on or before the period's first day and every other line inside the period, but for the `finished` line of a job finished before it (below). Amounts and hours must be more than zero; hours can have up to four decimal places.

A line that can't be read is flagged, and while any line of a job or of the rate is flagged, nothing is worked out from them, so no figure is drawn from a guess.

A job brought forward from March, on a rate of 150% of labour cost:

```entrypad
book "Brightwater Signs" period 2027-04-01..2027-04-30

overhead-rate "Sign shop, 2027" estimated 270,000 over 180,000 labor-cost

job "S-11" "Storefront sign, Harbor Bakery"
  Apr 1   opening materials 1,500 labor 1,000 overhead 1,500
  Apr 2   materials 600
  Apr 6   labor 2,000
  Apr 12  finished
  Apr 15  sold for 18,000
```

S-11 cost $4,000.00 in March, and April adds $600.00 of materials, $2,000.00 of labour and $3,000.00 of overhead (150% of $2,000.00), so it is sold at a cost of $9,600.00. Only the $3,000.00 was applied in April.

A job finished in an earlier period and not yet sold opens in Finished Goods: its `opening` line is followed by a `finished` line dated before the period, the one line that may be.

```entrypad
book "Brightwater Signs" period 2027-04-01..2027-04-30

open Cash 30,000
open Finished Goods 4,000
open Common Stock 34,000

Apr 10 Cost of S-10: Cost of Goods Sold 4,000 / Finished Goods 4,000

overhead-rate "Sign shop, 2027" 150% of labor-cost

job "S-10" "Window lettering, Ferry Street"
  Mar 31  opening materials 1,500 labor 1,000 overhead 1,500
  Mar 31  finished
  Apr 10  sold
```

S-10 opens the month in Finished Goods at $4,000.00, as the book does, and its sale moves it to Cost of Goods Sold.

### Applied overhead and the control totals

Overhead is applied on each line that carries the rate's base: a `labor` line with hours for a rate per labour hour, a `machine-hours` line for a rate per machine hour, and every `labor` line for a rate on labour cost. It is the exact rate times the hours (or the labour cost), rounded half up to the cent on that line, since each is a posting. A line without the base applies nothing. Everything else is a sum of those postings, so it is exact in cents.

On any date a job is in process until its `finished` line, then finished until its `sold` line, then sold. Its cost is its opening cost, plus the materials, labour and overhead on its lines up to that date. The control totals on a date are:

- **Work in Process:** the cost of the jobs in process.
- **Finished Goods:** the cost of the finished jobs not yet sold.
- **Cost of goods sold:** the cost of the jobs sold, before any disposal of overhead.
- **Applied overhead:** the overhead applied on job lines up to that date, opening overhead aside.

With a rate that repeats, each line rounds on its own:

```entrypad
book "Millrace Machine Works" period 2027-05-01..2027-05-31
set job.disposal prorate

overhead-rate "Machine shop, 2027" estimated 250,000 over 7,500 machine-hours

job "M-1" "Pump housings"
  May 3   materials 4,000
  May 6   labor 2,200
  May 7   machine-hours 47
  May 14  finished
  May 18  sold for 14,500

job "M-2" "Gear blanks"
  May 10  materials 2,600
  May 17  labor 1,500
  May 17  machine-hours 28
  May 24  finished

job "M-3" "Valve bodies"
  May 20  materials 1,900
  May 26  labor 900
  May 27  machine-hours 19
```

M-1's 47 hours apply $1,566.67 (1,566.666... rounded up), M-2's 28 hours $933.33 and M-3's 19 hours $633.33: $3,133.33 in all, which is also 94 hours at the exact rate, rounded.

### Under- or overapplied overhead

Actual overhead is what the book debits to Manufacturing Overhead during its period: indirect materials, indirect labour, utilities, depreciation and the like. Entries tagged `[closing]` and the disposal entry are left out. Actual less applied is underapplied overhead when positive (a debit balance left in the account) and overapplied when negative.

What is left is disposed of at the end of the period, on the book's last day, in an entry tagged `[adjusting]`. The `job.disposal` setting chooses how:

- **`cogs` (the default):** all of it to Cost of Goods Sold. Cedar & Pine's actual overhead for March is $15,000.00 against $14,280.00 applied, so $720.00 is underapplied and cost of goods sold becomes $24,420.00.
- **`prorate`:** shared among Work in Process, Finished Goods and Cost of Goods Sold. Each share is the amount times its weight over the sum of the weights, rounded to the cent, and the shares are footed to the amount by largest remainder: the cent goes to, or comes from, the share whose rounding went furthest the other way, the larger share first on a tie, then the earlier. The `job.prorateBasis` setting chooses the weights:
  - **`applied-overhead` (the default):** the overhead applied during the period in each ending balance: each job's applied overhead counts in the account the job ends the period in. Cedar & Pine's $720.00 is shared on $1,800.00, $5,280.00 and $7,200.00 of $14,280.00. The exact shares are 90.7563, 266.2185 and 363.0252, which round to 720.01, so Cost of Goods Sold, rounded up furthest, gives back the cent: $90.76, $266.22 and $363.02.
  - **`ending-balances`:** the three ending balances before disposal, $6,400.00, $14,880.00 and $23,700.00. The shares round from 102.4455, 238.1859 and 379.3686 to 720.01, so Work in Process gives back the cent: $102.44, $238.19 and $379.37.

When nothing has been applied to weigh, the whole amount goes to Cost of Goods Sold. Millrace, above, applied $3,133.33 against actual overhead of $3,100.00, so $33.33 is overapplied; prorated on applied overhead, the credits are $6.74 to Work in Process, $9.93 to Finished Goods and $16.66 to Cost of Goods Sold.

### The entries the jobs imply

The jobs imply the journal entries the book should record. On each date there is one summary entry for each kind, and several jobs on one date share an entry whose amount is their sum:

| Kind | Debit | Credit |
| --- | --- | --- |
| Materials | Work in Process | Raw Materials |
| Labour | Work in Process | Wages Payable |
| Applied overhead | Work in Process | Manufacturing Overhead |
| Finished | Finished Goods | Work in Process |
| Sold | Cost of Goods Sold | Finished Goods |
| Sale (with `for`) | Accounts Receivable | Sales Revenue |

The disposal entry follows on the last day. Cedar & Pine's 27 March has one labour entry of $5,900.00 for J-302 and J-303 together, and one overhead entry of $7,080.00. `jobEntries` in `@entrypad/pack-managerial` lists them.

### Checking the book against the jobs

The book's Work in Process, Finished Goods and Manufacturing Overhead are control accounts, and the job cost sheets are reconciled with them as a subsidiary ledger is: at the opening and at the end of the period. The book's balances are compared with the jobs' control totals:

| Check | The book | The jobs |
| --- | --- | --- |
| `job-wip-mismatch` | Work in Process | The cost of the jobs in process |
| `job-finished-goods-mismatch` | Finished Goods | The cost of the finished jobs not yet sold |
| `job-applied-mismatch` | Credits to Manufacturing Overhead in the period | The overhead applied on job lines in the period |

The opening balances, from the `open` lines and any entries before the period, are compared with the cost the jobs bring forward on their `opening` lines: in Work in Process for the jobs still in process at the start, and in Finished Goods for those finished before it. The book is read by date, not by an entry's place in the file, and the disposal entry is left out of every comparison, since the jobs don't carry it. The disposal entry is one that posts to Manufacturing Overhead and otherwise only to Work in Process, Finished Goods or Cost of Goods Sold, and either posts to Finished Goods or Cost of Goods Sold, which applying overhead never does, or is dated the last day and clears Manufacturing Overhead. A tag doesn't decide it, since an entry applying overhead at the month end may be tagged `[adjusting]` too. It doesn't matter whether the book records a day's costs in one entry, in one entry per job, or in one entry per kind, nor whether it posts them as they happen or in summary entries at the end of the month, as `examples/cedar-and-pine-month-end.entrypad` does: when the end of the period agrees, nothing is reported.

When the end doesn't agree, the difference is traced back through the dates with job lines. The finding sits on the earliest of them from which the difference stays what it is at the end, which is where the entry that makes it was missed; it can be the opening, when the book opens with a different balance. It gives both figures on that date and the jobs that make up the jobs' side, so one missing entry gives one squiggle. The squiggle sits on the job lines of that date. If the book has no entry that day posting to the account (for applied overhead, none crediting it), the fix "Add the job entries for March 27, 2027" adds that date's implied entries for the account. Without the Cedar & Pine book's overhead entry of 27 March:

> Work in Process in the book is $14,200.00 after March 27, 2027, but the jobs in process (J-302 and J-303) come to $21,280.00

> The book has applied $7,200.00 of overhead by March 27, 2027 (credits to Manufacturing Overhead), but the jobs have applied $14,280.00 (J-301, J-302 and J-303)

The book already has that day's labour entry in Work in Process, so only the second offers the fix, which adds the $7,080.00 overhead entry and clears both.

Nothing is compared when the book has no entries, or while a job or the rate has a line that can't be read.

At the end of the period, `job-overhead-open` flags a balance left in Manufacturing Overhead, and its fix adds the disposal entry as `job.disposal` says. It stays quiet while `job-applied-mismatch` is reported, since a missing overhead entry leaves a balance that disposing of would hide. While overhead is closed to cost of goods sold, `job-misapplied-share` suggests prorating when the amount is more than `job.materialShare` (5%) of the overhead applied: Cedar & Pine's $720.00 is 5.04% of $14,280.00.

Two `overhead-rate` blocks in one file, or jobs with none, are flagged `job-no-rate`.

### `show job-costs`

`show job-costs` draws the `JobCostFlow` visual (from `@entrypad/pack-managerial/react`) at the book's last day. Raw Materials, Work in Process, Finished Goods and Cost of Goods Sold each show the jobs' total beside the book's balance, with the difference when they disagree, and each job is a card in the account it sits in, showing its cost; Enter or a click opens its cost sheet. Manufacturing Overhead is drawn as actual against applied overhead, with what is under- or overapplied and how it is disposed of.

- Dragging a card from Work in Process to Finished Goods adds a `finished` line to the job, and from Finished Goods to Cost of Goods Sold a `sold` line; dragging it back removes the line. A new line is dated the book's latest entry, or the period's last day in a book with no entries, and never before the job's own last line. With a card focused, the right and left arrow keys move it a stage, and Home and End move it back to Work in Process or on to Cost of Goods Sold. A click on a card opens its cost sheet and shows left and right arrows that move it a stage.
- The handle on the applied bar changes the rate: dragging it, the arrow keys, or the minus and plus buttons a click on it shows, move it by `job.rateStep` dollars an hour or `job.percentStep` of labour cost, ten steps with Shift. A rate written as estimated overhead over an estimated base keeps its base, and the estimated overhead moves instead.

Only the changed line or value is written back to the text. Screen readers get the figures as tables, and the visual fits a phone, where the columns are named WIP, Finished Goods and COGS.

## Standard costs and variances

A `standard-cost` block holds a standard cost card: what one unit of output should take in materials, labour and overhead, and at what prices. When the block also gives the period's actual output and what was actually bought, used, worked and spent, Entrypad works out every variance from standard.

```entrypad
standard-cost "Summit Trail Packs, May 2027" output 9,500
  materials "Nylon" 2.5 yards at 6.40
  labor "Sewing" 1.2 hours at 22
  variable-overhead 5 per labor-hour
  fixed-overhead 60,000 over 12,000 labor-hours
  actual materials "Nylon" bought 25,000 for 158,750 used 24,100
  actual labor "Sewing" 11,600 hours for 257,520
  actual variable-overhead 59,740
  actual fixed-overhead 61,200
show variances
```

| Line | Meaning |
| --- | --- |
| `standard-cost "<Name>" output <units>` | Starts the block. `output` is the period's actual output. Without it the block is a standard cost card alone, and can have no actual lines. |
| `materials "<Name>" <quantity> <unit> at <price>` | The standard quantity of a material per unit of output, the unit it is measured in (one word, such as `yards`, `lb` or `kg`) and its standard price per unit. One line per material. |
| `labor "<Name>" <hours> hours at <rate>` | Standard hours per unit of output and the standard rate per hour. One line per kind of labour. |
| `machine <hours> hours` | Standard machine hours per unit of output, for overhead charged on machine hours. |
| `variable-overhead <rate> per labor-hour` | The standard variable overhead rate, per labour hour (every `labor` line's hours together), `per machine-hour` or `per unit` of output. |
| `fixed-overhead <amount> over <activity> labor-hours` | Budgeted fixed overhead for the period and the denominator activity it is spread over, in `labor-hours`, `machine-hours` or `units`. The fixed overhead rate is the one over the other. |
| `actual materials "<Name>" bought <quantity> for <amount> used <quantity>` | What was bought in the period and what it cost (or its price, `bought 25,000 at 6.35`), and how much was used. When nothing was bought, give the price of what was used instead: `used 24,100 at 6.35`. |
| `actual labor "<Name>" <hours> hours for <amount>` | Hours worked and what they cost, or the rate paid (`11,600 hours at 22.20`). |
| `actual machine <hours> hours` | Machine hours used. |
| `actual variable-overhead <amount>`, `actual fixed-overhead <amount>` | The overhead actually incurred. |

Names are in double quotes, and each actual line is matched to its standard by name, without regard to case. Quantities, hours and prices per unit can have up to four decimal places (a standard price of `0.8425` a pound, say), and a price can start with `$`. Amounts are written as in a book. Each line is written once, apart from `materials` and `labor` and their actual lines, which are written once for each name. Lines can come in any order. The block needs at least one `materials` or `labor` line, and an overhead rate on labour or machine hours needs the lines that give those hours.

Like the finance pack's blocks, the keyword starts a block only when a name in double quotes follows it, so a debit such as `Standard-Cost Adjustment 50` written at the first column is still a posting.

### The standard cost card

Each line of the card is a cost per unit of output: a material's quantity times its price, a `labor` line's hours times its rate, and each overhead rate times the base for one unit (for overhead on labour hours, the hours of every `labor` line added together). The fixed overhead rate is the budgeted amount over the denominator activity, kept exact. Summit Trail Packs' card is 16.00 for nylon, 26.40 for sewing, 6.00 for variable overhead and 6.00 for fixed overhead: 54.40 a pack. The standard cost of the 9,500 packs made is 516,800, the output times the exact cost per unit, rounded once.

### The variances

Every variance is worked out as cost less standard, so a positive figure raises cost and is unfavourable. With output Q, each material has a standard quantity allowed, SQ (Q times its standard quantity per unit), and a standard price SP; each `labor` line has standard hours allowed, SH, and a standard rate SR. AQ, AP, AH and AR are the actual quantities, prices, hours and rates. An actual price written as a total (`for 158,750`) is the total over the quantity, kept exact.

| Variance | Worked out as | Summit Trail Packs |
| --- | --- | --- |
| Materials price, at purchase | AQ bought × (AP - SP) | 158,750 - 25,000 × 6.40 = 1,250 F |
| Materials quantity | (AQ used - SQ) × SP | (24,100 - 23,750) × 6.40 = 2,240 U |
| Labour rate | AH × (AR - SR) | 257,520 - 11,600 × 22 = 2,320 U |
| Labour efficiency | (AH - SH) × SR | (11,600 - 11,400) × 22 = 4,400 U |
| Variable overhead spending | actual variable overhead - actual base × rate | 59,740 - 11,600 × 5 = 1,740 U |
| Variable overhead efficiency | (actual base - standard base allowed) × rate | (11,600 - 11,400) × 5 = 1,000 U |
| Fixed overhead budget | actual fixed overhead - budgeted fixed overhead | 61,200 - 60,000 = 1,200 U |
| Fixed overhead volume | budgeted fixed overhead - standard base allowed × fixed rate | 60,000 - 11,400 × 5 = 3,000 U |

The overhead base is labour hours, machine hours or units, as the overhead line says. With variable overhead charged per unit there is no efficiency variance, since the actual and allowed base are both the output.

A variance that raises operating income (a cost below standard) is favourable. Each is shown as a positive amount marked `F` or `U`, and a variance of zero has no letter. With `set variance.style signed` each is shown instead by its effect on operating income: favourable positive, unfavourable negative and in parentheses.

### The materials price variance at purchase or at use

By default the materials price variance is on the quantity bought, so it is isolated in the period of purchase. A material with nothing bought in the period has no price variance then: it arose when the material was bought. The quantity variance is on the quantity used. Since the two are on different quantities, they don't add up to one total.

With `set variance.materialsPrice use`, the price variance is on the quantity used, AQ used × (AP - SP), and the two materials variances add up to the actual cost of the materials used less their standard cost. Summit's nylon price variance is then 24,100 × (6.35 - 6.40) = 1,205 F, and the eight variances add up to 14,695 U: the actual cost of 531,495 (153,035 + 257,520 + 59,740 + 61,200) less the standard cost of 516,800. The price of what was used is the price written after `used`, if there is one, and otherwise the price of what was bought.

This block uses both alternatives:

```entrypad
set variance.materialsPrice use
set variance.style signed

standard-cost "Ashbrook Kettles" output 4,200
  materials "Steel" 4 kg at 2.50
  labor "Assembly" 0.5 hours at 30
  variable-overhead 6 per labor-hour
  fixed-overhead 24,000 over 2,000 labor-hours
  actual materials "Steel" bought 18,000 for 46,800 used 16,800
  actual labor "Assembly" 2,050 hours for 61,500
  actual variable-overhead 12,710
  actual fixed-overhead 24,500
show variances
```

Each variance is shown by its effect on operating income. The steel price variance is (1,680), on the 16,800 kg used at 2.60 (at purchase it would be (1,800), on the 18,000 kg bought). The quantity variance and the labour rate variance are 0. Labour efficiency is 1,500, variable overhead spending (410), variable overhead efficiency 300, fixed overhead budget (500), and fixed overhead volume 1,200, since output was above the denominator activity. Together they come to 410, the standard cost of 142,800 (4,200 kettles at 34.00) less the actual cost of 142,390.

### Overhead: four-way, three-way and two-way

Overhead is analysed four ways by default: variable overhead spending and efficiency, and fixed overhead budget and volume. With `set variance.overheadAnalysis three`, the spending variance is variable overhead spending plus the fixed overhead budget variance; efficiency and volume stay as they are. With `two`, the controllable variance is actual overhead less the flexible budget at the standard base allowed (the variable spending, variable efficiency and fixed budget variances together), beside the volume variance.

For Summit Trail Packs, three-way gives spending 2,940 U, efficiency 1,000 U and volume 3,000 U; two-way gives controllable 3,940 U and volume 3,000 U. In every analysis, overhead is underapplied by 6,940: 120,940 actual less 114,000 applied (11,400 standard hours at 10.00 an hour).

The visual sets overhead out in four columns: actual overhead (120,940), the flexible budget at the actual base (118,000), the flexible budget at the standard base allowed (117,000), and overhead applied (114,000), with the variances between them.

### Rounding

Each variance is worked out exactly, and the figures shown follow the standard cost entries. Every amount an entry posts is rounded once, to the cent, half up: the actual cost, materials at standard, the standard cost allowed for the output, and overhead applied. A cost element's total variance (a `labor` line's actual pay less its standard cost allowed, say) is the difference between those two postings, and its two variances are footed to it by largest remainder. With the price variance at purchase the two materials variances don't make one total, so each is the difference between its own two postings: what was paid less the purchase at standard, and the materials used at standard less the standard quantity allowed. In the visual's columns, the middle figure is the actual cost less the first variance as shown, so the columns and variances agree to the cent.

Overhead applied is one posting: the standard base allowed times the rates, rounded once, and shared between variable and fixed overhead by largest remainder. Each one's total variance is its actual cost less its share, and its two variances are footed to that. A three-way or two-way variance is the sum of the four-way variances it combines, as shown, so every analysis gives the same under- or overapplied overhead and the same columns. In this block, variable overhead efficiency is 12.5 machine hours at 3.25, which is 40.625:

```entrypad
standard-cost "Lakeview Pottery, mugs" output 5,830
  materials "Clay" 1.75 lb at 0.84
  labor "Throwing" 0.4 hours at 18.50
  machine 0.25 hours
  variable-overhead 3.25 per machine-hour
  fixed-overhead 18,000 over 1,500 machine-hours
  actual materials "Clay" bought 11,000 for 8,800 used 10,350
  actual labor "Throwing" 2,390 hours for 43,515
  actual machine 1,470 hours
  actual variable-overhead 4,869.30
  actual fixed-overhead 17,640
show variances
```

Overhead applied is 1,457.5 standard machine hours at 15.25 (3.25 variable and 12.00 fixed), or 22,226.875, posted as 22,226.88: 4,736.88 of variable overhead and 17,490.00 of fixed. Variable overhead's total variance is 4,869.30 less 4,736.88, or 132.42. Spending is exactly 91.80 U (4,869.30 less 1,470 hours at 3.25), so efficiency is shown as 40.62 U and the two add up. Overhead is underapplied by 282.42. The other variances are clay price 440.00 F, clay quantity 123.90 U, labour rate 700.00 F, labour efficiency 1,073.00 U, fixed overhead budget 360.00 F and fixed overhead volume 510.00 U. The card is 1.47, 7.40, 0.81 and 3.00, or 12.68 a mug: the total is 12.6825 rounded once, and the lines are footed to it. The standard cost of 5,830 mugs is 73,938.98, which is also what the entries charge to Work in Process: 8,570.10 for clay, 43,142.00 for labour and 22,226.88 of overhead.

### Standard cost entries

The visual can show the journal entries a standard cost system records for the period, and copy them as shorthand to paste into a book. They are worked out from the variances and are not checked against the book. Each amount is rounded once. The Work in Process debits therefore add up to the standard cost of the output, unless rounding each element on its own leaves them a cent or so from the output times the exact cost per unit, rounded once. Each variance goes to its own account, a debit when unfavourable and a credit when favourable. With the price variance at purchase, materials are carried at standard cost. With the price variance at use, they are carried at actual cost until they are used.

For Summit Trail Packs:

```entrypad
-      Buy Nylon at standard price
  Raw Materials                 160,000
      Materials Price Variance             1,250
      Accounts Payable                   158,750

-      Issue Nylon to production
  Work in Process              152,000
  Materials Quantity Variance    2,240
      Raw Materials                     154,240

-      Record Sewing labor
  Work in Process            250,800
  Labor Rate Variance          2,320
  Labor Efficiency Variance    4,400
      Wages Payable                   257,520

-      Apply overhead at standard
  Work in Process             114,000
      Manufacturing Overhead           114,000

-      Close overhead to its variances
  Variable Overhead Spending Variance    1,740
  Variable Overhead Efficiency Variance  1,000
  Fixed Overhead Budget Variance         1,200
  Fixed Overhead Volume Variance         3,000
      Manufacturing Overhead                    6,940
```

The last entry closes Manufacturing Overhead to the four overhead variance accounts, whichever analysis the visual shows, so that once the book has debited the actual overhead to Manufacturing Overhead its balance is zero. The entries are dated `-`, since the block has no date. The pack adds the variance accounts to the chart, and each can have a balance on either side, so a favourable variance's credit draws no findings.

### Checks and the visual

A `variance-large` hint flags a variance larger than `variance.flagShare` (10%) of what it is measured against: the standard cost allowed for its cost element (SQ × SP for a material, SH × SR for labour, the standard base allowed times the rate for variable overhead, and fixed overhead applied for the volume variance), or for the fixed overhead budget variance the budgeted fixed overhead. A three-way or two-way variance is measured against all overhead applied. A `variance-missing-actual` hint flags a standard line with no actual line in a block that has an output, since its variances can't be worked out. Overhead is analysed only when every overhead line has its actual figures, including the hours its rate is charged on.

`show variances` draws the `VarianceAnalysis` visual for the block above it, or for the block its option names, as in `show variances: Lakeview Pottery, mugs`. For each `materials` and `labor` line it draws the price and quantity diagram: the standard cost (SP by SQ) inside the actual one (AP by AQ), with the price and quantity variances as the strips between them, and the column layout underneath. Drag the corner of the actual rectangle, or focus it and use the arrow keys, to change the actual quantity (Left and Right, by `variance.quantityStep`) and the actual price or rate (Up and Down, by `variance.priceStep`); Shift moves ten steps. A click on the corner shows buttons for both: left and right arrows for the quantity, minus and plus for the price or rate. A drag rewrites only the values it changes in the block's text. Below the lines come overhead in columns and the standard cost card, and a button under the drawing lists the standard cost entries and copies them as shorthand.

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
| `budget.wholeUnits` | `on` | Rounds ending finished goods targets up to whole units. Material quantities and labour hours are always exact. |
| `budget.repayInMultiples` | `on` | Repays the line of credit in multiples of the borrow line's `multiple`; `off` repays any amount the cash above the minimum allows. The whole balance can always be repaid. |
| `budget.unitStep` | `10` | How many units a period's sales bar, or a flexible budget's actual activity, moves for each arrow key press: `1`, `10`, `50` or `100`. |
| `budget.cashStep` | `1,000` | How many dollars the minimum cash line moves for each arrow key press: `100`, `500`, `1,000` or `5,000`. |
| `job.disposal` | `cogs` | How under- or overapplied overhead is disposed of at the end of the period: `cogs` closes it to Cost of Goods Sold; `prorate` shares it among Work in Process, Finished Goods and Cost of Goods Sold. |
| `job.prorateBasis` | `applied-overhead` | What prorated overhead is shared in proportion to: `applied-overhead`, the overhead applied during the period in each ending balance; or `ending-balances`, the balances themselves. |
| `job.materialShare` | `5%` | While overhead is closed to cost of goods sold, a hint suggests prorating when the amount is more than this share of the overhead applied: `1%`, `2%`, `5%` or `10%`. |
| `job.rateStep` | `0.25` | How far an overhead rate per hour moves, in dollars, for each arrow key press or drag step: `0.01`, `0.05`, `0.10`, `0.25`, `0.50` or `1.00`. |
| `job.percentStep` | `5%` | How far an overhead rate on labour cost moves for each arrow key press or drag step: `1%`, `5%` or `10%`. |
| `variance.materialsPrice` | `purchase` | Works out the materials price variance on the quantity bought (`purchase`) or on the quantity used (`use`). |
| `variance.style` | `letters` | Shows variances as amounts marked F or U (`letters`), or signed by their effect on operating income (`signed`). |
| `variance.overheadAnalysis` | `four` | Analyses overhead `four`, `three` or `two` ways. |
| `variance.flagShare` | `10%` | A variance larger than this share of its element's standard cost gets a hint: `2%`, `5%`, `10%` or `20%`. |
| `variance.priceStep` | `0.01` | How far an actual price or rate moves per Up or Down key press, in dollars, and the steps a drag snaps to: `0.01`, `0.05`, `0.10` or `0.25`. |
| `variance.quantityStep` | `10` | How far an actual quantity or number of hours moves per Left or Right key press, and the steps a drag snaps to: `1`, `10`, `100` or `1,000`. |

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
| `budget-too-large` | error | A budget whose figures come to more than $90,071,992,547,409.91, the most Entrypad can show; nothing is worked out from it. |
| `job-wip-mismatch` | warning | Work in Process in the book differs from the cost of the jobs in process, at the opening or at the end of the period. The finding sits on the date the difference arose. |
| `job-finished-goods-mismatch` | warning | Finished Goods in the book differs from the cost of the finished jobs not yet sold, at the opening or at the end of the period. The finding sits on the date the difference arose. |
| `job-applied-mismatch` | warning | The overhead the book has applied (credits to Manufacturing Overhead) differs from the jobs' applied overhead at the end of the period. The finding sits on the date the difference arose. |
| `job-overhead-open` | hint | Manufacturing Overhead has a balance at the end of the book's period. The fix adds the disposal entry. |
| `job-misapplied-share` | hint | Under- or overapplied overhead is more than `job.materialShare` of the overhead applied while it is closed to cost of goods sold, so prorating may state inventory more fairly. |
| `job-no-rate` | error | A file has jobs but no `overhead-rate` block, or more than one `overhead-rate` block. |
| `job-no-hours` | hint | A `labor` line has no hours while the rate is per labour hour, so it applies no overhead. |
| `variance-large` | hint | A variance larger than `variance.flagShare` of the standard cost allowed for its cost element, or for the fixed overhead budget variance of budgeted fixed overhead. |
| `variance-missing-actual` | hint | A standard line with no actual line, so its variances aren't shown. |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
