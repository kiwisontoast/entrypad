# Changelog

## 1.0.0 (21 December 2026)

The first stable release. The README's Stability section says what the 1.0 promise covers and what it leaves out.

### Added

- Setting `display.motion` (`system`, `reduced` or `full`): whether the visuals animate a change, such as a posting sliding to another account. By default it follows the device's reduced motion setting.
- By the direct method, `cashFlow` groups operating cash into the classes of receipts and payments US GAAP asks for (ASC 230-10-45-25): `DirectOperating.classes`, each a `CashClass` with its total and the entries in it, in the order of `operatingCashClasses` and with the labels in `operatingCashClassLabels`. Each operating `CashFlowItem` names its `class`.
- `DirectCashFlow.reconciliation`: the reconciliation of net income to net cash from operating activities that goes with the direct method, the indirect method's operating section.
- Settings `cashFlow.suppliersAndEmployees` (`combined` or `separate`) and `cashFlow.reconciliation`.
- `Pack.cashFlowClasses` (with `CashFlowClassGroup`, `CashFlowNature` and `CashFlowLine`): a pack can say what the operating cash against its accounts is for, by the direct method, when their names don't, or give that cash a line of its own just before other operating cash paid. Each `CashClass` has a `label`, and its `class` can be a pack line's id.
- `keepYears`: the changes that keep each entry's year when text is inserted above it, such as an import or a new entry's date line. An entry whose date has no year, and whose year the insertion would change, gets the year written into its date.
- `quoted`, which puts a name in double quotes and writes each double quote inside it twice, as the shorthand reads it.
- An `open` line can leave its amount blank, as a posting line can: `open Common Stock`. The one blank balance is filled in with the amount that balances the others, and two or more are flagged `ambiguous-blank`.
- `keyword-in-entry` (error): a line inside an entry that starts at the first column with a registered pack's block word and one of that block's words, such as `model years ago`, is read as the start of the block, which ends the entry and takes the lines below it. It is now flagged as such. Before, the postings below it vanished without a word.
- `FormatOptions.source`: the text a book was read from, from which `format` copies the packs' lines and blocks.
- `readDateMark` and `inferYear`, which read a date at the start of a line and give a date without a year its year as the parser does, with the `DateMark`, `WrittenDate` and `YearContext` types.
- Setting `autofix.suggestAmountFormat` (on): offer the fix for such an amount. `misformedAmount` reads one.
- `withinMaxCents` in `@entrypad/core/exact`: whether every number in a value worked out in cents is one Entrypad can show exactly.
- `Rate`, `toRate`, `RATE_SCALE` and `PERCENT_PLACES` in `@entrypad/core/exact`: a rate held as a whole number of millionths of one, so 6.875% is 68,750 and 100% is 1,000,000.

### Changed

- A date without a year follows the nearest dated entry above, and moves into the next year when it would otherwise come before that entry's date: below `Dec 30, 2025`, `Jan 3` is January 3, 2026. The book's period still bounds it: when that year would put the date outside the period, it takes the year of the entry above if that puts it inside, and otherwise the first year that does. Before, in a period of more than one year, `Jan 3` below `Dec 30` was read in the period's first year, ahead of the entry above it. `format`, `bookChanges`, `entryChanges` and `keepYears` follow the same rule, so writing a book back never changes a year.
- A slash date's two-digit year is this century's: `1/3/26` is January 3, 2026, in entries, the `book` line's period, spreadsheet rows and job lines. Before, a two-digit year wasn't read as a year.
- A rate can be written to four decimal places of a percent, so a `6.875%` mortgage or a `4.875%` coupon is read as written. Before, anything past a hundredth of a percent was refused.
- `IndirectCashFlow.supplemental` (`SupplementalCashFlow`): the interest paid and the income taxes paid in the period, which US GAAP asks a statement by the indirect method to disclose (ASC 230-10-50-2), and the setting `cashFlow.supplemental` that shows or hides them beneath the statement.
- `IndirectOperating.depreciationAndAmortization`: the depreciation and amortisation among the indirect method's adjustments, each line of it marked with `StatementLine.depreciation`.
- `Pack.cashFlowAccretingDebt` (with `AccretingDebt`): debt whose interest accretes in its discount until it is settled, such as a zero-coupon bond, so that the part of its repayment that settles the accreted interest is interest paid (ASC 230-10-45-17(d)).
- A part a pack's `balanceSheetParts` gives can go in a group of the other type, where it offsets that side: a deferred tax asset shown with a deferred tax liability as one net figure, say.
- `Pack.cashFlowInvesting` (with `InvestingCash`): cash in an untagged entry that a pack knows is an investing activity, such as a lease's initial direct costs, set apart before the entry's other lines are matched.
- `CashFlowAdjustmentGroup.kind` (with `CashFlowAdjustmentKind`): a pack can name the interest added to a debt and the interest paid out of it apart from the debt's other adjustments.
- A sample book, `harbor-street-print`, whose goldens cover every class of operating cash by the direct method.
- For editing by touch, and anywhere else a page changes the book without a drag: `accountChanges`, the change that adds an `account` line after the last one (or after the `book` line, or at the top); and `lineSideChange`, the changes that move one posting to the other side, by its `dr` or `cr` word or its indentation, keeping its account and amount as written.
- `entryChanges` and `editEntry` take an `EntryPlacement` as their last argument: `position: "date-order"` puts a new entry after the last entry dated on or before it, so the text reads as a journal, and `moveOnDateChange` moves an existing entry whose date changes into date order too. Without them a new entry goes at the end and a changed one stays where it is, as before.
- `entryChanges` writes a blank amount in the opening balances as the figure that balances the others, as the parser reads it, since an `open` line can't leave its amount blank.
- Settings for editing on phones and tablets: `touch.layout`, `touch.startTab`, `touch.textSize`, `touch.lineNumbers`, `touch.keyBar`, `touch.textEditor`, `touch.tapAction`, `touch.dragging` and `touch.handleSize`; and for the entry form: `entryForm.afterSave`, `entryForm.datePicker`, `entryForm.newEntryDate`, `entryForm.newEntryPosition`, `entryForm.moveOnDateChange`, `entryForm.accountOrder`, `entryForm.memoAutocorrect`, `entryForm.confirmDelete` and `entryForm.toastSeconds`.
- The README lists every export of the main entry and of `@entrypad/core/exact`, and says what the 1.0 stability promise covers: both entries and the `Pack` interface. From 1.0.0, a breaking change to any of them comes only in a new major version (see the README).

### Fixed

- Depreciation charged to manufacturing overhead, work in process or another current balance is a noncash operating item. The indirect method adds it back as depreciation, and it is no longer listed as a noncash investing and financing activity.
- Cash against an account a pack's own line claims is operating, whatever the account's statement group. `CashFlowClassGroup.alongside` names accounts whose cash joins the line in an entry that also posts to the line's accounts.
- `exportHledger` writes every account name so hledger reads it as one account: runs of spaces and tabs become one space, a semicolon becomes a comma, a bracket at the start is dropped with its closing bracket, and empty parts between colons close up. Before, a name such as "Cash  $9,999,999.00" ended at its two spaces, so hledger read the rest as the amount, and a name in brackets was read as a virtual posting. `importHledger` matches the adjusted names back to their accounts, and tries a name that holds a colon by its whole name too.
- An asset's life can be 100 years at most, and units of production can be used up to 100 years after the asset is placed in service. A longer one is flagged and the asset left out. A schedule has a row for every month, so a life of thousands of years could stall a page or run out of memory. `MAX_ASSET_LIFE` is the limit in months.
- A memo or account name holding a non-breaking space is quoted whenever the parser, which reads that space as an ordinary one, would read it differently. A memo such as "Transfer: checking / savings" pasted from a web page was written as it was and read back as a one-line entry with two extra postings. An entry that `bookChanges` or `entryChanges` writes afresh is also read back first, and its memo goes in double quotes if that is what it takes to read as asked.
- `exportHledger` writes a memo that starts with `(`, `*` or `!` after an empty code, `()`, so hledger reads all of it as the description. Before, hledger took text in parentheses at the start of a memo as the transaction code, and a leading `*` or `!` as a status mark, so a memo such as "(To record depreciation for January)" was lost. `importHledger` reads that form back to the same memo and, as hledger does, counts a code only when a space comes before it.
- The `book` line reads two double quotes inside its name as one, as every other quoted name does, and `format` writes a name holding a double quote that way. Before, `book "Joe ""Big"" Books"` couldn't be read, and a book named with a double quote was written as a line that couldn't be read back.
- `accountChanges` adds an account whose name holds a double quote, writing the quote twice. Before, it added nothing.
- When the opening balances are written as the first `open` lines, they go above any comment lines that introduce the first entry, not between the comment and its entry.
- An opening balance left blank is written blank, as a posting's blank amount is. Before, `format`, `bookChanges` and `editEntry` wrote one the parser couldn't fill in (one of two or more blanks) as 0, which balanced the entry with the wrong figures and hid the `ambiguous-blank` finding. A single blank from the entry form is still written as the amount that balances the others.
- `accountChanges`, and the edits that put the first `open` or `asset` lines above the first entry, write after a byte order mark at the start of the text. Before, the new lines went in front of it, and the entry that had followed it could no longer be read.
- A year before 1000 is written with four digits (`Jan 3, 0999`), as the parser reads it. Before, `Jan 3, 999` was written, which read as a different date or not at all.
- `format` keeps the registered packs' directive lines and blocks, such as a `loan` line or a DCF `model`, word for word in their places among the entries, when it is given the text the book was read from (`FormatOptions.source`). Before, it dropped every one of them, though its description promised a round trip.
- An amount written as in many other countries, with periods grouping thousands and a comma for cents (`1.234,56`, `12,5`), or with a plus sign (`+500`) or a currency code (`500 USD`), is flagged `invalid-amount` with how to write it and a fix that writes it so (`1,234.56`). Before, `Cash 1.234,56`, `Cash +500` and `Cash 500 USD` were read as postings to accounts of those names, and `12,5` was only said to have misplaced commas. The amount is taken out of the name only when the whole name isn't an account in the chart. `open` lines are read the same way.
- `importHledger` takes a date's missing year from a `Y` or `year` directive above it, and from `apply year` blocks, as hledger does. Before, the directive was kept as a comment and ignored, so `1/3` below `Y 2024` was read in the year of the transaction above or the current year.
- `importHledger` reads a plus sign before or after the `$`, with spaces after it (`+$5`, `+ $5`, `$+5`), as hledger does. Before, `+$5` and `+ $5` were flagged as amounts that couldn't be read.
- `importHledger` reads tags on a comment line inside a transaction, such as `    ; adjusting:`, as the entry's tags, as hledger counts them. Before, only tags on the description line counted.
- `exportHledger` dates the opening balances, and undated entries before the first dated one, at the first dated entry's date in a book without a period. Before, they took the date of the export, so a journal exported later put the opening balances after every entry.
- `depreciation-mismatch` works through a book of any length. It spread every dated entry into `Math.min` and `Math.max`, which ran out of stack above about 200,000 entries.
- `footCents` with no parts gives a total of 0, and throws a `RangeError` when asked to reach any other total, and `footCentsIfSafe` then gives undefined. Before, it returned no parts with the total asked for, so the parts didn't add up to it.
- Repaying debt settles the interest added to it first. Interest accrued into a liability, such as a finance lease's, and paid by an untagged entry is interest paid, an operating activity, and the rest of the payment is financing (ASC 842-20-45-5(b)). Before, all of it was financing. With `cashFlow.traceBalances` off, repaying debt is financing, as before.
- A note given to a supplier for inventory or another current asset is repaid as an operating activity, cash paid to suppliers, as US GAAP has it (ASC 230-10-45-17(a)). Before, the repayment was financing, and the indirect method added the note back as an adjustment; the note's change is now listed with the current liabilities.
- In an entry that retires debt, a discount or premium larger than the entry's interest goes with the debt it is written off with, so the interest in the entry is operating. Before, it was taken as amortisation, the interest came out as noncash and the rest was listed as a noncash financing activity.
- Cash in an entry that doesn't balance, or on an account outside the chart, is listed by the indirect method as an adjustment of its own, "Cash not explained by the entries' other lines", so both methods reach the same operating total. Before, the direct method counted it and the indirect method didn't.
- The indirect method lists interest added to a debt under the debt, as "Interest added to" the debt, and interest paid out of it on a line of its own, "Interest paid on" the debt, rather than as an adjustment to Interest Expense and to the liability. A discount's or premium's amortisation is called "Amortization of" its account. Each such line has a `key`, since a debt can have two.

### Breaking changes

These affect only code that builds these objects itself, or counts operating items.

- `DirectCashFlow.operating` is a `DirectOperating`, and `DirectCashFlow` has a `reconciliation`.
- `IndirectOperating` has `depreciationAndAmortization`, and `IndirectCashFlow` has `supplemental`.
- An entry whose operating cash went to more than one class has an operating item in each.
- `EntryContext.previousYear` is now `previousDate`, the ISO date of the nearest dated entry above, since a date without a year now depends on that entry's month and day as well as its year.
- Rates are a `Rate` (whole millionths of one) instead of whole basis points: a rate held as 825 before is 82,500 now. `parsePercent` gives `{ ok: true, rate }` in place of `{ ok: true, bp }`, and `formatPercent`, `rate`, `growthFactor`, `discountFactor`, `presentValue`, `applyRate`, `halfGrowthFactor`, `halfGrowthBounds` and `midYearDiscountFactor` take a `Rate`. `Rate` is a number marked as a rate, so code that still passes a plain number, such as a rate in basis points, fails to compile rather than coming out a hundred times too small. To migrate, read rates with `parsePercent`, or make one from millionths with `toRate` (basis points times 100).

The main entry no longer exports these, which were core's own workings and which nothing outside core used: `assetKeywords`, `cashSections`, `depreciationMethods`, `depreciationMismatch`, `editDistance`, `entryTags`, `formatAsset`, `formatSettingText`, `formatShow`, `headerKey`, `matchHledgerAccount`, `parseSettingText`, `roundToUnit` and `settingSpec`. `settingSpecs()` lists every setting's spec, `getSetting` and `setSetting` read and write a value, and `format` writes asset and `show` lines.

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
- Straight-line depreciation is shared out by fiscal year: each year's months add up to its share, with the cents in its last month, and the yearly rows follow the fiscal years (`schedules.fiscalYearStart`).
- A pack can show part of an account's balance in another section of the balance sheet, such as a loan's principal due within a year as the current portion of long-term debt (`balanceSheet.splitBalances`).

### Checks

- The depreciation of a month not yet over, a reversing entry's unusual side and an accumulated deficit in Retained Earnings are no longer flagged.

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
- Pack hooks into the statements: `Pack.balanceSheetParts` (with `BalanceSheetAt` and `BalanceSheetPart`) shows part of a balance in another section of the balance sheet, and `Pack.cashFlowAdjustments` (with `CashFlowAdjustmentGroup`) nets a pack's noncash adjustments into named lines of the indirect cash flow statement. `StatementLine.key` names such a line.
- `@entrypad/core/exact`, the exact arithmetic packs share: rates in basis points, fractions of BigInts (`fraction`, `add`, `mul`, `div` and the rest), discount and growth factors, `roundHalfUp`, `footCents`, and `parsePercent` and `formatPercent`. A figure is rounded to the cent once, and floating point never decides one.
- `formatTerm` writes a term in months as a loan or bond line does ("3 years", "18 months"), and `statementDate` gives the date a balance sheet is drawn up at.
- A pack can add accounts to the default chart (`Pack.accounts`, `defaultChart()`), including accounts whose balance can fall on either side (`Account.eitherSide`).
- A pack keyword can be marked `named`, so it starts a line only before a quoted name and a posting such as `Loan Payable 500` stays a posting.
- Parsing helpers for packs: `tokenize`, `Token`, `Span`, `readFullDate`, `isRealDate` and `daysInMonth`.
- Months: `entryMonths` and `monthOfEntry`, which group a book's entries by calendar month.
- `CashShare`; `StatementLine.label` and `StatementLine.accounts`; `inList` and `endOfLineComments` options for `quoteName`; a `settings` argument for `formatOpening`; a `max` argument for `editDistance`.
- New settings: `parsing.quotedMemos`, `schedules.fiscalYearStart`, `balanceSheet.overdrafts`, `balanceSheet.splitBalances`, `cashFlow.splitEntries`, `cashFlow.traceBalances`, `display.cardsByMonth`, `export.gifMaxEntries`, `sharing.sizeLimit` and `editor.keepTextInTab`.

## 0.1.0

First release.
