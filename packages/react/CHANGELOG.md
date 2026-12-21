# Changelog

## 1.0.0 (21 December 2026)

The first stable release. The README's Stability section says what the 1.0 promise covers and what it leaves out.

### Changed

- `TAccount` draws fewer elements, so a drag on a long book keeps its frames short: the postings share one description, by `aria-describedby`, rather than a `<desc>` each; they sit straight in their account's group; on touch layouts, which show no tooltips, they leave out the `<title>` their mirrored `aria-label` already gives; and the balance is drawn in the account's static frame. A drag on the full-year book on a phone at 4x CPU slowdown had a longest task of 585 to 935 ms, and now about 100 to 300 ms.
- An amount drag ends without a drop animation, since the amount is already where it lands. On a long book that animation took a frame of half a second on a phone. `withAmount` gives back the book itself when the amount is unchanged, so a drag that ends where it started changes nothing.
- `EntryCards` and `Schedule` call `onRenderState` each time they draw, as `TAccount` and `StatementFlow` do.
- An entry card line's name says to press Enter to flip it only with desktop-sized rows. With touch-sized targets there is usually no keyboard.
- `CashFlow` by the direct method shows operating cash by class, each class opening to its entries, with the reconciliation of net income beneath (`cashFlow.reconciliation`).
- `cashItemId` takes a class as its third argument, for an entry whose operating cash is in more than one class.
- The `Schedule` life handle and `nudgeAsset` stop at 100 years, the longest life an asset line can have.
- `CashFlow` by the indirect method shows the supplemental cash flow information beneath the statement: the interest paid and the income taxes paid, net of refunds, when either isn't zero (`cashFlow.supplemental`). Static renders and exports include it.
- `CashFlow` has a table of the statement for screen readers, as the other statements do: every section, line and total, the direct method's classes, the reconciliation and the supplemental information, with negative amounts read as "negative".
- An indirect adjustment's row id is made from the line's `key` when core gives one, its colon written as two hyphens (`cf-adj-finance-lease-liability--interest-paid`), so two lines under one account keep their own rows.
- The `Schedule` life handle stops at 100 years, the longest life an asset line can have.
- The README lists every export of the main entry, `PostingBoard`, `SettingsPanel`, `theme`, `useHighlight` and `reclassify` among them, and says what the 1.0 stability promise covers: the main entry. From 1.0.0, a breaking change to it comes only in a new major version (see the README). `@entrypad/react/pack-kit` is outside the promise, and any release may change it.

### Breaking changes

- `staticSvg` moved to `@entrypad/react/pack-kit`, beside the other building blocks for packs' visuals.
- The main entry no longer exports these, which were the visuals' own workings: the element id helpers `cardId`, `cardLineId`, `cashItemId`, `postingId`, `statementAmountId`, `tAccountId` and `trialBalanceRowId`; the drag helpers `flipSide`, `nudgeAsset`, `retag`, `scrubTarget`, `withAsset` and `withStatementAmount`; and `periodCaption`.

## 0.2.1

Works with `@entrypad/core` 0.2.

### Changed

- Clicking an entry card line no longer flips it between debit and credit, because a stray click could reverse a line without anyone noticing. Enter still flips the focused line, and a page can offer a tap or click alternative through `onSelect`.

### Added

- `targetSize` on `InteractionProps` sets the touch area of each line, posting and handle that can be dragged: at least that many pixels, and never under 24. Lines and postings are spaced that far apart.
- `fingerDrags: false` lets a finger on a visual scroll the page instead of starting a drag. The mouse and taps work as before.
- `onSelect` reports the entry and line that was tapped or clicked (a `TapTarget`) in place of the visual's own click behaviour, so a page can offer each drag's change by tap.
- Clicking or tapping an amount or slider in `TAccount`, `StatementFlow` or `Schedule` shows a small stepper with Decrease and Increase buttons, so it can be changed without dragging.
- `STEPS` and `namedSteps` in `@entrypad/react/pack-kit` give a pack visual's handles the same stepper, and `handleArea` gives the size of a handle's touch area. Like the rest of the pack kit, they may change in any 0.x release.

## 0.2.0

Needs `@entrypad/core` 0.2. Its changes to the statements show in these visuals: see its changelog.

### Breaking changes

- `Highlight.entry` is optional, since a highlight can now name statement rows (`Highlight.rows`) instead of an entry. Code that reads `useHighlight()` should allow for it being undefined.

### Changed

- `EntryCards` shows one month at a time in a book that spans several months, with a month picker and arrow keys (`byMonth`, `month` and `onMonthChange`; the editor's setting is `display.cardsByMonth`). A book within one month looks as before.
- `TAccount` amounts are spin buttons, the focus stays on an amount through a move, and a read-only T-account gives screen readers a table. The statements and the depreciation schedule give screen readers tables too, and their sliders and spin buttons state their values.
- `CashFlow` keeps the focus when a line moves or the step buttons change, and keeps dimmed rows readable.
- Entry cards fit a phone screen, with larger line targets, and the muted text and the equation's labels have more contrast (`theme.muted` is `#636b74`).
- A visual redraws only when what it draws has changed, and a finger scrolling the page from a visual no longer redraws it from scratch.
- `StatementFlow` and `CashFlow` show the lines registered packs add, such as the current portion of long-term debt and a pack's named noncash adjustments, and `Schedule`'s yearly rows follow the fiscal year.

### Added

- `animateChanges` (on `InteractionProps`, on by default): turn it off and a change to a visual's props redraws it afresh instead of animating, which is quicker for a visual nobody can see.
- `idPrefix` on `TAccount`, `Equation` and `PostingBoard`, so several copies can share a page.
- `onMethodChange` on `CashFlow`, and `onAssetChange` and `onGrainChange` on `Schedule`, so a page can keep track of what their on-screen switches show (to export it, say).
- `cashItemId` takes an optional section, for an entry split between sections.
- Pack visuals: the `PackVisual`, `PackFile`, `PackSubject` and `PackVisualProps` types, and `shownPackVisuals`, which let hosts draw a pack's visuals by `show` name.
- `@entrypad/react/pack-kit`, the building blocks Entrypad's visuals are made from, for packs' visuals: `VisualShell`, `useDragReporter`, `useRedrawKey`, `useLatest`, `useFocusKeeper`, `useFindings`, `mirroredAria`, `outOfTabOrder`, `hitArea`, `closestWith`, `resolveTheme`, `squiggle`, `amountStep`, `money`, `spokenMoney`, `viewBook`, `DRAG_HANDLE`, `KEEP_CLICKS` and `SR_ONLY`, with the Dragology parts a visual draws with. `textWidth` and `wrapLines` measure and wrap text to fit a drawing's width, and `fixedLines` keeps it on a set number of lines. They may change in any 0.x release.

## 0.1.0

First release.
