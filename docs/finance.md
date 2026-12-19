# The corporate finance pack

The finance pack (`@entrypad/pack-finance`) adds three things to the shorthand: discounted cash flow models, single projects with their NPV and IRR, and loans in a book. Register it once before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";

registerPack(financePack);
```

A model or a project is a block: a keyword line, then lines of assumptions below it, up to the next blank line or directive. It sits in the same `.entrypad` file as a book and posts nothing to it. A loan is a directive in the book, like `asset`.

The keyword starts a block or a loan only when the name follows it in double quotes, so a posting such as `Project Costs 500` or `Loan Payable 500`, written as a debit at the first column, is still a posting. A keyword line that leaves out the quotes is still read as the block or loan, and flagged with how to write it, when it doesn't end in an amount and one of its other words follows in lower case (`years` for a model, `rate` for a project, any part of a loan line).

Every figure is worked out exactly. Rates are written to a ten-thousandth of a percent at most (`6.875%`) and held exactly, as whole millionths, discount factors are exact fractions, and each figure shown is rounded to the cent once, half up.

The editor and the embed player read models, projects and loans, and the editor underlines what the checks below find in them. Each has a visual: `show dcf` draws a model, `show npv` a project and `show loan` a loan. The editor draws every one the file has something for, in the order the `show` lines name them, and writes a drag back into the text. In a file with no entries and no opening balances, the editor draws only these; the book's own visuals return with its first entry or opening balance. The embed player draws the one its link or the book's first `show` line names. `@entrypad/markdown`, once the visuals are registered with `registerBlockVisuals(financeVisuals)`, and the Obsidian plugin draw the ones the `show` lines name. A drag in any of these three changes only what the reader sees.

## Discounted cash flow models

A `model` block values a business from its projected free cash flows. It starts with a `model` line naming the model and the years it projects, and each line below gives one assumption:

```entrypad
model "Sunrise Bakery DCF" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
d&a 4% of revenue
capex 5% of revenue
working-capital 10% of revenue
wacc 9%
terminal growth 2.5%
net-debt 300,000
shares 100,000

show dcf
```

| Line | Meaning |
| --- | --- |
| `model "<Name>" years <first>..<last>` | Starts the block. The years are the projected ones, at most 50; the year before the first is the base year. |
| `revenue <amount> growth <rate>` | Revenue in the base year, and how fast it grows. Required. Give one growth rate for every year, or several (`growth 12% 10% 8%`): a short list repeats its last rate. Growth must be above -100%. |
| `operating-margin <rate>` | Operating income (EBIT) as a share of revenue. Required. Can list a rate per year, like growth. A negative rate is an operating loss. |
| `tax <rate>` | The tax rate on operating income, from 0% to 100%. Required. |
| `d&a <rate> of revenue` | Depreciation and amortisation. Optional; 0 if left out. |
| `capex <rate> of revenue` | Capital spending. Optional; 0 if left out. |
| `working-capital <rate> of revenue` | Net working capital held at the end of each year. Optional; 0 if left out. A negative rate is a business that collects from its customers before it pays its suppliers. |
| `wacc <rate>` | The discount rate. Required. |
| `terminal growth <rate>` or `terminal multiple <n>x` | How the years after the last are valued: a growing perpetuity (growth above -100%), or a multiple of the final year's EBITDA. At least one is required; when both are given, `dcf.terminalMethod` picks one. |
| `net-debt <amount>` | Debt less cash, subtracted from enterprise value to reach equity value. Optional; a negative amount is net cash. |
| `shares <n>` | Shares outstanding, for a value per share. Optional. |
| `base-year from book "<Name>"` | Takes the base year from the book in the same file (see below). |

Rates are written to four decimal places of a percent at most (`8.25%` or `6.875%`), amounts as in a book (`1,200,000` or `1200k`), and a multiple as `8x` or `7.5x`. Each assumption is written once.

### What the model works out

For each projected year:

| Figure | Worked out as |
| --- | --- |
| Revenue | the year before's revenue grown by that year's rate |
| EBIT | revenue times the operating margin |
| NOPAT | EBIT less tax at the tax rate, after any loss carried forward (see below) |
| D&A, capital spending, working capital | revenue times each rate |
| Free cash flow | NOPAT plus D&A, less capital spending, less the increase in working capital |
| Present value | free cash flow divided by (1 + WACC) to the power of the year's number, counting the first projected year as 1 |

The terminal value is either the final year's free cash flow grown once more and divided by WACC less terminal growth, or the multiple times the final year's EBITDA (EBIT plus D&A). It is discounted from the end of the final year. Enterprise value is the sum of the present values plus the present value of the terminal value; equity value is enterprise value less net debt; value per share is equity value over the shares.

For the model above, 2027's revenue is 1,296,000 and its free cash flow 123,240 (NOPAT 145,800, D&A 51,840, capital spending 64,800, working capital up 9,600). The terminal value is 2,643,974.24, enterprise value 2,273,444.81, equity value 1,973,444.81 and value per share 19.73. The terminal value is 75.59% of enterprise value, so the model gets a `terminal-value-share` hint.

Each figure is rounded to the cent once, from the exact value. The lines that build up free cash flow add up to it: where rounding would leave them a cent apart, the line whose rounding went furthest takes the difference. In the value bridge, enterprise value and the present value of the terminal value are each rounded once from their exact values, and the present value of the cash flows is the difference between them, so the bridge adds up. That can be a cent from the cash flows' present value rounded on its own, and the years' present values add up to it the same way, the year whose rounding went furthest taking the cent. So the present value of the terminal value is always the unrounded terminal value times its discount factor, rounded once.

Three more figures come from figures already shown, so the page adds up. Equity value is enterprise value as shown, less net debt. Value per share is that equity value divided by the shares, rounded to the cent again, so the two always agree, even in sign. With very few shares, value per share can be a cent away from the exact equity value divided by the shares.

The third is tax. EBIT, tax and NOPAT can't each be rounded once and still add up, so tax is shown as EBIT less NOPAT, both as shown. EBIT and NOPAT are each rounded once, and NOPAT may also take the footing cent described above. Tax can therefore be a cent away from the tax rate times EBIT, rounded on its own. Take revenue of 1,000,000.10 growing 8%, a 15% margin and 21% tax. In 2027, EBIT is 162,000.02, NOPAT 127,980.01 and tax 34,020.01. Tax at 21% of EBIT would be 34,020.0034, which rounds to 34,020.00.

A figure can be at most $90,071,992,547,409.91, the largest number of cents Entrypad holds exactly. A larger figure is never shown rounded or cut short. A `model-too-large` error names it instead. If the figure is in a projected year, or is the total present value of the cash flows, none of the model's figures are shown. If it is the terminal value, its present value, enterprise value or equity value, the years are shown but the value is not, just as when terminal growth reaches the WACC.

The sensitivity grid (`dcfGrid`) values the model at several WACCs, one per row, and several terminal growth rates or exit multiples, one per column, centred on the model's own. Each cell is the value per share, or the equity value when the model gives no shares. `dcf.gridSize` sets the number of rows and columns, and the step settings how far apart they are.

### Mid-year discounting

With `set dcf.midYear on`, each year's cash flow is discounted from the middle of the year, as if it arrived evenly through the year: the power is the year's number less a half. A perpetuity terminal value is discounted the same way, since it continues those cash flows; an exit multiple is a sale at the end of the final year, so it keeps the full power. The square root this needs has no exact decimal. Entrypad works it out to 30 decimal places and values the model twice: once with the root cut short there, and once with it one unit higher in the last place. The true root lies between these two. Every figure rises or falls steadily with the root, so when both valuations give the same figures, they are the true root's figures. If they ever differed, Entrypad would carry the root to twice as many places and value the model again.

### Linking to a book

A model can take its base year from the book in the same file:

```entrypad
model "Sunrise Bakery, five years out" years 2027..2031
base-year from book "Sunrise Bakery"
revenue growth 12% 10% 8% 6% 4%
operating-margin 30% 31% 32% 32.5%
tax 21%
d&a 2.5% of revenue
capex 3% of revenue
working-capital 1.5% of revenue
wacc 11.25%
terminal growth 3%
net-debt -71,157.17
```

The revenue line then gives only growth. The base year's revenue comes from the book's income statement, and its working capital from the balance sheet: current assets other than cash, less current liabilities other than debt. The first projected year's increase in working capital is measured from that. The book's depreciation and amortisation (the depreciation and amortisation the indirect cash flow statement adds back, without its other adjustments, such as deferred taxes or a gain on a sale) and capital spending (from investing activities) are shown beside the model's own rates for comparison. The book's name can be left out, since a model links only to the book in its own file.

A book shorter than a year still links. Its figures are used as they stand, never scaled up to a year, and a `short-base-year` hint says so. If the first projected year isn't the year after the book's period ends, `base-year-gap` warns.

### Losses and negative working capital

A negative operating margin is an operating loss. Negative working capital belongs to a business that collects from its customers before it pays its suppliers, such as one whose subscribers pay in advance. Both are written with a minus sign:

```entrypad
model "Fresh Crate DCF" years 2027..2031
revenue 2,000,000 growth 30% 25% 20% 12% 6%
operating-margin -12% -5% 2% 8% 12%
tax 21%
d&a 3% of revenue
capex 4% of revenue
working-capital -6% of revenue
wacc 12%
terminal growth 2.5%
net-debt -150,000
shares 500,000
```

A year with an operating loss pays no tax, and the loss is carried forward against the operating income of the years after it, oldest first and with no time limit. In a tax year beginning before 2021 it can offset all of a year's income. From 2021, losses arising in tax years beginning before 2018 still offset all of it, and later losses at most 80% of what those leave, rounded down to the cent, so a year with income always pays some tax while later losses are left. That is the federal rule in section 172 of the Internal Revenue Code ([26 U.S.C. 172(a) and (b)](https://www.law.cornell.edu/uscode/text/26/172); the IRS [Instructions for Form 172](https://www.irs.gov/instructions/i172) apply it): section 172(a)(2)(A) deducts the losses arising before 2018 in full, and section 172(a)(2)(B) limits the later ones to 80% of taxable income in excess of them. A model from 2017 with operating losses of 100,000 in 2017 and 200,000 in 2018 and operating income of 150,000 in 2021 uses all of the 2017 loss in 2021, and 40,000 of the 2018 loss (80% of the 50,000 left), so 10,000 is taxed. `dcf.lossLimit` changes the 80%; at `100%` there is no limit. A loss arising before 2018 can be carried forward for 20 years only (section 172(b)(1)(A)(ii)(I)), which the model doesn't apply. The model carries only the losses it projects: a loss in the base year, or one the business already carries, isn't known to it.

Working capital below zero falls further as revenue grows. Each year's decrease is cash the business keeps, so it is added to free cash flow.

In 2027 revenue is 2,600,000, and a margin of -12% makes an operating loss of 312,000. The year pays no tax, so NOPAT is -312,000, and the loss is carried forward. Working capital goes from -120,000 to -156,000, a decrease of 36,000. With D&A of 78,000 and capital spending of 104,000, the year ends with free cash flow of -302,000. 2028 loses another 162,500, so 474,500 is carried into 2029. That year's operating income of 78,000 can be offset by at most 80% of it, 62,400, so its tax is 21% of 15,600, 3,276. 2030 uses 279,552 more, and 2031 the last 132,548.

A loss still carried after the final year lowers the tax of the year after it, which is where a growing perpetuity starts. So the perpetuity's first cash flow is the final year's cash flow before tax, grown once more, then taxed on its own, after whatever loss is left. Taxed as the final year was, that is the final year's free cash flow grown once more, as above. Here 2031 used the last of the losses, so 2032 is taxed in full: the perpetuity starts from free cash flow of 418,564.47 rather than from 2031's lower tax, and the terminal value is 4,405,941.83. A loss still left in that year lowers the tax of every year of the perpetuity, as if it were never used up, so a projection should run until its losses are used, and a `terminal-value-loss-carryforward` hint says when one doesn't. Ended at 2030, Fresh Crate's projection would leave 132,548 of its losses for 2031, and get the hint.

Enterprise value is 2,609,572.17, equity value 2,759,572.17 (net cash of 150,000 is added) and value per share 5.52. Because the early years lose money, the terminal value is 95.80% of enterprise value, and the model gets a `terminal-value-share` hint.

With `set dcf.losses benefit`, a loss is taxed at the rate in its own year instead, a negative tax, as if it saved tax on the business's other income. That suits a business whose losses can be used at once against its other income. Fresh Crate's 2027 then has a tax benefit of 65,520, free cash flow of -236,480, and enterprise value of 2,632,846.19.

Two hints flag losses that make a valuation doubtful.

`terminal-value-negative` fires when the terminal value is below zero. With a growing perpetuity that happens when the final year's free cash flow is negative, since the perpetuity carries the loss on forever. Had the margin stayed at -12% every year, free cash flow in 2031 would be -586,185.60 and the terminal value -6,324,634.11. With an exit multiple it happens when the final year's EBITDA is negative.

`final-cash-flow-negative` fires when the final year's free cash flow is negative but its EBITDA isn't, so an exit multiple still gives a value. The terminal value assumes the business has settled by the final year, and a business still using cash hasn't.

### The DCF visual

`show dcf` draws the `Dcf` visual (from `@entrypad/pack-finance/react`) for the model above it, or for the one its option names. It runs top to bottom in the order the valuation does:

1. **Assumptions.** A handle each for the tax rate, D&A, capital spending, working capital, the WACC, and terminal growth or the exit multiple.
2. **Revenue growth and operating margin.** Two lines with a point for each projected year. A hollow point is a year that repeats the last rate written.
3. **Free cash flow.** A bar for each year with its present value inside it. Under each bar is the division that discounts it: ÷ 1.09 raised to the year's number, or to that number less a half with mid-year discounting (2.5 for the third year). The divisor is written exactly rather than as a rounded discount factor, since a factor rounded to four places and multiplied back can miss by dollars. Each figure is still rounded once from its exact value, and the present values are footed to the bridge, so the shown free cash flow divided as shown can land a cent from the shown present value. Where it does, the bar's description and the statement panel say so. A year with negative free cash flow hangs below the zero line, with its figure beneath it.
4. **Terminal value.** Its value at the end of the last year and its present value, with the method beside it. A negative terminal value hangs below zero. When a model gives both a terminal growth rate and an exit multiple, a switch above the drawing shows either; otherwise the method the model gives is the only one.
5. **Value bridge.** Present value of the cash flows, present value of the terminal value, enterprise value, net debt (or net cash), and equity value, with value per share below when the model gives shares. Each figure sits above a bar that rises and below one that falls. The bars are read only: pointing to one, or focusing it, shows the working behind it.
6. **Sensitivity grid.** Value per share (or equity value, without shares) with the WACC down the side and terminal growth, or the exit multiple, across. It is centred on the model's own assumptions, which are outlined. A cell is empty where there is no value: terminal growth at or above the WACC, a rate of -100% or below, or a value too large to show.

Clicking a free cash flow bar, or pressing Enter or Space on it, opens that year's statement panel: revenue, operating income, taxes, net operating profit after tax, D&A, capital spending, the change in working capital, free cash flow, the division and the present value. The lines follow their signs. In a year with a loss, operating income reads "Operating loss", the tax line "No taxes: loss carried forward", and NOPAT "Net operating loss after tax". A later year's tax line names the loss carried forward that reduced it, and with `dcf.losses` set to `benefit` a loss year's tax is a "Tax benefit" added back. Beside a base year from the book that made a profit, the operating line reads "Operating income (loss)". "Increase in working capital" takes the figure away, and "Decrease in working capital" adds it back as a source of cash. For a model linked to its book, a second column gives the base year from the book. If the base year and the projected year moved in opposite directions, each has its own working capital line. Pointing to the base year's D&A, capital spending or working capital lights the rows it comes from on the book's `CashFlow` statement when both visuals sit inside one `HighlightProvider`, and pointing to an investing entry on the statement lights capital spending in the panel.

| To change | Drag | Keys |
| --- | --- | --- |
| An assumption | Its handle, up or down | Up or Right raises it, Down or Left lowers it |
| One year's growth or margin | Its point, up or down; that year and every later year follow | Up and Down change it; Left and Right move to the year before or after |
| The WACC and terminal growth (or multiple) together | Not draggable | Click a grid cell, or press Enter or Space on it |
| The open statement panel | Not draggable | Click a bar, or press Enter or Space on it |

One step is `dcf.dragStep` (0.1% by default) and Shift moves ten. An operating margin point and the working capital handle go below zero, as far as -100%. The tax rate, D&A, capital spending and the WACC stop at zero. A value written beyond a handle's range moves a step at a time from where it is. The exit multiple moves by the same number as a multiple, so a step of 0.1% moves it 0.1x. While a drag changes the projection, the sensitivity grid keeps the figures the drag started from, dimmed, and is worked out again when the drag ends. A drag or a key press never reaches a value whose figures are too large to show (terminal growth a few basis points under the WACC for a very large business, say): it holds at the last value that can be shown, or steps past to the next one. A model whose own figures are too large draws a note saying so in place of the visual.

Each change is handed back through `onModelChange`, and `modelChanges` writes it into the text, rewriting only the value that changed. A list of growth or margin rates is filled out when a later year changes, and trimmed again when the change is undone.

```tsx
import { applyChanges, parse, registerPack } from "@entrypad/core";
import { financePack, modelChanges } from "@entrypad/pack-finance";
import { Dcf } from "@entrypad/pack-finance/react";

registerPack(financePack);
const result = parse(text);
const model = result.models.find((m) => m.kind === "model");

<Dcf
  model={model}
  book={result.book}
  settings={result.resolved}
  onModelChange={(inputs) => setText(applyChanges(text, modelChanges(text, model, inputs)))}
/>;
```

The visual follows `dcf.terminalMethod`, `dcf.midYear`, `dcf.gridSize`, `dcf.waccStep`, `dcf.growthStep`, `dcf.multipleStep` and `dcf.dragStep`, and with `showDiagnostics` it draws the DCF checks as squiggles beside the values they concern. With `staticRender` it draws plain SVG with nothing to drag, for Markdown and pages rendered on a server.

## Projects: NPV and IRR

A `project` block lists one investment's cash flows by year, with the rate to discount them at:

```
project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv
```

The project line gives a name in double quotes and the discount rate, written to four decimal places of a percent at most and above -100%. Each line below it is a year written in full and that year's net cash flow. Amounts are read as in entries (commas, cents, `$`, and `k` when `parsing.thousandsSuffix` is on), except that here a negative amount means money going out: a minus sign or parentheses mark an outflow. Lining the amounts up is optional.

The first year listed is time 0, the outlay. Every later year is discounted for the number of years after the first, so the years must be in order and each listed once. A year can be left out, and then has no cash flow:

```
project "Delivery van" rate 8.5%
  2026   -30,000
  2027  9,250.75
  2028     9,500
  2030    10,000
  2031     8,000
```

Here 2030 is discounted for four years. A project needs at least two years, and can span at most 100.

A project reports four figures:

- **NPV**: each year's cash flow divided by (1 + rate) to the power of its time, added up. Every discount factor is an exact fraction, and the total is rounded to the cent once, half up. For the second oven it is 711.32.
- **IRR**: every rate from -99.99% to 1,000% at which NPV is zero, each to the nearest basis point (0.01%). Written with x = 1 / (1 + rate), NPV is a polynomial in x with the cash flows as its coefficients. Entrypad finds its roots with Descartes' rule of signs: a polynomial has no more positive roots than its coefficients change sign, and the same number less an even one. When the cash flows change sign once, NPV is zero at exactly one rate above -100%. Otherwise Entrypad divides out any repeated factor and halves the range of rates, mapping each part onto the positive numbers so the rule can count its roots, until every part is known to hold none or one (the Vincent-Collins-Akritas method). Each root is narrowed down to two neighbouring basis points without missing any. The sign halfway between them decides which way it rounds, and a root exactly halfway rounds away from zero. No decimal approximation is involved. A rate where NPV only touches zero without changing sign is an IRR too. When there are several IRRs they are all shown, lowest first; when there are none, the project says so. For the second oven it is 9.68%.
- **Payback**: how long the cumulative cash flow takes to stop being negative for good. Take the year k in which it last turns non-negative and then stays so to the end. That year is split evenly, so payback is (k - 1) plus the cumulative flow still to recover at the start of that year, divided by the year's flow. The second oven's cumulative flow reaches exactly zero at the end of 2029, so its payback is 3.0 years. A missing year adds nothing. If the cumulative flow ends negative there is no payback, even if it was positive for a while; if it is never negative, payback is 0.
- **Discounted payback**: the same, on each year's present value instead of its cash flow. For the second oven it is 3.9 years.

Paybacks are shown to one decimal place, rounded half up; `project.paybackDecimals` changes that.

NPV and the present values have the same limit as a model's figures, $90,071,992,547,409.91. A long project discounted at a rate well below zero can pass it; a `project-too-large` error then says so, the figure reads "Too large to show", and the NPV profile runs off the chart there.

To check a project in Excel, put the cash flows for every year in A1 to An (0 for a missing year) and the rate in B1. Then `=A1 + NPV(B1, A2:An)` gives NPV, since Excel's [`NPV`](https://support.microsoft.com/en-us/office/npv-function-8672cb67-2576-4d07-b67b-ac28acf2a568) discounts its first value by one period, and `=IRR(A1:An)` gives an IRR. Rounded with `ROUND(..., 2)` and `ROUND(..., 4)`, they match Entrypad's figures. Excel's [`IRR`](https://support.microsoft.com/en-us/office/irr-function-64925eaa-9988-495b-b290-3ad0c163c1bc) returns one rate, found by working from a starting guess (10% when none is given), so for a project with several IRRs give it a guess near each one in turn: `=IRR(A1:An, 20%)`.

When the cash flows change sign more than once, more than one rate can make NPV zero:

```
project "Quarry extension" rate 8%
  2026  -50,000
  2027   40,000
  2028   40,000
  2029  -20,000
```

The quarry's restoration costs at the end make NPV negative at -99.99% and at 1,000%, but it is positive at 0%, so it is zero at two rates in between: its IRRs are -58.32% and 18.98%. A `project-multiple-irr` hint points this out, since neither rate is a sound hurdle on its own; NPV is the figure to rely on for such a project. When NPV is never zero in the range, as when a project's IRR lies above 1,000%, a `project-no-irr` hint says why no IRR is shown.

`show npv` draws the `ProjectCashFlows` visual for the project above it, or for the one its option names, as in `show npv: Second oven`. The visual has a bar for each year to drag up or down, a handle for the rate, the four figures, and the NPV profile: NPV against the rate, with each IRR marked where it crosses zero. Every drag has a keyboard equivalent, and the rate handle moves in steps of `project.rateStep`. In the editor, a drag rewrites only the value it changes in the block's text.

## Loans

A `loan` line describes a loan the book carries, with level payments. Like `asset`, it posts nothing: the loan's schedule is a view worked out from the line, and a hint flags a payment whose interest or principal in the book differs from it.

```
book "Sunrise Bakery" period 2026-01-01..2026-12-31
loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03
```

| Part | What it says |
| --- | --- |
| `"Bank loan"` | The loan's name, in double quotes. It names the loan in the schedule and in hints. |
| `account Notes Payable` | The liability account the loan is carried in. An account name that contains one of the loan line's words (`account`, `interest`, `principal`, `rate`, `term`, `payments`, `from`) goes in double quotes, such as `account "Term Loan"`. |
| `interest "Bank Loan Interest"` | Optional: the expense account the loan's interest is recorded in. Without it, Interest Expense. It must be an expense account, and like `account` it goes in double quotes when its name contains one of the loan line's words, as `interest "Interest Expense"` does. |
| `principal 6,000` | The amount borrowed. It must be large enough that each payment comes to at least a cent. |
| `rate 6%` | The annual interest rate, to four decimal places of a percent at most, as a mortgage's `6.875%` is. It can be `0%`. |
| `term 3 years` | The term, in years or months (`term 36 months`); at most 50 years. With annual payments it must be a whole number of years. |
| `payments monthly` | `monthly` or `annually`. |
| `from 2026-01-03` | The date the loan is taken out. |

Every part but `interest` is required, and the parts can come in any order. A line that can't be read is flagged with the part at fault, and no schedule is drawn from it. A loan whose payments over its term come to more than $90,071,992,547,409.91, the most Entrypad can show, gets a `loan-too-large` error and no schedule.

### The schedule

The first payment falls one period after the loan is taken out, on the same day of the month, or on the month's last day when it is shorter: a loan from 31 January pays on 28 February (29 in a leap year), then 31 March. The periodic rate is the annual rate over 12 for monthly payments, as `PMT(rate/12, n, pv)` uses it, and the annual rate itself for annual payments.

- **The payment** is the level payment that repays the principal over the term, P × r ÷ (1 - (1 + r)^-n), worked out as an exact fraction and rounded once to the cent, half up.
- **Each period's interest** is the balance owed before the payment times the periodic rate, rounded half up to the cent.
- **The principal repaid** is the payment less that interest.
- **The final payment** repays whatever is left plus that period's interest, so it takes up the rounding of all the periods before it. It can be a little more or a little less than the others.
- **At a zero rate** each payment is the principal divided by the number of payments, rounded half up, and the last takes what is left.
- **There are always as many payments as the term calls for.** Rarely, a payment rounded up would repay the loan before its last payment: over a long term at a high rate, where a fraction of a cent too much each period adds up, or at a zero rate that doesn't divide evenly. The level payment is then the largest whole-cent payment below the rounded one that leaves something owing for the last payment, which takes the rest. $1,000 at 0% over 600 months pays $1.66 a month and $5.66 at the end; $6,000 at 24% over 30 years pays $120.09 a month, a cent below PMT's $120.10, and $518.32 at the end.

The bakery's loan above pays $182.53 a month from 3 February 2026:

| Payment | Date | Opening balance | Payment | Interest | Principal | Closing balance |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 3 Feb 2026 | 6,000.00 | 182.53 | 30.00 | 152.53 | 5,847.47 |
| 2 | 3 Mar 2026 | 5,847.47 | 182.53 | 29.24 | 153.29 | 5,694.18 |
| 3 | 3 Apr 2026 | 5,694.18 | 182.53 | 28.47 | 154.06 | 5,540.12 |
| 35 | 3 Dec 2028 | 362.40 | 182.53 | 1.81 | 180.72 | 181.68 |
| 36 | 3 Jan 2029 | 181.68 | 182.59 | 0.91 | 181.68 | 0.00 |

Annual payments work the same way, a year apart:

```
book "Northfield Advisory" period 2026-04-01..2026-04-30
loan "Equipment loan" account Notes Payable principal 10,000 rate 5% term 4 years payments annually from 2026-04-20
```

That loan pays $2,820.12 on 20 April each year from 2027, the last payment $2,820.11.

To cross-check a monthly schedule in Excel or Google Sheets, with the principal in B1, the annual rate in B2 and the number of payments in B3:

| Figure | Formula |
| --- | --- |
| Payment | `=ROUND(PMT(B2/12, B3, -B1), 2)` |
| Interest in payment k | `=ROUND(IPMT(B2/12, k, B3, -B1), 2)` |
| Principal in payment k | `=ROUND(PPMT(B2/12, k, B3, -B1), 2)` |

For annual payments use `B2` in place of `B2/12`. The payment agrees to the cent, apart from the rare loans above whose rounded payment would repay them early. IPMT and PPMT assume every payment is the exact level payment, before any rounding, and follow the balance those payments leave. The schedule pays the rounded payment and rounds each period's interest on the balance actually owed. So interest usually agrees with `ROUND(IPMT)`, but it can differ by a cent even when the two balances agree to the cent, since IPMT works on the unrounded balance: on $6,000 at 6.5% paid annually over 30 years, the balance before payment 2 is $5,930.54 in the schedule and $5,930.5353 on the exact payments, so the schedule's interest is $385.49 and `ROUND(IPMT)` gives $385.48. Principal can differ by cents, and the difference builds up over the term until the final payment absorbs all of it. On a loan of $300,000 at 6.5% over 360 months, the final payment's principal is $4.68 more than `ROUND(PPMT)` gives, and the final payment is $4.71 more than the others.

### Matching the book

`loan-mismatch` compares each payment with the entries in its window. Every entry falls in exactly one payment's window:

- A payment's window ends on its due date plus the grace days (the `loan.graceDays` setting, 7 by default), or on the day before the next payment's due date if that comes sooner.
- It starts the day after the previous payment's window ends; the first payment's window starts the day after the loan is taken out.

So an entry counts towards the latest payment due on or before it when it is no more than the grace days late, and towards the next payment otherwise. A payment due on Saturday 3 October and posted on Monday 5 October counts towards the 3 October payment. With `set loan.graceDays 0` it counts towards the next payment, and the 3 October payment is reported as not recorded. In each window:

- **Principal** recorded is the net debits (debits less credits) to the loan's account.
- **Interest** recorded is the net debits to the loan's interest account: the account its `interest` part names, or else Interest Expense. Because credits count, an accrual that is reversed and then recorded again with the payment counts once. Interest accrued at a month end and paid with the next payment counts, and so does interest recorded with the payment itself.

A payment is compared only once its window has closed by the book's latest entry, and only when its window starts within the book's period; closing entries are left out. When two loans share an account their principal isn't compared, and when two loans share an interest account (as they do when neither names one) their interest isn't, since one account can't tell them apart. Give each loan its own `interest` account to have both compared. With a single loan that names no interest account, everything in Interest Expense counts as the loan's interest, so other interest, such as on an overdraft, makes the hint fire; an `interest` part naming the loan's own account avoids that.

The bakery's full-year book follows the schedule: at each month end it accrues the interest of the payment due on the 3rd of the next month, and on the 3rd it records the payment as two entries, one for the interest and one for the principal. The cash flow statement shows the interest under operating activities and the principal under financing. Where an entry differs, the hint says by how much, and its fix changes the entry to the scheduled amount (moving the entry's one credit line with it). Where nothing is recorded by the end of the window, the fix adds an entry paying the amount in cash on the due date.

```
book "Sunrise Bakery" period 2026-01-01..2026-02-28
loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03

Jan 3  Borrow from the bank
  Cash                6,000
    Notes Payable

Jan 31 Interest owed on the loan   [adjusting]
  Interest Expense       30
    Interest Payable

Feb 3  Loan payment, interest
  Interest Payable       30
    Cash

Feb 3  Loan payment, principal
  Notes Payable         150
    Cash

Feb 20 Counter sales
  Cash                  900
    Sales Revenue
```

Once the payment's window has closed (the 20 February entry shows the book has moved past it), the hint flags the principal: the schedule repays $152.53 with the payment due 3 February 2026, and the book records $150.00 in Notes Payable for it.

`show loan` draws the `LoanSchedule` visual: the balance owed over the term, and the payments by calendar year or by payment, with handles to drag the principal, the rate and the term. It starts on the book's first loan, or on the one its option names, as in `show loan: Bank loan`, and with several loans a menu picks another. In the editor, a drag rewrites only the values it changes in the `loan` line.

### Current and long-term portions

The schedule also splits the balance owed at a date into its current portion, the principal of the payments due within the 12 months after that date, and its long-term portion, the rest. Both come from the exact schedule, and the payment that falls on the date itself counts as made. The loan schedule visual shows the split at the book's end date, or at the latest entry while stepping through the book.

The balance sheet splits the loan's account the same way: the current portion is shown under current liabilities as "Current portion of long-term debt", and the long-term portion under long-term liabilities as "Long-term debt, less current portion". Loans that share an account are added together, and the portions of all the book's loans are shown as one line each. The split is made at the balance sheet date, which is the end of the book's period, or the latest entry while stepping through. It is presentation only. The loan's account keeps its whole balance in the ledger and on the trial balance, and the cash flow statement doesn't change, since showing principal as current or long-term moves no cash; the indirect method doesn't count it as a change in current liabilities.

The split is taken from the account's balance in the book, current portion first. When the account holds more than the schedule leaves owing, as when payments are overdue or another note is carried in the same account, the difference stays on the account's own line. When it holds less, as after principal is repaid early, the difference comes off the long-term portion. With the core setting `balanceSheet.splitBalances` off, the account is shown whole where its statement group puts it, as Notes Payable is under current liabilities.

At 31 December 2026 the bakery owes $4,279.60 on its loan. The twelve payments from 3 January to 3 December 2027 repay $1,987.66 of principal, the current portion, which leaves $2,291.94 as the long-term portion. Its balance sheet shows the $1,987.66 among its current liabilities and the $2,291.94 as its long-term liabilities, and total liabilities stay at $20,341.17.

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |
| `dcf.terminalMethod` | `perpetuity` | The terminal value method when a model gives both: `perpetuity` or `multiple` |
| `dcf.midYear` | `off` | Discount cash flows from the middle of each year |
| `dcf.losses` | `carryforward` | How a year with an operating loss is taxed: `carryforward` (no tax, and the loss offsets later years' operating income) or `benefit` (tax at the rate, a benefit in the year) |
| `dcf.lossLimit` | `80%` | From 2021, the most of a year's operating income that losses arising from 2018 on can offset, after any older losses, rounded down to the cent (`50%` to `100%`; `100%` is no limit) |
| `dcf.terminalGrowthCap` | `3%` | Terminal growth above this is flagged (`2%` to `5%`) |
| `dcf.terminalShareHint` | `75%` | A terminal value above this share of enterprise value is flagged (`50%` to `90%`) |
| `dcf.gridSize` | `5` | Rows and columns in the sensitivity grid: `3`, `5` or `7` |
| `dcf.waccStep` | `1%` | WACC step between rows of the grid: `0.25%`, `0.5%`, `1%` or `2%` |
| `dcf.growthStep` | `0.5%` | Terminal growth step between columns: `0.25%`, `0.5%` or `1%` |
| `dcf.multipleStep` | `0.5x` | Exit multiple step between columns, when the terminal value is a multiple: `0.5x`, `1x` or `2x` |
| `dcf.dragStep` | `0.1%` | How far one step of a rate handle in the DCF visual moves, by drag or arrow key (Shift moves ten): `0.01%`, `0.05%`, `0.1%`, `0.25%`, `0.5%` or `1%`. The exit multiple moves by the same number as a multiple, so `0.1%` moves it `0.1x` |
| `project.paybackDecimals` | `1` | Decimal places for payback and discounted payback, `0` to `4` |
| `project.rateStep` | `0.25%` | In the project visual, how far the rate handle moves per arrow key press, and the steps a drag snaps to: `0.01%`, `0.05%`, `0.1%`, `0.25%`, `0.5%` or `1%` |
| `loan.graceDays` | `7` | How many days after a loan payment's due date an entry still counts towards that payment, `0` to `31`, unless the next payment falls due first |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |
| `terminal-growth-at-wacc` | error | Terminal growth at or above the WACC, where a growing perpetuity has no value |
| `terminal-growth-cap` | warning | Terminal growth above `dcf.terminalGrowthCap` |
| `terminal-value-share` | hint | A terminal value worth more than `dcf.terminalShareHint` of enterprise value |
| `terminal-value-negative` | hint | A terminal value below zero: the final year's free cash flow is negative (a growing perpetuity), or its EBITDA is (an exit multiple) |
| `final-cash-flow-negative` | hint | The final year's free cash flow is negative, yet an exit multiple of its EBITDA still gives a value |
| `terminal-value-loss-carryforward` | hint | A loss carryforward left after the final year, which a growing perpetuity uses against the year after it and then repeats in every later year |
| `short-base-year` | hint | A linked book that covers less than a year |
| `base-year-gap` | warning | A model whose first year isn't the year after its linked book's period |
| `model-too-large` | error | A model's figure is more than $90,071,992,547,409.91, too large to show |
| `project-multiple-irr` | hint | A project's NPV is zero at more than one rate, so it has more than one IRR |
| `project-no-irr` | hint | A project's NPV is never zero from -99.99% to 1,000%, so it shows no IRR |
| `project-too-large` | error | A project's NPV or a present value at its rate is more than $90,071,992,547,409.91, too large to show |
| `loan-mismatch` | hint | A loan payment whose interest or principal in the book differs from the loan's schedule, or isn't recorded |
| `loan-too-large` | error | A loan whose payments over its term come to more than $90,071,992,547,409.91, too large to show; no schedule is drawn from its line |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
