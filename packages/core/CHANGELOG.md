# Changelog

## 0.2.0

### Breaking changes

These affect only code that builds these objects itself. Code that reads them keeps working.

- `ParseResult` has a new `models` field: the blocks registered packs read from the text.
- `CashSection` has a new `shares` list, and `CashFlowItem` is now one section's share of an entry's cash, built on the new `CashShare` type. Its `section`, `amount`, `basis` and `inferred` fields are unchanged. `NonCashActivity` has a new `amount`.
- `EntrypadSettings` has new settings (listed below). Build settings with `defaultSettings()` or `resolveSettings()` and they are filled in.

### Figures that can differ from 0.1.0

- The cash flow statement splits an entry's cash between sections by its lines, so a loan payment's interest is an operating outflow and its principal a financing one (`cashFlow.splitEntries`).
- Paying a payable or collecting a receivable is classified by where the balance came from: paying for equipment bought on account is investing, and paying a declared dividend is financing (`cashFlow.traceBalances`). Inventory bought with a note to the supplier stays in operating activities.
- A dividend debited straight to Retained Earnings counts as a dividend and a financing outflow, and beginning retained earnings stay at the opening balance.
- Noncash investing and financing activities are listed with their amounts, and moves within one section are left out.
- An overdrawn cash account is shown as a bank overdraft under current liabilities rather than as negative cash (`balanceSheet.overdrafts`).
- The trial balance lists accounts by type, with declared accounts in their type's place and contra accounts beside the accounts they offset.
- Footing: the balance sheet's cash accounts foot to their total, and every footed line stays within a dollar of its amount when a fixed figure, such as net income, sits inside a subtotal.

### Reading and writing

- A posting at the first column whose account starts with a keyword, such as `Book Overdraft 500` or `Project Costs 500`, is read as a posting.
- Files that start with a byte order mark, or end lines with a lone carriage return, are read correctly.
- A memo in double quotes is read without the quotes (`parsing.quotedMemos`), so it can hold brackets or a colon.
- The book line and account lines are read in linear time, and the work behind unknown-account suggestions is bounded, so a very long line or a very long chart no longer stalls reading or checking.
- `bookChanges` rewrites only the lines and values that changed. Comments, lines the parser couldn't read and the one-line form stay as written. New entries go in the order given, and a later entry gets its year written out when an added or removed entry would change it.
- Account names and memos are quoted when they need it, so they read back exactly.
- `exportHledger` writes semicolons in memos as commas.

### Added

- Packs: `registerPack`, `unregisterPack` and `registeredPacks`; the `Pack` type and its parts (`BlockReader`, `DirectiveReader`, `KeywordReader`, `PackBlock`, `PackLine`, `PackSetting`, `PackCheck`, `ReadContext`, `ReadFinding`, `ModelSubject`); `Model`; `book.directives`; `diagnoseModels`, `allBookRules`, `settingSpecs` and `knownVisuals`.
- A pack can add accounts to the default chart (`Pack.accounts`, `defaultChart()`), including accounts whose balance can fall on either side (`Account.eitherSide`).
- A pack keyword can be marked `named`, so it starts a line only before a quoted name and a posting such as `Loan Payable 500` stays a posting.
- Parsing helpers for packs: `tokenize`, `Token`, `Span`, `readFullDate`, `isRealDate` and `daysInMonth`.
- Months: `entryMonths` and `monthOfEntry`, which group a book's entries by calendar month.
- `CashShare`; `StatementLine.label` and `StatementLine.accounts`; `inList` and `endOfLineComments` options for `quoteName`; a `settings` argument for `formatOpening`; a `max` argument for `editDistance`.
- New settings: `parsing.quotedMemos`, `balanceSheet.overdrafts`, `cashFlow.splitEntries`, `cashFlow.traceBalances`, `display.cardsByMonth`, `export.gifMaxEntries`, `sharing.sizeLimit` and `editor.keepTextInTab`.

## 0.1.0

First release.
