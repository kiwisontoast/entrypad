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

## Bonds

## Deferred tax

## Revenue from contracts

## Settings

These settings can be written in a file with `set`, like the core settings in the [shorthand reference](shorthand.md).

| Setting | Default | What it does |
| --- | --- | --- |

## Checks

| Code | Default | What it finds |
| --- | --- | --- |

Each check's severity can be changed with `set diagnostics.<code> <severity>`, as in the shorthand reference.
