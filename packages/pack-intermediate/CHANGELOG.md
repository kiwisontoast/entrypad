# Changelog

## Unreleased

- `BondSchedule`, `ContractRevenue`, `DeferredTax` and `LeaseSchedule` take `animateChanges`. Off, a change is drawn at once rather than animated, as in the core visuals: for reduced motion, or a visual out of sight.
- `DeferredTax` and `ContractRevenue` draw the bars that can shrink to nothing as paths, and an obligation's period as a line with round ends. Dragology's easing can run a hair past the end of an animation, and a `<rect>` then had a negative height or width, which browsers log as an error.
- `ContractRevenue` says to press Enter in an obligation's name only where a keyboard is likely, not with touch-sized targets.
- By the direct method, interest paid on a finance lease is interest paid (`Pack.cashFlowClasses`).
- By the direct method, an operating lease's payments have a line of their own, "Cash paid for operating leases", just before other operating cash paid.
- An operating lease's payment is an operating activity on "Cash paid for operating leases" when its entry has no tag, and so is a payment recorded in one entry with the period's lease cost.
- A lease's initial direct costs are an investing activity, as part of the right-of-use asset's cost. The fix that adds a lease's commencement pays them in an entry of their own tagged `investing`, and in an untagged entry the cash paid against an operating lease's right-of-use asset beyond the payment at commencement, up to the initial direct costs, is investing (`Pack.cashFlowInvesting`). Before, they were on the operating lease line, or with the payment at commencement.
- By the indirect method, a finance lease's interest accrued into its liability is "Interest added to the finance lease liability", and the interest paid out of it "Finance lease interest paid". Before, they were listed under Interest Expense and Finance Lease Liability.
- A zero-coupon bond's repayment is split between the accreted interest, interest paid in operating activities, and the proceeds repaid, in financing activities (ASC 230-10-45-17(d), `Pack.cashFlowAccretingDebt`), when no other bond shares its accounts. By the indirect method the accretion is "Interest accreted on zero-coupon bonds" and the interest paid "Accreted interest paid on zero-coupon bonds".
- By the indirect method, a bond discount's or premium's amortisation is "Amortization of bond discount" or "Amortization of bond premium".
- Bonds that mature within 12 months after the balance sheet date are shown under current liabilities, at their carrying amount, as "Current portion of long-term debt" (ASC 210-10-45-9), when no other bond shares their accounts. Before, they stayed under long-term liabilities until repaid.
- The balance sheet shows deferred tax as one net noncurrent figure, as the reference describes: a book with both a deferred tax asset and a deferred tax liability shows "Deferred tax liability, net" or "Deferred tax asset, net", the valuation allowance included. Before, it showed the gross accounts.
- `bondAt` and the bond schedule visual give a bond's position at the end of the date, so a coupon period's whole interest has accrued by the end of its last day: 30,000.00 on 1,000,000 of 6% bonds at 31 December, for a coupon due on 1 January, by either day count. Before, actual/actual left the date itself out (29,836.96). By the end of a coupon date, the next period has accrued that day. `bondAt(schedule, date, { settlement: true })` (`BondAtOptions`) gives the position a settlement on the date takes, accrued to the date and not for it, as sales and retirements between interest dates always have.
- In a `deferred-tax` block, losses arising before 2018 offset taxable income in full in any year, and the 80% limit applies only to later losses, on the income the older ones leave (IRC section 172(a)(2)). Before, the limit applied to every loss used from 2021.
- Each period's effective interest on a bond whose rate is solved for is rounded at the true rate, decided exactly from present values, rather than at the rate cut at 10^-14 a period, which could put a period's interest a cent out on a very large issue ($10 billion over 20 years) and more on the largest.

### Changed

- A lease's rate and escalation and a bond's coupon and yield can be written to four decimal places of a percent (`coupon 4.875%`). A bond's price still matches Excel's `ROUND(PV(...), 2)`: 98,062.81 for a 10-year 4.875% bond on $100,000 priced to yield 5.125%. Tax rates, the lease classification thresholds, progress and likelihoods are shares, still read to a hundredth of a percent.

### Fixed

- `formatBond` and `formatLease` write each double quote in a name, or in an account name, twice, so the line reads back as written. Before, a name holding a double quote was written as a line that read differently or not at all.
- A `deferred-tax` block whose figures, with the book's pretax income, come to more than $90,071,992,547,409.91 is flagged `deferred-tax-too-large` (error), and the `DeferredTax` visual says it can't be drawn. Before, working it out threw. `deferredTaxIfSafe` gives the figures, or undefined when they are too large.
- A `contract` block whose figures come to more than $90,071,992,547,409.91 is flagged `contract-too-large` (error) and read as no contract, rather than throwing when its revenue was worked out.

### Breaking changes

- `Bond.coupon`, `Bond.yield`, `Lease.rate` and `Lease.escalation` are a `Rate` from `@entrypad/core/exact` (whole millionths of one) instead of whole basis points, and so are the rate `couponPayment` and `priceFromYield` take, `bondSettings().rateStep`, `leaseSettings().rateStep` and the steps `nudgeBond` and `nudgeLease` take. Code that passed a number of basis points fails to compile; multiply by 100 and use `toRate`, or read the rate with `parsePercent`.

## 0.1.0

First release. `@entrypad/core` 0.2 is a peer dependency. The visuals also need `@entrypad/react` 0.2 and React 19, which are optional peers, so the calculations install without React.

- `lease` lines give the leases a book carries as the lessee under ASC 842. Each is classified by the five tests (`classifyLease`), or by the `type` its line states, and given its liability, right-of-use asset and schedule (`leaseSchedule`) as a finance or an operating lease, with escalation, initial direct costs, incentives and the short-term election (`lease.shortTerm`). `lease-mismatch` checks the book's lease entries against the schedule, and the balance sheet shows the part of the liability due within a year as a current portion (`leasePortions`).
- `bond` lines give the bonds a book has issued their price from a yield, or a stated price, less any issue costs, and their schedule by the effective interest method or straight-line (`bondSchedule`). Interest between coupon dates accrues under 30/360 or actual/actual, bonds can be sold between interest dates at par, and bonds retired before maturity show their gain or loss. `bond-mismatch` checks the book's issue, interest, carrying amount and retirements against the schedule.
- `deferred-tax` blocks work out income taxes under ASC 740 over a run of years (`deferredTax`): taxable income and current tax, the deferred tax on each temporary difference at the enacted rates for the years it reverses in, the effect of a rate change on its own, and net operating losses carried forward under the 80% limit (`deferredTax.lossLimit`), with a valuation allowance entered by year. A `depreciation` line works a difference out from the book's `asset` line and a tax method, MACRS among them. `deferred-tax-mismatch` checks the book's deferred tax balances and income tax expense against the block.
- `contract` blocks work out revenue from a contract with a customer under ASC 606 (`contractFigures`): the transaction price, with variable consideration by expected value or most likely amount and an optional constraint; its allocation by standalone selling price, a residual one included; revenue at a point in time, over time by days or by months, or by measured progress; and the contract asset or contract liability at any date. `contract-mismatch` checks the book's contract balances and each month's revenue against the block.
- The statement of cash flows shows an operating lease's noncash lease expense and deferred income taxes as adjustments to net income.
- The accounts the four areas post to, such as Finance Lease Liability, Discount on Bonds Payable, Deferred Tax Liability and Contract Liability, are in the default chart while the pack is registered (`intermediateAccounts`).
- Visuals in `@entrypad/pack-intermediate/react`: `LeaseSchedule`, `BondSchedule`, `DeferredTax` and `ContractRevenue`, with `intermediateVisuals` for hosts that draw `show lease`, `show bond`, `show deferred-tax` and `show contract`.
- `deferredTaxChanges` and `contractChanges` write a visual's changes back into the text, and core's `bookChanges` does the same for lease and bond lines.
- Settings under `lease.`, `bond.`, `deferredTax.` and `revenue.`, and ten checks. The [intermediate accounting reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/intermediate.md) lists them.
