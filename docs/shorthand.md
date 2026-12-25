# The Entrypad shorthand

This describes the format as of Entrypad 1.0. A book with no errors in 1.0 means the same thing, with the same entries, accounts, amounts and dates, in every later 1.x release. New keywords, blocks and settings never change what an existing book says.

An Entrypad book is a plain-text file with the `.entrypad` extension. It is laid out like a general journal on paper: a date and a memo, the debit lines, then the credit lines indented beneath them. Anyone who can journalise can write it with very little to learn.

The text is the single source of truth. Spreadsheet rows pasted into the editor and imported hledger journals are converted to this format, and every visual is drawn from it.

## A complete example

```
# Sunrise Bakery, January
book "Sunrise Bakery" period 2026-01-01..2026-01-31

Jan 1  Owner invests cash
  Cash                    10,000
      Common Stock                 10,000

Jan 3  Buy oven, half cash, half note   [investing]
  Equipment                8,000
      Cash                          4,000
      Notes Payable                 4,000

Jan 9  Pay January rent: Rent Expense 1,200 / Cash 1,200

Jan 15 Bill a catering client
  Accounts Receivable      3,000
      Service Revenue

Jan 31 Record depreciation   [adjusting]
  Depreciation Expense       200
      Accumulated Depreciation, Equipment   200

show t-accounts: Cash, Equipment, Notes Payable
show equation
```

The 15 January entry leaves the Service Revenue amount blank, so Entrypad fills in 3,000 to balance the entry and shows a hint with the value it used.

## Lines

The parser reads the file one line at a time. Every line is one of these:

| Line | How it is recognised |
| --- | --- |
| Blank | Nothing but spaces or tabs |
| Comment | First non-space character is `#` or `;` |
| Entry header | Starts at the first column with a date or `-` |
| Directive | Starts at the first column with `book`, `open`, `account`, `asset`, `show` or `set` followed by a space, and has that directive's shape (see [Directives](#directives)) |
| Posting | Any other line that follows an entry header |

Comments take up a whole line. There are no end-of-line comments, so a memo such as `Invoice #12` is read as written.

Before parsing, tabs advance to the next multiple of 4 columns and non-breaking spaces become ordinary spaces. Text pasted from Word or a web page therefore lines up the same way it looks. Line endings can be LF, CRLF or a lone CR, and a byte order mark at the start of the file is ignored.

## Entries

### The header line

An entry starts with a header line at the first column:

```
<date> <memo> [<tag>] ...
```

The date can be written in any of these forms:

| Form | Example | Notes |
| --- | --- | --- |
| Month name and day | `Jan 3`, `January 3`, `Jan 3, 2026` | Case-insensitive; three-letter or full month names |
| Month/day | `1/3`, `1/3/2026`, `1/3/26` | Month first, then day, unless `parsing.dateOrder` says day first. A two-digit year is this century's: `1/3/26` is 3 January 2026 |
| ISO | `2026-01-03` | |
| No date | `-` | For entries where the date doesn't matter |

When a date has no year, it follows the nearest dated entry above, and moves into the next year when it would otherwise come before that entry's date: below `Dec 30, 2025`, `Jan 3` is 3 January 2026. The book's period bounds it. If that year would put the date outside the period, the date takes the year of the entry above when that puts it inside, and otherwise the first year that does. With no dated entry above, it takes the first year that puts it inside the period, or the period's first year when none does, and with no period either, the current year. A date that no year puts inside the period keeps the year the entry above gives it, and is flagged `outside-period`. A date that doesn't exist in the year chosen, such as `Feb 29` in 2026, is flagged `invalid-date`. `parsing.yearFromPreviousEntry` and `parsing.yearFromPeriod` turn each part of this off.

The memo is the rest of the line after the date. It can be empty.

Some memos would read as something else: one ending in square brackets (`Rent [March]` reads `[March]` as a tag), one with a colon and then a slash (`Transfer: checking / savings` reads as the one-line form), or one starting with a comma. Put such a memo in double quotes and it is read exactly as written between them, with two double quotes standing for one:

```
Mar 5 "Rent [March]"   [operating]
Mar 5 "Transfer: checking / savings"
  Savings   500
      Cash        500
```

A memo counts as quoted only when nothing but tags, the one-line form's colon or the end of the line follows the closing quote, so `"Big" order` is still read as written, quotes and all. Entrypad puts a memo in quotes only when it would otherwise read back differently, for example when importing rows or an hledger journal. The `parsing.quotedMemos` setting turns this off.

Tags go at the end of the header line in square brackets. You can write one tag per bracket pair (`[adjusting] [operating]`) or several separated by commas (`[adjusting, operating]`). The recognised tags are `adjusting`, `closing`, `operating`, `investing` and `financing`, matched without regard to case.

An entry ends at the next blank line, entry header or directive, or at the end of the file. Comment lines inside an entry don't end it.

### Posting lines

Each line after the header is one posting:

```
[dr | cr] <account> [<amount>]
```

The amount is the last word on the line, provided it reads as an amount. Everything before it is the account name. How far right the amount sits doesn't matter, so the debit and credit amount columns are only there to help people read.

Indentation decides the side. The column where the first posting line's text begins is the reference column. A later line whose text begins further right is a credit, and every other line is a debit. Debits can start at the first column or be indented under the header, as in the example.

A line that starts with `dr` or `cr` (any case) followed by a space takes that side whatever its indentation. Use this in editors and email clients that strip leading spaces:

```
Jan 3 Buy oven
dr Equipment 8,000
cr Cash 4,000
cr Notes Payable 4,000
```

### Amounts

| Written | Value |
| --- | --- |
| `10000` | 10,000.00 |
| `10,000` | 10,000.00 |
| `$10,000` | 10,000.00 |
| `1,200.50` | 1,200.50 |
| `10k` | 10,000.00 |
| `2.5k` | 2,500.00 |

- Commas group thousands, and a period marks the decimal point. At most two decimal places are allowed.
- A `$` before the number and a `k` or `K` after it are optional. A `k` amount still allows at most two decimal places after the multiplication.
- Amounts are always positive. The side comes from indentation or `dr`/`cr`, never from a sign. A negative or parenthesised amount, such as `-500` or `(500)`, is read as 500 on the side the line already has, and the line is flagged.
- An amount written as in many other countries, with periods grouping thousands and a comma for cents (`1.234,56`, `12,5`), or with a plus sign (`+500`) or a currency code (`500 USD`), isn't read. When the rest of the line isn't an account name in the chart, the line is read with that account and no amount, and flagged `invalid-amount` with how to write it (`1,234.56`) and a fix that writes it so.
- Entrypad stores every amount as an integer number of cents, so totals never pick up rounding errors.

### Leaving one amount blank

One posting line in an entry can leave out its amount. Entrypad fills in the amount that balances the entry, as hledger and ledger do, and marks the line with an `inferred-amount` hint that shows the value. The rules:

- Only one blank line per entry. With two or more, none of them can be filled in, and the entry is flagged `ambiguous-blank`.
- The filled-in amount has to be positive. If balancing the entry would need zero or a negative amount on that line's side, the line is set to 0 and the entry is flagged `unbalanced-entry`. If the other lines already balance, the finding says that the blank amount would be $0.

### The one-line form

A quick entry fits on its header line. Put a colon after the memo, the debits before a slash, and the credits after it:

```
Jan 1 Owner invests: Cash 10000 / Common Stock 10000
Jan 3 Buy oven [investing]: Equipment 8000 / Cash 4000, Notes Payable 4000
```

- The memo runs up to the last colon before the slash. Tags go between the memo and that colon.
- Commas separate the postings on one side. A comma only separates postings when the word before it is an amount, so `Accumulated Depreciation, Equipment 200` stays one account name.
- One posting can leave out its amount, under the same rule as above. It must be the last posting on its side.

## Accounts

A posting's account name is matched against the book's chart of accounts. Case doesn't matter, runs of spaces count as one, and an account's aliases match too, so `A/R`, `AR` and `accounts receivable` all reach Accounts Receivable. The account's id (`accounts-receivable`) also works.

A name that matches nothing is kept as written and flagged `unknown-account`, with a "did you mean" fix offering the nearest name in the chart (`autofix.suggestNearestAccount`).

Put an account name in double quotes when it would otherwise be misread: when it ends in a number (`"Notes Due 2027" 5,000`), or when it starts with `open` at the first column (`"Open Orders" 500`). Most other names that start with a directive word read as postings anyway; see [Directives](#directives).

Inside double quotes, in a posting or in a directive, two double quotes stand for one, as in a CSV file: `"""Big"" Co" 500` is the account `"Big" Co`.

Entrypad comes with a default US GAAP chart of about 40 accounts. Use the `account` directive to add your own. A registered pack can add accounts of its own to the default chart; an `account` line can redefine those as it can core's.

## Directives

Directives start at the first column. A directive line also ends any entry above it.

An account name can start with the same word as a directive, as Book Overdraft and Asset Retirement Obligation do, and debits can sit at the first column. So a line at the first column that starts with a directive word is read as that directive only when it has the directive's shape:

- `book`, `account` and `asset` need the name in double quotes straight after the word, and so do the block and directive words of packs, such as the finance pack's `model`, `project` and `loan`. `Book Overdraft 500` and `Asset Retirement Obligation` are postings. A line that leaves out the quotes is still read as the directive, so that it is flagged with how to write it, when it doesn't end in an amount and one of the directive's own words follows in lower case: `period` for `book`; an account type, `contra`, `alias`, `normal` or `group` for `account`; any part of an `asset` line. Outside an entry, a line with neither is flagged as a line that isn't part of an entry, with a reminder of the quotes. Inside an entry, such a line ends the entry, and a block's line takes the lines below it as well, so `keyword-in-entry` flags a posting at the first column such as `model years ago` with no amount. Indent such a posting, or put its account name in double quotes.
- `show` and `set` lines are postings when they end in an amount and have more words than the directive takes: one after `show` (unless a colon follows), two after `set`. `Show Expenses 500` and `Set Up Costs 500` are postings; with no amount, they are read as the directive.
- An `open` line has exactly a posting's shape, so a line at the first column that starts with `open` is always an opening balance. Indent a posting such as Open Orders, or put its name in double quotes.

An indented line is never a directive, so indenting a debit always makes it a posting.

### `book`

```
book "Sunrise Bakery" period 2026-01-01..2026-01-31
```

This names the book and sets its reporting period. Both period dates are included in the period, and both must be complete dates with a year. The period is optional. A file should have at most one `book` line; if it has more, the last one wins and the earlier ones are flagged.

### `open`

```
open Cash 5,000
open Accumulated Depreciation, Equipment 1,200
open Cash cr 300
open Common Stock
```

This sets an opening balance. The amount goes on the account's normal side unless `dr` or `cr` comes before it, which allows an abnormal opening balance such as an overdraft. As on a posting line, the amount can be left blank: one blank balance is filled in with the amount that balances the others, and two or more are flagged `ambiguous-blank`. All `open` lines in a file together form one entry, "Opening balances", dated the first day of the period (or undated if there is no period). That entry is checked like any other, so opening balances that don't balance are flagged `unbalanced-entry`.

### `account`

```
account "Delivery Vans" asset
account "Accumulated Depreciation, Vans" asset contra "Delivery Vans"
account "Catering Revenue" revenue alias "Catering"
```

This adds an account to the chart. The name is in quotes, followed by its type: `asset`, `liability`, `equity`, `revenue` or `expense`. Options can follow in any order:

| Option | Effect |
| --- | --- |
| `contra "<Account>"` | Marks it as a contra account. Its normal side is the opposite of the account it offsets. |
| `alias "<Name>"` | Another name that matches it. Can repeat. |
| `normal debit` or `normal credit` | Overrides the normal side, e.g. for Dividends |
| `group <group>` | The section of the financial statements it appears in, e.g. `group property-plant-equipment`. See [Statement groups](#statement-groups). |

Without `contra` or `normal`, assets and expenses have a normal debit balance and the other types a normal credit balance. An `account` line can come anywhere in the file, and postings above it can use the account.

Declaring an account whose name is already in the chart replaces that account's type and options rather than adding a second one, so `account "Cash" asset alias "Bank"` lets `Bank` reach Cash. The account keeps its group unless the line names another one or the new type doesn't allow it. A `contra` account that isn't in the chart is flagged `unknown-account`.

### `asset`

```
asset "Ovens" account Equipment cost 12,000 salvage 0 life 5 years method straight-line from 2026-01-03
asset "Delivery van" account Equipment cost 30,000 salvage 3,000 life 5 years method double-declining from 2026-01-01
asset "Packaging line" account Equipment cost 50,000 salvage 2,000 units 400,000 from 2026-01-01 used 9,000 in Jan 2026
```

This records a depreciable asset, so that Entrypad can work out its depreciation schedule (see [Depreciation schedules](#depreciation-schedules)). The name is in quotes. The parts after it can come in any order:

| Part | Meaning |
| --- | --- |
| `account <Account>` | The asset account it is carried in, e.g. Equipment. Required. |
| `cost <amount>` | Its cost. Required. |
| `salvage <amount>` | Its estimated salvage value. Optional; 0 if left out. |
| `life <n> years` or `life <n> months` | Its useful life. Required for straight-line and double-declining. A fraction such as `2.5 years` is accepted when it comes to a whole number of months. It can be 100 years (1,200 months) at most. |
| `method <method>` | `straight-line`, `double-declining` or `units`. Optional: the method is straight-line unless `units` is given. |
| `units <n>` | Units of production: the total units the asset is expected to produce (miles, machine hours, items). Giving it selects the `units` method. |
| `used <n> in <month>` | Units of production: the units used in one month, with the month written `Jan 2026` or `2026-01`. Repeat it for each month. Without `in <month>`, the units count for the last month of the book's period. The month can be up to 100 years after the asset is placed in service. |
| `from <date>` | The date it was placed in service, a complete date with a year. Required. |

An account name runs up to the next part. Put it in double quotes if it contains one of the words `account`, `cost`, `salvage`, `life`, `method`, `units`, `used` or `from`. The account must be an asset account and not a contra account.

An `asset` line posts nothing to the book. Depreciation entries are written as usual, and the `depreciation-mismatch` hint compares them with the schedule. The accumulated depreciation account is the contra account the chart gives the asset's account, so an asset carried in Equipment uses Accumulated Depreciation, Equipment. For an account you declare yourself, declare its accumulated depreciation account with `contra`.

An `asset` line with a part that can't be read is flagged and left out of the book, so no schedule is drawn from a guess. An account name that isn't in the chart is kept as written and flagged `unknown-account`.

### `show`

```
show t-accounts: Cash, Equipment, Notes Payable
show equation
show cash-flow: indirect
```

This names a visual: `entry-cards`, `t-accounts`, `equation`, `statement-flow`, `cash-flow`, `trial-balance` or `schedule`. Options follow a colon. For `t-accounts` they are the accounts to draw, and for `trial-balance` the accounts to list; for `cash-flow` they are `direct` or `indirect`.

What a `show` line changes depends on where the book is drawn:

- An `entrypad` code block in Markdown (`@entrypad/markdown`) draws the visuals its `show` lines name, in order, and T-accounts when there are none.
- The embed player draws one visual: the one its link names, or else the first one a `show` line names, or else T-accounts.
- The editor draws all of its visuals in the same order, the depreciation schedule only when the book has an asset. A file with no entries and no opening balances, only a pack's blocks, shows the pack's visuals alone, and the book's own visuals return with its first entry or opening balance. In the editor, `show` lines choose the accounts in the T-accounts and the trial balance and the cash flow statement's method, and the first one sets the visual an embed link opens with.

### `set`

```
set parsing.dateOrder day-first
set autofix.inferBlankAmount off
set diagnostics.zero-amount off
```

This changes one setting for this book. The line applies to the whole file, wherever it sits. On-off settings take `on` or `off` (`yes`, `no`, `true` and `false` work too). A setting or value Entrypad doesn't know is ignored and flagged `unknown-setting`.

Only settings that affect how a book is read or checked can go in a file. They are listed under [Settings](#settings). Display and export preferences belong to the person viewing the book, so they live in each person's own settings.

A `set` line in the file overrides your own settings for that book. When you save or share a book, the editor writes a `set` line for each of these settings you have changed from its default, so the book reads the same for everyone who opens it.

## Statements

Entrypad works out the trial balance and the financial statements from the entries. Each one can cover the whole book or only the entries up to a given point, as a step-through shows them. Amounts are integer cents throughout, so every subtotal is exact.

### Statement groups

Every account belongs to a statement group, which decides where the statements show it. The group comes from the `group` option on the `account` line. A contra account without one takes the group of the account it offsets, so accumulated depreciation sits under property, plant and equipment. Any other account without one takes the default for its type.

| Type | Groups (default first) |
| --- | --- |
| `asset` | `current-assets`, `cash`, `investments`, `property-plant-equipment`, `intangible-assets`, `other-assets` |
| `liability` | `current-liabilities`, `short-term-debt`, `long-term-liabilities` |
| `equity` | `contributed-capital`, `retained-earnings`, `dividends` |
| `revenue` | `revenue`, `other-revenue` |
| `expense` | `operating-expenses`, `cost-of-sales`, `other-expenses`, `income-taxes` |

A group that doesn't belong to the account's type makes the line unreadable, and the line is flagged `unreadable-line`.

The built-in chart puts Cash and Petty Cash in `cash`, land, buildings and equipment (with their accumulated depreciation) in `property-plant-equipment`, Notes Payable in `short-term-debt`, Bonds Payable in `long-term-liabilities`, Common Stock and Additional Paid-in Capital in `contributed-capital`, Retained Earnings and Income Summary in `retained-earnings`, Dividends in `dividends`, Interest Revenue in `other-revenue`, Cost of Goods Sold in `cost-of-sales`, Interest Expense in `other-expenses` and Income Tax Expense in `income-taxes`. Every other asset is a current asset, every other liability a current liability, and every other expense an operating expense.

```
account "Delivery Vans" asset group property-plant-equipment
account "Accumulated Depreciation, Vans" asset contra "Delivery Vans"
account "Term Loan" liability group long-term-liabilities
account "Owner Drawings" equity normal debit group dividends
```

### Closing entries

Revenue, expenses and dividends count towards retained earnings until an entry tagged `[closing]` moves them there, as in the accounting equation. The statements leave closing entries out, so they show the same figures before and after the books are closed. Closing can go straight to Retained Earnings or through Income Summary.

### Trial balance

Every account with a balance, with the balance in the debit or the credit column, and the two column totals. The accounts are listed by type (assets, liabilities, equity, revenue, then expenses), each contra account straight after the account it offsets, and otherwise in chart order. An account declared with an `account` line therefore appears among the others of its type, not at the end: Delivery Vans among the assets and Accumulated Depreciation, Vans straight after it. Accounts that net to zero are left out. Closing entries count here, so after closing it is the post-closing trial balance.

### Income statement

A multi-step statement:

| Line | Worked out as |
| --- | --- |
| Revenue | The `revenue` accounts. A contra revenue account, such as sales returns, reduces it. |
| Gross profit | Revenue less the `cost-of-sales` accounts |
| Operating income | Gross profit less the `operating-expenses` accounts |
| Income before income taxes | Operating income plus `other-revenue`, less `other-expenses` |
| Net income | Income before income taxes less the `income-taxes` accounts |

### Statement of retained earnings

Beginning retained earnings, plus net income, less dividends, gives ending retained earnings. Beginning retained earnings is the opening balance of the `retained-earnings` accounts, from `open` lines, plus any credit to them in an entry that isn't a closing entry, such as the correction of an earlier year. Dividends are the activity in the `dividends` accounts outside closing entries, plus any debit straight to a `retained-earnings` account outside closing entries, which is a dividend declared against retained earnings.

### Balance sheet

A classified balance sheet. Assets are shown as current assets (the `cash` accounts first), investments, property, plant and equipment, intangible assets and other assets. Liabilities are shown as current liabilities (any bank overdraft first, short-term debt included) and long-term liabilities. Equity is the `contributed-capital` accounts plus ending retained earnings from the statement above, so income not yet closed is included and the balance sheet balances whenever the entries do. Contra accounts are shown as negative lines within their section.

A pack can show part of an account's balance on a line of its own in another section, at the balance sheet date: the end of the book's period, or the date of the latest entry shown while stepping through. The finance pack does this with a loan, showing the principal due within 12 months under current liabilities as "Current portion of long-term debt" and the rest under long-term liabilities as "Long-term debt, less current portion". Parts with the same name in a section are shown as one line, and whatever the parts leave stays on the account's own line. This is presentation only: the account keeps its whole balance on the trial balance, and the cash flow statement doesn't change, since moving an amount between sections of the balance sheet moves no cash. With `balanceSheet.splitBalances` off, every account is shown whole in its own statement group.

Cash overdrawn at the bank is a liability under US GAAP, not negative cash. A `cash` account with a credit balance is therefore left out of the assets and shown as "Bank overdraft", first among the current liabilities, so total assets are never negative because of it. Each account is taken on its own, since accounts at different banks can't be offset against each other: with Cash at 8,000 and an overdrawn payroll account at (3,500), the balance sheet shows Cash of 8,000 and a bank overdraft of 3,500. When more than one account is overdrawn, each line names its account, such as "Bank overdraft, Payroll Account". With `balanceSheet.overdrafts` set to `net`, the cash accounts are offset against each other instead, as accounts at one bank with a right of offset can be: they stay in the assets while their total is positive, and only a negative total is shown, as one bank overdraft.

### Cash flow statement

The statement of cash flows covers every entry that moves cash, meaning one whose lines on `cash` accounts don't net to zero. Cash from the opening balances is the beginning cash, and beginning cash plus the net change is the ending cash. Closing entries are left out.

An `operating`, `investing` or `financing` tag on an entry puts all of its cash in that section. In an entry without one of these tags, each line other than cash has a section, from its account's statement group:

| Account | Section |
| --- | --- |
| A `property-plant-equipment`, `investments` or `intangible-assets` account | Investing |
| A `short-term-debt`, `long-term-liabilities`, `contributed-capital`, `retained-earnings` or `dividends` account | Financing |
| Revenue and expenses, current assets and liabilities, and anything else | Operating |

The entry's cash is then split between the sections, each taking the cash its own lines account for. This follows US GAAP, under which interest paid is an operating cash flow and repaying the principal of a loan is a financing one, so this payment is 100 under operating activities and 900 under financing activities:

```
Mar 31 Loan payment
  Notes Payable          900
  Interest Expense       100
      Cash                     1,000
```

Four kinds of line take their section from the rest of the entry, or from an earlier one:

- A gain or a loss, meaning a revenue or expense account with "Gain" or "Loss" in its name, goes with the investing or financing lines of its entry. All of the cash from selling equipment is then investing.
- The amortisation of a discount or premium on debt goes with the interest in its entry, so the whole coupon paid on a bond is operating. A discount or premium is a liability that is a contra account of another liability, or that has "Discount" or "Premium" in its name. In an entry that also retires or repays debt, a discount or premium larger than the entry's interest is mostly written off with the debt, so it goes with the debt, and the interest in the entry is interest paid. To keep the interest paid exact, record the period's amortisation in an entry of its own before retiring the debt.
- Paying a current liability, or collecting a current asset, takes the section of the entry that created the balance: paying for equipment bought on account is investing, and paying a declared dividend is financing. A payment that matches the amount one entry added to the balance, such as one invoice, settles that amount; otherwise the oldest amounts are settled first. Opening balances are operating, apart from a liability with "Dividend" in its name, which is financing.
- Repaying debt, meaning a liability in the `short-term-debt` or `long-term-liabilities` group other than a discount or premium, settles any interest added to it first. Interest an entry adds to the debt rather than paying it, such as a finance lease's interest accrued into its liability, is interest paid when a later payment settles it, an operating activity, and the rest of the payment repays principal, a financing activity (ASC 842-20-45-5 for a finance lease). A note given to a supplier for inventory or another current asset stays operating, and so does repaying it, since US GAAP counts payments on notes to suppliers for goods as operating (ASC 230-10-45-17(a)). Otherwise a repayment settles the amount one entry borrowed when it matches, or else the oldest amounts first. The rest, such as an opening balance, is financing.

```
account "Finance Lease Liability" liability group long-term-liabilities

Jan 31 Interest on the truck lease   [adjusting]
  Interest Expense          353.22
      Finance Lease Liability        353.22

Feb 1  Pay the truck lease
  Finance Lease Liability   1,450
      Cash                         1,450
```

The 1 February payment has no tag, so 353.22 of it, the interest added to the liability on 31 January, is under operating activities, and the other 1,096.78 under financing activities.

Part of an entry can be settled without cash, as when a note pays for half of a van. Where lines in different sections go opposite ways, they are set against each other before the cash is split. Investing lines are matched with financing lines first. Next, an addition to a current balance is matched with what it pays for or came from, except that a current asset bought with a financing item, such as inventory bought with a note to the supplier, stays operating along with the note. Last, other operating lines are matched with investing or financing lines, as depreciation is with accumulated depreciation, or a dealer's fee with the sale it came out of.

```
Mar 4  Buy a delivery van, part on a note
  Equipment               30,000
      Cash                        6,000
      Notes Payable              24,000

Mar 9  Customer deposits for spring orders   [operating]
  Cash                     2,500
      Unearned Revenue            2,500
```

The 4 March entry has no tag, so its 6,000 of cash is shown under investing activities because of Equipment, and the note pays for the rest. The 9 March entry is operating because its tag says so.

Each untagged entry gets an `inferred-cash-section` hint that says where its cash went and why, with fixes that add a tag. With `cashFlow.splitEntries` off, all of an untagged entry's cash goes to the section with the largest share. With `cashFlow.traceBalances` off, paying or collecting a current balance is operating, and repaying debt is financing. With `cashFlow.inferSections` off, untagged entries are operating.

The direct method lists the investing and financing cash entry by entry, with a line in each section for an entry whose cash is split. Operating activities are shown as classes of cash received and paid, the ones US GAAP asks a statement by the direct method to show at a minimum (ASC 230-10-45-25), in this order:

| Class | Its cash comes from or goes to |
| --- | --- |
| Cash received from customers | Revenue in the `revenue` group, and revenue named for rent, leases, licences or royalties in any group, since US GAAP counts lessees and licensees among customers; receivables, unbilled work and contract assets; unearned or deferred revenue, contract liabilities and customer deposits |
| Interest and dividends received | Revenue, or a current asset, named for interest or dividends |
| Other operating cash received | Other revenue in the `other-revenue` group, a gain, and any other account |
| Cash paid to suppliers and employees | Expenses in the `cost-of-sales` and `operating-expenses` groups; inventory, supplies, prepaid amounts and other current assets; payables and other current liabilities |
| Interest paid | An expense or current account named for interest, the amortisation of a discount or premium on debt that goes with the interest in its entry, and interest added to a debt and paid out of it later |
| Income taxes paid | Expenses in the `income-taxes` group, and accounts named for income taxes |
| Other operating cash paid | Expenses in the `other-expenses` group, a loss, taxes other than income taxes, and any other account |

The last column applies to cash coming in or going out alike: a refund to a customer reduces the cash received from customers, and a current asset named for interest gives interest received when it brings cash in and interest paid when it takes cash out. With `cashFlow.suppliersAndEmployees` set to `separate`, cash paid to suppliers and cash paid to employees are two lines, a further breakdown US GAAP encourages. An expense or current account named for wages, salaries, payroll, compensation, withholding or employees is then paid to employees, and the rest to suppliers.

Each class is one line with its total. It opens to list the entries in it, each with its date, memo and amount, set to the left of the class total they add up to. A class with no cash in it is left out.

An entry's class comes from the accounts on its other side. Revenue and expenses decide it by themselves. A pack can say what the cash against its own accounts is for when their names don't, or give that cash a line of its own, shown just before other operating cash paid as a further breakdown of it. Cash against a line's own accounts is operating, whatever their statement group. A pack can also name accounts whose cash joins its line in an entry that posts to the line's own accounts too. The intermediate pack puts interest paid on a finance lease under interest paid, and an operating lease's payments on a line called "Cash paid for operating leases". A pack can also name debt whose interest accretes in its discount until the debt is settled, such as the intermediate pack's zero-coupon bonds: the part of the repayment that settles the accreted interest is then interest paid, and the rest, what the debt raised, is financing (ASC 230-10-45-17(d)). US GAAP forbids splitting the repayment of any other debt issued at a discount, so without a pack the whole repayment is financing. And a pack can say that some of the cash in an untagged entry is an investing activity, as the intermediate pack does for a lease's initial direct costs. Paying a payable or collecting a receivable takes the class of the revenue or expense that created the balance, just as it takes that entry's section: wages owed in Accrued Liabilities and paid later are cash paid to employees. A balance with no entry behind it, such as an opening balance, takes the class its account suggests, and so does every balance when `cashFlow.traceBalances` is off. Amounts in one entry that move no cash are set against each other first, of the same class where they can be, so a cash sale that also records its cost of goods sold is all cash received from customers, and a fee taken out of a collection is netted against the cash received. An entry whose operating cash went to more than one class has a line in each.

```
account "Accrued Liabilities" liability

Mar 15 Wages, part owed
  Wages Expense          2,400
      Cash                        2,000
      Accrued Liabilities           400

Mar 25 Pay the wages owed: Accrued Liabilities 400 / Cash 400
```

Both entries are cash paid to employees: 2,000 on 15 March and 400 on 25 March.

A tag chooses only the section. An entry tagged `operating` is in operating activities, in the class its other lines give; when they give none, as with a loan tagged `operating`, its cash is other operating cash received or paid. To put an entry in another class, post it to an account that names that class, such as Interest Payable rather than Accounts Payable.

Beneath a statement by the direct method comes the reconciliation of net income to net cash from operating activities, which US GAAP requires in a separate schedule when the direct method is used (ASC 230-10-45-30). It is the indirect method's operating section, described next, and reaches the same total. `cashFlow.reconciliation` hides it.

The indirect method builds the operating section from net income instead:

- Net income, from the income statement.
- Adjustments for items in net income that didn't move cash. A non-cash charge such as depreciation is added back under its expense account, and the amortisation of a bond discount under the discount account, named as amortisation ("Amortization of Discount on Bonds Payable"). Income that belongs to investing or financing, such as a gain on the sale of equipment, is taken off. Depreciation charged to a current balance rather than an expense, such as a factory's depreciation in manufacturing overhead or work in process, is added back under its accumulated depreciation account and named as depreciation ("Depreciation, Equipment"). The balance it was charged to shows only its change over the period, like any other current asset. Interest added to a debt rather than paid is added back under the debt ("Interest added to Notes Payable"), and interest paid out of the debt later is taken off on a line of its own ("Interest paid on Notes Payable"). A pack can name these lines, as the intermediate pack does: "Interest added to the finance lease liability" and "Finance lease interest paid", or "Interest accreted on zero-coupon bonds" and "Accreted interest paid on zero-coupon bonds".
- Changes in current assets other than cash, and in current liabilities other than short-term debt, from operating activities, together with the change in notes given to suppliers for inventory or other current assets. A payable taken on to buy equipment isn't counted, nor is a dividend declared but not yet paid.

Cash in an entry that doesn't balance, or on a line whose account isn't in the chart, is left out of net income as the line is left out of the ledger, so the indirect method lists it as an adjustment of its own, "Cash not explained by the entries' other lines", and both methods still reach the same total. The error on the entry says what to fix.

Beneath a statement by the indirect method comes the supplemental cash flow information: the interest paid and the income taxes paid in the period, net of refunds, which US GAAP requires a statement by the indirect method to disclose (ASC 230-10-50-2). The figures are those the direct method shows as its interest paid and income taxes paid classes, as amounts paid. It is shown when either figure isn't zero, and `cashFlow.supplemental` hides it.

Both methods give the same operating total, and so the same net change in cash. Investing and financing activities settled without cash are listed separately as noncash investing and financing activities, each with the amount involved:

- Investing items exchanged for financing items, in whole or in part: land bought by issuing stock, or the note given for half the price of an oven.
- Debt settled with stock, such as bonds converted to stock, and a current balance settled with an investing or financing item, such as a supplier paid with a note.
- An investing or financing activity left owing in a current account, such as equipment bought on account or a dividend declared, for the part still owed at the end of the period. A payment within the period is shown in its section instead.

Moving an amount within one section isn't listed: reclassifying the current portion of a long-term note, scrapping a fully depreciated asset, a stock dividend, or trading in one asset for another. Depreciation isn't listed either, whatever account it is charged to, since it is a noncash operating item. A balance sheet that shows part of an account in another section (see [Balance sheet](#balance-sheet)) changes nothing here: it is not an entry.

## Depreciation schedules

Each asset's schedule has a row for every month of its useful life. A row gives the book value at the start of the month, the depreciation for the month, the accumulated depreciation and the book value at the end. The yearly view has a row for each fiscal year, so in a book kept by calendar year an asset placed in service in April 2026 has a first row for April to December 2026, and a last row that ends in March.

The fiscal year starts in the month the book's period starts in, when the period covers a whole number of years from the first of a month (as `period 2025-07-01..2026-06-30` does), and otherwise in January. `schedules.fiscalYearStart` sets the month instead, as in `set schedules.fiscalYearStart july`.

The month the asset is placed in service is depreciated as a full month, whatever the day. With `schedules.firstMonth` set to `next-month`, depreciation starts the month after instead. This applies to straight-line and double-declining schedules; units of production follow the units used.

### Methods

- **Straight-line.** Cost less salvage, divided evenly over the months of the life. Each fiscal year takes the share of the months it covers, so a part year takes that part of a full year's depreciation, and the year's amount is spread evenly over its months.
- **Double-declining balance.** Each year's depreciation is the book value at the start of that year times twice the straight-line rate (2 divided by the life in years), spread evenly over the year's months. Depreciation never takes the book value below salvage, and the final year takes it down to salvage exactly. These are years of the asset's life, counted from its first month; one that spans two fiscal years is split between them by its months.
- **Units of production.** Each month's depreciation is the units used that month times cost less salvage, divided by the total units expected. Once the units used reach the total, the asset is fully depreciated, and further use adds no depreciation. The schedule runs up to the last month with units used.

The delivery van in the example above (cost 30,000, salvage 3,000, five years, double-declining) has a rate of 40% a year:

| Year | Book value at start | Depreciation | Accumulated | Book value at end |
| --- | --- | --- | --- | --- |
| 1 | 30,000.00 | 12,000.00 | 12,000.00 | 18,000.00 |
| 2 | 18,000.00 | 7,200.00 | 19,200.00 | 10,800.00 |
| 3 | 10,800.00 | 4,320.00 | 23,520.00 | 6,480.00 |
| 4 | 6,480.00 | 2,592.00 | 26,112.00 | 3,888.00 |
| 5 | 3,888.00 | 888.00 | 27,000.00 | 3,000.00 |

The packaging line depreciates 0.12 a unit (48,000 over 400,000 units), so January's 9,000 units come to 1,080.

### Rounding

Schedules are worked out in whole cents with integer arithmetic, and every schedule adds up to exactly cost less salvage over the asset's life.

- Straight-line: each fiscal year's share is rounded to the nearest cent, with half a cent rounding up, and the last year of the life takes what is left. Each month of the year takes the year's amount over its months, rounded down to the cent, and the year's last month takes what is left, so a year's months add up to its amount exactly. An asset costing 120,000 over 12 years depreciates 833.33 a month for eleven months and 833.37 in the twelfth: 10,000.00 a year. Laptops costing 4,800 over three years from April 2026 depreciate 1,200.00 in 2026 (133.33 a month to November and 133.36 in December), 1,600.00 in each of 2027 and 2028 (133.37 in December), and 400.00 in 2029.
- Double-declining balance: each year's amount is rounded to the nearest cent, with half a cent rounding up. A year of the asset's life that spans two fiscal years gives the first the share of its months, rounded the same way, and the second the rest. Each part is then spread over its months as for straight-line.
- Units of production: each month's amount is rounded to the nearest cent, with half a cent rounding up. The month in which the units used reach the total takes whatever is left.

### Checking depreciation entries

The `depreciation-mismatch` hint compares the credits to each accumulated depreciation account with the schedules of the assets that use it. It works through the book's period month by month, up to the month of the latest entry. A month's depreciation falls due on its last day, so when the latest entry is dated before the end of its month, that month's depreciation isn't reported as missing; an entry crediting the account in that month is still compared. A month with an entry crediting the account is compared with the scheduled depreciation for that month and for any earlier months since the previous such entry, so monthly, quarterly and yearly depreciation entries can all be checked. Opening balances and entries tagged `[closing]` are left out. Scheduled depreciation after the last such entry is reported as not recorded.

When the entry has one debit and one credit, the hint offers to change it to the scheduled amount. When nothing is recorded, it offers to add an adjusting entry debiting Depreciation Expense. The opening balance of an accumulated depreciation account isn't compared with the schedule.

## Settings

Every rule on this page that involves a choice has a setting, and the default is the behaviour described above. You can change any of them in the editor's settings, or for one book with a `set` line.

| Setting | Default | What it controls |
| --- | --- | --- |
| `book.decimals` | `0` | Show whole dollars (`0`) or dollars and cents (`2`). Amounts are always stored exactly. |
| `parsing.tabWidth` | `4` | A tab advances to the next multiple of this many columns. |
| `parsing.dateOrder` | `month-first` | Whether `1/3` is 3 January or 1 March (`day-first`). |
| `parsing.yearFromPeriod` | `on` | A date without a year stays inside the period: when the year from the entry above would put it outside, it takes the year that puts it inside instead. |
| `parsing.yearFromPreviousEntry` | `on` | A date without a year follows the nearest dated entry above, and moves into the next year when it would otherwise come before it. |
| `parsing.hashComments` | `on` | Lines starting with `#` are comments. |
| `parsing.semicolonComments` | `on` | Lines starting with `;` are comments. |
| `parsing.endOfLineComments` | `off` | A comment can follow content on the same line. |
| `parsing.quotedMemos` | `on` | A memo in double quotes is read without them, so it can hold square brackets or a colon and a slash. When off, the quotes are part of the memo. |
| `parsing.normalizeSpaces` | `on` | Non-breaking spaces count as ordinary spaces. |
| `parsing.blankLineEndsEntry` | `on` | A blank line ends an entry. |
| `parsing.thousandsSuffix` | `on` | `10k` means 10,000. |
| `parsing.negativeAmounts` | `same-side` | A negative amount is read on the line's own side, on the other side (`other-side`), or as unreadable (`invalid`). |
| `parsing.oneLineCommas` | `after-amount` | In the one-line form, a comma splits postings only after an amount, or `always`. |
| `parsing.duplicateBook` | `last-wins` | Which `book` line counts when there are several (`first-wins` is the other choice). |
| `accounts.ignoreCase` | `on` | Account names match without regard to case. |
| `accounts.collapseSpaces` | `on` | Runs of spaces in a name count as one. |
| `accounts.matchAliases` | `on` | Aliases such as `A/R` match. |
| `accounts.matchIds` | `on` | Ids such as `accounts-receivable` match. |
| `autofix.inferBlankAmount` | `on` | The one blank amount in an entry is filled in. When off, it stays blank and the entry is flagged as unbalanced. |
| `diagnostics.<code>` | as listed under [Errors](#errors-and-how-the-parser-recovers) | The severity of each check: `error`, `warning`, `hint` or `off`. |
| `balanceSheet.overdrafts` | `per-account` | Each overdrawn `cash` account is shown as a bank overdraft under current liabilities, or the cash accounts are offset against each other and only a negative total is (`net`). |
| `balanceSheet.splitBalances` | `on` | Part of an account's balance that a pack places in another section, such as a loan's current and long-term portions, is shown there. When off, each account is shown whole in its own statement group. |
| `cashFlow.inferSections` | `on` | An untagged entry that moves cash is placed in a cash flow section by its other lines. When off, it is operating. |
| `cashFlow.splitEntries` | `on` | An untagged entry's cash is split between sections by its lines, so a loan payment's interest is operating and its principal financing. When off, all of it goes to the section with the largest share. |
| `cashFlow.traceBalances` | `on` | Paying a current liability, or collecting a current asset, takes the section of the entry that created the balance, and by the direct method its class. When off, it is operating, in the class its account suggests. |
| `cashFlow.suppliersAndEmployees` | `combined` | By the direct method, cash paid to suppliers and employees is one class, or two (`separate`). |
| `cashFlow.reconciliation` | `on` | By the direct method, the reconciliation of net income to net cash from operating activities is shown beneath the statement. |
| `cashFlow.supplemental` | `on` | By the indirect method, the interest paid and the income taxes paid in the period are shown beneath the statement. |
| `schedules.firstMonth` | `full-month` | The month an asset is placed in service is depreciated in full, or depreciation starts the month after (`next-month`). |
| `schedules.fiscalYearStart` | `period` | The month each fiscal year starts in, by which depreciation is shared out between years and the yearly rows are drawn: the month the book's period starts in when the period covers whole years, and otherwise January, or a month such as `july`. |
| `hledger.importMatch` | `last-segment` | Imported account names match by their last part, or by the `full-name`. |
| `hledger.keepUnsupportedAsComments` | `on` | Unused imported directives are kept as comments rather than dropped. |
| `hledger.exportAccountNames` | `type-prefixed` | Exported names look like `assets:cash`, or `plain` like `Cash`. |
| `hledger.exportCurrencySymbol` | `on` | Exported amounts carry a `$`. |
| `spreadsheet.groupRows` | `auto` | Pasted rows are grouped into entries by the Ref column, then by blank rows, then by a change in date or memo. `blank-rows` and `date-and-memo` use only that rule. |
| `spreadsheet.amountSigns` | `negative-credit` | In a single Amount column with no Dr/Cr column, negative amounts are credits, or debits (`negative-debit`). |

### Starting a book of your own

In the editor, choose Blank book from the Example menu, or open [entrypad.devshroff.com/editor/?example=blank](https://entrypad.devshroff.com/editor/?example=blank). A blank book covers the current calendar year; to rename it or give it another period, change its `book` line. Then add entries with New entry, by typing them, or by pasting rows from a spreadsheet.

### Editing on a phone or tablet

On a phone or tablet the editor uses a touch layout; the `touch.layout` setting can turn it on or off. A phone shows one pane at a time, chosen from the bar at the bottom: Entries, Visuals or Text. A tablet keeps the visuals on the right and switches the left pane between Entries and Text.

The Entries tab lists the book's entries, one month at a time when the book spans several months. Tap an entry to change it in the entry form, or tap New entry to add one. The form has the date, memo and tags, then a row for each line with its account (picked from a searchable list), its amount and a Dr/Cr switch. One amount can be left blank, and it is filled in as it would be in the shorthand. Saving writes the entry into the text after the last entry dated on or before it. An unbalanced entry still saves, and is flagged.

The Visuals tab works as on the desktop, with a finger. A tap on a posting or an entry card line brings up Edit entry, Flip side, Move to account and Change amount, which make the same changes as the drags.

The Text tab is the shorthand itself. While the on-screen keyboard is up, a row of keys sits above it: Dr and Cr set the side of the line the cursor is on, and there are Indent, Outdent, New entry, Undo and Done. The row also shows any problem on the cursor's line, with its fixes.

Tap the problem count in the header for a list of every problem in the book. Undo and Redo undo typing, drags, fixes and form saves alike, because each of them changes the same text.

### The entry form and the action bar on the desktop

The desktop editor has the same entry form: New entry or Alt+N opens it for a new entry, and Alt+E opens it for the entry the cursor is in. A click on an entry card line brings up the same bar as a tap on a phone (Edit entry, Flip side, Move to account and Change amount), so it takes a second click to flip the line. Escape, the bar's Close button or a click anywhere else puts the bar away. With the keyboard, Enter or Space on a focused card line flips it.

### Editor settings

These settings belong to the editor on your own device, not to a book, so a `set` line can't change them. They are in the editor's settings. Most are for phones and tablets.

| Setting | Default | What it controls |
| --- | --- | --- |
| `display.motion` | `system` | Whether the visuals animate a change, such as a posting sliding to another account: as the device's reduced motion setting says (`system`), never (`reduced`), or always (`full`). Without animation, each change is drawn at once. |
| `autofix.suggestNearestAccount` | `on` | An account name that isn't in the chart gets a fix offering the nearest name in it. |
| `autofix.suggestAmountFormat` | `on` | An amount written with a comma for cents, a plus sign or a currency code gets a fix that writes it as the shorthand does. |
| `touch.layout` | `auto` | The editor's layout for phones and tablets. `auto` uses it when the main pointer is a finger; `touch` always uses it; `desktop` never does. |
| `touch.startTab` | `entries` | What a phone opens on: `entries` (the entries, with the entry form a tap away), `new-entry` (the form for a new entry, already open), `visuals` or `text`. A tablet opens on the entries for `new-entry` and `visuals`. |
| `touch.textSize` | `16` | The size of the shorthand text in the touch layout, from 16 to 22 pixels. Below 16, iPhones zoom in when the text is tapped. |
| `touch.lineNumbers` | `off` | Line numbers beside the text in the touch layout. |
| `touch.keyBar` | `on` | A row of keys above the on-screen keyboard while the text has focus: Dr, Cr, Indent, Outdent, New entry, Undo and Done, with the finding under the cursor and its fixes. |
| `touch.textEditor` | `codemirror` | The text editor in the touch layout. `plain` is a simple text box, with the findings listed under it, for a device where the full editor misbehaves. |
| `touch.tapAction` | `select` | What a tap on a posting or an entry card line does: `select` shows a bar with Edit entry, Flip side, Move to account and Change amount; `edit` opens the entry form. |
| `touch.dragging` | `on` | Drag with a finger. When off, a finger on a visual scrolls the page, and taps still make every change. |
| `touch.handleSize` | `32` | The touch area of each drag handle, 24, 32 or 44 pixels. Postings, card lines and statement figures are spaced that far apart, so each area is its whole row. |
| `entryForm.afterSave` | `close` | After saving an entry, close the form, or start another (`new-entry`) dated like the last one. |
| `entryForm.datePicker` | `native` | The date field: the device's date picker, or a `text` field read as the shorthand reads dates. |
| `entryForm.newEntryDate` | `last-entry` | The date a new entry starts with: the last entry's, `today`, or the first day of the period (`period-start`). |
| `entryForm.newEntryPosition` | `date-order` | Where a new entry goes: after the last entry dated on or before it, or at the `end` of the text. |
| `entryForm.moveOnDateChange` | `off` | When an entry's date changes, it moves into date order. When off, it stays where it is. |
| `entryForm.accountOrder` | `recent` | The account list: accounts used in the last ten entries first, then the chart; or the `chart` order; or by `name`. |
| `entryForm.memoAutocorrect` | `on` | The keyboard may correct and capitalise the memo. Account names and amounts are never corrected. |
| `entryForm.confirmDelete` | `off` | Ask before deleting an entry. Either way, Undo brings it back. |
| `entryForm.toastSeconds` | `6` | How long the note after a save or delete stays, with its Undo button, from 0 (no note) to 15 seconds. |

## Grammar

The grammar below is consistent with the rules above. Each production describes a single line; how lines group into entries is described under [Entries](#entries). Keywords, month names, `dr`/`cr` and tags are case-insensitive.

```ebnf
file           = { line } ;
line           = ( blank | comment | directive | header | posting ) , eol ;

blank          = { ws } ;
comment        = { ws } , ( "#" | ";" ) , { char } ;

(* Entry headers start at the first column. *)
header         = date-mark , [ ws1 , header-text ] ;
header-text    = memo , { ws1 , tag-group }
               | memo , { ws1 , tag-group } , { ws } , ":" , ws1 , side-items , ws1 , "/" , ws1 , side-items ;
memo           = quoted                         (* when only tags, the ":" or the end follow it *)
               | { char } ;                    (* up to the tags, or the last ":" before "/" *)
tag-group      = "[" , tag , { "," , { ws } , tag } , "]" ;
tag            = "adjusting" | "closing" | "operating" | "investing" | "financing" ;

side-items     = item , { "," , ws1 , item } ;  (* split only after an amount *)
item           = account , [ ws1 , amount ] ;

(* Any other line inside an entry, at any indentation. *)
posting        = { ws } , [ side , ws1 ] , account , [ ws1 , amount ] , { ws } ;
side           = "dr" | "cr" ;

account        = quoted | name ;
name           = word , { ws1 , word } ;       (* the last word is not an amount *)
quoted         = '"' , { ( char - '"' ) | '""' } , '"' ;   (* '""' stands for one '"' *)

amount         = [ "$" ] , number , [ "k" ] ;
number         = digit , { digit | "," } , [ "." , digit , [ digit ] ] ;

date-mark      = date | "-" ;
date           = iso-date | slash-date | named-date ;
full-date      = iso-date | slash-date-year | named-date-year ;
iso-date       = year , "-" , month-num , "-" , day ;
slash-date     = month-num , "/" , day , [ "/" , ( year | short-year ) ] ;
slash-date-year = month-num , "/" , day , "/" , ( year | short-year ) ;
named-date     = month-name , ws1 , day , [ "," , ws1 , year ] ;
named-date-year = month-name , ws1 , day , "," , ws1 , year ;
month-name     = "Jan" | "January" | "Feb" | "February" | "Mar" | "March"
               | "Apr" | "April" | "May" | "Jun" | "June" | "Jul" | "July"
               | "Aug" | "August" | "Sep" | "Sept" | "September"
               | "Oct" | "October" | "Nov" | "November" | "Dec" | "December" ;
year           = digit , digit , digit , digit ;
short-year     = digit , digit ;   (* 20xx: 26 is 2026 *)
month-num      = digit , [ digit ] ;
day            = digit , [ digit ] ;

(* Directives start at the first column. A line that starts with a
   directive word but doesn't have its shape is a posting; see Directives. *)
directive      = book | open | account-decl | asset-decl | show | set ;
book           = "book" , ws1 , quoted , [ ws1 , "period" , ws1 , full-date , ".." , full-date ] ;
open           = "open" , ws1 , account , [ ws1 , [ side , ws1 ] , amount | ws1 , side ] ;
account-decl   = "account" , ws1 , quoted , ws1 , type , { ws1 , account-option } ;
type           = "asset" | "liability" | "equity" | "revenue" | "expense" ;
account-option = "contra" , ws1 , quoted
               | "alias" , ws1 , quoted
               | "normal" , ws1 , ( "debit" | "credit" )
               | "group" , ws1 , group-name ;
group-name     = "cash" | "current-assets" | "investments" | "property-plant-equipment"
               | "intangible-assets" | "other-assets"
               | "current-liabilities" | "short-term-debt" | "long-term-liabilities"
               | "contributed-capital" | "retained-earnings" | "dividends"
               | "revenue" | "other-revenue"
               | "cost-of-sales" | "operating-expenses" | "other-expenses" | "income-taxes" ;
asset-decl     = "asset" , ws1 , quoted , { ws1 , asset-part } ;
asset-part     = "account" , ws1 , account        (* a plain name runs up to the next part *)
               | "cost" , ws1 , amount
               | "salvage" , ws1 , amount
               | "life" , ws1 , life-count , ws1 , ( "year" | "years" | "month" | "months" )
               | "method" , ws1 , ( "straight-line" | "double-declining" | "units" )
               | "units" , ws1 , count
               | "used" , ws1 , count , [ ws1 , "in" , ws1 , month ]
               | "from" , ws1 , full-date ;
life-count     = digit , { digit } , [ "." , digit , { digit } ] ;
count          = digit , { digit | "," } , [ "k" ] ;
month          = year , "-" , month-num | month-name , ws1 , year ;
show           = "show" , ws1 , visual , [ { ws } , ":" , { ws } , option , { "," , { ws } , option } ] ;
visual         = "entry-cards" | "t-accounts" | "equation" | "statement-flow"
               | "cash-flow" | "trial-balance" | "schedule" ;
option         = account | word ;
set            = "set" , ws1 , setting-key , ws1 , word ;
setting-key    = word ;                         (* a key from the Settings table *)

word           = char - ws , { char - ws } ;
ws             = " " ;                          (* tabs are expanded before parsing *)
ws1            = ws , { ws } ;
eol            = "\n" | "\r\n" | "\r" | end of file ;
```

## Errors and how the parser recovers

The parser never stops at a bad line. It reads what it can, keeps going, and records a diagnostic with the exact range of text involved, so the editor can underline the line the same way the visual does. Diagnostics never change the book and never block anything, and they never appear in exports.

Recovery works one line at a time:

- A line the parser can't read at all is kept as an error and skipped. The entry it sits in is still parsed.
- A posting line with a bad amount keeps its account, and its amount is treated as blank.
- A header line with a bad date keeps its memo and postings, and the entry is treated as undated.
- An unknown account, tag or visual is kept as written.

Diagnostics from the book rules (see `diagnose()`):

| Code | Severity | Raised when |
| --- | --- | --- |
| `unbalanced-entry` | error | An entry's debits and credits differ, or its one blank amount can't be filled in |
| `unknown-account` | error | A posting names an account that is in neither the chart nor its aliases |
| `single-line-entry` | error | An entry has fewer than two posting lines |
| `ambiguous-blank` | error | More than one posting in an entry has no amount |
| `abnormal-balance` | warning | An account's balance has the wrong sign for its type, e.g. negative Cash (an accumulated deficit in Retained Earnings is not flagged) |
| `odd-side` | warning | A side is unusual for the account type, e.g. revenue debited outside closing |
| `zero-amount` | warning | A posting's amount is 0 |
| `inferred-amount` | hint | A blank amount was filled in; the hint shows the value |
| `outside-period` | hint | An entry's date falls outside the book's period |
| `inferred-cash-section` | hint | An entry moves cash but has no `operating`, `investing` or `financing` tag, so its cash flow section was inferred |
| `depreciation-mismatch` | hint | The depreciation credited to an accumulated depreciation account differs from the schedules of its assets, or scheduled depreciation isn't recorded (see [Checking depreciation entries](#checking-depreciation-entries)) |

An entry with fewer than two lines, or with more than one blank amount, is reported only under its own code, not as unbalanced as well. `odd-side` looks at revenue and expense accounts posted against their normal side, and accepts them in an entry tagged `[closing]` and in a reversing entry. A reversing entry has exactly the lines of an earlier entry tagged `[adjusting]` with the sides swapped, as reversing an accrual at the start of the next period does; earlier means dated on or before it, or above it in the file when either entry is undated. An entry that is itself tagged `[adjusting]` or `[closing]` is never taken for a reversal, so an accrual posted with its sides swapped is still flagged. `abnormal-balance` leaves out a debit balance in a `retained-earnings` account, which is an accumulated deficit after losses (or, in Income Summary, a net loss being closed). Neither `odd-side` nor `abnormal-balance` looks at an account a pack marks as able to fall on either side, such as a cost variance. `odd-side` also accepts a revenue or expense account posted against its normal side when such an account sits on the other side of the same entry, as when overapplied overhead or a favourable variance is closed to Cost of Goods Sold.

Diagnostics from the parser itself:

| Code | Severity | Raised when |
| --- | --- | --- |
| `unreadable-line` | error | A line fits none of the line types, e.g. a posting line before the first entry header |
| `keyword-in-entry` | error | A line in an entry starts at the first column with a block's word and one of its words, such as `model years ago`, so it and the lines below it are read as the block, not as postings |
| `invalid-amount` | error | An amount has more than two decimal places or misplaced commas, or is written with a comma for cents (`1.234,56`, `12,5`), a plus sign (`+500`) or a currency code (`500 USD`); for those it says how to write it, with a fix |
| `invalid-date` | error | A date doesn't exist (`Feb 30`) or can't be read |
| `negative-amount` | warning | An amount is written as negative or in parentheses |
| `unknown-tag` | warning | A tag isn't one of the five recognised tags |
| `unknown-visual` | warning | A `show` line names a visual that doesn't exist |
| `duplicate-book` | warning | A file has more than one `book` line |
| `unknown-setting` | warning | A `set` line names a setting or value Entrypad doesn't know |

Diagnostics from importing an hledger or ledger journal (see [Import](#import)):

| Code | Severity | Raised when |
| --- | --- | --- |
| `unsupported-directive` | hint | A directive, balance assertion, posting price or virtual posting Entrypad doesn't use was kept as a comment or dropped |

## Spreadsheet paste

Rows copied from Excel or Google Sheets can be pasted into the editor, and a `.csv`, `.tsv` or `.txt` file can be dropped on it or opened with Open file. The rows are turned into entries written in the shorthand, laid out as the formatter writes them, and inserted at the cursor (or after the entry the cursor is in, so no entry is split). An entry below the inserted rows keeps its year: if its date has no year and the new entries would change the year it is read in, the year is written into its date. The spreadsheet is only an input: once the rows are imported, the shorthand text is the book, and a single undo takes the import out again.

The editor converts a paste only when it is clearly a copied range: the cells are separated by tabs, there are at least two rows, each with at least two cells, and the first row is a header naming at least two of the columns below. Anything else, shorthand included, is pasted as it is. The editor's `spreadsheet.pasteRows` setting can show the columns before every conversion instead, or turn conversion off. A dropped or opened file is always previewed before it is inserted, because its rows aren't visible otherwise. The editor refuses a paste, a file or the book in a shared link larger than 2 MB, so that a very large one can't freeze the page; its `sharing.sizeLimit` setting raises or lowers the limit.

The examples in this section are pasted into a book whose period is the 2026 calendar year. These rows, copied from Excel:

```tsv
Date	Ref	Account	Description	Debit	Credit
1/1	1	Cash	Owner invests	10,000	
1/1	1	Common Stock			10,000
1/3	2	Equipment	Buy oven	8,000	
1/3	2	Cash			4,000
1/3	2	Notes Payable			4,000
```

become:

```
Jan 1  Owner invests
  Cash              10,000
      Common Stock          10,000

Jan 3  Buy oven
  Equipment          8,000
      Cash                  4,000
      Notes Payable         4,000
```

### Reading the rows

- Cells can be separated by tabs, which is what Excel and Google Sheets copy, or by commas or semicolons. The separator is taken from the first line that has one: a tab if there is one, otherwise whichever of comma and semicolon appears more often.
- Quoting follows RFC 4180. A cell in double quotes can hold the separator, line breaks, and double quotes written twice (`""`). Spaces before the opening quote are allowed.
- A byte order mark at the start of a file, CRLF line endings, and empty cells at the end of a row are accepted.
- Runs of spaces inside a cell, non-breaking spaces and line breaks included, count as one space, and spaces at either end are dropped.

### Columns

The first row is the header when at least one of its cells is a column name from the table below and none of its cells reads as a date or an amount. Entrypad looks for the header among the first 10 rows that aren't blank, so a title above it is skipped. Names are matched without regard to case or punctuation, and any run of spaces and punctuation counts as one space: `Dr.`, `DR` and `dr` are the same, as are `Debit_Amount` and `Debit Amount`. A name written without its spaces, such as `DebitAmount`, isn't recognised unless the table lists it (`DrCr` is). `#` reads as "no" (so `JE #` matches `JE No`), and a trailing `USD` is ignored.

| Column | Names it is found by |
| --- | --- |
| Date | Date, Entry Date, Posting Date, Post Date, Transaction Date, Trans Date, Txn Date, Journal Date, GL Date, Effective Date |
| Ref | Ref, Ref No, Reference, Reference No, Reference Number, Entry, Entry No, Entry Number, Entry ID, JE, JE No, JE Number, JE ID, Journal Entry, Journal Entry No, Journal Entry Number, Journal No, Journal Number, Transaction No, Transaction Number, Transaction ID, Txn No, Txn ID, Voucher, Voucher No, No, Number, ID |
| Account | Account, Accounts, Account Name, Account Title, Account Titles, Acct, Acct Name, GL Account, GL Account Name, Ledger Account |
| Memo | Memo, Description, Desc, Explanation, Narration, Narrative, Details, Line Memo, Line Description, Comment, Comments, Note, Notes |
| Debit | Debit, Debits, Dr, Debit Amount, Debit Amt, Dr Amount |
| Credit | Credit, Credits, Cr, Credit Amount, Credit Amt, Cr Amount |
| Amount | Amount, Amt, Value, Net Amount |
| Dr/Cr | Dr/Cr, Cr/Dr, Debit/Credit, Credit/Debit, Debit or Credit, Dr or Cr, DrCr, DC, D/C, Side |

The rows need an Account column and either a Debit and Credit pair or an Amount column. Date, Ref, Memo and Dr/Cr are optional.

Without a header, the columns are guessed from what they hold. A column of dates is the Date column and a column of `Dr` and `Cr` the Dr/Cr column. A column of whole numbers to the left of the account is the Ref column. The other columns of amounts are Debit and Credit, in that order, or the Amount column when there is one of them or a Dr/Cr column. Of the columns of text, the one with the most names from the chart is the Account column, and the first of the others is the Memo column.

Before importing, the editor shows how it has read each column whenever the header is missing or unclear, and the columns can be reassigned there. That happens when:

- there is no header, so the columns were guessed;
- a column's name isn't in the table above (the column is left out);
- two columns have names for the same column (the first is used);
- the Account column is missing, or there are no amount columns, or only one of Debit and Credit;
- there are Debit and Credit columns and also an Amount or Dr/Cr column (the Debit and Credit columns are used).

### Amounts and sides

- Amounts are read as in the shorthand, so `10,000`, `$10,000`, `10,000.00` and `1,200.50` all work. Spaces inside an amount and `USD` before or after it are ignored. A cell holding only `-`, which is how Excel's accounting format shows zero, counts as empty.
- With Debit and Credit columns, the column gives the side. A row with an amount in both is left out and flagged, unless one of the two is 0.
- With an Amount column and a Dr/Cr column, the Dr/Cr cell gives the side. It can be `Dr`, `Debit`, `D`, `Cr`, `Credit` or `C`, in any case.
- With an Amount column alone, or where a row's Dr/Cr cell is empty, the sign gives the side: positive amounts are debits and negative ones, written `-450` or `(450)`, are credits (`spreadsheet.amountSigns`).
- A negative amount in a Debit or Credit column, or beside a Dr or Cr, follows `parsing.negativeAmounts` as in the shorthand. By default it is read as positive on the side it is on, and flagged `negative-amount`.
- A row with an account and no amount becomes a posting with a blank amount. If it is the only one in its entry and nothing gives its side, it takes the side that balances the entry, and the amount is then filled in as described under [Leaving one amount blank](#leaving-one-amount-blank).

```csv
Date,Account,Memo,Amount
1/9,Rent Expense,Pay January rent,"$1,200"
1/9,Cash,,"(1,200)"
1/15,Accounts Receivable,Bill a catering client,3000.00
1/15,Service Revenue,,-3000
```

becomes:

```
Jan 9  Pay January rent
  Rent Expense  1,200
      Cash             1,200

Jan 15 Bill a catering client
  Accounts Receivable  3,000
      Service Revenue         3,000
```

### Dates

A Date cell is read as an entry header's date is in the shorthand: `1/3` is 3 January (`parsing.dateOrder`), and `Jan 3`, `1/3/2026`, `1/3/26` and `2026-01-03` work too. A date without a year takes its year as in the shorthand, from the row above and the book's period. A blank Date cell means the same date as the row above, so a date written only on the first row of each entry is enough.

### Grouping rows into entries

Rows are grouped into entries by the first of these rules that applies (`spreadsheet.groupRows`):

1. By the Ref column, when it has any values. Rows with the same ref form one entry, in the order the refs first appear. A row with an empty Ref cell belongs to the entry above it.
2. By blank rows, when there are any between the rows. The rows between two blank rows form one entry.
3. By a change in the date or the memo. A row starts a new entry when its date differs from the entry's, or when it has a memo and the entry already has a different one.

Under the third rule, two entries in a row with the same date and no memos are read as one. Separate them with a blank row or give them a Ref.

An entry's date and memo come from its first row that has one. The shorthand has one memo per entry, so memos on the entry's later rows are kept as comments above it.

These rows are grouped by the blank row between them, and the title above the header is skipped:

```csv
Sunrise Bakery, adjusting entries
Date,Account,Dr/Cr,Amount
1/31,Depreciation Expense,Dr,200
,"Accumulated Depreciation, Equipment",Cr,200

1/31,Interest Expense,Dr,20
,Interest Payable,Cr,20
```

become:

```
Jan 31
  Depreciation Expense                     200
      Accumulated Depreciation, Equipment       200

Jan 31
  Interest Expense      20
      Interest Payable      20
```

### Rows that can't be read

The import never stops at a bad row. A row that can't be read is reported with its row number, counting the first row of the paste (usually the header) as row 1, and the other rows are imported as usual. A quoted cell with line breaks is still one row. Once the entries are inserted, a finding about a row that became a posting is also underlined on that posting, and one about a date on the first line of its entry, until that line is edited. The findings use the shorthand's codes:

| Code | Raised when |
| --- | --- |
| `unreadable-line` | A row has an amount but no account, has both a debit and a credit, or has neither an account nor an amount (the row is left out); a Dr/Cr cell isn't one of the words above (the sign is used instead); or a quote isn't closed (the rest of the text is read as one cell) |
| `invalid-amount` | An amount can't be read. The posting keeps its account and its amount is treated as blank. |
| `invalid-date` | A date can't be read or doesn't exist. The row's entry is undated. |
| `negative-amount` | A Debit or Credit amount, or one beside a Dr or Cr, is negative |

## hledger and ledger

Entrypad reads and writes the plain-text journal format used by [hledger](https://hledger.org) and [ledger](https://ledger-cli.org). The two formats differ in one main way: those tools mark debits and credits with a sign, and Entrypad uses indentation.

```
; hledger / ledger                      ; Entrypad shorthand
2026-01-03 Buy oven                     Jan 3  Buy oven
    assets:equipment     $8,000           Equipment          8,000
    assets:cash         $-4,000               Cash                  4,000
    liabilities:notes   $-4,000               Notes Payable         4,000
```

### Import

The journal is converted to shorthand text, which from then on is the book. A `.journal`, `.hledger` or `.ledger` file dropped on the editor or opened with Open file is previewed first, with its findings, and inserted into the book when confirmed. As with spreadsheet rows, an entry below the import keeps its year.

- Dates in `2026-01-03`, `2026/01/03` or `2026.01.03` form become entry dates. Those inside the period of the book the journal goes into are written without a year. A date without a year, such as `1/3`, takes the year a `Y` or `year` directive above it sets (or an `apply year` block), as in hledger, and otherwise that of the transaction above or the current year. Status marks (`*`, `!`), codes in parentheses (an empty one, `()`, included) and secondary dates are dropped. As in hledger, a code counts only when a space comes before it.
- A positive amount becomes a debit and a negative amount a credit. Amounts can be written `$8,000`, `$-4,000`, `-$4,000`, `+$5`, `+ $5` or `100 USD`: as in hledger, a minus or plus sign can come before or after the `$`, with spaces after it. Other commodities are flagged `invalid-amount`. A posting with no amount is filled in by the same rule as the shorthand's blank amount, on whichever side balances the transaction.
- Colon-separated account names are matched to the chart by their last part, so `assets:cash` matches Cash, and then by longer runs of parts, for a name that holds a colon itself. When that part matches nothing, the one account of the right type whose name contains it is used, so `liabilities:notes` matches Notes Payable and `expenses:rent` matches Rent Expense. When it matches more than one account, or none, the last part is kept as written and flagged `unknown-account` with suggestions.
- `;` comments become `#` comments and stay with the transaction they sit in or above. Tags that name an Entrypad tag, such as `; adjusting:`, become the entry's tags, whether they are in the comment after the description or on a comment line inside the transaction. hledger counts tags on the indented lines below a description as the transaction's, and gives a transaction its postings' tags too.
- Directives Entrypad doesn't use, such as `commodity`, `include`, price lines, and automated or periodic transactions, are kept as comments and flagged with an `unsupported-directive` hint. So are balance assertions, prices on postings and virtual postings, which are dropped from the posting.

### Export

In the editor, Save hledger journal (beside Save file) saves the whole book as a `.journal` file named after it. A book with errors is saved as it stands, and the editor warns that hledger may reject the journal or read it differently.

- Each entry is written as a dated hledger transaction. Debits are positive and credits negative, and amounts carry a `$` and always two decimal places (`$8,000.00`), so a reader can't mistake the comma for a decimal mark. Tags are written as hledger tags, e.g. `; adjusting:`.
- Accounts are written as `<type>:<name>`, using hledger's top-level names: `assets`, `liabilities`, `equity`, `revenues`, `expenses`. The name is lowercased with spaces kept, e.g. `assets:accounts receivable`. An account that isn't in the chart is written by its name alone, with no type.
- A name that hledger can't hold as it is gets adjusted. Runs of spaces and tabs become one space, because two spaces end a name in hledger. A semicolon becomes a comma. A bracket at the start is dropped, with its closing bracket, because hledger reads a name in brackets as a virtual posting. Empty parts between colons close up. Entrypad's import matches the adjusted name back to its account.
- A semicolon in a memo is written as a comma. hledger reads a semicolon in a description as the start of a comment, and has no way to escape one.
- A memo that starts with `(`, `*` or `!` is written after an empty code, `()`, as in `2026-01-31 () (To record depreciation for January)`. Otherwise hledger would read the text in parentheses as the transaction code, or the `*` or `!` as a status mark, and leave it out of the description. hledger reads `()` as no code, and Entrypad reads the memo back as it was.
- Opening balances are exported as an ordinary entry dated the first day of the period, or without a period, as an undated entry is (below).
- hledger requires a date on every transaction. An undated entry takes the date of the nearest dated entry above it. If there is none, it takes the period start, and if the book has no period, the date of the first dated entry, so opening balances come before it. Only a book with no dates at all takes the date of the export. A comment notes each substitution.
