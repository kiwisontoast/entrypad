# The intermediate accounting pack

The intermediate pack (`@entrypad/pack-intermediate`) adds four things to the shorthand: leases a book carries as the lessee (ASC 842), bonds a book has issued, deferred tax (ASC 740) and revenue from contracts with customers (ASC 606). Register it once before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { intermediatePack } from "@entrypad/pack-intermediate";

registerPack(intermediatePack);
```

A lease or a bond is a directive in the book, like `asset` and `loan`: one line that describes the instrument. Deferred tax and a contract are blocks: a keyword line, then lines below it up to the next blank line or directive. None of them posts anything. Each works out its schedule as a view, and a hint flags an entry in the book that differs from it.

The keywords `lease`, `bond`, `deferred-tax` and `contract` start their line only when the name follows them in double quotes, so a posting such as `Lease Liability 1,000`, `Bond Interest Payable 750` or `Contract Asset 4,000`, written as a debit at the first column, is still a posting. A keyword line that leaves out the quotes is still read as the lease, bond or block, and flagged with how to write it, when it doesn't end in an amount and one of its other words follows in lower case (any part of a lease or bond line, `years` for deferred tax, `price` or `from` for a contract).

## Accounts

The pack adds these accounts to the default chart while it is registered, so a book can post to them without `account` lines. An `account` line can redefine any of them, as it can core's.

| Account | Type | Statement group | Also matches |
| --- | --- | --- | --- |
| `Operating Lease Right-of-Use Asset` | asset | other assets | `Operating ROU Asset` |
| `Finance Lease Right-of-Use Asset` | asset | property, plant, and equipment | `Finance ROU Asset` |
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

Every figure is worked out exactly, as in the finance pack. Rates are written to a hundredth of a percent (`8.25%`) and held as whole basis points, present values are exact fractions, and each figure shown is rounded to the cent once, half up.

## Leases

A `lease` line describes a lease the book carries as the lessee, under ASC 842. Like `loan`, it posts nothing: the lease's classification and schedules are worked out from the line, and hints flag a lease whose stated type disagrees with the classification tests, or an entry that differs from the schedule.

```
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years
```

| Part | What it says |
| --- | --- |
| `"Delivery van"` | The lease's name, in double quotes, straight after `lease`. It names the lease in the schedule and in hints. |
| `payment 1,100 annually in advance` | The first year's payment and how often it is made: `monthly`, `quarterly` or `annually`. `in advance` pays at the start of each period and `in arrears` at the end; without either, the `lease.timing` setting decides (in advance unless set otherwise). |
| `term 5 years` | The lease term, in years or months (`term 36 months`), a whole number of payment periods and at most 50 years. |
| `rate 7%` | The annual discount rate, to a hundredth of a percent. It can be `0%`. |
| `from 2026-01-01` | The commencement date. |
| `type finance` or `type operating` | Optional: the classification, stated. It wins over the tests below. |
| `fair-value 5,000` | Optional: the asset's fair value at commencement, for the present value test. |
| `life 6 years` | Optional: the asset's remaining economic life, for the term test, and the period a finance lease is amortised over when ownership transfers or a purchase option is reasonably certain. It is a whole number of payment periods and at least the term. |
| `transfers-ownership` | Optional: ownership passes to the lessee by the end of the term. |
| `purchase-option 500` | Optional: the price of a purchase option the lessee is reasonably certain to exercise, paid at the end of the term. Writing it means it is reasonably certain. |
| `specialized` | Optional: the asset is so specialised that it has no alternative use to the lessor. |
| `escalation 3%` | Optional: the payment rises by this much each lease year, compounding. |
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

The 75% and 90% are the bright lines that ASC 842-10-55-2 calls one reasonable approach, as PwC's and EY's guides read it. Both are settings. The present value for test (d) takes in every payment, the one made at commencement included, and the purchase option, less any incentive, since ASC 842-10-30-5(a) counts lease payments net of incentives paid or payable to the lessee. It is compared with the fair value exactly, as a fraction. A delivery van like the one above with `incentive 1,000` comes to 3,825.93, 76.52% of its fair value, which no longer meets the test, though its term still does. The shares are shown to a hundredth of a percent, rounded half up, except that a share just below its threshold never shows as the threshold itself: 89.996% against 90% shows as 89.99%.

The delivery van above meets two tests. Its term is 5 / 6 = 83.33% of the van's life, and the present value of its payments is 1,100 × (1 + v + v² + v³ + v⁴) with v = 1 / 1.07, which is 4,825.93, or 96.52% of the fair value. It is a finance lease.

Classification is a judgement, so a `type` written on the line wins over the tests. The `lease-classification` hint says when the stated type disagrees with them, naming the test and its figure, and when a lease gives no facts to test (no `fair-value`, `life` or flag) and no type. Such a lease is treated as an operating lease.

```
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

```
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Kiln" payment 10,000 annually in arrears term 3 years rate 8% from 2026-01-01 transfers-ownership life 4 years
```

Ownership of the kiln transfers, so its asset of 25,770.97 is amortised over the kiln's 4-year life rather than the 3-year term: 6,442.74 a year for three years and 6,442.75 in the fourth, a year after the last payment. Its interest is 2,061.68, 1,426.61 and 740.74.

### Operating leases

An operating lease has a single lease cost, straight-line over the term: the total of the payments and any purchase option, plus initial direct costs, less the incentive, spread by period and rounded down to the cent, the last period taking what is left. The liability still accretes interest by the same method, and the right-of-use asset is amortised by the cost less that accretion (the "plug"), so the asset reaches exactly zero at the end of the term. The income statement shows only the single cost.

```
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

```
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Shop on Main Street" payment 2,000 monthly in arrears escalation 3% term 5 years rate 5% from 2026-01-01 initial-direct-costs 1,500 incentive 6,000 fair-value 900,000 life 40 years
```

The monthly payment is 2,000.00 in the first lease year, then 2,060.00, 2,121.80, 2,185.45 and 2,251.02, which come to 127,419.24 over the term. The liability is 112,202.63 and the right-of-use asset 112,202.63 + 1,500.00 - 6,000.00 = 107,702.63. The cost is (127,419.24 + 1,500.00 - 6,000.00) / 60 = 2,048.654, so 2,048.65 a month and 2,048.89 in the last.

### Short-term leases

With `set lease.shortTerm on`, a lease of 12 months or less with no purchase option is kept off the balance sheet: it has no liability or right-of-use asset, and its payments, less any incentive, are a straight-line cost over the term. Initial direct costs aren't lease payments, so they stay out of that cost. ASC 842 makes the election by class of asset, which Entrypad doesn't track, so the setting covers every lease in the file. It is off by default.

```
set lease.shortTerm on
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Pop-up stand" payment 1,000 monthly in advance term 6 months rate 6% from 2026-01-01
```

The pop-up stand costs 1,000.00 a month for six months, with nothing on the balance sheet.

### Matching the book

`lease-mismatch` compares the lease's schedule with the entries in the book, the way `loan-mismatch` does for loans. Every entry falls in exactly one window:

- Commencement's window runs from the commencement date to the grace days after it (the `lease.graceDays` setting, 7 by default), or to the day before the first period ends if that is sooner.
- Each period's window ends on the day the period ends (when its payment falls due) plus the grace days, or on the day before the next period ends if that is sooner, and starts the day after the window before it.

So entries recording a month's lease cost on its last day and the payment on the 1st of the next month both count toward that month. In each window, by net movements:

- **At commencement**, the right-of-use asset's net debits are the right-of-use asset, and the liability's net credits are the liability.
- **In each period**, the liability's net debits are the payment less the interest or accretion. A finance lease's interest account has that period's interest, and an operating lease's cost account has its single cost. The right-of-use asset's net credits are the amortisation.

A finance lease's interest counts only in entries that also post to the lease's liability: interest accreted to the liability (debit Interest Expense, credit the lease liability), or recorded with the payment. Other interest in the same account, such as a loan's or an overdraft's, is left alone. Interest accrued to Interest Payable instead isn't counted as the lease's.

A window is compared once it has closed by the book's latest entry. A book whose entries reach its period's last day (the year-end adjusting entries are dated then) is closed out, so the period running past that day is compared too, as it has accrued by then: its interest, amortisation and cost pro rata by calendar days, all of them when the period ends the next day, and its payment only if it falls due by then. An annual lease from 1 January in a calendar-year book is checked this way at 31 December: the year's interest added to the liability and the year's amortisation, with the payment left to the next year. A window that began before the book's period is compared for what falls due from the period's first day, so next year's book checks the 1 January payment that settles the accrual. Closing entries are left out.

A short-term lease has only its cost compared, and its windows sit around each payment's date, since its cost is usually recorded as it is paid. When two leases share an account, that account isn't compared for either, since one account can't tell them apart.

```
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

Once February's window has closed (the 20 February entry shows the book has moved past it), the hint flags the liability: the schedule takes $419.91 off the lease liability in the period ending February 1, 2026, and the book records $400.00 in Operating Lease Liability for it. It flags the right-of-use asset the same way. Where one line records an amount and the other side of its entry has a single line, the hint's fix changes the line to the scheduled amount and moves the other line with it. Where the book records nothing for a window, the fix adds the scheduled entries: at commencement, the right-of-use asset, the liability and the cash paid. In a finance lease's period it adds the interest accrued on the liability and the amortisation, both dated the period's last day as adjusting entries, then the payment on its due date in two parts: the interest it settles (tagged as operating) and the principal (tagged as financing), so the cash flow statement shows each where ASC 230 puts it. In an operating lease's period it adds one entry with the cost, the liability, the cash paid and the plug. For a period running past the book's last day, it adds only what has accrued by then.

### Current and long-term portions

The schedule also splits the liability at a date into its current portion and its long-term portion. The liability at a date is what is owed after the payments due on or before it, plus the interest accrued since the last of them: the period's interest pro rata by calendar days, counting the date itself, so all of it on the period's last day. The current portion is the principal of the payments due within the 12 months after the date, plus that accrued interest when the next payment, which settles it, falls within those 12 months. The long-term portion is the rest.

At 31 December 2026 the delivery van's liability is 3,986.75: 3,725.93 owed after the commencement payment, plus the year's interest of 260.82. The payment of 1,100.00 on 1 January 2027 settles that interest and 839.18 of principal, so 1,100.00 is current and 2,886.75 is long-term. Halfway through the year, at 30 June 2026, 181 of the year's 365 days have gone, so 129.34 of interest has accrued. It is a view only: the balance sheet still shows the liability's account where its statement group puts it.

### The lease schedule visual

A `show lease` line draws every lease in the file, and `show lease: Delivery van` draws one. The visual shows:

- the five classification tests, each met or not, with the term and present value shares against their thresholds, and the classification in force (marked as stated when the line gives a `type`);
- the liability and the right-of-use asset over the lease, with the payment dates marked: an operating lease's asset bends, a finance lease's falls in a straight line;
- the expense by lease year: interest and amortisation stacked for a finance lease, one flat cost for an operating lease, with the other classification's expense drawn as an outline behind, so the front-loading of a finance lease shows against the flat cost of the same lease as an operating one;
- a table by lease year or by period (the app setting `display.leaseGrain`, by lease year unless set otherwise, with a switch on the visual), and the current and long-term portions at the book's end.

The rate, the first payment and the term can be dragged, or moved with the arrow keys (Shift for ten steps), and the finance or operating switch writes `type` into the line. The rate moves in steps of `lease.rateStep`. Each change rewrites only the value that changed.

### Cross-checking in Excel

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

## Deferred tax

## Revenue from contracts

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |
| `lease.timing` | `advance` | When a lease's payments fall in their periods, for a lease line that doesn't say: `advance` or `arrears` |
| `lease.majorPart` | `75%` | A term at or above this share of the asset's life points to a finance lease (`50%` to `90%` in steps of 5%) |
| `lease.substantiallyAll` | `90%` | A present value at or above this share of the fair value points to a finance lease (`75%` to `100%` in steps of 5%) |
| `lease.shortTerm` | `off` | Keep leases of 12 months or less with no purchase option off the balance sheet |
| `lease.graceDays` | 7 | How many days after a lease payment's due date an entry still counts toward that period (0 to 31), unless the next period ends first |
| `lease.rateStep` | `0.25%` | How far a lease's rate handle moves per arrow key press, and the steps a drag snaps to: `0.01%`, `0.05%`, `0.1%`, `0.25%`, `0.5%` or `1%` |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |
| `lease-classification` | hint | A lease whose stated type disagrees with the classification tests, or a lease with no facts to test and no type |
| `lease-mismatch` | hint | A lease's commencement, payment, interest, cost or amortisation in the book that differs from its schedule, or isn't recorded |
| `lease-too-large` | error | A lease whose payments over the term come to more than Entrypad can show to the cent; no schedule is drawn from it |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
