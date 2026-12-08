# Changelog

## 0.1.0

First release. Needs `@entrypad/core` 0.2 and, for the visuals, React 19.

- `model` blocks value a business by discounted cash flow: `dcf` for the valuation, `dcfGrid` for the sensitivity grid, perpetuity or exit multiple terminal values, mid-year discounting, and a base year taken from the book in the same file.
- `project` blocks give one investment's NPV, every IRR, payback and discounted payback (`projectFigures`), all worked out exactly.
- `loan` lines give a book's loans level-payment schedules (`loanSchedule`), split the balance into current and long-term portions (`loanPortions`), and check the book's loan entries against the schedule (`loan-mismatch`).
- Visuals in `@entrypad/pack-finance/react`: `Dcf`, `ProjectCashFlows` and `LoanSchedule`, with `financeVisuals` for hosts that draw `show dcf`, `show npv` and `show loan`.
- `modelChanges` and `projectChanges` write a visual's changes back into the text, and core's `bookChanges` does the same for loan lines.
- Settings under `dcf.`, `project.` and `loan.`, and ten checks. The [finance reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/finance.md) lists them.
