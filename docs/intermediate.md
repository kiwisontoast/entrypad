# The intermediate accounting pack

The intermediate pack (`@entrypad/pack-intermediate`) adds four things to the shorthand: leases a book carries as the lessee (ASC 842), bonds a book has issued, deferred tax (ASC 740) and revenue from contracts with customers (ASC 606). Register it once before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { intermediatePack } from "@entrypad/pack-intermediate";

registerPack(intermediatePack);
```

A lease or a bond is a directive in the book, like `asset` and `loan`: one line that describes the instrument. Deferred tax and a contract are blocks: a keyword line, then lines below it up to the next blank line or directive. None of them posts anything. Each works out its schedule as a view, and a hint flags an entry in the book that differs from it.

The editor and the embed player read leases, bonds, deferred tax blocks and contracts, and the editor underlines what the checks below find in them. Each has a visual: `show lease` draws a lease's schedule, `show bond` a bond's, `show deferred-tax` a deferred tax block and `show contract` a contract. The editor draws every one the file has something for, in the order the `show` lines name them, and writes a drag back into the text. In a file with no entries and no opening balances, the editor draws only these; the book's own visuals return with its first entry or opening balance. The embed player draws the one its link or the book's first `show` line names. `@entrypad/markdown`, once the visuals are registered with `registerBlockVisuals(intermediateVisuals)`, and the Obsidian plugin draw the ones the `show` lines name. A drag in any of these three changes only what the reader sees.

The keywords `lease`, `bond`, `deferred-tax` and `contract` start their line only when the name follows them in double quotes, so a posting such as `Lease Liability 1,000`, `Bond Interest Payable 750` or `Contract Asset 4,000`, written as a debit at the first column, is still a posting. A keyword line that leaves out the quotes is still read as the lease, bond or block, and flagged with how to write it, when it doesn't end in an amount and one of its other words follows in lower case (any part of a lease or bond line, `years` for deferred tax, `price` or `from` for a contract).

## Accounts

The pack adds these accounts to the default chart while it is registered, so a book can post to them without `account` lines. An `account` line can redefine any of them, as it can core's.

| Account | Type | Statement group | Also matches |
| --- | --- | --- | --- |
| `Operating Lease Right-of-Use Asset` | asset | other assets | `Operating ROU Asset` |
| `Finance Lease Right-of-Use Asset` | asset | property, plant and equipment | `Finance ROU Asset` |
| `Operating Lease Liability` | liability | long-term liabilities | |
| `Finance Lease Liability` | liability | long-term liabilities | |
| `Operating Lease Cost` | expense | operating expenses | `Lease Expense` |
| `Amortization Expense` | expense | operating expenses | |
| `Discount on Bonds Payable` | liability, contra to Bonds Payable (normal debit) | long-term liabilities | |
| `Premium on Bonds Payable` | liability | long-term liabilities | |
| `Gain on Extinguishment of Debt` | revenue | other revenue | |
| `Loss on Extinguishment of Debt` | expense | other expenses | |
| `Deferred Tax Asset` | asset | other assets | |
| `Valuation Allowance for Deferred Tax Assets` | asset, contra to Deferred Tax Asset (normal credit) | other assets | `Valuation Allowance` |
| `Deferred Tax Liability` | liability | long-term liabilities | |
| `Contract Asset` | asset | current assets | `Contract Assets` |
| `Contract Liability` | liability | current liabilities | `Contract Liabilities` |

Bonds Payable, Interest Expense, Interest Payable, Income Tax Expense, Income Taxes Payable, Accounts Receivable and Sales Revenue come from core's chart.

Every figure is worked out exactly, as in the finance pack. Rates are written to a ten-thousandth of a percent at most (`4.875%`) and held exactly, as whole millionths, present values are exact fractions, and each figure shown is rounded to the cent once, half up.

## Leases

A `lease` line describes a lease the book carries as the lessee, under ASC 842. Like `loan`, it posts nothing: the lease's classification and schedules are worked out from the line, and hints flag a lease whose stated type disagrees with the classification tests, or an entry that differs from the schedule.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years
```

| Part | What it says |
| --- | --- |
| `"Delivery van"` | The lease's name, in double quotes, straight after `lease`. It names the lease in the schedule and in hints. |
| `payment 1,100 annually in advance` | The first year's payment and how often it is made: `monthly`, `quarterly` or `annually`. `in advance` pays at the start of each period and `in arrears` at the end; without either, the `lease.timing` setting decides (in advance unless set otherwise). |
| `term 5 years` | The lease term, in years or months (`term 36 months`), a whole number of payment periods and at most 50 years. |
| `rate 7%` | The annual discount rate, to four decimal places of a percent at most. It can be `0%`. |
| `from 2026-01-01` | The commencement date. |
| `type finance` or `type operating` | Optional: the classification, stated. It wins over the tests below. |
| `fair-value 5,000` | Optional: the asset's fair value at commencement, for the present value test. |
| `life 6 years` | Optional: the asset's remaining economic life, for the term test, and the period a finance lease is amortised over when ownership transfers or a purchase option is reasonably certain. It is a whole number of payment periods and at least the term. |
| `transfers-ownership` | Optional: ownership passes to the lessee by the end of the term. |
| `purchase-option 500` | Optional: the price of a purchase option the lessee is reasonably certain to exercise, paid at the end of the term. Writing it means it is reasonably certain. |
| `specialized` | Optional: the asset is so specialised that it has no alternative use to the lessor. |
| `escalation 3%` | Optional: the payment rises by this much each lease year, compounding. Like the rate, to four decimal places of a percent at most. |
| `initial-direct-costs 1,500` | Optional: added to the right-of-use asset. |
| `incentive 6,000` | Optional: a lease incentive received at or before commencement, taken off the right-of-use asset, off the payments in the present value test, and off a short-term lease's cost. |
| `account`, `asset`, `interest`, `expense` | Optional: the accounts the lease posts to. `account` is the liability (Finance Lease Liability or Operating Lease Liability by default), `asset` the right-of-use asset (Finance Lease Right-of-Use Asset or Operating Lease Right-of-Use Asset), `interest` a finance lease's interest (Interest Expense), and `expense` a finance lease's amortisation (Amortization Expense) or an operating lease's single cost (Operating Lease Cost). |

`payment`, `term`, `rate` and `from` are required, and the parts can come in any order. An account name that contains one of the lease line's words (`payment`, `term`, `rate`, `from`, `type`, `fair-value`, `life`, `transfers-ownership`, `purchase-option`, `specialized`, `escalation`, `initial-direct-costs`, `incentive`, `account`, `asset`, `interest`, `expense`) goes in double quotes, such as `asset "Finance ROU Asset"`. A line that can't be read is flagged with the part at fault, and no schedule is drawn from it. A term that isn't a whole number of payment periods, a life shorter than the term, and an incentive larger than the liability, the payment at commencement and the initial direct costs together (which would make the right-of-use asset negative) are all flagged. So is a lease whose payments, purchase option and initial direct costs come to more than $90,071,992,547,409.91 over the term, the most Entrypad can show to the cent (`lease-too-large`); a 100% escalation over 50 years gets there from a payment of 1,000.

The rate is whichever the lease calls for: the rate implicit in the lease when it can be determined, otherwise the lessee's incremental borrowing rate, or, for an entity that isn't a public business entity and has elected it, a risk-free rate. Entrypad doesn't choose between them.

### Classification

The five tests of ASC 842-10-25-2 run on whatever facts the line gives. Meeting any one of them makes a finance lease; meeting none makes an operating lease.

| Test | Met when |
| --- | --- |
| (a) Ownership transfers | The line says `transfers-ownership`. |
| (b) Purchase option | The line gives a `purchase-option`. |
| (c) Major part of the economic life | The term is at least `lease.majorPart` (75%) of the `life`. |
| (d) Substantially all of the fair value | The present value of the payments is at least `lease.substantiallyAll` (90%) of the `fair-value`. |
| (e) Specialised asset | The line says `specialized`. |

The 75% and 90% thresholds are common practice for judging "major part" and "substantially all", not bright lines, so both are settings, `lease.majorPart` and `lease.substantiallyAll`, and a file can use others. The present value for test (d) takes in every payment, the one made at commencement included, and the purchase option, less any incentive, since lease payments are counted net of incentives paid or payable to the lessee. It is compared with the fair value exactly, as a fraction. A delivery van like the one above with `incentive 1,000` comes to 3,825.93, 76.52% of its fair value, which no longer meets the test, though its term still does. The shares are shown to a hundredth of a percent, rounded half up, except that a share just below its threshold never shows as the threshold itself: 89.996% against 90% shows as 89.99%.

The delivery van above meets two tests. Its term is 5 / 6 = 83.33% of the van's life, and the present value of its payments is 1,100 × (1 + v + v² + v³ + v⁴) with v = 1 / 1.07, which is 4,825.93, or 96.52% of the fair value. It is a finance lease.

Classification is a judgement, so a `type` written on the line wins over the tests. The `lease-classification` hint says when the stated type disagrees with them, naming the test and its figure, and when a lease gives no facts to test (no `fair-value`, `life` or flag) and no type. Such a lease is treated as an operating lease.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Forklift" payment 1,000 monthly in arrears term 48 months rate 6% from 2026-01-01 fair-value 44,000 life 8 years type operating
```

Here the hint says: "Forklift: This lease is stated as operating, but the present value of the payments is 96.77% of the fair value, at or above 90%, which points to a finance lease (ASC 842-10-25-2(d))." The lease is still drawn and checked as an operating lease, since that is what the line states.

### The liability and the right-of-use asset

With m payments a year, the periodic rate is the annual rate divided by m, held as an exact fraction. Each lease year's payment is the first year's grown by the escalation, rounded once to the cent, half up. A payment in advance falls at the start of its period, the first at commencement; in arrears, at the end. Payment dates fall on the same day of the month as the commencement date, or on the month's last day when it is shorter, always counted from the commencement date (31 January, 28 February, 31 March).

- **The lease liability** at commencement is the present value of the payments not yet made and of any purchase option, worked out as one exact fraction and rounded once.
- **The right-of-use asset** is the liability, plus the payment made at commencement, plus initial direct costs, less the incentive.
- **Each period's interest** is the liability at the start of the period times the periodic rate, rounded half up. The payment at the period's end comes off the liability.
- **The last period's interest** is whatever brings the liability to exactly zero with the last payment, so it absorbs the rounding of the periods before it. Payments never change.

The delivery van pays 1,100 at commencement, so its liability is 4,825.93 - 1,100.00 = 3,725.93 and its right-of-use asset is 4,825.93 (PwC's example LG 4-2 shows 3,725 and 4,825 in whole dollars). The payment due at the end of each year is the next year's:

| Year | Opening liability | Interest (7%) | Payment | Closing liability | Amortisation | Expense |
| --- | --- | --- | --- | --- | --- | --- |
| 2026 | 3,725.93 | 260.82 | 1,100.00 | 2,886.75 | 965.18 | 1,226.00 |
| 2027 | 2,886.75 | 202.07 | 1,100.00 | 1,988.82 | 965.18 | 1,167.25 |
| 2028 | 1,988.82 | 139.22 | 1,100.00 | 1,028.04 | 965.18 | 1,104.40 |
| 2029 | 1,028.04 | 71.96 | 1,100.00 | 0.00 | 965.18 | 1,037.14 |
| 2030 | 0.00 | 0.00 | | 0.00 | 965.21 | 965.21 |

### Finance leases

A finance lease's right-of-use asset is amortised straight-line by period over the lease term, or over the asset's `life` when ownership transfers or a purchase option is reasonably certain. Each period takes the amount rounded down to the cent, and the last takes what is left, as core's straight-line depreciation does. The expense each period is the interest plus the amortisation, so it is highest at the start and falls over the term. The delivery van's amortisation is 4,825.93 / 5 = 965.186, so 965.18 for four years and 965.21 in the fifth.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Kiln" payment 10,000 annually in arrears term 3 years rate 8% from 2026-01-01 transfers-ownership life 4 years
```

Ownership of the kiln transfers, so its asset of 25,770.97 is amortised over the kiln's 4-year life rather than the 3-year term: 6,442.74 a year for three years and 6,442.75 in the fourth, a year after the last payment. Its interest is 2,061.68, 1,426.61 and 740.74.

### Operating leases

An operating lease has a single lease cost, straight-line over the term: the total of the payments and any purchase option, plus initial direct costs, less the incentive, spread by period and rounded down to the cent, the last period taking what is left. The liability still accretes interest by the same method, and the right-of-use asset is amortised by the cost less that accretion (the "plug"), so the asset reaches exactly zero at the end of the term. The income statement shows only the single cost.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Company car" payment 500 monthly term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating
```

This is PwC's example LG 4-4: the present value of the payments is 16,517.69, 55.06% of the fair value, and the term is half the car's life, so the stated operating type agrees with the tests. The liability is 16,017.69 and the right-of-use asset 16,517.69. The cost is 500.00 a month, and the first month's accretion is 16,017.69 × 0.5% = 80.09. By lease year:

| Lease year | Cost | Accretion | Amortisation | Liability at the end | Asset at the end |
| --- | --- | --- | --- | --- | --- |
| 1 (2026) | 6,000.00 | 820.17 | 5,179.83 | 10,837.86 | 11,337.86 |
| 2 (2027) | 6,000.00 | 500.68 | 5,499.32 | 5,338.54 | 5,838.54 |
| 3 (2028) | 6,000.00 | 161.46 | 5,838.54 | 0.00 | 0.00 |

The last interest, in the 35th month, is 2.45 where the rate gives 2.49: the final period absorbs 4 cents of rounding.

Escalation, initial direct costs and an incentive all go into the single cost:

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Shop on Main Street" payment 2,000 monthly in arrears escalation 3% term 5 years rate 5% from 2026-01-01 initial-direct-costs 1,500 incentive 6,000 fair-value 900,000 life 40 years
```

The monthly payment is 2,000.00 in the first lease year, then 2,060.00, 2,121.80, 2,185.45 and 2,251.02, which come to 127,419.24 over the term. The liability is 112,202.63 and the right-of-use asset 112,202.63 + 1,500.00 - 6,000.00 = 107,702.63. The cost is (127,419.24 + 1,500.00 - 6,000.00) / 60 = 2,048.654, so 2,048.65 a month and 2,048.89 in the last.

An operating lease's payments are operating cash flows. By the indirect method, the statement of cash flows shows the lease as one adjustment, "Noncash lease expense": its single cost less the cash paid for it, which nets the right-of-use asset's amortisation, the liability's accretion and the payments. A finance lease's interest shows as two: the interest added to its liability, "Interest added to the finance lease liability", and the interest paid out of it, "Finance lease interest paid".

Initial direct costs are part of the right-of-use asset's cost, so paying them is an investing activity, whatever the lease's type. KPMG's handbook on the statement of cash flows says so in Question 14.2.90 ("We believe that a lessee's cash payments for initial direct costs are cash outflows for investing activities"), as the costs are included in the initial measurement of the right-of-use asset (ASC 230-10-45-13(c)). The payment at commencement is a lease payment made at commencement, which the same handbook classifies as it does the payments after it (Question 14.2.40): an operating cash flow for an operating lease. In an entry without a tag in the commencement window, the cash paid against an operating lease's right-of-use asset goes first to the payment at commencement, less any incentive, and the rest, up to the initial direct costs, is investing. So the 1,000.00 of initial direct costs paid with the Company car's first 500.00 below is under investing activities, and the 500.00 on the operating lease line. A finance lease's right-of-use asset is an investing account already.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Company car" payment 500 monthly in advance term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating initial-direct-costs 1,000

Jan 1 Company car lease commences, with the broker's fee
  Operating Lease Right-of-Use Asset  17,517.69
    Operating Lease Liability         16,017.69
    Cash                               1,500.00
```

By the direct method, interest paid on a finance lease is interest paid, since ASC 842-20-45-5(b) classifies it under Topic 230's requirements for interest paid. The pack names each finance lease's liability for this, so a payment tagged `operating` against the liability is counted there, and the principal stays under financing activities. An operating lease's payments are operating cash flows (ASC 842-20-45-5(c)). They have a line of their own, "Cash paid for operating leases", just before other operating cash paid: a further breakdown of other operating cash payments, which ASC 230-10-45-25 encourages. Cash paid against an operating lease's liability or its right-of-use asset is operating whether or not the entry is tagged, and it goes on that line, as does a payment at commencement. So does the cost an entry records together with the payment, as in the period entry the fix below adds. Short-term and variable payments are recorded straight to the cost without touching the liability or the asset, and keep the class core gives them.

### Short-term leases

With `set lease.shortTerm on`, a lease of 12 months or less with no purchase option is kept off the balance sheet: it has no liability or right-of-use asset, and its payments, less any incentive, are a straight-line cost over the term. Initial direct costs aren't lease payments, so they stay out of that cost. ASC 842 makes the election by class of asset, which Entrypad doesn't track, so the setting covers every lease in the file. It is off by default.

```entrypad
set lease.shortTerm on
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Pop-up stand" payment 1,000 monthly in advance term 6 months rate 6% from 2026-01-01
```

The pop-up stand costs 1,000.00 a month for six months, with nothing on the balance sheet.

### Matching the book

`lease-mismatch` compares the lease's schedule with the entries in the book, the way `loan-mismatch` does for loans. Every entry falls in exactly one window:

- Commencement's window runs from the commencement date to the grace days after it (the `lease.graceDays` setting, 7 by default), or to the day before the first period ends if that is sooner.
- Each period's window ends on the day the period ends (when its payment falls due) plus the grace days, or on the day before the next period ends if that is sooner, and starts the day after the window before it.

So entries recording a month's lease cost on its last day and the payment on the 1st of the next month both count towards that month. In each window, by net movements:

- **At commencement**, the right-of-use asset's net debits are the right-of-use asset, and the liability's net credits are the liability.
- **In each period**, the liability's net debits are the payment less the interest or accretion. A finance lease's interest account has that period's interest, and an operating lease's cost account has its single cost. The right-of-use asset's net credits are the amortisation.

A finance lease's interest counts only in entries that also post to the lease's liability: interest accreted to the liability (debit Interest Expense, credit the lease liability), or recorded with the payment. Other interest in the same account, such as a loan's or an overdraft's, is left alone. Interest accrued to Interest Payable instead isn't counted as the lease's.

A window is compared once it has closed by the book's latest entry. A book whose entries reach its period's last day (the year-end adjusting entries are dated then) is closed out, so the period running past that day is compared too, as it has accrued by then: its interest, amortisation and cost pro rata by calendar days, all of them when the period ends the next day, and its payment only if it falls due by then. An annual lease from 1 January in a calendar-year book is checked this way at 31 December: the year's interest added to the liability and the year's amortisation, with the payment left to the next year. A window that began before the book's period is compared for what falls due from the period's first day, so next year's book checks the 1 January payment that settles the accrual. Closing entries are left out.

A short-term lease has only its cost compared, and its windows sit around each payment's date, since its cost is usually recorded as it is paid. When two leases share an account, that account isn't compared for either, since one account can't tell them apart.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Company car" payment 500 monthly term 36 months rate 6% from 2026-01-01 fair-value 30,000 life 6 years type operating

Jan 1  Company car lease commences
  Operating Lease Right-of-Use Asset  16,517.69
    Operating Lease Liability         16,017.69
    Cash                                 500

Feb 1  Company car lease
  Operating Lease Cost                   500
  Operating Lease Liability              400
    Cash                                 500
    Operating Lease Right-of-Use Asset   400

Feb 20 Counter sales
  Cash                                   900
    Sales Revenue
```

Once February's window has closed (the 20 February entry shows the book has moved past it), the hint flags the liability: the schedule takes $419.91 off the lease liability in the period ending February 1, 2026, and the book records $400.00 in Operating Lease Liability for it. It flags the right-of-use asset the same way. Where one line records an amount and the other side of its entry has a single line, the hint's fix changes the line to the scheduled amount and moves the other line with it. Where the book records nothing for a window, the fix adds the scheduled entries: at commencement, the right-of-use asset, the liability and any cash paid, tagged as operating for an operating lease and as `lease.commencementPayment` says for a finance lease (see below), and any initial direct costs in an entry of their own, tagged as investing. In a finance lease's period it adds the interest accrued on the liability and the amortisation, both dated the period's last day as adjusting entries, then the payment on its due date in two parts: the interest it settles (tagged as operating) and the principal (tagged as financing), so the cash flow statement shows each where ASC 230 puts it. In an operating lease's period it adds one entry with the cost, the liability, the cash paid and the plug, tagged as operating, where an operating lease's payments belong. For a period running past the book's last day, it adds only what has accrued by then.
Once February's window has closed (the 20 February entry shows the book has moved past it), the hint flags the liability: the schedule takes $419.91 off the lease liability in the period ending 1 February 2026, and the book records $400.00 in Operating Lease Liability for it. It flags the right-of-use asset the same way. Where one line records an amount and the other side of its entry has a single line, the hint's fix changes the line to the scheduled amount and moves the other line with it. Where the book records nothing for a window, the fix adds the scheduled entries: at commencement, the right-of-use asset, the liability and any cash paid, tagged as operating for an operating lease and as `lease.commencementPayment` says for a finance lease (see below). In a finance lease's period it adds the interest accrued on the liability and the amortisation, both dated the period's last day as adjusting entries, then the payment on its due date in two parts: the interest it settles (tagged as operating) and the principal (tagged as financing), so the cash flow statement shows each where ASC 230 puts it. In an operating lease's period it adds one entry with the cost, the liability, the cash paid and the plug, tagged as operating, where an operating lease's payments belong. For a period running past the book's last day, it adds only what has accrued by then.

A finance lease paid in advance makes its first payment at commencement, and how that payment is presented on the cash flow statement varies in practice. PwC's guide to financial statement presentation (section 6.8.16.1) classifies a finance lease prepayment as investing, since it acquires the right-of-use asset before the lease liability is recorded, and accepts financing as well. Entrypad presents it as investing by default, as a payment for the right-of-use asset. With `set lease.commencementPayment financing` the fix tags it as financing instead, with the lease's principal payments. An entry the book records itself goes where its own tag puts it, and an untagged one is read as investing, from its debit to the right-of-use asset.

### Current and long-term portions

The schedule also splits the liability at a date into its current portion and its long-term portion. The liability at a date is what is owed after the payments due on or before it, plus the interest accrued since the last of them: the period's interest pro rata by calendar days, counting the date itself, so all of it on the period's last day. The current portion is the principal of the payments due within the 12 months after the date, plus that accrued interest when the next payment, which settles it, falls within those 12 months. The long-term portion is the rest.

At 31 December 2026 the delivery van's liability is 3,986.75: 3,725.93 owed after the commencement payment, plus the year's interest of 260.82. The payment of 1,100.00 on 1 January 2027 settles that interest and 839.18 of principal, so 1,100.00 is current and 2,886.75 is long-term. Halfway through the year, at 30 June 2026, 181 of the year's 365 days have gone, so 129.34 of interest has accrued.

The balance sheet shows the current portion at its date under current liabilities, on a line of its own ("Operating lease liabilities, current" or "Finance lease liabilities, current"), and leaves the rest on the liability's own account under long-term liabilities. For the delivery van at 31 December 2026, with the year's interest accrued into the liability, the balance sheet shows 1,100.00 under current liabilities as "Finance lease liabilities, current", and 2,886.75 stays on Finance Lease Liability under long-term liabilities. Accrued interest counts towards the current portion only as far as the book has put it into the liability. Entrypad looks for entries since the period began that credit the liability and also post to the lease's interest account, or to an operating lease's cost account. A book that accrues the 260.82 to Interest Payable instead shows 839.18 as the lease's current part, beside the 260.82 in Interest Payable. Leases that share an account are added together, and the lines never take more than the account holds.

The split is presentation only. The account keeps its whole balance in the ledger and on the trial balance, and the cash flow statement and the accounting equation don't change. With the core setting `balanceSheet.splitBalances` off, the liability is shown whole under long-term liabilities. A lease line without a stated `type` is classified for the split with the default thresholds, since the balance sheet sees the book but not the file's lease settings.

### The visual

`show lease` draws the lease schedule visual, `LeaseSchedule` from `@entrypad/pack-intermediate/react`, starting on the book's first lease or the one its option names, as in `show lease: Delivery van`; with several leases, a menu picks another. The visual shows:

- the five classification tests, each met or not, with the term and present value shares against their thresholds, and the classification in force (marked as stated when the line gives a `type`);
- the liability and the right-of-use asset over the lease, with the payment dates marked: an operating lease's asset bends, a finance lease's falls in a straight line;
- the expense by lease year: interest and amortisation stacked for a finance lease, one flat cost for an operating lease, with the other classification's expense drawn as an outline behind, so the front-loading of a finance lease shows against the flat cost of the same lease as an operating one;
- a table by lease year or by period (the app setting `display.leaseGrain`, by lease year unless set otherwise, with a switch on the visual), and the current and long-term portions at the book's end.

The rate, the first payment and the term can be dragged, moved with the arrow keys (Shift for ten steps) or stepped with the minus and plus buttons a click on them shows, and the finance or operating switch writes `type` into the line. The rate moves in steps of `lease.rateStep`. Each change rewrites only the value that changed.

### Cross-checking in Excel or Google Sheets

With the payment in B1, the annual rate in B2, the payments a year in B3 and the number of payments in B4:

| Figure | Formula |
| --- | --- |
| Liability, in arrears | `=ROUND(PV(B2/B3, B4, -B1), 2)` |
| Liability, in advance | `=ROUND(PV(B2/B3, B4, -B1, 0, 1) - B1, 2)` |
| Present value for classification, in advance | `=PV(B2/B3, B4, -B1, 0, 1)`, divided by the fair value |
| With escalation | the payments in C2 to C61; in arrears `=ROUND(NPV(B2/B3, C2:C61), 2)`; in advance `=ROUND(NPV(B2/B3, C3:C61), 2)`, leaving out the first payment |
| Interest in a period | `=ROUND(opening * B2/B3, 2)` |
| Straight-line cost or amortisation | `=ROUNDDOWN(total / periods, 2)`, the last period taking the rest |

`PV` and `NPV` carry no rounding, so they agree with the liability to the cent. Each later interest figure agrees with `ROUND(opening * B2/B3, 2)` on the schedule's own opening balance, the last period apart.

## Bonds

A `bond` line describes bonds the book has issued: the issuer's side only, since bond investments are left for a later version. Like `loan` and `asset`, it posts nothing. The bonds' schedule is a view worked out from the line, and a hint flags an entry in the book that differs from it.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01
```

| Part | What it says |
| --- | --- |
| `"Series A notes"` | The bonds' name, in double quotes. It names them in the schedule and in hints. |
| `face 100,000` | The face amount, repaid at maturity. |
| `coupon 8%` | The stated annual rate, to four decimal places of a percent at most (`4.875%`). It can be `0%`, for a zero-coupon bond. |
| `yield 10%` | The market rate at issue, from which the price is worked out, to four decimal places of a percent at most. |
| `price 92,278.27` | Or the issue price itself, excluding accrued interest. A line gives a yield or a price, never both. |
| `costs 3,000` | Optional: issue costs, which come off the carrying amount. |
| `term 5 years` | The time to maturity from the bond's date, in years or months (`term 60 months`): a whole number of coupon periods, at most 50 years. |
| `payments semiannually` | `semiannually` or `annually`. |
| `from 2026-01-01` | The bond's date. Interest accrues from it, and the coupon dates follow it. |
| `issued 2026-04-01` | Optional: a sale date after the bond's date and before its first coupon, at par only (see "Between coupon dates"). |
| `retire 100,000 on 2028-07-01 for 98,000` | Optional, and can be repeated: face retired before maturity, the date, and the price paid excluding accrued interest. |
| `account Bonds Payable` | Optional: the liability account the bonds are carried in. Without it, Bonds Payable. |
| `discount "Discount on Bonds Payable"`, `premium "Premium on Bonds Payable"` | Optional: the accounts a discount and a premium are carried in. Without them, the pack's Discount on Bonds Payable and Premium on Bonds Payable. |
| `interest "Interest Expense"` | Optional: the expense account the bonds' interest is recorded in. Without it, Interest Expense. |

The parts can come in any order after the name. An account name that contains one of the bond line's words (`face`, `coupon`, `yield`, `price`, `costs`, `term`, `payments`, `from`, `issued`, `retire`, `account`, `discount`, `premium`, `interest`) goes in double quotes, as `discount "Discount on Bonds Payable"` does. A line that can't be read is flagged with the part at fault, and no schedule is drawn from it. Among other things, that covers a line that gives both a yield and a price or neither, a term that isn't a whole number of coupon periods, issue costs at or above the price, a sale date outside the first coupon period, and a retirement at or after maturity or of more face than is outstanding. A bond whose price, interest or carrying amount would come to more than $90,071,992,547,409.91, the most Entrypad can show exactly, is flagged `bond-too-large` and has no schedule.

### The price and the effective rate

Coupon dates follow the bond's date by whole periods of 6 or 12 months, on the same day of the month, or on the month's last day when it is shorter, always counted from the bond's date. The coupon each period is the face times the coupon rate over the number of coupons a year, rounded to the cent once: 4,000.00 for the Series A notes.

- **The price from a yield** is the present value of the coupons and the face at the yield over the number of coupons a year, worked out as one exact fraction and rounded once. The Series A notes yield 5% a half year: 4,000 × 7.721735 + 100,000 × 0.613913 = 92,278.27, a discount of 7,721.73, or 92.28% of face.
- **The carrying amount at issue** is the price less any issue costs. Issue costs are a direct deduction from the bonds (ASC 835-30-45-1A), so they are carried with the discount, or netted against a premium.
- **The effective rate** is the yield over the number of coupons a year when the line gives a yield and no issue costs. Otherwise it is the rate per period at which the coupons and face are worth exactly the carrying amount. That rate seldom has an exact decimal, so it is found by bisection on the exact present value to 10^-14 a period, and shown from there to 0.01% a year. Each period's interest is still rounded at the rate itself: where the bisection's bounds round a period's interest to different cents, comparing the present value at the half cent between them with the carrying amount says which side of it the rate is on. So every period's interest is exact to the cent, whatever the face and term.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
bond "Term bonds" face 200,000 coupon 6% price 194,000 costs 3,000 term 10 years payments semiannually from 2026-01-01
```

These bonds carry 191,000.00 at issue. Their effective rate is 3.311241213133% a half year, shown as 6.62% a year.

A carrying amount above the coupons and face added up would need a negative effective rate, and one so low that the rate would be over 100% a period has none in reach. Both are flagged on the line.

### The schedule

By the effective interest method (the default), each period's interest expense is the carrying amount at the start of the period times the effective rate, rounded half up to the cent. The amortisation is the interest expense less the coupon: it raises the carrying amount of bonds issued at a discount and lowers it for a premium. The final period takes whatever brings the carrying amount to face, so it absorbs the rounding of the periods before it.

The Series A notes above:

| Period | Coupon date | Opening | Interest | Coupon | Amortisation | Closing |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 Jul 2026 | 92,278.27 | 4,613.91 | 4,000.00 | 613.91 | 92,892.18 |
| 2 | 1 Jan 2027 | 92,892.18 | 4,644.61 | 4,000.00 | 644.61 | 93,536.79 |
| 3 | 1 Jul 2027 | 93,536.79 | 4,676.84 | 4,000.00 | 676.84 | 94,213.63 |
| 9 | 1 Jul 2030 | 98,140.60 | 4,907.03 | 4,000.00 | 907.03 | 99,047.63 |
| 10 | 1 Jan 2031 | 99,047.63 | 4,952.37 | 4,000.00 | 952.37 | 100,000.00 |

The rate gives 4,952.38 for the last period, which takes 4,952.37, a cent less, to reach face. Bonds issued at a premium work the same way, with the carrying amount falling to face:

```entrypad
bond "Premium notes" face 100,000 coupon 10% yield 8% term 3 years payments annually from 2026-01-01
```

These sell for 105,154.19. Their interest expense is 8,412.34, 8,285.32 and 8,148.15, while the carrying amount falls by 1,587.66, 1,714.68 and 1,851.85 to 100,000.00.

**Straight-line.** ASC 835-30-35-4 allows other methods when their results aren't materially different from the interest method's. With `set bond.amortization straight-line`, the discount or premium is spread evenly over the periods in whole cents, each period taking the amount over the number of periods rounded down and the last taking the rest: 772.17 a period for the Series A notes, and 772.20 in the last, so interest expense is 4,772.17 a period. The `bond-straight-line` hint then fires when any period's straight-line interest differs from the effective interest figure by more than `bond.straightLineTolerance` (1% by default), and names the period that differs most. For the Series A notes that is the last, 3.64% from the effective interest figure of 4,952.37 (the first is 3.43% from 4,613.91).

### Between coupon dates

On a date between coupons, interest accrues pro rata by day count. To a fraction f of the period, the coupon interest is the coupon times f and the amortisation is the period's amortisation times f, each rounded once, and the carrying amount is the opening one plus that amortisation. The fraction comes from `bond.dayCount`: `30/360` (the default, the US corporate bond convention) counts days as Excel's `DAYS360(start, end, FALSE)` does, over 180 days a half year or 360 a year, and `actual/actual` counts calendar days over the calendar days in the coupon period.

Under 30/360 a start on the 31st, or on the last day of February, counts as the 30th, and an end on the 31st counts as the 1st of the next month when the start is before the 30th, and as the 30th otherwise. This follows Microsoft's VBA reference for `DAYS360`; its worksheet help describes an end on the last day of a shorter month differently. Coupon dates on the 1st or the 15th count the same either way.

A coupon period runs from the previous coupon date to the day before its own coupon date. A settlement on a date (a sale between interest dates, or a retirement) takes interest up to that date but not for it, as the market's accrued interest does, so f counts the days from the start of the period to the date. Where the bonds stand on a date, as the visual shows them at the book's end date and `bondAt` gives them, is at the end of that day, so f also counts the date itself: by the end of a period's last day its whole coupon has accrued. On a coupon date the bonds stand just after that coupon, with nothing of the next period accrued yet. `bondAt` with `{ settlement: true }` gives the figures a settlement on the date would take.

Take 1,000,000 of 6% bonds dated 1 January 2026, with a coupon of 30,000.00 on each 1 July and 1 January. Under `actual/actual` the period from 1 July 2026 is 184 days, all accrued by the end of 31 December: the whole 30,000.00. A settlement on 31 December takes 183 of them, 29,836.96. Under 30/360 an end on the 31st counts as the 1st of the next month, so 31 December gives the whole period either way. The period from 1 January ends with 30 June, and by the end of that day 180 days of 180 have accrued, where a settlement on 30 June takes 179, 29,833.33.

**Sold between interest dates.** Bonds can be sold after their date and before the first coupon at par only: `issued` with a price equal to face (or a yield equal to the coupon rate) and no issue costs. A premium or discount between interest dates isn't supported. The buyers pay the interest accrued since the bond's date, and the first coupon's interest expense is the coupon less that accrued interest.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
bond "Mortgage bonds" face 50,000 coupon 6% price 50,000 term 10 years payments semiannually from 2026-01-01 issued 2026-04-01
```

These are sold on 1 April 2026, 90 days of 180 into the first half year under 30/360, so the buyers pay 50,000 × 3% × 90/180 = 750.00 of accrued interest with the price, 50,750.00 in cash. The 1 July coupon of 1,500.00 is then 750.00 of interest expense and 750.00 of the accrued interest paid back. Under `actual/actual` it is 90 days of 181, so 745.86. The `bond.accruedInterest` setting says where the issuer credits it: `interest-payable` (the default) or `interest-expense`.

### Retiring bonds early

A `retire` part retires face before maturity at a price, excluding accrued interest. The gain or loss is the carrying amount of the face retired less the price paid (ASC 470-50-40-2): a gain when the price is less, a loss when it is more.

```entrypad
book "Copperline Fabrication" period 2028-01-01..2028-12-31
bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01 retire 100,000 on 2028-07-01 for 98,000
```

On 1 July 2028, after the fifth coupon, the notes carry 95,670.53, so retiring them for 98,000 is a loss of 2,329.47. Retired instead on 1 September 2028, two months into the sixth period (60 of 180 days), the amortisation to that date is 783.53 × 60/180 = 261.18 and the coupon interest 1,333.33. The notes then carry 95,931.71, interest expense to the date is 1,594.51, and the loss on 98,000 is 2,068.29.

Recorded in one entry, a retirement with the interest owed to its date puts that interest under operating activities and the rest of the cash under financing: in an entry that retires bonds, a discount or premium larger than the entry's interest is written off with the bonds, so it goes with them. Recorded so, the 1 September retirement above shows interest paid of 1,594.51, which includes the 261.18 of amortisation. To show the 1,333.33 of coupon interest alone as interest paid, record the amortisation to the date in an entry of its own first.

A retirement of part of the face takes the same share of the carrying amount on the date, rounded once. The bonds that remain are a proportionate slice of the issue: for the rest of the period they take their share of the period's amortisation and the coupon on their own face, each pro rata and rounded once, and from the next coupon date the schedule carries on from their carrying amount and face at the same effective rate, the final period absorbing any rounding. With straight-line, what is left of the discount or premium is spread again over the periods left. Several `retire` parts are taken in date order.

### Matching the book

`bond-mismatch` compares the book with the schedule's events: the issue, each coupon and each retirement. Each event has a window of entries, as a loan payment does:

- An event's window ends on its date plus the grace days (`bond.graceDays`, 7 by default), or on the day before the next event's date if that comes sooner. Events on the same date share a window.
- It starts the day after the previous event's window ends. The issue's window starts on the issue date.

In each window:

- **At issue**, the bond account's net credits should be the face, the discount and premium accounts' net credits the carrying amount less the face (negative for a discount), and the cash in the entries that record the issue the price less issue costs plus any accrued interest.
- **Interest** recorded is the net debits to the bonds' interest account, so interest accrued at a year end and paid with the next coupon counts once. Which lines count is set out below. With `set bond.accruedInterest interest-expense`, the accrued interest received at issue is expected as a credit in the issue's window, and the whole coupon as interest in the first coupon's.
- **The carrying amount** changes by the net credits to the bond, discount and premium accounts together. That should be the amortisation, less the carrying amount of any face retired.
- **At a retirement**, the gain is the net credits to Gain on Extinguishment of Debt less the net debits to Loss on Extinguishment of Debt.

An event is compared only once its window has closed by the book's latest entry, and only when its window starts within the book's period; closing entries are left out. One account can't tell two instruments apart, so the carrying amount is compared only for bonds whose three accounts no other bond uses, and the gain or loss only when no other bond retires any.

Interest is the bonds' in one of two ways:

- **In an interest account of their own**, named with an `interest` part (other than Interest Expense) that no other bond, loan or finance lease names, every line counts. An operating lease records a single lease cost rather than interest, so it doesn't share an account, and nor does a short-term lease kept off the balance sheet. A lease's type is the one it is drawn and checked as: the type its line states, or else the classification tests.
- **In Interest Expense, or an account another instrument also names**, only the interest lines of the bonds' own entries count: those that also post to Bonds Payable, the discount or the premium. A bank loan's interest paid from cash is left out. Interest is then compared at issue and in windows with amortisation to record, so record each coupon's interest and amortisation in one entry. The coupon on bonds at par posts to nothing but cash or Interest Payable, so in the shared account their interest isn't compared; give them an `interest` account of their own to have it compared.

This book follows the Series A notes' schedule for 2026, with the coupon on 1 July, and the interest for the second half year accrued at 31 December for the coupon due on 1 January:

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01

Jan 1 Issue the Series A notes [financing]
  Cash                         92,278.27
  Discount on Bonds Payable     7,721.73
    Bonds Payable             100,000.00

Jul 1 Pay the coupon [operating]
  Interest Expense              4,613.91
    Discount on Bonds Payable     613.91
    Cash                        4,000.00

Dec 31 Accrue interest [adjusting]
  Interest Expense              4,644.61
    Discount on Bonds Payable     644.61
    Interest Payable            4,000.00
```

Had the 1 July entry recorded 4,600.00 of interest and 600.00 of amortisation, the hint would say that the schedule has $4,613.91 of interest expense for the coupon due 1 July 2026, and that the book records $4,600.00 in Interest Expense for it. Its fix changes the interest to the scheduled amount and moves the discount line with it. A coupon not recorded by the end of its window gets a fix that adds the scheduled entry, and an issue or a retirement recorded in one entry that differs gets a fix that rewrites the entry to match the schedule.

### The visual

`show bond` draws the bond schedule visual, `BondSchedule` from `@entrypad/pack-intermediate/react`, starting on the first bond in the file or the one its option names; with several bonds, a menu picks another.

```entrypad
bond "Premium notes" face 100,000 coupon 10% yield 8% term 3 years payments annually from 2026-01-01
show bond: Premium notes
```

The visual shows the carrying amount from the issue price to face at maturity, with face as a dashed line and each retirement as a step down labelled with its gain or loss. Below that are the coupon against interest expense in each period, the gap between them being the amortisation, and the schedule as a table. Above the chart are the price as a percentage of face, the discount or premium, the effective rate and the total interest cost, and, at the end of the book's end date (or of the latest entry's date while stepping through the book), the carrying amount and the coupon interest accrued since the last coupon date. A switch shows the schedule by either method; with straight-line, the effective interest figures are drawn as dashed outlines over the bars.

The handles are the yield (or, on a line with a price, the price, at the start of the line), the coupon rate, the term at maturity, and a marker for each retirement on a track under the time axis. The yield and coupon move in steps of `bond.rateStep`, the term a year at a time (or a coupon period, for a term that isn't a whole number of years), and a retirement a month at a time; dragged to maturity, a retirement is removed. The open marker at maturity adds a retirement of the face still outstanding, priced at its carrying amount on the date, so that it shows no gain or loss until its price is changed. Every handle can be reached with Tab and moved with the arrow keys, with Shift for ten steps (a year, for a retirement). A click on a handle shows buttons that step it: minus and plus, or left and right arrows for a retirement. A drag rewrites only the value it changes in the bond line. Bonds sold between interest dates keep their price, yield and coupon, since they are read at par only, and a screen reader gets the schedule as a table.

### On the statement of cash flows and the balance sheet

A zero-coupon bond pays its interest only at maturity. ASC 230-10-45-17(d) makes the part of the repayment attributable to the interest accreted on the discount an operating cash outflow, interest paid, and 45-15(b) the part attributable to the principal a financing one. The pack names each zero-coupon bond (a `coupon 0%` line) whose bond and discount accounts no other bond uses, and the statement of cash flows splits its repayment so: the interest the discount's amortisation has accreted is interest paid, and the rest, what the bonds raised, is financing. By the indirect method the accretion is "Interest accreted on zero-coupon bonds" and the interest paid out of it "Accreted interest paid on zero-coupon bonds". ASC 230 forbids splitting the repayment of any other bond issued at a discount, so a bond with a coupon is repaid as financing in full. A bond whose coupon is insignificant beside its yield is treated as a zero-coupon bond by US GAAP too, but where that line falls is a judgement, so record its accreted interest's part of the repayment in an entry of its own tagged `operating`.

```entrypad
book "Copperline Fabrication" period 2027-01-01..2028-12-31
bond "Zero notes" face 100,000 coupon 0% yield 6% term 2 years payments annually from 2027-01-01

2027-01-01 Issue the zero notes   [financing]
  Cash 89,000
  Discount on Bonds Payable 11,000
      Bonds Payable 100,000

2027-12-31 Accrete the discount   [adjusting]
  Interest Expense 5,340
      Discount on Bonds Payable 5,340

2028-12-31 Accrete the discount   [adjusting]
  Interest Expense 5,660
      Discount on Bonds Payable 5,660

2028-12-31 Repay the zero notes at maturity
  Bonds Payable 100,000
      Cash 100,000
```

The repayment of 100,000 is 11,000 of interest paid, under operating activities, and 89,000 under financing activities.

Bonds that mature within 12 months after the balance sheet date are a current liability: ASC 210-10-45-9 counts serial maturities of long-term debt due within a year among current liabilities, and Regulation S-X 5-02.20 lists the current portion of long-term debt there. The balance sheet shows their carrying amount, the face less the discount or plus the premium still on the books, under current liabilities as "Current portion of long-term debt", the line a loan's current portion is on. As with the comparisons above, only bonds whose bond, discount and premium accounts no other bond uses are moved. Refinancing on a long-term basis, which can keep maturing debt noncurrent, isn't modelled. The move is presentation only, and with `balanceSheet.splitBalances` off the bonds stay under long-term liabilities.

### Cross-checking in Excel or Google Sheets

With the face in B1, the coupon rate in B2, the yield in B3, the coupons a year in B4, the number of periods in B5 and the carrying amount after issue costs in B6:

| Figure | Formula |
| --- | --- |
| Price | `=ROUND(PV(B3/B4, B5, -B1*B2/B4, -B1), 2)` |
| Effective annual rate from a price and costs | `=RATE(B5, B1*B2/B4, -B6, B1) * B4` |
| Interest expense in a period | `=ROUND(opening * B3/B4, 2)` |
| Straight-line amortisation | `=ROUNDDOWN((B1 - B6)/B5, 2)`, the last period taking the rest |
| 30/360 days | `=DAYS360(start, end, FALSE)` |

`RATE` iterates in floating point and agrees with the effective rate to far better than 0.01% a year; the schedule uses the exact rate.

## Deferred tax

A `deferred-tax` block works out income taxes for one tax jurisdiction over a run of calendar years, following ASC 740: taxable income and current tax, the deferred tax on each temporary difference, and deferred tax expense, with the effect of a change in an enacted rate shown on its own.

```entrypad
deferred-tax "Copperline Fabrication" years 2026..2029
pretax-income 200,000 200,000 200,000 200,000
rate 21%
rate 25% from 2028 enacted 2026
difference "Depreciation" 90,000 60,000 30,000 0
show deferred-tax
```

| Line | What it says |
| --- | --- |
| `deferred-tax "<Name>" years <first>..<last>` | Starts the block. The name is required, in double quotes; the years run from the first to the last, at most 50 of them. |
| `pretax-income <amount per year>` | Pretax financial income for each year. Required. A negative amount is a pretax loss. `book` in place of an amount takes the year's income before income taxes from the book in the same file (see below). |
| `rate <percent> [from <year>] [enacted <year>]` | An enacted tax rate, from 0% to 100%. One line without `from` is required: the rate for every year. A line with `from` applies from that year on; with `enacted` as well, it is known only from the end of the year it is enacted in. |
| `difference "<Name>" <balance per year> [opening <amount>]` | A temporary difference's cumulative balance at each year end: positive for a taxable difference (an amount that will be taxable later, so a deferred tax liability), negative for a deductible one. `opening` is the balance before the first year, 0 if left out. |
| `depreciation "<Asset>" tax <method>` | A temporary difference worked out from the book's `asset` line of that name and a tax depreciation method (see below). |
| `nondeductible "<Name>" <amount per year>` | A permanent difference added to taxable income, such as fines. |
| `tax-exempt "<Name>" <amount per year>` | A permanent difference taken off taxable income, such as municipal bond interest. |
| `valuation-allowance <amount per year> [opening <amount>]` | The valuation allowance at each year end. Optional; 0 if left out. |
| `accounts ...` | Optional: the accounts the block's figures belong in (see "Matching the book"). |

Every list gives one amount per year. Amounts are read as in entries (commas, cents, `$`, and `k` when `parsing.thousandsSuffix` is on), and a minus sign or parentheses make a balance negative; nondeductible and tax-exempt amounts and the allowance can't be negative. The lines can be indented and come in any order, and the block ends at the next blank line or directive. None of its words is a core directive, which is why the line that links an asset starts with `depreciation`: a line starting with `asset` would end the block.

### What the block works out

For each year:

| Figure | Worked out as |
| --- | --- |
| Taxable income | Pretax income, plus nondeductible items, less tax-exempt items, less the change in each temporary difference's balance over the year |
| Current tax | Taxable income, less any loss carried forward and used in the year, times the year's rate as enacted by the year end, rounded to the cent once; nothing in a year with a loss (see "Losses and the valuation allowance") |
| A difference's deferred tax | Each part of its year-end balance times the rate enacted for the year that part reverses in (see "Scheduling the reversals"), added up exactly and rounded to the cent once |
| Gross deferred tax liability | The positive deferred taxes added up |
| Gross deferred tax asset | The negative deferred taxes added up, and the deferred tax on any loss carried forward |
| Net deferred tax | The liability less the asset, plus the allowance: positive is a net liability, presented as noncurrent (ASU 2015-17) |
| Deferred tax expense | The change in the liability, less the change in the asset, plus the change in the allowance |
| Total tax expense | Current plus deferred; the effective rate is total tax expense over pretax income, shown to 0.01% |

Each difference's deferred tax is rounded once and deferred tax expense is the change in the rounded balances, so the expense and the balances agree to the cent with no footing step. Deferred tax expense is shown in three parts: the effect of rate changes (see below), the change in the valuation allowance, and the rest, the origination and reversal of temporary differences.

For the block above: in 2026 the company deducts 90,000 more for tax than for its books, so taxable income is 200,000 less 90,000, 110,000, and current tax at 21% is 23,100.00. The 90,000 reverses 30,000 a year: in 2027 at 21%, and in 2028 and 2029 at the 25% enacted in 2026. That is 6,300 + 7,500 + 7,500 = 21,300.00 of deferred tax liability, so total tax expense is 44,400.00, an effective rate of 22.20%.

| Year | Taxable income | Current tax | Deferred tax liability | Deferred tax expense | Total tax expense | Effective rate |
| --- | --- | --- | --- | --- | --- | --- |
| 2026 | 110,000.00 | 23,100.00 | 21,300.00 | 21,300.00 | 44,400.00 | 22.20% |
| 2027 | 230,000.00 | 48,300.00 | 15,000.00 | (6,300.00) | 42,000.00 | 21.00% |
| 2028 | 230,000.00 | 57,500.00 | 7,500.00 | (7,500.00) | 50,000.00 | 25.00% |
| 2029 | 230,000.00 | 57,500.00 | 0.00 | (7,500.00) | 50,000.00 | 25.00% |

The 25% rate was enacted before any balance existed, so no rate change effect appears in any year.

Deferred tax expense moves the deferred tax accounts and no cash, so by the indirect method the statement of cash flows adds it back as one adjustment, "Deferred income taxes".

### Enacted rates

The rate for a year, as known at a year end, comes from the rate lines enacted by then (a line with no `enacted` is known from the start). Of those whose `from` is at or before the year (a line with no `from` counts for every year), the one with the latest `from` applies; a tie goes to the later `enacted`, then to the line written later. Current tax uses each year's rate as known at its own end, and a deferred tax balance measures each reversal at the rate for its year as known at the balance sheet date.

A rate change is recognised in full in the year it is enacted, in income from continuing operations (ASC 740-10-45-15). The block remeasures each difference's deferred tax at the end of the year before at the rates known at the end of the year of enactment, and shows the difference as the rate change part of deferred tax expense. A rate enacted after the year it applies from would be retroactive, which isn't modelled, so such a line is flagged.

```entrypad
deferred-tax "Warranty and depreciation" years 2026..2028
pretax-income 100,000 120,000 90,000
rate 21%
rate 25% from 2027 enacted 2027
difference "Warranty reserve" -10,000 -14,000 -6,000
difference "Depreciation" 20,000 30,000 25,000
nondeductible "Fines" 2,000 0 0
tax-exempt "Municipal bond interest" 1,000 1,000 1,000
valuation-allowance 0 1,000 0
```

| Year | Taxable income | Current tax | Liability | Asset | Allowance | Deferred tax expense | Of which rate change | Total | Effective rate |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026 | 91,000.00 | 19,110.00 | 4,200.00 | 2,100.00 | 0.00 | 2,100.00 | 0.00 | 21,210.00 | 21.21% |
| 2027 | 113,000.00 | 28,250.00 | 7,500.00 | 3,500.00 | 1,000.00 | 2,900.00 | 400.00 | 31,150.00 | 25.96% |
| 2028 | 86,000.00 | 21,500.00 | 6,250.00 | 1,500.00 | 0.00 | (250.00) | 0.00 | 21,250.00 | 23.61% |

In 2027 the new rate remeasures the balances at the end of 2026 by 4 percentage points: 20,000 × 4% less 10,000 × 4% is 400.00. The rest of 2027's deferred tax expense is the 1,000.00 increase in the allowance and 1,500.00 of origination and reversal.

### Scheduling the reversals

A balance at a year end reverses first in, first out. The balance is the oldest layer of the difference; a later increase adds a newer layer on top of it, and every later fall in the balance comes off the oldest layers first. So a balance of 100 followed by 150, 120 and then 0 reverses 30 in the year the balance falls to 120 and the other 70 in the year it reaches 0, while the 50 added in between reverses last. A fall bigger than what is left of the balance takes all of it, and a balance that changes sign reverses in full in the year it does. Whatever is left after the last year listed reverses in the year after it.

The timing matters when the rate differs between the years the balance reverses in:

```entrypad
deferred-tax "Fixtures and tooling" years 2026..2029
pretax-income 100,000 100,000 100,000 100,000
rate 21%
rate 30% from 2029 enacted 2026
difference "Depreciation" 10,000 15,000 12,000 0
```

At the end of 2026 the 10,000 is the oldest layer. The balance rises to 15,000 in 2027, which reverses nothing, then falls by 3,000 in 2028, which comes off the 10,000 at 21%, and the other 7,000 reverses in 2029 at 30%. Its deferred tax liability is 630 + 2,100 = 2,730.00.

| Year | Taxable income | Current tax | Deferred tax liability | Deferred tax expense | Total tax expense | Effective rate |
| --- | --- | --- | --- | --- | --- | --- |
| 2026 | 90,000.00 | 18,900.00 | 2,730.00 | 2,730.00 | 21,630.00 | 21.63% |
| 2027 | 95,000.00 | 19,950.00 | 4,230.00 | 1,500.00 | 21,450.00 | 21.45% |
| 2028 | 103,000.00 | 21,630.00 | 3,600.00 | (630.00) | 21,000.00 | 21.00% |
| 2029 | 112,000.00 | 33,600.00 | 0.00 | (3,600.00) | 30,000.00 | 30.00% |

With a single rate the schedule makes no difference, since every reversal is measured at the same rate. First in, first out is the method the block uses. ASC 740 doesn't prescribe one: it asks for a method that is systematic and logical and applied consistently, so others, such as reversing the newest layers first, are acceptable too.

### Linking to the book's assets

A `depreciation` line works a difference out from an `asset` line in the same file and a tax method, instead of listing its balances:

```entrypad
asset "Press brake" account Equipment cost 50,000 life 5 years from 2026-01-01

deferred-tax "Press brake" years 2026..2031
pretax-income 80,000 85,000 90,000 95,000 100,000 105,000
rate 21%
depreciation "Press brake" tax macrs 5-year
```

| Method | Tax depreciation |
| --- | --- |
| `macrs 3-year`, `macrs 5-year`, `macrs 7-year`, `macrs 10-year` | The cost times each tax year's MACRS percentage (half-year convention), each year rounded half up to the cent and the last taking what is left, so the total is the cost |
| `straight-line <n> years` | The cost over n calendar years, each rounded down to the cent and the last taking what is left |
| `double-declining <n> years` | Each year, twice the straight-line rate (2 ÷ n) of the tax basis left at its start, rounded half up; the last year takes the basis down to zero |
| a list of amounts, such as `tax 30,000 12,000 8,000` | The amounts as written, one per calendar year; they can't add up to more than the cost. Bonus depreciation and section 179 are entered this way |

Tax years are calendar years, starting with the year the asset is placed in service, and tax depreciation takes no account of salvage. The half-year convention applies whatever the month placed in service; the mid-quarter convention and 15- and 20-year property are out of scope (list their amounts instead). The MACRS percentages the block uses:

| Tax year | 3-year | 5-year | 7-year | 10-year |
| --- | --- | --- | --- | --- |
| 1 | 33.33% | 20.00% | 14.29% | 10.00% |
| 2 | 44.45% | 32.00% | 24.49% | 18.00% |
| 3 | 14.81% | 19.20% | 17.49% | 14.40% |
| 4 | 7.41% | 11.52% | 12.49% | 11.52% |
| 5 | | 11.52% | 8.93% | 9.22% |
| 6 | | 5.76% | 8.92% | 7.37% |
| 7 | | | 8.93% | 6.55% |
| 8 | | | 4.46% | 6.55% |
| 9 | | | | 6.56% |
| 10 | | | | 6.55% |
| 11 | | | | 3.28% |

The balance at each year end is the asset's cumulative tax depreciation less its cumulative book depreciation, which is the book's carrying amount less the tax basis. Book depreciation is the asset's own schedule, the one `show schedule` draws, month by month and added up by calendar year, so it follows `schedules.firstMonth` and `schedules.fiscalYearStart` (each fiscal year takes its share of the cost, with the cents in its last month). The years known for the reversals run to the end of both schedules, and a salvage value left on the book side stays as a taxable balance that reverses in the year after them.

The press brake's book schedule takes 10,000.00 a year, 833.33 a month with 833.37 in December, while MACRS takes 10,000.00, 16,000.00, 9,600.00, 5,760.00, 5,760.00 and 2,880.00. The difference is 0.00, 6,000.00, 5,600.00 and 1,360.00 at the ends of 2026 to 2029, turns deductible at (2,880.00) at the end of 2030, when book depreciation continues after most of the tax depreciation is taken, and is gone at the end of 2031:

| Year | Pretax income | Taxable income | Current tax | Liability | Asset | Deferred tax expense | Total tax expense |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026 | 80,000.00 | 80,000.00 | 16,800.00 | 0.00 | 0.00 | 0.00 | 16,800.00 |
| 2027 | 85,000.00 | 79,000.00 | 16,590.00 | 1,260.00 | 0.00 | 1,260.00 | 17,850.00 |
| 2028 | 90,000.00 | 90,400.00 | 18,984.00 | 1,176.00 | 0.00 | (84.00) | 18,900.00 |
| 2029 | 95,000.00 | 99,240.00 | 20,840.40 | 285.60 | 0.00 | (890.40) | 19,950.00 |
| 2030 | 100,000.00 | 104,240.00 | 21,890.40 | 0.00 | 604.80 | (890.40) | 21,000.00 |
| 2031 | 105,000.00 | 102,120.00 | 21,445.20 | 0.00 | 0.00 | 604.80 | 22,050.00 |

With one rate, total tax expense here is exactly pretax income times 21%. In other cases it can be a cent out, since each figure is rounded once on its own.

### Pretax income from the book

`book` in place of an amount takes income before income taxes from the book's income statement. It can stand only for the year the book's `period` ends in, and the file needs a `book` line with a period.

### Losses and the valuation allowance

A year with negative taxable income has a net operating loss. It pays no current tax and gets no refund: the loss is carried forward and used against later years' taxable income, and the deferred tax on what is left of it is part of the gross deferred tax asset. The block follows section 172 of the Internal Revenue Code:

- A loss arising in a tax year beginning after 31 December 2017 is carried forward to each later year with no time limit (section 172(b)(1)(A)(ii)(II)). It is carried back only in the cases section 172(b)(1)(B) to (D) list, which the block doesn't model.
- In a tax year beginning after 31 December 2020, losses arising in tax years beginning before 1 January 2018 offset that year's taxable income in full (section 172(a)(2)(A)). Later losses offset at most 80% of the income left after them (section 172(a)(2)(B)). Earlier years have no such limit (section 172(a)(1)).
- Losses are used in the order they arose, oldest first (section 172(b)(2)).

The 80% is the `deferredTax.lossLimit` setting, and 100% removes the limit. Each year's use is rounded down to the cent, so it never goes over the limit. Taxable income in the tables is before any loss is used, and current tax is on what is left after it. A block that loses 100,000 in 2016 and 200,000 in 2018 and has taxable income of 150,000 in 2021 uses all of the 2016 loss in 2021, and 40,000 of the 2018 loss (80% of the 50,000 left), so 10,000 is taxed.

The block leaves out the carrybacks: two years for farming losses and for insurance companies other than life insurers (section 172(b)(1)(B) and (C)), and the five years given to losses arising in 2018, 2019 and 2020 by the CARES Act (section 172(b)(1)(D)). It also leaves out a carryforward from before the block's first year, and the 20 years to which a loss arising before 2018 can be carried (section 172(b)(1)(A)(ii)(I)): the block carries such a loss forward without a time limit, as it does a later one.

The deferred tax asset on the carryforward at a year end measures each part at the rate for the year it is expected to be used in: the block's later years use it as far as their taxable income allows, and whatever is left after the last year is used in the year after.

```entrypad
deferred-tax "Startup loss" years 2026..2029
pretax-income -100,000 50,000 60,000 90,000
rate 21%
rate 25% from 2028 enacted 2026
```

The company loses 100,000 in 2026 and pays no tax. Its later years use the loss 40,000 in 2027 (80% of 50,000), 48,000 in 2028 and the last 12,000 in 2029, so at the end of 2026 the asset is 40,000 × 21% + 60,000 × 25% = 23,400.00, a benefit of that much in 2026's tax expense. As the loss is used, the asset unwinds, and each year's total tax expense comes back to its pretax income times its rate:

| Year | Taxable income | Loss used | Loss carried forward | Current tax | Deferred tax asset | Deferred tax expense | Total tax expense | Effective rate |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026 | (100,000.00) | 0.00 | 100,000.00 | 0.00 | 23,400.00 | (23,400.00) | (23,400.00) | 23.40% |
| 2027 | 50,000.00 | 40,000.00 | 60,000.00 | 2,100.00 | 15,000.00 | 8,400.00 | 10,500.00 | 21.00% |
| 2028 | 60,000.00 | 48,000.00 | 12,000.00 | 3,000.00 | 3,000.00 | 12,000.00 | 15,000.00 | 25.00% |
| 2029 | 90,000.00 | 12,000.00 | 0.00 | 19,500.00 | 0.00 | 3,000.00 | 22,500.00 | 25.00% |

The valuation allowance is entered by hand, as its balance at each year end: whether it is more likely than not that a deferred tax asset will be realised, the carryforward's included, is a judgement the block doesn't make. A `deferred-tax-allowance` warning flags a year whose allowance is above the gross deferred tax asset it reduces. A block whose figures come to more than $90,071,992,547,409.91, the most Entrypad can show exactly, is flagged `deferred-tax-too-large`, and the visual says so instead of drawing it.

### Matching the book

`deferred-tax-mismatch` compares the book with the block for the block year the book's `period` ends in. It compares the book's balances at the period end in the deferred tax liability, deferred tax asset and valuation allowance accounts with the block's gross liability, gross asset and allowance, and the book's income tax expense for the period (closing entries left out) with total tax expense. A book with no entries isn't compared, and neither is a book whose year two blocks cover with an account in common.

The balance sheet presents deferred tax as one net noncurrent figure (ASU 2015-17), and a book can keep it that way, in one account. So when the book has a balance in only one of the three accounts and the gross figures differ, that account is compared with the block's net figure (the liability less the asset, plus the allowance) instead, and a book whose one account holds the net figure isn't flagged. When that account's balance is its own gross figure, the book is read as keeping the gross accounts and the others are reported as not recorded yet.

A book that keeps the gross accounts still shows one net figure on its balance sheet. When it has a balance in both Deferred Tax Asset and Deferred Tax Liability, the asset, its valuation allowance and the liability are offset on one line: "Deferred tax liability, net" under long-term liabilities when the liability is the larger, and "Deferred tax asset, net" under other assets otherwise. A book with an asset of 2,100 and a liability of 4,200 shows a net liability of 2,100. The accounts, the trial balance and the statement of cash flows keep the gross figures, and with `balanceSheet.splitBalances` off the balance sheet shows them too. The pack sees only the book's own accounts, so it offsets them all together, as one tax-paying component in one jurisdiction.

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31

Dec 31 Jobs billed for the year
  Accounts Receivable 200,000
    Sales Revenue

Dec 31 Current income taxes   [adjusting]
  Income Tax Expense 23,100
    Income Taxes Payable

deferred-tax "Copperline Fabrication" years 2026..2029
pretax-income book 200,000 200,000 200,000
rate 21%
rate 25% from 2028 enacted 2026
difference "Depreciation" 90,000 60,000 30,000 0
```

Here the book records current tax but no deferred tax, so the hint says that at December 31, 2026 the deferred tax liability is $21,300.00 and the book's Deferred Tax Liability shows $0.00, and that income tax expense for 2026 is $44,400.00 against the $23,100.00 the book shows. Its fix adds one entry on the period's last day that moves each account to the block's figure: here a debit of 21,300.00 to Income Tax Expense and a credit of 21,300.00 to Deferred Tax Liability. Anything the entry would leave unbalanced goes to Income Taxes Payable, as current tax not yet recorded. For a book that keeps one net account, the hint gives the net figure and the fix moves that one account to it.

The accounts default to Deferred Tax Liability, Deferred Tax Asset, Valuation Allowance for Deferred Tax Assets, Income Tax Expense and Income Taxes Payable. An `accounts` line can name others with any of the parts `liability`, `asset`, `allowance`, `expense` and `payable`, such as `accounts liability Deferred Income Taxes` for an account the book's `account` lines add. The part words are read only in lower case, since every default account's name holds one; a name that holds one of them in lower case goes in double quotes. Each must be an account of the right type (an asset for `asset` and `allowance`, a liability for `liability` and `payable`, an expense for `expense`), and one that isn't in the chart is kept as written and flagged as an unknown account.

### The visual

`show deferred-tax` draws the `DeferredTax` visual for the block above it, or for a block named in its option, as in `show deferred-tax: Press brake`. From the top:

- **Tax rates**: the rate each year's current tax uses, with a handle for the base rate and a marker for each rate change, labelled with its first year and the year it was enacted.
- **Book against tax depreciation**, for a linked asset: the two as step lines, the gap between them shaded as the difference originates and then reverses.
- **Temporary differences**: each difference's balance at each year end as a bar, taxable above the line and deductible below.
- **From pretax to taxable income**: for each year, pretax income, the permanent differences, the change in the temporary differences and taxable income, with current tax under the year.
- **Deferred tax balances**: the gross liability, the allowance and the gross asset at each year end, with the net marked, and a grid of how the balances at one year end reverse: a row for each difference, a column for each later year, and in each cell the amount reversing and the rate that measures it. The buttons above the visual pick the year end. A row's cells are footed by largest remainder so they add up to the difference's deferred tax.
- **Tax expense**: current and deferred tax stacked for each year, the rate change part outlined, with the effective rate under the year.
- A table of the figures for each year, and every figure in a table for screen readers.

The base rate handle moves up or down. A rate change marker moves up or down for its rate and across the years for its `from` year (never before the year it was enacted). Each year's pretax income bar (except one taken from the book) and valuation allowance bar move up or down; dragging an allowance in a block with none adds a `valuation-allowance` line. Every drag has a keyboard equivalent: Tab to a handle and press the arrow keys, Shift for ten steps; on a rate change marker, left and right move its year. A click on a handle shows minus and plus buttons; a rate change marker also gets left and right arrows for its year. Rates move in steps of `deferredTax.rateStep`, and a drag rewrites only the value it changes in the block's text.

### Cross-checking in Excel or Google Sheets

With a year's taxable income in B1 and its rate in B2, current tax is `=ROUND(B1*B2, 2)`. With one difference's reversals in C1:Cn and the rate for each reversal year, as enacted at the year end, in D1:Dn, its deferred tax is `=ROUND(SUMPRODUCT(C1:Cn, D1:Dn), 2)`. The effective rate is `=ROUND(total/pretax, 4)`, and a MACRS amount is `=ROUND(cost*percentage, 2)`, the last year taking the rest.

## Revenue from contracts

A `contract` block describes one contract with a customer under ASC 606: its price, its performance obligations with their standalone selling prices, any variable consideration, and what has been billed and collected. Deciding that there is a contract and which promises are distinct performance obligations (steps 1 and 2 of the standard) is the accountant's judgement, written as the block's lines. Entrypad does steps 3 to 5, the transaction price, its allocation and the revenue recognised, and works out the contract asset or contract liability at any date. Like the other blocks, it posts nothing.

```entrypad
contract "Boat and mooring" price 32,500 from 2026-03-01
obligation "Boat" ssp 30,000 at 2026-03-01
obligation "Mooring" ssp 5,000 over 2026-03-01..2027-02-28
bill 32,500 on 2026-03-01
show contract
```

This is PwC's example RR 5-1: a boat sold with a year's mooring for 32,500, when the two would sell for 35,000 separately.

| Line | What it says |
| --- | --- |
| `contract "Boat and mooring" price 32,500 from 2026-03-01` | Starts the block: the name in double quotes, the fixed consideration, and optionally the contract's inception. Without `from`, the inception is the earliest date in the block. |
| `obligation "Boat" ssp 30,000 at 2026-03-01` | A performance obligation, its standalone selling price (`ssp`), and when it is satisfied: `at` a date, `over` a range of dates, or by `progress` (below). `ssp residual` takes the residual approach. An optional `account` part names the revenue account, which is Sales Revenue otherwise. |
| `variable "Bonus" 5,000 80%` | Variable consideration: the possible amounts and how likely each is (below). |
| `bill 32,500 on 2026-03-01` | An invoice, or any other unconditional right to payment. |
| `collect 32,500 on 2026-03-20` | Cash received from the customer, whether billed yet or not. |
| `contract-asset`, `contract-liability`, `receivable` | Optional lines naming the accounts the contract's balances are kept in, as in `contract-liability Deferred Revenue`. The defaults are Contract Asset, Contract Liability and Accounts Receivable. |

The lines below the contract line come in any order, up to the next blank line or directive. Amounts are read as in entries. Dates are written in full, in any form an entry accepts (`2026-03-01`, `3/1/2026` or `Mar 1, 2026`), and a drag writes them back as ISO dates. A block that can't be read is flagged at the line and part at fault, and nothing is drawn from it. The reader refuses likelihoods that don't add up to 100% (or a single outcome at 100%), more than one `ssp residual`, a residual selling price of zero or less, progress that falls or goes above 100%, a `to` naming an obligation the contract doesn't have, and an `over` range that ends before it starts.

### The transaction price

The transaction price is the fixed price plus the amount included for each `variable` line. A line lists the outcomes it can lead to, each an amount and its likelihood:

```entrypad
contract "Riverside canopy" price 100,000 from 2026-07-01
variable "Completion bonus" 50,000 60% 45,000 30% 40,000 10%
obligation "Canopy" ssp 147,500 progress 30% at 2026-12-31, 80% at 2027-06-30, 100% at 2027-09-30
bill 50,000 on 2026-10-01
bill 50,000 on 2027-04-01
bill 47,500 on 2027-10-01
```

With more than one outcome the likelihoods must add up to 100%. A single outcome, such as `variable "Bonus" 5,000 80%`, means that amount at 80% and nothing otherwise. Amounts are zero or more: a rebate, refund or penalty that reduces the price isn't modelled.

ASC 606-10-32-8 allows two ways to estimate the amount, and asks for whichever better predicts it. It isn't a policy choice.

- **Expected value**: the sum of each amount times its likelihood, worked out exactly and rounded to the cent once.
- **Most likely amount**: the outcome with the highest likelihood, the larger amount on a tie.

By default (`revenue.variableMethod` set to `auto`) Entrypad uses the most likely amount when there are two outcomes, a single listed outcome and nothing counting as two, and the expected value when there are more. A line can name its method with `method expected-value` or `method most-likely`, and the setting can change the default for the file. The `contract-variable-method` hint flags a line whose own method differs from the one its outcomes suggest, as a prompt to check that it predicts better.

The canopy's bonus has three outcomes, so its expected value is used: 50,000 × 60% + 45,000 × 30% + 40,000 × 10% = 47,500, and the transaction price is 147,500. These are the outcomes of PwC's example RR 4-1.

The constraint on variable consideration (ASC 606-10-32-11) is a judgement about whether a significant reversal is probable, so Entrypad doesn't compute it. `constrain <amount>` records it: the amount included is the estimate or the constraint, whichever is lower, and the visual shows both.

```entrypad
contract "Fleet maintenance" price 24,000 from 2026-01-15
obligation "Maintenance" ssp 24,000 over 2026-01-15..2027-01-14
variable "Uptime bonus" 3,000 50% 1,500 30% 0 20% constrain 1,000
bill 6,250 on 2026-01-15
bill 6,250 on 2026-04-15
bill 6,250 on 2026-07-15
bill 6,250 on 2026-10-15
```

The bonus's expected value is 1,950.00, of which 1,000.00 is included, so the transaction price is 25,000.00.

### Allocation

The transaction price is allocated to the obligations in proportion to their standalone selling prices. Each obligation's share is the price times its selling price over the total of the selling prices, an exact fraction. The shares are then rounded down to the cent, and the cents left over go one at a time to the shares that rounding down cut the most, so they add up to the transaction price exactly. On a tie the larger share takes the cent, and then the earlier line.

The boat and mooring share 32,500 as 32,500 × 30,000 / 35,000 = 27,857.142857, so 27,857.14, and 32,500 × 5,000 / 35,000 = 4,642.857143, so 4,642.86. They add up to 32,500.00 without any adjustment (PwC rounds them to 27,857 and 4,643). Three workshops sold for 10,000, each with a selling price of 4,000, show the footing at work:

```entrypad
contract "Workshop series" price 10,000 from 2026-09-01
obligation "Workshop 1" ssp 4,000 at 2026-09-15
obligation "Workshop 2" ssp 4,000 at 2026-10-15
obligation "Workshop 3" ssp 4,000 at 2026-11-15
bill 10,000 on 2026-09-01
collect 10,000 on 2026-09-30
```

Each share is 3,333.3333, which rounds to 3,333.33 three times and leaves a cent over. The shares are equal, so the earliest line takes it: 3,333.34, 3,333.33 and 3,333.33.

An obligation whose selling price is highly variable or uncertain can take `ssp residual` (ASC 606-10-32-34(c)). Its selling price is the transaction price less the other obligations' selling prices, and less any variable consideration allocated elsewhere with `to`. At most one obligation can be residual, and its selling price must come out above zero.

Variable consideration that relates to particular obligations (ASC 606-10-32-40) is allocated to them alone with `to "<Obligation>"`, or `to "<Obligation>", "<Obligation>"` for several, split between them by their selling prices in the same way. Everything else, the price and any variable consideration without `to`, is shared by all the obligations.

```entrypad
contract "Shop software" price 100,000 from 2026-07-01
obligation "License" ssp residual at 2026-07-01
obligation "Installation" ssp 10,000 at 2026-07-15
obligation "Support" ssp 20,000 over 2026-07-01..2027-06-30
variable "Go-live bonus" 6,000 85% to "Installation"
bill 100,000 on 2026-07-01
bill 6,000 on 2026-07-15
```

The bonus has two outcomes, 6,000 or nothing, so the most likely amount is used: 6,000, all of it to the installation. The licence's residual selling price is 100,000 - 10,000 - 20,000 = 70,000, so the 100,000 is allocated 70,000.00, 10,000.00 and 20,000.00, and the installation's 16,000.00 includes the bonus.

### Recognition

Revenue to a date is worked out on the cumulative amount and rounded once, and each period's revenue is the change in it, so the periods always add up to the allocation.

- **At a point in time** (`at <date>`): the whole allocation on that date.
- **Over time** (`over <start>..<end>`): evenly by days, both ends included. The allocation times the days from the start to the date over the days in the range. With `revenue.overTimeBasis` set to `months`, each month of the range gets an equal share instead, and the month in progress builds its share up over its own days, so revenue still follows the time elapsed (ASC 606-10-25-31). The months are counted from the start date: a range from 15 July has months starting on the 15th, and a range from 31 January has months starting on 28 February and 31 March. The last month runs to the range's end, however short. For a range that starts on the 1st, each calendar month end then has exactly its months' shares, which is the main reason to choose this basis: equal monthly amounts.
- **By measured progress** (`progress 30% at <date>, 80% at <date>, ...`): the allocation times the latest progress measured on or before the date. Progress can stay level or rise, and can't go above 100%.

The mooring runs for 365 days from 1 March 2026, and 306 of them have passed by 31 December 2026: 4,642.86 × 306 / 365 = 3,892.3735, so 3,892.37 has been recognised. By months, 10 of its 12 months have passed by 31 December, so it is 3,869.05. A year of service from 15 March would have 17 of its first month's 31 days behind it at 31 March, so 17/31 of a month's share by then, rather than the whole month.

### Contract balances

A contract's position at a date is the revenue recognised to date less the consideration paid or due to date, as one net figure per contract (ASC 606-10-45-1 to 45-3). A positive position is a contract asset, a negative one a contract liability. The consideration paid or due is the larger of the amount billed and the amount collected, since a contract liability arises when the customer pays or the payment falls due, whichever is earlier (ASC 606-10-45-2). The receivable is the amount billed less the amount collected, and never goes below nil: cash received before a bill is part of the contract liability instead. A date's own bills, collections and points in time count towards it.

```entrypad
contract "Deposit" price 12,000 from 2026-01-01
obligation "Service" ssp 12,000 over 2026-01-01..2026-12-31
collect 12,000 on 2026-01-01
```

This customer pays the year's 12,000 in advance with no bill. By 31 January 2026, 31 of the 365 days have passed, so 1,019.18 has been recognised, and the contract liability is 10,980.82. There is no receivable and no contract asset.

At 31 December 2026 the boat and mooring have earned 27,857.14 + 3,892.37 = 31,749.51 against 32,500.00 billed, a contract liability of 750.49. The canopy moves between the two:

| Date | Progress | Revenue to date | Billed to date | Position |
| --- | --- | --- | --- | --- |
| 31 December 2026 | 30% | 44,250.00 | 50,000.00 | contract liability 5,750.00 |
| 30 June 2027 | 80% | 118,000.00 | 100,000.00 | contract asset 18,000.00 |
| 30 September 2027 | 100% | 147,500.00 | 100,000.00 | contract asset 47,500.00 |
| 1 October 2027 | 100% | 147,500.00 | 147,500.00 | nil |

The workshops' contract liability is 10,000.00 once billed, then 6,666.66, 3,333.33 and nil after each workshop. The shop software has recognised 70,000.00 + 16,000.00 + 10,082.19 = 96,082.19 by 31 December 2026 (184 of the support's 365 days have passed), against 106,000.00 billed, a contract liability of 9,917.81.

To cross-check a contract in Excel or Google Sheets, with the price to allocate in B1 and the selling prices in B2 to Bn:

| Figure | Formula |
| --- | --- |
| An obligation's allocation | `=ROUND(B1*B2/SUM(B$2:B$n), 2)`, then the footing by hand: the cent left over or short goes to the line with the largest remainder |
| Revenue over time by days | `=ROUND(allocation*(MIN(date, end) - start + 1)/(end - start + 1), 2)` |
| Expected value | `=SUMPRODUCT(amounts, likelihoods)` |

### Matching the book

`contract-mismatch` compares the contract with the book at the book's latest month end. That is the end of the book's period when the latest entry falls in the period's last month, so a year that closes on 31 December is compared at 31 December even if its last entry is dated the 28th. Otherwise it is the date of the latest entry when that is the last day of a month, and the last day of the month before it when it isn't.

- The balances of the contract asset and contract liability accounts at that date, the opening balances included, are compared with the contract's position. Each account is compared only when no other contract in the file uses it, since one account can't tell two contracts apart.
- For an obligation that names its own revenue account, used by no other obligation in the file, the revenue in that account in each month the book covers, up to that date, is compared with the revenue the obligation recognises in the month. Closing entries are left out.

```entrypad
book "Harbor Marine" period 2026-01-01..2026-12-31

Mar 1 Sell a boat with a year's mooring
  Accounts Receivable  32,500
    Contract Liability

Mar 1 Deliver the boat
  Contract Liability  27,857.14
    Sales Revenue

Dec 31 Mooring revenue to date   [adjusting]
  Contract Liability  3,800
    Sales Revenue

contract "Boat and mooring" price 32,500 from 2026-03-01
obligation "Boat" ssp 30,000 at 2026-03-01
obligation "Mooring" ssp 5,000 over 2026-03-01..2027-02-28
bill 32,500 on 2026-03-01
```

The book has recognised 3,800 of the mooring by the year end where the contract has 3,892.37, so its contract liability is 842.86, and the hint says: "At December 31, 2026 the Boat and mooring contract is a contract liability of $750.49, and the book shows $842.86 in Contract Liability". When one entry on that date posts to the balance account at fault and to the contract's revenue account, the fix changes it so the balance is right. Otherwise the fix adds an adjusting entry that brings each balance to the contract's position, the difference going to revenue. Neither is offered when the contract's obligations use more than one revenue account. For a month's revenue, the fix changes the one entry that records it, or adds a month-end entry when there is none.

### The visual

`show contract` draws the `ContractRevenue` visual for the contract above it, or for the one its option names, as in `show contract: Boat and mooring`. It sets out the five steps side by side, stacked on a phone: the contract; its obligations, a dot for a point in time and a bar for a range or progress; the transaction price, with any constrained part cut off and labelled; the allocation, each selling price beside the amount allocated on the same scale; and recognition over time, with the cumulative revenue of each obligation, the bills, and a band above the axis for a contract asset or below it for a contract liability. Drag a selling price, the price, a point-in-time date, either end of a range, a progress measurement, or a bill's date and amount, and the allocation and balances follow. Every handle also moves with the arrow keys, or with the buttons a click on it shows (left and right arrows for a date, both pairs for a bill), and a drag rewrites only the value it changes in the block's text.

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |
| `lease.timing` | `advance` | When a lease's payments fall in their periods, for a lease line that doesn't say: `advance` or `arrears` |
| `lease.majorPart` | `75%` | A term at or above this share of the asset's life points to a finance lease (`50%` to `90%` in steps of 5%) |
| `lease.substantiallyAll` | `90%` | A present value at or above this share of the fair value points to a finance lease (`75%` to `100%` in steps of 5%) |
| `lease.shortTerm` | `off` | Keep leases of 12 months or less with no purchase option off the balance sheet |
| `lease.commencementPayment` | `investing` | Where the entry a fix adds puts a finance lease's payment at commencement on the cash flow statement: `investing` or `financing` |
| `lease.graceDays` | `7` | How many days after a lease payment's due date an entry still counts towards that period (0 to 31), unless the next period ends first |
| `lease.rateStep` | `0.25%` | How far a lease's rate handle moves per arrow key press, and the steps a drag snaps to: `0.01%`, `0.05%`, `0.1%`, `0.25%`, `0.5%` or `1%` |
| `bond.amortization` | `effective-interest` | How a bond's discount or premium is amortised: `effective-interest` or `straight-line` |
| `bond.straightLineTolerance` | `1%` | With straight-line, interest expense further than this from the effective interest figure in any period is flagged: `0.5%`, `1%`, `2%`, `5%` or `10%` |
| `bond.dayCount` | `30/360` | The day count for interest between coupon dates: `30/360` or `actual/actual` |
| `bond.accruedInterest` | `interest-payable` | Where the accrued interest buyers pay on bonds sold between interest dates is credited: `interest-payable` or `interest-expense` |
| `bond.graceDays` | `7` | How many days after an issue, coupon or retirement date an entry still counts towards it (0 to 31), unless the next one falls first |
| `bond.rateStep` | `0.25%` | How far the yield and coupon handles move per arrow key press, and the steps a drag snaps to: `0.01%`, `0.05%`, `0.1%`, `0.25%`, `0.5%` or `1%` |
| `deferredTax.lossLimit` | `80%` | The share of a year's taxable income that losses arising from 2018 on can offset, in tax years from 2021 on: `80%` or `100%` |
| `deferredTax.rateStep` | `1%` | How far a tax rate handle moves per arrow key press, and the steps a drag snaps to: `0.25%`, `0.5%`, `1%` or `2%` |
| `revenue.variableMethod` | `auto` | How a variable line is estimated when it names no method: `auto` (the most likely amount for two outcomes, the expected value for more), `expected-value` or `most-likely` |
| `revenue.overTimeBasis` | `days` | How an obligation satisfied over a range is recognised: evenly by `days`, or by `months`, an equal share for each month of the range that builds up over the month's days |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |
| `lease-classification` | hint | A lease whose stated type disagrees with the classification tests, or a lease with no facts to test and no type |
| `lease-mismatch` | hint | A lease's commencement, payment, interest, cost or amortisation in the book that differs from its schedule, or isn't recorded |
| `lease-too-large` | error | A lease whose payments over the term come to more than Entrypad can show to the cent; no schedule is drawn from it |
| `bond-mismatch` | hint | A bond's issue, interest, change in carrying amount or gain or loss on retirement in the book that differs from its schedule, or isn't recorded |
| `bond-too-large` | error | A bond whose price, interest or carrying amount comes to more than $90,071,992,547,409.91, the most Entrypad can show |
| `bond-straight-line` | hint | Straight-line interest expense that differs from the effective interest figure by more than `bond.straightLineTolerance` in some period |
| `deferred-tax-mismatch` | hint | The book's deferred tax liability, asset or allowance at its period end, or its income tax expense for the period, differs from its deferred-tax block |
| `deferred-tax-allowance` | warning | A valuation allowance larger than the gross deferred tax asset it reduces |
| `deferred-tax-too-large` | error | A deferred-tax block whose figures, with the book's pretax income, come to more than $90,071,992,547,409.91, the most Entrypad can show; none of them are shown |
| `contract-mismatch` | hint | A contract asset or contract liability balance at the book's latest month end, or an obligation's revenue for a month, that differs from the contract |
| `contract-variable-method` | hint | A variable line that names a method other than the one its number of outcomes suggests |
| `contract-too-large` | error | A contract whose figures come to more than $90,071,992,547,409.91, the most Entrypad can show; nothing is worked out from it |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
