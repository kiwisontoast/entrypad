# @entrypad/pack-intermediate

The intermediate accounting pack for [Entrypad](https://entrypad.devshroff.com). It adds four things to Entrypad's shorthand:

- `lease` lines, for leases a book carries as the lessee under ASC 842. The pack classifies each lease by the five tests for a finance lease, works out its liability, right-of-use asset and expense period by period, and checks the book's lease entries against that schedule.
- `bond` lines, for bonds a book has issued. The pack works out the price from a yield, the schedule by the effective interest method or straight-line, interest between coupon dates, and the gain or loss on bonds retired before maturity.
- `deferred-tax` blocks, for income taxes under ASC 740 over a run of years: taxable income and current tax, the deferred tax on each temporary difference at the enacted rates for the years it reverses in, losses carried forward, and the valuation allowance.
- `contract` blocks, for revenue from a contract with a customer under ASC 606: the transaction price with any variable consideration, its allocation by standalone selling price, revenue at a point in time, over time or by measured progress, and the contract asset or contract liability at any date.

None of them posts anything. Each works out its schedule as a view, and a hint flags an entry in the book that differs from it. Every figure is worked out exactly: rates are written to four decimal places of a percent at most (`4.875%`) and held exactly, present values are fractions, and each figure shown is rounded to the cent once. This is the pack's first release, and its shorthand may still change before 1.0.

```sh
npm install @entrypad/pack-intermediate @entrypad/core
```

The visuals need `@entrypad/react` and React as well:

```sh
npm install @entrypad/react react react-dom
```

`@entrypad/core` is a peer dependency, so the pack registers with the same copy of core the rest of your app uses. `@entrypad/react` and React are optional peers: the calculations install and run without them.

## Registering the pack

```ts
import { registerPack } from "@entrypad/core";
import { intermediatePack } from "@entrypad/pack-intermediate";

registerPack(intermediatePack);
```

Do this once, before reading any text. From then on `parse` reads leases and bonds into the book and deferred tax and contract blocks into `models`, `diagnose` and `diagnoseModels` run the pack's checks, and `set` lines take its settings. While the pack is registered, the accounts these need are in the default chart, such as Finance Lease Liability, Discount on Bonds Payable, Deferred Tax Liability and Contract Liability, so a book can post to them without `account` lines. The pack can be registered beside `@entrypad/pack-finance`. With `entrypad` installed, `registerPack` comes from there too.

## An example

A fabrication company's leased van, its bonds, its deferred tax and a contract with a customer, in one file:

```entrypad
book "Copperline Fabrication" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years
bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01

deferred-tax "Copperline Fabrication" years 2026..2029
pretax-income 200,000 200,000 200,000 200,000
rate 21%
rate 25% from 2028 enacted 2026
difference "Depreciation" 90,000 60,000 30,000 0

contract "Riverside canopy" price 100,000 from 2026-07-01
variable "Completion bonus" 50,000 60% 45,000 30% 40,000 10%
obligation "Canopy" ssp 147,500 progress 30% at 2026-12-31, 80% at 2027-06-30, 100% at 2027-09-30
bill 50,000 on 2026-10-01
bill 50,000 on 2027-04-01
bill 47,500 on 2027-10-01

show lease
show bond
show deferred-tax
show contract
```

```ts
import { parse } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { bondSchedule, bondsOf, contractFigures, deferredTax, effectiveRate, formatRatio, formatShare, leaseSchedule, leaseSettings, leasesOf, revenueSettings } from "@entrypad/pack-intermediate";
import type { ContractInputs, DeferredTaxInputs } from "@entrypad/pack-intermediate";

const { book, models, resolved, diagnostics } = parse(text);
diagnostics; // []

const lease = leaseSchedule(leasesOf(book)[0]!, leaseSettings(resolved));
lease.type; // "finance"
formatShare(lease.classification.term!); // "83.33%" of the van's life
formatShare(lease.classification.presentValue!); // "96.52%" of its fair value
lease.liability; // 372593, in cents: $3,725.93
lease.rightOfUse; // 482593
lease.rows[0]!.interest; // 26082, the first year's interest

const bonds = bondSchedule(bondsOf(book)[0]!)!;
bonds.price; // 9227827: $92,278.27, a discount of $7,721.73
bonds.rows[0]!.interest; // 461391, interest expense to the first coupon

const tax = models.find((m) => m.kind === "deferred-tax") as Model<DeferredTaxInputs>;
const year = deferredTax(tax.data, book, resolved).years[0]!;
year.current; // 2310000, 2026's current tax
year.liability; // 2130000, the deferred tax liability at the end of 2026
formatRatio(effectiveRate(year)); // "22.20%"

const contract = models.find((m) => m.kind === "contract") as Model<ContractInputs>;
const figures = contractFigures(contract.data, revenueSettings(resolved));
figures.tp.total; // 14750000: the price and the bonus's expected value
figures.at("2026-12-31").contractLiability; // 575000: $44,250.00 earned, $50,000.00 billed
```

The van meets two of the five tests, its term and its present value, and one is enough for a finance lease. The 90,000 difference reverses 30,000 a year: in 2027 at 21%, then in 2028 and 2029 at the 25% enacted in 2026. The canopy's bonus has three outcomes, so its expected value of 47,500 goes into the price.

`bondSchedule` follows the effective interest method and 30/360 unless its second argument says otherwise, as in `{ method: "straight-line", dayCount: "actual/actual" }`. `leasePortions` splits a lease's liability into its current and long-term portions at a date, and `bondAt` gives the bonds' carrying amount and the interest accrued since the last coupon by the end of any date, or with `{ settlement: true }` as a settlement on that date takes them. The main entry doesn't import React, so the calculations also run on a server. The exact arithmetic underneath, in basis points and fractions, is core's, in `@entrypad/core/exact`.

## The main entry

| Export | What it gives |
| --- | --- |
| `intermediatePack` | The pack, for `registerPack` |
| `intermediateAccounts` | The accounts it adds to the default chart |
| `leasesOf(book)` and `leaseSchedule(lease, leaseSettings(resolved))` | A book's leases, and a lease's classification, liability, right-of-use asset and schedule |
| `leasePortions(schedule, date)` | The lease liability's current and long-term portions at a date |
| `bondsOf(book)` and `bondSchedule(bond, options)` | A book's bonds, and a bond's price and schedule |
| `bondSettings(resolved)` | The file's `bond.*` settings, among them the method and day count `bondSchedule` can take |
| `bondAt(schedule, date)` | The carrying amount and the interest accrued since the last coupon on a date |
| `deferredTax(inputs, book, resolved)` | A `deferred-tax` block's current and deferred tax, year by year |
| `effectiveRate(year)` | A year's effective tax rate |
| `contractFigures(inputs, revenueSettings(resolved))` | A contract's transaction price, its allocation, and its revenue and contract balances on any date |
| `formatShare` and `formatRatio` | A classification test's share and a ratio as percentages, written as the visuals write them |
| `deferredTaxChanges` and `contractChanges` | The changes that write a visual's new inputs into the text |

## Settings and checks

Each area has its own settings, written in a file with `set`, and its own checks:

| Area | Settings | Checks |
| --- | --- | --- |
| Leases | `lease.timing`, `lease.majorPart`, `lease.substantiallyAll`, `lease.shortTerm`, `lease.commencementPayment`, `lease.graceDays`, `lease.rateStep` | `lease-classification`, `lease-mismatch`, `lease-too-large` |
| Bonds | `bond.amortization`, `bond.straightLineTolerance`, `bond.dayCount`, `bond.accruedInterest`, `bond.graceDays`, `bond.rateStep` | `bond-mismatch`, `bond-straight-line`, `bond-too-large` |
| Deferred tax | `deferredTax.lossLimit`, `deferredTax.rateStep` | `deferred-tax-mismatch`, `deferred-tax-allowance`, `deferred-tax-too-large` |
| Contracts | `revenue.variableMethod`, `revenue.overTimeBasis` | `contract-mismatch`, `contract-variable-method`, `contract-too-large` |

The four `-mismatch` checks compare the book with each schedule, and most of what they find comes with a fix that corrects the entry or adds the missing one. The four `-too-large` checks are errors, `deferred-tax-allowance` is a warning, and the rest are hints; `set diagnostics.<code> <severity>` changes any of them. The 75% and 90% thresholds for a lease's term and present value are common practice rather than bright lines, so `lease.majorPart` and `lease.substantiallyAll` let a file use others. `display.leaseGrain` is an app setting: whether the lease visual's table shows lease years or payment periods.

## Visuals

`@entrypad/pack-intermediate/react` has a visual for each, and a `show` line names it:

| Component | Shown by | What it draws |
| --- | --- | --- |
| `LeaseSchedule` | `show lease` | The five classification tests; the liability and right-of-use asset over the lease; the expense by lease year against the other classification's; and the schedule by lease year or by period, with handles for the rate, the first payment and the term |
| `BondSchedule` | `show bond` | The carrying amount from the issue price to face, with each retirement and its gain or loss; the coupon against interest expense in each period; and the schedule by either method, with handles for the yield or price, the coupon rate, the term and each retirement |
| `DeferredTax` | `show deferred-tax` | The tax rates; the temporary differences; pretax income to taxable income; the deferred tax balances, with a grid of how they reverse; and tax expense with the effective rate, with handles for the rates, each year's pretax income and the valuation allowance |
| `ContractRevenue` | `show contract` | The five steps side by side: the contract, its obligations, the transaction price, the allocation, and revenue over time with the contract asset or contract liability, with handles for the price, the selling prices, the dates, progress and the bills |

```tsx
import { applyChanges, bookChanges, parse } from "@entrypad/core";
import type { Book, Model } from "@entrypad/core";
import { contractChanges, deferredTaxChanges } from "@entrypad/pack-intermediate";
import type { ContractInputs, DeferredTaxInputs } from "@entrypad/pack-intermediate";
import { BondSchedule, ContractRevenue, DeferredTax, LeaseSchedule } from "@entrypad/pack-intermediate/react";
import { useState } from "react";

export function Intermediate({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  const { book, models, resolved } = parse(text);
  const onBookChange = (next: Book) => setText(applyChanges(text, bookChanges(text, book, next, resolved)));
  const tax = models.find((m) => m.kind === "deferred-tax") as Model<DeferredTaxInputs>;
  const contract = models.find((m) => m.kind === "contract") as Model<ContractInputs>;
  return (
    <>
      <LeaseSchedule book={book} settings={resolved} onBookChange={onBookChange} />
      <BondSchedule book={book} settings={resolved} onBookChange={onBookChange} />
      <DeferredTax model={tax} book={book} settings={resolved} onChange={(inputs) => setText(applyChanges(text, deferredTaxChanges(text, tax, inputs)))} />
      <ContractRevenue model={contract} settings={resolved} onChange={(inputs) => setText(applyChanges(text, contractChanges(text, contract, inputs)))} />
    </>
  );
}
```

A drag in `LeaseSchedule` or `BondSchedule` comes back as a new book, which core's `bookChanges` writes into the `lease` or `bond` line. A drag in `DeferredTax` or `ContractRevenue` comes back as new inputs, which `deferredTaxChanges` and `contractChanges` write into the block. Either way, only the values that changed are rewritten. Leave out `onBookChange` or `onChange` and a visual is read-only. With `staticRender`, each draws plain SVG with no browser APIs, for rendering on a server. Every drag has a keyboard equivalent.

## Markdown and other hosts

`intermediateVisuals` maps each `show` name (`lease`, `bond`, `deferred-tax` and `contract`) to its visual, in the shape `@entrypad/react` calls a `PackVisual`, so a host can draw them without knowing the pack. To draw them in `entrypad` code blocks with `@entrypad/markdown`:

```ts
import { registerPack } from "@entrypad/core";
import { registerBlockVisuals } from "@entrypad/markdown";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";

registerPack(intermediatePack);
registerBlockVisuals(intermediateVisuals);
```

Do both wherever blocks are drawn: on the server, before the Markdown plugins run, and in the browser bundle that calls `hydrateEntrypad`. A `show` line's option picks one by name when a file has several, as in `show lease: Delivery van`.

## Reference

The [intermediate accounting reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/intermediate.md) covers the shorthand for leases, bonds, deferred tax and contracts, how each figure is worked out, how to cross-check them in a spreadsheet, the accounts the pack adds, and its settings and checks.

## Stability

From version 1.0.0, this package follows semantic versioning. A breaking change to its main entry, `@entrypad/pack-intermediate`, or to its `@entrypad/pack-intermediate/react` entry comes only in a new major version. Anything those two entries don't export is internal and may change in any release.

## Licence

MIT
