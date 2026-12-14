# @entrypad/react

The visuals of [Entrypad](https://entrypad.devshroff.com) as React components: T-accounts, journal entry cards, the accounting equation, the trial balance, the financial statements, the cash flow statement and depreciation schedules. Each one draws from a book, and dragging in it changes the book, so every view on the page moves together.

```sh
npm install @entrypad/react @entrypad/core react react-dom
```

`npm install entrypad` brings this package, the book model and export in one.

## Usage

```tsx
import { parse } from "@entrypad/core";
import { Equation, HighlightProvider, TAccount } from "@entrypad/react";
import { useState } from "react";

const text = `Jan 1  Owner invests cash
  Cash            10,000
      Common Stock         10,000`;

export function Books() {
  const [book, setBook] = useState(() => parse(text).book);
  return (
    <HighlightProvider>
      <TAccount book={book} onBookChange={setBook} />
      <Equation book={book} />
    </HighlightProvider>
  );
}
```

Leave out `onBookChange` and a visual is read-only. `at` shows the book as it stood after a given number of entries, for stepping through a month in a presentation. Every drag has a keyboard equivalent, and dragging works with a finger on touchscreens.

| Component | Shows |
| --- | --- |
| `TAccount` | T-accounts with every posting and the balance. Drag an amount to another account, or up and down to change it. |
| `EntryCards` | Each entry as a card. Drag a line to the other side. A book that spans several months shows one month at a time, with a month picker. |
| `Equation` | Assets against liabilities plus equity, drawn to scale. |
| `TrialBalance` | Debit and credit balances with their totals. |
| `StatementFlow` | The income statement, retained earnings and the balance sheet, linked. |
| `CashFlow` | The statement of cash flows by the indirect or direct method. |
| `Schedule` | A depreciation schedule with handles for cost, salvage value and useful life. |
| `HighlightProvider` | Links the visuals inside it: pointing at a line lights up its entry in all of them. |

The full list of props is in the [component reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/components.md). With `staticRender`, the draggable visuals draw plain SVG with no browser APIs, for rendering on a server.

The visuals use Source Sans 3 when the page loads it, and the system sans-serif otherwise. Drags run on [Dragology](https://github.com/declarative-dragging/dragology).

## Visuals from packs

A pack, such as [`@entrypad/pack-finance`](https://www.npmjs.com/package/@entrypad/pack-finance), can bring visuals of its own. It describes each one as a `PackVisual`: its label, the things in a file it can draw, which of them a `show` line picks, and how to draw one. Hosts that draw `show` lines, such as the editor and `@entrypad/markdown`, take a map of these by `show` name, so they can draw a pack's visuals without knowing the pack. `shownPackVisuals(shows, visuals)` gives the names a file's `show` lines ask for, in order.

`@entrypad/react/pack-kit` holds the building blocks this package's visuals are made from (`VisualShell`, `useDragReporter`, `useRedrawKey`, `mirroredAria` and others), and the Dragology parts they draw with, so a pack's visuals can follow the same rules for drags, focus and screen readers. They are for pack authors, and they may change in any 0.x release.

## Licence

MIT
