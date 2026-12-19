# Entrypad components

The visuals in `@entrypad/react`, and in the one-line `entrypad` package, are React components. Each draws from one book and, when you let it, changes that book: give it `onBookChange` and a drag becomes a new book, which you keep the same way you keep any React state.

```tsx
import { parse, TAccount } from "entrypad";
import { useState } from "react";

const text = `Jan 1  Owner invests cash
  Cash            10,000
      Common Stock         10,000`;

export function Books() {
  const [book, setBook] = useState(() => parse(text).book);
  return <TAccount book={book} onBookChange={setBook} />;
}
```

React 19 is a peer dependency. The visuals draw their text in Source Sans 3 when the page loads it, and fall back to the system sans-serif otherwise.

## Props every visual takes

| Prop | Type | What it does |
| --- | --- | --- |
| `book` | `Book` | The book to draw, from `parse` or built in code. |
| `onBookChange` | `(book: Book) => void` | Called with the new book when a drag or key press changes it. Leave it out and the visual is read-only. |
| `at` | `number` | Draw the book as it stood after this many entries, for stepping through a month. |
| `accounts` | `string[]` | Ids of the accounts to show, in order. By default, every account the book uses. |
| `showDiagnostics` | `boolean` | Underline mistakes, as the editor does. Off by default, and exports leave the underlines out either way. |
| `diagnostics` | `Diagnostic[]` | The findings to underline. By default, `diagnose(book)`. |
| `maxWidth` | `number` | The width available, in pixels; the layout fits inside it. |
| `theme` | `Theme` | Colours and fonts. Start from the exported `theme` and change what you need. |

Read-only visuals leave out `onBookChange`, and a few leave out `accounts` where a partial view would mislead; the sections below say which. `PostingBoard` takes a different set, listed under its own heading.

### Drag and touch options

The draggable visuals (`TAccount`, `EntryCards`, `StatementFlow`, `CashFlow` and `Schedule`, and the packs') also take these. Each mirrors a display setting, and the defaults suit most pages.

| Prop | Default | What it does |
| --- | --- | --- |
| `touchScroll` | `true` | A finger on an empty part of the visual scrolls the page; a finger on something draggable drags it. |
| `singlePointerDrags` | `true` | One finger per drag; a second finger is ignored, and a drag the browser cancels is dropped. |
| `staticPartsAsComponents` | `true` | Draw the parts that don't move once, which keeps drags smooth on slower devices. |
| `animateChanges` | `true` | Animate the change when a prop such as `book` changes the drawing. Off, the visual redraws straight away, which costs less. The editor turns it off for visuals scrolled out of view, for a change typed in the text, and when reduced motion is asked for (the `display.motion` setting, which follows the device's by default). The packs' visuals take it too. |
| `staticRender` | `false` | Draw plain SVG with no drag engine, for rendering on a server. Nothing can be dragged. |
| `fingerDrags` | `true` | Drag with a finger. When `false`, a finger on something draggable scrolls the page instead; clicks, taps and the mouse still work. |
| `targetSize` | none | The touch area of each draggable line, in pixels (24, 32 or 44, say). Postings, card lines, statement figures and cash flow lines are spaced that far apart, and never under 24, so each area is its whole row and neighbours never overlap. Without it, the visual keeps its desktop spacing. |
| `onSelect` | none | `TAccount` and `EntryCards` only. Called with `{ entry, line }` when a posting or line is clicked or tapped, in place of the visual's own click, so a page can offer its own menu of changes, as the editor's touch layout does. Keys work as before. |
| `onDragStatus` | none | Called with `"dragging"` and `"idle"` as drags start and end. |

Every drag has a keyboard equivalent and a way to do it with clicks alone, without dragging, described with each visual. Clicking something that drags up and down (an amount or a handle) shows a small pair of minus and plus buttons under it, which step it as the arrow keys do. Something that moves sideways (a date, a job card) shows left and right arrows instead, and something that moves both ways shows both pairs. Escape, a second click or a click elsewhere puts them away.

## TAccount

A grid of T-accounts with every posting, a running total and the balance.

- Drag a posted amount onto another T-account to reclassify it. Or click it (or press Enter), then click the account to move it to; Escape puts it back.
- Drag an amount up or down inside its own T-account to change it, in steps of the largest power of ten within 1% of the amount. The up and down arrow keys do the same, as do the minus and plus buttons a click on the amount shows; hold Shift for ten steps. When the other side of the entry is a single line, it changes with it, so the entry stays balanced.

## EntryCards

Each journal entry as a card: date, memo and tags, then its debit and credit lines. Drag a line across to the other column to move it to the other side, or focus it and press Enter. A click doesn't flip a line, so a stray click can't reverse a debit. To let people flip a line with a pointer, give `onSelect` and offer the flip from there. The editor does this: a click or tap on a line brings up a bar with Flip side, Move to account, Change amount and Edit entry.

When the book spans more than one month, the cards show one month at a time, with a month picker above them. The left and right arrow keys, or Page Up and Page Down, move to the previous or next month while a card or the picker has focus. A year of cards drawn at once runs to thousands of elements, which makes every change slow. A book within a single month shows all its cards, with no picker.

| Prop | Default | What it does |
| --- | --- | --- |
| `byMonth` | `true` | Show one month at a time; the editor follows the `display.cardsByMonth` setting. With `false`, every card is drawn. |
| `month` | first month | The month to show, as `"2026-03"`. With `at`, the cards start on the month of the latest entry shown. |
| `onMonthChange` | none | Called with the month the reader picks, so a page can keep it, for example to follow the editor's cursor. |

With `staticRender`, the cards show `month` (or the first month) under a caption naming it, since a static page has no picker.

## Equation

Assets against liabilities plus equity, as two stacked bars drawn to the same scale, so a balanced book always shows two bars of the same height. Net income stays a separate part of equity until it is closed. Read-only; it takes neither `onBookChange` nor `accounts`.

## TrialBalance

Every account with a balance, in a debit or a credit column, with the totals. Accounts are listed by type (assets, liabilities, equity, revenue, then expenses), each contra account straight after the account it offsets, and otherwise in chart order. Rows light up when you point at an entry in another visual. Read-only. With `accounts`, it shows those rows and totals only those. `footColumns` works as for `StatementFlow`.

## StatementFlow

The income statement, the statement of retained earnings and the classified balance sheet, side by side on wide screens and stacked on narrow ones. Net income is carried into retained earnings, and ending retained earnings into equity. Drag a revenue or expense figure up or down to change it, or use the arrow keys on it, or click it for minus and plus buttons; the change goes to that account's latest posting in view. It takes no `accounts`, since a partial statement would mislead.

In a book shown in whole dollars, each column is rounded so its lines add up to its total, as published financial statements are. The difference goes on the line with cents that rounding moved furthest the other way, and no line ends up more than a dollar from its amount; a figure already in whole dollars, such as 25,000 of common stock, keeps its figure. Each statement's final figure, and the figures carried from one statement to another (net income, ending retained earnings and total cash), keep their own rounding, so they agree everywhere. Cash is kept as one figure: with two cash accounts, such as Cash and Petty Cash, their lines are footed to the total the cash flow statement ends with, so no other asset moves to make up the difference. `footColumns={false}` rounds every figure on its own instead; the editor follows the `display.footColumns` setting.

## CashFlow

The statement of cash flows: operating, investing and financing activities, with cash at the beginning and end of the period.

- `method` is `"indirect"` (the default) or `"direct"`: the method the statement opens with, which its switch can change. The component doesn't read the `display.cashFlowMethod` setting; the editor passes that setting, or a `show cash-flow` line's method, as `method`. The indirect method starts from net income, and a presenter can step through its adjustments one at a time with the buttons or the left and right arrow keys.
- Drag a cash entry's line to another section to change its tag, which the editor writes into the entry's header. Or press Enter on the line and choose the section.
- By the direct method, operating activities are shown by class of cash received and paid, such as cash received from customers and cash paid to suppliers and employees. Click a class, or press Enter on it, to list its entries, which drag to another section like any other line. A line moved into operating activities opens its class, so it stays in view.
- Beneath a statement by the direct method comes the reconciliation of net income to net cash from operating activities, unless `cashFlow.reconciliation` is off in `settings`. With `cashFlow.suppliersAndEmployees` set to `separate`, cash paid to suppliers and cash paid to employees are two classes.
- Beneath a statement by the indirect method comes the supplemental cash flow information, the interest paid and the income taxes paid in the period, when either isn't zero, unless `cashFlow.supplemental` is off in `settings`.
- A screen reader gets the statement as a table: each section's lines and totals, the direct method's classes, the reconciliation and the supplemental information, with negative amounts read as "negative".
- With `showDiagnostics`, a dotted underline marks an entry whose section was inferred from its accounts rather than tagged.
- `controls={false}` hides the method switch and step buttons, for exports.
- `onMethodChange` is called when the switch changes the method, so a page can export the method on screen.
- In a whole-dollar book its columns add up as shown, as on `StatementFlow`, unless `display.footColumns` is off in `settings`.

## Schedule

A depreciation schedule for one of the book's assets (`asset`, its id or name; the first by default): a chart of book value over the asset's life and a table by fiscal year or by month (`grain`). The first and last fiscal years can be part years (see `schedules.fiscalYearStart`).

- Drag the handles on the chart to change the asset's cost, salvage value or useful life; the arrow keys do the same on a focused handle, and so do the minus and plus buttons a click on a handle shows. Shift moves cost and salvage value ten steps; life always moves one year, or one month for a life written in months. The change goes back into the asset's line in the text.
- It takes no `accounts`. When the book has no assets, it says so.
- `onAssetChange` and `onGrainChange` are called when the menu picks another asset or the switch changes the rows, so a page can export what is on screen.
- In a whole-dollar book the depreciation column adds up to its total as shown, unless `display.footColumns` is off in `settings`.

## PostingBoard

Unposted transaction cards above a grid of T-accounts. Each card has one side missing; dropping it on an account posts it. It takes `book` and `drafts` (the unposted cards) with an `onChange` that receives both, rather than `onBookChange`.

From the props every visual takes, it accepts `accounts`, `maxWidth` and `showDiagnostics`, which is on by default here; `severities` sets each check's severity. From the drag and touch options, it accepts `touchScroll`, `singlePointerDrags` and `onDragStatus`, with `opaqueFrames` in place of `staticPartsAsComponents`. It has no `at`, `diagnostics`, `theme` or `staticRender`.

## HighlightProvider

Wrap several visuals in a `HighlightProvider` to link them: pointing at a line in one lights up both sides of its entry in all of them.

```tsx
<HighlightProvider>
  <EntryCards book={book} onBookChange={setBook} />
  <TAccount book={book} onBookChange={setBook} />
  <Equation book={book} />
</HighlightProvider>
```

## SettingsPanel

A searchable panel for every Entrypad setting, generated from the settings registry. It takes `settings` and `onChange`, and `scope` to show only the settings saved with a book (`"file"`), only personal ones (`"app"`), or both (`"all"`, the default).

## Finance visuals

The finance pack, `@entrypad/pack-finance`, adds visuals for the blocks and lines it reads. Register the pack with core before reading any text, so its blocks are read; its visuals are in `@entrypad/pack-finance/react`. They take the drag and touch options above, `showDiagnostics`, `diagnostics`, `maxWidth` and `theme`, and keep only the findings about what they draw.

| Show name | Component | What it draws |
| --- | --- | --- |
| `dcf` | `Dcf` | A `model` block: a discounted cash flow valuation. |
| `npv` | `ProjectCashFlows` | A `project` block: NPV, IRR, payback and discounted payback. |
| `loan` | `LoanSchedule` | A `loan` line in the book: its schedule of payments. |

### ProjectCashFlows

One project's cash flows and what they are worth: the four figures, a bar for each year's cash flow with its present value inside, the NPV profile with an IRR marked wherever it crosses zero, and a table of present values. Figures always show cents.

| Prop | Type | What it does |
| --- | --- | --- |
| `model` | `Model<ProjectInputs>` | The `project` block, from `parse(text).models`. |
| `onChange` | `(inputs: ProjectInputs) => void` | Called with the project's new rate or cash flows when a drag or key press changes them. `projectChanges(text, model, inputs)` gives the text changes that write them back. Leave it out and the visual is read-only. |
| `settings` | `EntrypadSettings` | The settings the text was read with (`parse(text).resolved`), for `project.rateStep` and `project.paybackDecimals`. |

- Drag a bar up or down to change that year's cash flow, in steps of the largest power of ten within 1% of the largest flow (at least a dollar, or a cent when the project has cents). The up and down arrow keys do the same on a focused bar, as do the minus and plus buttons a click on it shows; hold Shift for ten steps.
- Drag the rate handle along the profile to change the rate, in steps of `project.rateStep` (0.25% by default), or use the left and right arrow keys on it, or click it for minus and plus buttons.

### Dcf

A `model` block's valuation: its assumptions as handles, free cash flow by year with its present value, the terminal value, the bridge from enterprise value to equity value, and a sensitivity grid around the current assumptions.

| Prop | Type | What it does |
| --- | --- | --- |
| `model` | `Model<DcfInputs>` | The `model` block, from `parse(text).models`. |
| `book` | `Book` | The book in the same file, which a model with `base-year from book` takes its base year from. |
| `onChange` | `(inputs: DcfInputs) => void` | Called with the model's new assumptions when a drag, a key press or a grid cell changes them. `modelChanges(text, model, inputs)` gives the text changes that write them back. Leave it out and the visual is read-only. |
| `settings` | `EntrypadSettings` | The settings the text was read with, for the `dcf.*` settings. |
| `controls` | `boolean` | Show the terminal value method switch. On by default; exports leave it out. |
| `method` | `"perpetuity"` or `"multiple"` | The terminal value method to show. By default, the model's own. |
| `expanded` | `number` | A projected year whose free cash flow opens as a small cash flow statement. A click on a bar opens another. |

Drag an assumption or a year's growth or margin point up or down, use the arrow keys on it, or click it for minus and plus buttons.

Inside a `HighlightProvider` with the book's `CashFlow`, pointing at the D&A, capex or working capital line of an opened year lights up the matching line of the book's statement.

### LoanSchedule

A loan's schedule: the balance owed over the term as a chart, and the payments by calendar year or by payment, with their interest and principal, and at the book's end, the portion due within a year. Figures always show cents.

| Prop | Type | What it does |
| --- | --- | --- |
| `book` | `Book` | The book whose `loan` lines it draws. It also takes `onBookChange`, `at`, `showDiagnostics`, `diagnostics`, `maxWidth` and `theme`, as every visual does. |
| `loan` | `string` | The loan to show, by id or name. By default the book's first; with several, a menu picks another. |
| `grain` | `"year"` or `"payment"` | A row for each calendar year (the default) or each payment. |
| `controls` | `boolean` | Show the loan menu and the year and payment switch. On by default; exports leave them out. |

Drag the handles to change the principal, the rate or the term, use the arrow keys on a focused handle, or click a handle for minus and plus buttons; the change goes back into the loan's line through `onBookChange` and `bookChanges`.

### Drawing a show line

`financeVisuals` maps each show name to a `PackVisual` (a type in `@entrypad/react`), so a page can draw whatever a file's `show` lines ask for without knowing the pack. Each one lists the things in a file it can draw (`subjects`), picks the one a `show` line names (`pick`: the one its option names, else the nearest block above the line, else the first) and draws it (`render`). The editor, the embed player and `@entrypad/markdown` all draw pack visuals this way.

```tsx
import { applyChanges, parse, registerPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";

registerPack(financePack);

function Npv({ text, setText }: { text: string; setText: (text: string) => void }) {
  const { book, models, resolved, shows } = parse(text);
  const file = { book, models, settings: resolved };
  const npv = financeVisuals.npv;
  const subject = npv.pick(file, shows.find((s) => s.visual === "npv"));
  return npv.render({
    file,
    subject,
    onModelChange: (model, next) => setText(applyChanges(text, npv.modelChanges!(text, model, next))),
  });
}
```

| Field of `PackVisual` | What it is |
| --- | --- |
| `label` | What the visual is called in menus, such as "Net present value". |
| `stepsThrough` | Whether it follows the book's entries, so stepping through them (and a GIF of the month) means something. |
| `picksItself` | Whether it has its own menu for choosing among several subjects, so a page adds none. |
| `subjects(file)` | Everything in the file it can draw, each with a `key` and a `label`, in text order. |
| `pick(file, show)` | The key of the subject a `show` line picks. |
| `modelChanges(text, model, next)` | For visuals of a model block: the text changes that write the block's new inputs back. |
| `render(props)` | Draws one subject. It takes `file` (`{ book, models, settings }`), `subject`, `onModelChange` or `onBookChange`, `at`, `controls`, `staticRender` and the props every visual takes. |

In Markdown, `registerBlockVisuals(financeVisuals)` from `@entrypad/markdown` lets `entrypad` blocks show them; do it, with `registerPack`, both where the page is rendered and in the browser bundle that calls `hydrateEntrypad`. A block draws each named visual once, for the subject its first `show` line picks.

## Intermediate visuals

The intermediate pack, `@entrypad/pack-intermediate`, adds visuals for the lines and blocks it reads. Register the pack with core before reading any text; its visuals are in `@entrypad/pack-intermediate/react`, and `intermediateVisuals` maps their show names to `PackVisual`s, as `financeVisuals` does for the finance pack (see "Drawing a show line" above). They take the drag and touch options above, `showDiagnostics`, `diagnostics`, `maxWidth` and `theme`, and keep only the findings about what they draw. Figures always show cents.

| Show name | Component | What it draws |
| --- | --- | --- |
| `lease` | `LeaseSchedule` | A `lease` line in the book: its classification and schedule. |
| `bond` | `BondSchedule` | A `bond` line in the book: its carrying amount, interest and retirements. |
| `deferred-tax` | `DeferredTax` | A `deferred-tax` block: current and deferred tax, year by year. |
| `contract` | `ContractRevenue` | A `contract` block: the five steps of revenue recognition and the contract balance. |

```tsx
import { registerPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";

registerPack(financePack);
registerPack(intermediatePack);

// One map for a page that draws whatever a file's show lines name.
const packVisuals = { ...financeVisuals, ...intermediateVisuals };
```

In Markdown, register them with `registerBlockVisuals(intermediateVisuals)`, as for the finance pack.

### LeaseSchedule

A lease's schedule, from the lessee's side: the five classification tests and the classification in force, the liability and the right-of-use asset over the lease with the payments beneath, the expense by lease year against what the other classification would give, and a table by lease year or by period. At the book's end it gives the current and long-term portions of the liability.

| Prop | Type | What it does |
| --- | --- | --- |
| `book` | `Book` | The book whose `lease` lines it draws. It also takes `onBookChange`, `at`, `showDiagnostics`, `diagnostics`, `maxWidth` and `theme`, as every visual does. |
| `lease` | `string` | The lease to show, by id or name. By default the book's first; with several, a menu picks another. |
| `grain` | `"year"` or `"period"` | A row for each lease year or each payment period. By default `display.leaseGrain`; a switch on the visual changes it. |
| `settings` | `EntrypadSettings` | The settings the text was read with, for the classification thresholds, `lease.shortTerm`, `lease.rateStep` and `display.leaseGrain`. |
| `controls` | `boolean` | Show the lease menu and the rows switch. On by default; exports leave them out. |

- Drag the first payment up or down, the rate up or down in steps of `lease.rateStep` (0.25% by default), or the term left or right a payment period at a time. The arrow keys do the same on a focused handle (hold Shift for ten steps), and so do the minus and plus buttons a click on a handle shows.
- Press Finance or Operating to state the type on the lease line.

Each change goes back into the lease's line through `onBookChange` and `bookChanges`.

### BondSchedule

A bond's carrying amount from the issue price to face at maturity, with each retirement as a step down labelled with its gain or loss; the coupon against interest expense in each period; the price, the discount or premium and the effective rate; and the schedule as a table.

| Prop | Type | What it does |
| --- | --- | --- |
| `book` | `Book` | The book whose `bond` lines it draws. It also takes `onBookChange`, `at`, `showDiagnostics`, `diagnostics`, `maxWidth` and `theme`, as every visual does. |
| `bond` | `string` | The bond to show, by id or name. By default the book's first; with several, a menu picks another. |
| `settings` | `EntrypadSettings` | The settings the text was read with, for `bond.amortization`, `bond.dayCount` and `bond.rateStep`. |
| `controls` | `boolean` | Show the bond menu and the switch between effective interest and straight-line. On by default; exports leave them out. |

- Drag the yield (or the price, on a line with a price) and the coupon rate up or down in steps of `bond.rateStep`, and the term left or right a year at a time.
- Drag a retirement marker a month at a time; dragged to maturity, it is removed. The open marker at maturity adds a retirement of the face still outstanding.
- Every handle moves with the arrow keys too, Shift for ten steps. A click on a handle shows buttons that step it: minus and plus, or left and right arrows for a retirement marker.

### DeferredTax

A `deferred-tax` block year by year: the tax rates, book against tax depreciation for a linked asset, the temporary differences, the bridge from pretax to taxable income, the deferred tax balances with how each year end's balance reverses, and current and deferred tax expense with the effective rate.

| Prop | Type | What it does |
| --- | --- | --- |
| `model` | `Model<DeferredTaxInputs>` | The `deferred-tax` block, from `parse(text).models`. |
| `book` | `Book` | The book in the same file, for pretax income written as `book` and for a linked asset's book depreciation. |
| `onChange` | `(inputs: DeferredTaxInputs) => void` | Called with the block's new inputs when a drag or key press changes them. `deferredTaxChanges(text, model, inputs)` gives the text changes that write them back. Leave it out and the visual is read-only. |
| `settings` | `EntrypadSettings` | The settings the text was read with, for `deferredTax.rateStep` and, for a linked asset, `schedules.firstMonth`. |
| `year` | `number` | The year end the reversal grid shows at first. By default the first year. |
| `controls` | `boolean` | Show the buttons that pick the reversal grid's year end. On by default; exports leave them out. |

- Drag the base rate or a rate change up or down in steps of `deferredTax.rateStep` (1% by default), and a rate change across to move its first year.
- Drag a year's pretax income (unless it is taken from the book) or valuation allowance up or down. Every handle moves with the arrow keys too, Shift for ten steps. A click on a handle shows minus and plus buttons; a rate change also gets left and right arrows for its first year.

### ContractRevenue

A `contract` block as the five steps side by side (stacked on a phone): the contract, its obligations, the transaction price, the allocation by standalone selling price, and recognition over time with the bills and the contract asset or liability.

| Prop | Type | What it does |
| --- | --- | --- |
| `model` | `Model<ContractInputs>` | The `contract` block, from `parse(text).models`. |
| `onChange` | `(inputs: ContractInputs) => void` | Called with the contract's new inputs when a drag or key press changes them. `contractChanges(text, model, inputs)` gives the text changes that write them back. Leave it out and the visual is read-only. |
| `settings` | `EntrypadSettings` | The settings the text was read with, for `revenue.variableMethod` and `revenue.overTimeBasis`. |
| `asOf` | `string` | An ISO date to show the contract's position at as well. `intermediateVisuals.contract` passes the end of the book's period. |

- Drag a standalone selling price, the price, a point-in-time date, either end of a range, a progress measurement, or a bill's date and amount. Every handle moves with the arrow keys too, Shift for ten steps; on an obligation, Enter moves to its handles. A click on a handle shows buttons that step it: minus and plus, left and right arrows for a date, and both pairs for a bill.

## Managerial visuals

The managerial pack, `@entrypad/pack-managerial`, has a visual for each of its blocks, in `@entrypad/pack-managerial/react`. Register the pack with core before reading any text. Each visual takes the drag and touch options above, `showDiagnostics`, `diagnostics`, `maxWidth` and `theme`, and draws only the findings about its own block. Leave out `onChange` and a visual is read-only.

| Show name | Component | What it draws |
| --- | --- | --- |
| `cvp` | `CvpChart` | A `cvp` block: break-even, the target and the margin of safety on a cost-volume-profit or profit-volume chart. |
| `budget` | `MasterBudget` | A `budget` block: the schedules, the cash budget and the budgeted statements. |
| `flexible-budget` | `FlexibleBudget` | A `flexible-budget` block, with its performance report when it has actual figures. |
| `job-costs` | `JobCostFlow` | The file's `overhead-rate` and `job` blocks, beside the book's control accounts. |
| `variances` | `VarianceAnalysis` | A `standard-cost` block: the standard cost card and every variance. |

| Component | Props of its own |
| --- | --- |
| `CvpChart` | `model`, the `cvp` block; `onChange(inputs)`, which `cvpChanges(text, model, inputs)` writes back; `settings`, for the `cvp.*` settings; `chart`, `"cost-volume-profit"` or `"profit-volume"` to start on. |
| `MasterBudget` | `model`, the `budget` block; `onChange(inputs)`, written back by `budgetChanges`; `settings`; `expanded`, the schedules (by id, such as `"production"`) that show every line at first. The cash budget is open by default. `parts: "charts"` draws only the title, the four figures at the top and the two charts, for a small space; the default, `"all"`, draws everything. |
| `FlexibleBudget` | `model`, the `flexible-budget` block; `onChange(inputs)`, written back by `flexibleBudgetChanges`; `settings`. |
| `JobCostFlow` | `book` and `models`, the whole file as `parse` reads it; `onChange(next)`, called with the edited rate and jobs, which `jobChanges(text, jobSetOf(models), next, book, settings)` writes back; `settings`. |
| `VarianceAnalysis` | `model`, the `standard-cost` block; `onChange(inputs)`, written back by `standardCostChanges`; `settings`; `controls`, the button that lists the standard cost entries (on by default; exports leave it out). |

A click on a handle shows buttons that step it as the arrow keys do, and a click on a job card opens its cost sheet and shows arrows that move it a stage. What each one draws, and what its handles and keys change, is in the [managerial pack's reference](managerial.md).

`managerialVisuals` maps the five show names to `PackVisual`s, as `financeVisuals` does for the finance pack (see "Drawing a show line" above), and the editor, the embed player, `@entrypad/markdown` and the Obsidian plugin draw them that way. `job-costs` has one subject, the whole file, since it draws the rate and every job together. A move or a new rate changes one block, so it comes back through `onModelChange` as that block (a job, or the rate) with its new inputs, and `modelChanges` reads the book's period from the text to date a new `finished` or `sold` line. In Markdown, call `registerBlockVisuals(managerialVisuals)` alongside `registerPack(managerialPack)`, both where the page is rendered and in the browser bundle.

## Embedding a visual

The editor's Copy embed link button copies a link to the embed player with the book in the editor: one visual filling its frame, with buttons, the arrow keys or a swipe to step through the entries. Put the link in an iframe on any page:

```html
<iframe src="https://entrypad.devshroff.com/embed/?visual=t-accounts#v2:..." width="900" height="600" title="T-accounts"></iframe>
```

The book rides in the link after the `#`, which a browser never sends to a server. `visual` is the `show` name of the visual to draw; without it, the embed draws the one the book's first `show` line names, or T-accounts. `at` starts the embed after that many entries, and `method` draws the statement of cash flows by the `direct` or `indirect` method. A drag in an embed changes only what that viewer sees.

Embedded visuals count their views with GoatCounter, so a page that embeds one has its visitors' browsers send GoatCounter a request with their IP address, browser details and screen width, and the address of the embedding site without its path. The book and anything typed are never sent, and a browser set to Do Not Track or Global Privacy Control sends nothing.

## Exporting a visual

`@entrypad/export`, also in `entrypad`, saves any visual on the page as SVG with its fonts embedded, as PNG, to the clipboard, or as an animated GIF. See [its README](https://github.com/kiwisontoast/entrypad/blob/main/packages/export/README.md) for the functions.
