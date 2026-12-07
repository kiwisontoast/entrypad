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
| `revenue <amount> growth <rate>` | Revenue in the base year, and how fast it grows. Required. Give one growth rate for every year, or several (`growth 12% 10% 8%`): a short list repeats its last rate. |
| `operating-margin <rate>` | Operating income (EBIT) as a share of revenue. Required. Can list a rate per year, like growth. |
| `tax <rate>` | The tax rate on operating income. Required. |
| `d&a <rate> of revenue` | Depreciation and amortisation. Optional; 0 if left out. |
| `capex <rate> of revenue` | Capital spending. Optional; 0 if left out. |
| `working-capital <rate> of revenue` | Net working capital held at the end of each year. Optional; 0 if left out. |
| `wacc <rate>` | The discount rate. Required. |
| `terminal growth <rate>` or `terminal multiple <n>x` | How the years after the last are valued: a growing perpetuity, or a multiple of the final year's EBITDA. At least one is required; when both are given, `dcf.terminalMethod` picks one and the visual can switch. |
| `net-debt <amount>` | Debt less cash, subtracted from enterprise value to reach equity value. Optional; a negative amount is net cash. |
| `shares <n>` | Shares outstanding, for a value per share. Optional. |
| `base-year from book "<Name>"` | Takes the base year from the book in the same file (see below). |

Rates are written to a hundredth of a percent at most (`8.25%`), amounts as in a book (`1,200,000` or `1200k`), and a multiple as `8x` or `7.5x`. Each assumption is written once.

### What the model works out

For each projected year:

| Figure | Worked out as |
| --- | --- |
| Revenue | the year before's revenue grown by that year's rate |
| EBIT | revenue times the operating margin |
| NOPAT | EBIT less tax at the tax rate |
| D&A, capital spending, working capital | revenue times each rate |
| Free cash flow | NOPAT plus D&A, less capital spending, less the increase in working capital |
| Present value | free cash flow divided by (1 + WACC) to the power of the year's number, counting the first projected year as 1 |

The terminal value is either the final year's free cash flow grown once more and divided by WACC less terminal growth, or the multiple times the final year's EBITDA (EBIT plus D&A). It is discounted from the end of the final year. Enterprise value is the sum of the present values plus the present value of the terminal value; equity value is enterprise value less net debt; value per share is equity value over the shares.

For the model above, 2027's revenue is 1,296,000 and its free cash flow 123,240 (NOPAT 145,800, D&A 51,840, capital spending 64,800, working capital up 9,600). The terminal value is 2,643,974.24, enterprise value 2,273,444.81, equity value 1,973,444.81 and value per share 19.73. The terminal value is 75.59% of enterprise value, so the model gets a `terminal-value-share` hint.

Each figure is rounded to the cent once, from the exact value. The lines that build up free cash flow add up to it, and the present values of the cash flows and of the terminal value add up to enterprise value: where rounding would leave them a cent apart, the line whose rounding went furthest takes the difference.

### Mid-year discounting

With `set dcf.midYear on`, each year's cash flow is discounted from the middle of the year, as if it arrived evenly through the year: the power is the year's number less a half. A perpetuity terminal value is discounted the same way, since it continues those cash flows; an exit multiple is a sale at the end of the final year, so it keeps the full power. The square root this needs is worked out to 30 decimal places.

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

The revenue line then gives only growth. The base year's revenue comes from the book's income statement, and its working capital from the balance sheet: current assets other than cash, less current liabilities other than debt. The first projected year's increase in working capital is measured from that. The book's depreciation (from the indirect cash flow statement) and capital spending (from investing activities) are shown beside the model's own rates for comparison. The book's name can be left out, since a model links only to the book in its own file.

A book shorter than a year still links. Its figures are used as they stand, never scaled up to a year, and a `short-base-year` hint says so. If the first projected year isn't the year after the book's period ends, `base-year-gap` warns.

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

The project line gives a name in double quotes and the discount rate, written to a hundredth of a percent at most and above -100%. Each line below it is a year written in full and that year's net cash flow. Amounts are read as in entries (commas, cents, `$`, and `k` when `parsing.thousandsSuffix` is on), except that here a negative amount means money going out: a minus sign or parentheses mark an outflow. Lining the amounts up is optional.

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
- **IRR**: the rate at which NPV is zero, to the nearest basis point (0.01%). It is found by bisection on the exact NPV between -99.99% and 1,000%. Once two neighbouring basis points bracket the zero, the sign of NPV halfway between them decides which way it rounds, so no decimal approximation is involved. When NPV has the same sign at both ends of that range there is no IRR, and the project says so. For the second oven it is 9.68%.
- **Payback**: how long the cumulative cash flow takes to stop being negative. In the year k where that first happens, the year is split evenly: payback is (k - 1) plus the cumulative flow still to recover at the start of that year, divided by the year's flow. The second oven's cumulative flow reaches exactly zero at the end of 2029, so its payback is 3.0 years. A missing year adds nothing. If the cumulative flow never stops being negative there is no payback; if it is never negative, payback is 0.
- **Discounted payback**: the same, on each year's present value instead of its cash flow. For the second oven it is 3.9 years.

Paybacks are shown to one decimal place, rounded half up; `project.paybackDecimals` changes that. The figures are counted from the first time the cumulative flow stops being negative, even if a later outflow takes it negative again.

To check a project in Excel, put the cash flows for every year in A1 to An (0 for a missing year) and the rate in B1. Then `=A1 + NPV(B1, A2:An)` gives NPV, since Excel's `NPV` discounts its first value by one year, and `=IRR(A1:An)` gives IRR. Rounded with `ROUND(..., 2)` and `ROUND(..., 4)`, they match Entrypad's figures, apart from the cases with no IRR below.

When the cash flows change sign more than once, more than one rate can make NPV zero, and a `project-sign-changes` hint says so:

```
project "Quarry extension" rate 8%
  2026  -50,000
  2027   40,000
  2028   40,000
  2029  -20,000
```

The quarry's NPV is negative at -99.99% and at 1,000%, but positive at 0%, so it is zero at two rates in between. Entrypad shows no IRR here and a `project-no-irr` hint explains why; Excel's `IRR` returns one of the two rates, depending on its starting guess. NPV is the figure to rely on for such a project. The same hint appears when a project's IRR lies above 1,000%.

`show npv` draws the `ProjectCashFlows` visual for the project above it, or for a project named in its option, as in `show npv: Second oven`. The visual has a bar for each year to drag up or down, a handle for the rate, the four figures, and the NPV profile: NPV against the rate, crossing zero at the IRR. Every drag has a keyboard equivalent, and the rate handle moves in steps of `project.rateStep`. A drag rewrites only the value it changes in the block's text.

## Loans

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |
| `dcf.terminalMethod` | `perpetuity` | The terminal value method when a model gives both: `perpetuity` or `multiple` |
| `dcf.midYear` | `off` | Discount cash flows from the middle of each year |
| `dcf.terminalGrowthCap` | `3%` | Terminal growth above this is flagged (`2%` to `5%`) |
| `dcf.terminalShareHint` | `75%` | A terminal value above this share of enterprise value is flagged (`50%` to `90%`) |
| `dcf.gridSize` | `5` | Rows and columns in the sensitivity grid: `3`, `5` or `7` |
| `dcf.waccStep` | `1%` | WACC step between rows of the grid: `0.25%`, `0.5%`, `1%` or `2%` |
| `dcf.growthStep` | `0.5%` | Terminal growth step between columns: `0.25%`, `0.5%` or `1%` |
| `dcf.multipleStep` | `0.5x` | Exit multiple step between columns, when the terminal value is a multiple: `0.5x`, `1x` or `2x` |
| `project.paybackDecimals` | 1 | Decimal places for payback and discounted payback, 0 to 4 |
| `project.rateStep` | 0.25% | How far the rate handle moves per arrow key press, and the steps a drag snaps to: 0.01%, 0.05%, 0.1%, 0.25%, 0.5% or 1% |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |
| `terminal-growth-at-wacc` | error | Terminal growth at or above the WACC, where a growing perpetuity has no value |
| `terminal-growth-cap` | warning | Terminal growth above `dcf.terminalGrowthCap` |
| `terminal-value-share` | hint | A terminal value worth more than `dcf.terminalShareHint` of enterprise value |
| `short-base-year` | hint | A linked book that covers less than a year |
| `base-year-gap` | warning | A model whose first year isn't the year after its linked book's period |
| `project-sign-changes` | hint | A project's cash flows change sign more than once, so IRR can have several answers |
| `project-no-irr` | hint | A project's NPV has the same sign at -99.99% and at 1,000%, so it shows no IRR |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
