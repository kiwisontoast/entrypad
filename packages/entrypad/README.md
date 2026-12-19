# Entrypad

Live, draggable accounting visuals for presentations and reports. You write the journal entries in a plain-text shorthand; Entrypad draws the T-accounts, the accounting equation, the trial balance, the financial statements, the cash flow statement and depreciation schedules from them. Drag a transaction in any view and the others follow.

Entrypad is in active development: version 0.2 works today, and its features and the shorthand format may still change before 1.0.

```sh
npm install entrypad react react-dom
```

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

This package brings three together:

| Package | What it holds |
| --- | --- |
| [`@entrypad/core`](https://www.npmjs.com/package/@entrypad/core) | The book model: the shorthand parser, the checks, the statements and other views, hledger and spreadsheet import |
| [`@entrypad/react`](https://www.npmjs.com/package/@entrypad/react) | The visuals as React components |
| [`@entrypad/export`](https://www.npmjs.com/package/@entrypad/export) | SVG, PNG, clipboard and GIF export |

These are separate:

- [`@entrypad/markdown`](https://www.npmjs.com/package/@entrypad/markdown) draws `entrypad` code blocks in Markdown docs and slide decks.
- [`@entrypad/pack-finance`](https://www.npmjs.com/package/@entrypad/pack-finance) adds corporate finance to the shorthand: discounted cash flow models, NPV and IRR for single projects, and loan schedules.
- [`@entrypad/pack-intermediate`](https://www.npmjs.com/package/@entrypad/pack-intermediate) adds intermediate accounting: leases, bonds, deferred tax and revenue from contracts with customers.
- [`@entrypad/pack-managerial`](https://www.npmjs.com/package/@entrypad/pack-managerial) adds managerial accounting: cost-volume-profit, master and flexible budgets, job costing and standard cost variances.

Install a pack alongside this package and register it once, before reading any text, as in `registerPack(financePack)`.

Where a component and a core type share a name, the component keeps it here: `Equation`, `TrialBalance` and `CashFlow` are components, and core's types of those names are `EquationTotals`, `TrialBalanceFigures` and `CashFlowStatement`.

The shorthand is documented in the [shorthand reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/shorthand.md) and the components in the [component reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/components.md). The editor and live examples are at [entrypad.devshroff.com](https://entrypad.devshroff.com).

Entrypad's drag interactions are built on [Dragology](https://github.com/declarative-dragging/dragology), and the project is inspired by [Declarative Dragging](https://declarative-dragging.github.io/).

## Stability

From version 1.0.0, this package follows semantic versioning: a breaking change to anything it re-exports comes only in a new major version. The promise is that of `@entrypad/core`, `@entrypad/react` and `@entrypad/export`, which this package brings together; `@entrypad/core/exact` and `@entrypad/react/pack-kit` stay in their own packages.

## Licence

MIT
