# @entrypad/core

The book model behind [Entrypad](https://entrypad.devshroff.com): a parser for Entrypad's journal shorthand, the checks behind its underlines, and every view derived from a book, from the ledger to the cash flow statement. It is plain TypeScript with no dependencies and no React.

```sh
npm install @entrypad/core
```

Most people want the visuals as well; `npm install entrypad` brings this package with them.

## Reading a book

```ts
import { cashFlow, diagnose, incomeStatement, parse, trialBalance } from "@entrypad/core";

const { book, diagnostics } = parse(`book "Sunrise Bakery" period 2026-01-01..2026-01-31

Jan 1  Owner invests cash   [financing]
  Cash                25,000
      Common Stock              25,000

Jan 9  Cash sales for the week
  Cash                 3,654
      Sales Revenue              3,654
`);

trialBalance(book).balanced; // true
incomeStatement(book).netIncome; // 365400
cashFlow(book, "indirect").netChange; // 2865400
diagnose(book).map((d) => d.code); // ["inferred-cash-section"]
```

Amounts are integer cents throughout, so totals are exact; `formatCents(365400)` gives `"3,654"`. The parser never throws: it reads what it can and returns a finding, with its place in the text, for anything it can't. `diagnose` adds the book-level checks (unbalanced entries, unknown accounts, abnormal balances and others), each with a severity you can change and, where one makes sense, a fix.

The shorthand is the general journal as accountants write it: a date and memo, debits flush left, credits indented. The full reference is [docs/shorthand.md](https://github.com/kiwisontoast/entrypad/blob/main/docs/shorthand.md).

## What's in it

| Area | Exports |
| --- | --- |
| Reading | `parse`; `OPENING_ENTRY_ID`, the id of the entry that holds the opening balances; `visuals`, the names of core's visuals a `show` line can take, and `knownVisuals()`, the same with every registered pack's |
| Writing the shorthand | `format` (a whole book), `formatEntry`, `formatOpening`, `formatAmount`, `formatDate`, `formatTerm` (a term in months as "3 years" or "18 months"), `formatLife` (an asset's useful life) and `quoteName` (a name in double quotes when it needs them to read back as written), with `quoted`, which always quotes a name and doubles any double quotes in it |
| Changing the text | `applyChanges(text, changes)` applies the `TextChange`s these return, each of which rewrites only what changed: `bookChanges` (from one book to another), `entryChanges` (one entry rewritten, added or deleted, at the end or in date order; `editEntry` applies them), `accountChanges` (adds an `account` line), `lineSideChange` (moves a posting to the other side) and `keepYears` (keeps the year of each entry below an insertion) |
| Accounts | `matchAccount` (the account a name, alias or id names), `suggestAccounts` (the nearest accounts to a name that matched nothing), `defaultChart()` (the chart with every registered pack's accounts) and `usGaapIntroChart` (core's own); the statement groups: `accountGroups`, `groupLabels`, `defaultGroups`, `groupsFor`, `isGroupFor` and `effectiveGroup` (the group the statements put an account in) |
| Checks | `diagnose`, `diagnoseModels` (the checks on pack blocks), `bookRules`, `allBookRules()` (with every registered pack's), `runRules` (add your own rules); `diagnosticCodes`, `diagnosticDefaults` (each check's default severity) and `diagnosticLabels` |
| Views | `balances`, `isBalanced`, `ledger`, `equation`, `trialBalance`, `incomeStatement`, `retainedEarnings`, `balanceSheet`, `statementDate` (the date a balance sheet is drawn up at); `cashFlow` (direct and indirect), with `cashFlowSections`, `operatingCashClasses` and `operatingCashClassLabels`; `depreciationSchedule`, `depreciationSchedules` (one for each asset), `contraAccount` (an asset's accumulated depreciation account) and `MAX_ASSET_LIFE` |
| Amounts | `formatCents`, `toCents`, `parseAmount`, `looksLikeAmount`, `misformedAmount` (an amount written another way, such as `1.234,56` or `500 USD`, with the shorthand's way of writing it); `footColumn` and `footTree`, which round a column, or a statement's lines and subtotals, so the rounded figures still add up to their rounded totals |
| Import and export | `importHledger`, `exportHledger`, `importRows` (rows pasted from a spreadsheet, or a CSV file) and `columnField` (the field a column's header names, as `importRows` reads it) |
| Settings | `defaultSettings`, `resolveSettings`, `settingsSpec` (every choice Entrypad makes, with its default), `settingSpecs` (the same with every registered pack's settings), `getSetting` and `setSetting` (one setting by its key, such as `"cashFlow.reconciliation"`), `isValidSetting` and `fileSettingLines` (the `set` lines that make a file read the same for everyone) |
| Months | `entryMonths` (a book's entries grouped by calendar month), `monthOfEntry` |
| Packs | `registerPack`, `unregisterPack`, `registeredPacks`; for reading a pack's own lines, `tokenize`, `readFullDate`, `isRealDate`, `daysInMonth`, `readDateMark` (a date as written, with or without its year) and `inferYear` (the year a date without one takes, from the book's period and the entry above) |

Every view except `depreciationSchedule`, which covers an asset's whole life, takes an optional `at`: the number of entries to include, so a presentation can step through a month one entry at a time.

## Exact arithmetic

`@entrypad/core/exact` is the arithmetic the packs share. Amounts are integer cents, a rate is a `Rate` (whole millionths of one, so 6.875% is 68,750), and figures are worked out as fractions of BigInts, so floating point never decides a figure, and each figure is rounded to the cent once.

| Area | Exports |
| --- | --- |
| Fractions | `fraction`, `ZERO`, `ONE`, `add`, `sub`, `neg`, `mul`, `div`, `sum`, `sign`, `compare`, `cents` (integer cents as a fraction), `rate`, `parsePercent` and `formatPercent` |
| Rates | `Rate`, `toRate` (a whole number of millionths as a `Rate`), `RATE_SCALE` (a million), and `PERCENT_PLACES` (four, the most decimal places `parsePercent` reads) |
| Rounding | `roundHalfUp`, `roundIfSafe` (undefined past `MAX_CENTS`, the most a figure can show), `withinMaxCents`, `formatDecimal`, and `footCents` and `footCentsIfSafe`, which round parts so they add up to their rounded total |
| Discounting | `growthFactor`, `discountFactor`, `presentValue`, `applyRate`, and for mid-year discounting `midYearDiscountFactor`, `halfGrowthFactor`, `halfGrowthBounds`, `ROOT_PLACES` and `isqrt` (the integer square root of a BigInt) |

## Packs

A pack adds to the shorthand. It can bring blocks of its own, which `parse` reads into `models`; directives, read into `book.directives`; accounts for the default chart; and settings, checks and visuals. Register a pack once, before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";

registerPack(financePack);
```

There are three:

- [`@entrypad/pack-finance`](https://www.npmjs.com/package/@entrypad/pack-finance): discounted cash flow models, NPV and IRR for single projects, and loan schedules.
- [`@entrypad/pack-intermediate`](https://www.npmjs.com/package/@entrypad/pack-intermediate): leases, bonds, deferred tax and revenue from contracts with customers.
- [`@entrypad/pack-managerial`](https://www.npmjs.com/package/@entrypad/pack-managerial): cost-volume-profit, master and flexible budgets, job costing and standard cost variances.

The `Pack` type lists everything a pack can register, and `registerPack` throws if a pack would take a name that core or another pack already uses.

## Stability

This package follows semantic versioning. A breaking change to its main entry, to `@entrypad/core/exact` or to the `Pack` interface comes only in a new major version. Anything not exported from those two entries is internal and may change in any release. The shorthand format that `parse` reads is covered as well: a book with no errors in 1.0 means the same thing in every 1.x release.

## Licence

MIT
