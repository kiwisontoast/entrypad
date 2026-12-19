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

| Area | Functions |
| --- | --- |
| Reading and writing | `parse`, `format`, `bookChanges` (rewrites only the entries that changed) |
| Checks | `diagnose`, `bookRules`, `runRules` (add your own rules) |
| Views | `ledger`, `equation`, `trialBalance`, `incomeStatement`, `retainedEarnings`, `balanceSheet`, `cashFlow` (direct and indirect), `depreciationSchedule` |
| Import and export | `importHledger`, `exportHledger`, `importRows` (rows pasted from a spreadsheet, or a CSV file) |
| Settings | `defaultSettings`, `resolveSettings`, `settingsSpec` (every choice Entrypad makes, with its default), `settingSpecs` (the same with every registered pack's settings) |
| Months | `entryMonths` (a book's entries grouped by calendar month), `monthOfEntry` |
| Packs | `registerPack`, `unregisterPack`, `registeredPacks`, `defaultChart` (the chart with every registered pack's accounts), `diagnoseModels` (the checks on pack blocks) |
| Exact arithmetic, from `@entrypad/core/exact` | Rates as a `Rate` (whole millionths of one, so a rate can be written to four decimal places of a percent) and fractions of BigInts, with discount factors, `roundHalfUp` and `footCents`, so a figure is rounded to the cent once. The packs share it. |

Every view except `depreciationSchedule`, which covers an asset's whole life, takes an optional `at`: the number of entries to include, so a presentation can step through a month one entry at a time.

## Packs

A pack adds to the shorthand. It can bring blocks of its own, which `parse` reads into `models`; directives, read into `book.directives`; accounts for the default chart; and settings, checks and visuals. Register a pack once, before reading any text:

```ts
import { registerPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";

registerPack(financePack);
```

[`@entrypad/pack-finance`](https://www.npmjs.com/package/@entrypad/pack-finance) is the first: discounted cash flow models, NPV and IRR for single projects, and loan schedules. The `Pack` type lists everything a pack can register, and `registerPack` throws if a pack would take a name that core or another pack already uses.

## Licence

MIT
