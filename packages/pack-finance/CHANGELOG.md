# Changelog

## 1.0.0 (21 December 2026)

The first stable release. The README's Stability section says what the 1.0 promise covers and what it leaves out.

### Added

- `fitsLoan`, which says whether every figure of a loan's schedule can be shown exactly, and the check `loan-too-large`.

### Changed

- The rates in `model`, `project` and `loan` lines can be written to four decimal places of a percent (`rate 6.875%`). A loan's payment still matches Excel's `ROUND(PMT(...), 2)`: $1,970.79 a month on $300,000 at 6.875% over 30 years.

### Fixed

- `formatLoan` writes each double quote in a loan's name, or in an account name, twice. Before, a loan named `Joe "Big" loan` was written so that it no longer read as a loan, and vanished from the text after a visual changed it.
- A loan whose payments over its term come to more than $90,071,992,547,409.91, the most Entrypad can show, is flagged `loan-too-large` (error) and read as no loan. Before, such a line threw "The amount is too large to show" while the book was read, or gave totals that had lost cents.

### Breaking changes

- Every rate is a `Rate` from `@entrypad/core/exact` (whole millionths of one) instead of whole basis points: `Loan.rate`; `DcfInputs` `growth`, `margin`, `tax`, `da`, `capex`, `workingCapital`, `wacc` and `terminalGrowth`; `DcfOverrides`; `DcfValuation.wacc` and `terminalShare`; `DcfTerminal.growth`; `DcfGrid.waccs` and its growth columns; `ExactYear` and `DcfYear` `growth` and `margin`; `LossRule.limit` and the rates in `dcfSettings`; `ProjectInputs.rate`; the rate taken by `npv`, `npvExact`, `discountedPayback`, `projectFigures` and `npvProfile`; `irrs` and `ProjectFigures.irrs` (still to a hundredth of a percent), `IRR_LOW`, `IRR_HIGH`, `formatIrr` and `formatIrrs`; `exactPayment`; `projectSettings().rateStep`; and the step `nudgeModel` takes. Code that passed a number of basis points fails to compile; multiply by 100 and use `toRate`, or read the rate with `parsePercent`.
- A `terminal-value-loss-carryforward` hint when a loss carried forward is still unused after a model's final year. The terminal value uses it against the year after, and the growing perpetuity repeats that tax saving in every later year, so the terminal value is overstated. The arithmetic is unchanged.

### Fixed

- Operating losses arising before 2018 offset all of a later year's income from 2021 on, and the 80% limit applies only to later losses, on the income the older ones leave (26 U.S.C. 172(a)(2)). Before, the limit applied to every loss used from 2021. `ExactYear` has `lossLeftBefore2018`.
- A model linked to its book takes the base year's depreciation and amortization from the book's depreciation and amortisation alone. Before, it took the total of every adjustment by the indirect method, so deferred taxes, a gain on a sale or an operating lease's noncash cost were counted as D&A. Pointing to it lights only those rows of the book's statement of cash flows.
- The present value of the terminal value is the terminal value times its discount factor, rounded once. The present value of the cash flows takes the value bridge's footing cent instead, so the terminal value's could differ by a cent before.
- `Dcf` and `LoanSchedule` take `animateChanges`. Off, a change to the model or the book is drawn at once rather than animated, as in the core visuals: for reduced motion, or a visual out of sight.
- `Dcf` says which key to press in a bar's or a grid cell's name only where a keyboard is likely, not with touch-sized targets.
- The README lists every export of the main entry and says what the 1.0 stability promise covers: the main entry and `@entrypad/pack-finance/react`. From 1.0.0, a breaking change to either comes only in a new major version (see the README).

### Breaking changes

- `Dcf`'s `onModelChange` prop is now `onChange`, the name every other block visual uses. It is called with the same `DcfInputs`.
- The main entry no longer exports the pack's own workings, which nothing outside the pack used: its line readers and writers, the parts its checks and visuals are built from, and their limits. They are `bookBase`, `CURRENT_PORTION`, `dcfSettings`, `editModel`, `exactPayment`, `formatLoan`, `formatMultiple`, `IRR_HIGH`, `IRR_LOW`, `loanBalanceSheetParts`, `loanKeywords`, `loanLineChanges`, `loanMismatch`, `loanValueSpans`, `LONG_TERM_PORTION`, `MAX_PROJECT_YEARS`, `npvExact`, `parseMultiple`, `paybackOf`, `paymentDate`, `periodsOf`, `project`, `projectForShow`, `projectReader`, `projectSettings`, `signChanges`, `valueProjection`, `withLoan`, `withYearRate`.
- `@entrypad/pack-finance/react` no longer exports the visuals' own helpers: `nudgeLoan`, `nudgeModel` and `statementLines`.

## 0.1.0

First release. `@entrypad/core` 0.2 is a peer dependency. The visuals also need `@entrypad/react` 0.2 and React 19, which are optional peers, so the calculations install without React.

- `model` blocks value a business by discounted cash flow: `dcf` for the valuation, `dcfGrid` for the sensitivity grid, perpetuity or exit multiple terminal values, and mid-year discounting. A model can take its base year from the book in the same file. Years with an operating loss carry it forward under the federal 80% limit, or take a tax benefit (`dcf.losses`, `dcf.lossLimit`), and working capital can be negative.
- `project` blocks give one investment's NPV, every IRR, payback and discounted payback (`projectFigures`), all worked out exactly.
- `loan` lines give a book's loans level-payment schedules (`loanSchedule`) and check the book's loan entries against them (`loan-mismatch`). The balance sheet shows the principal due within a year as the current portion of long-term debt and the rest under long-term liabilities, and `loanPortions` gives the same split at any date.
- Visuals in `@entrypad/pack-finance/react`: `Dcf`, `ProjectCashFlows` and `LoanSchedule`, with `financeVisuals` for hosts that draw `show dcf`, `show npv` and `show loan`.
- `modelChanges` and `projectChanges` write a visual's changes back into the text, and core's `bookChanges` does the same for loan lines.
- Settings under `dcf.`, `project.` and `loan.`, and twelve checks. The [finance reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/finance.md) lists them.
