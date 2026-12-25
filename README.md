# Entrypad

Drag a transaction onto the books and watch the T-accounts, the accounting equation and the financial statements move with it.

Entrypad is an open-source toolkit for accountants. It turns plain-text journal entries into live accounting visuals for presentations and reports. You write the books the way you would write a general journal, and Entrypad draws linked diagrams you can drag to change.

> **Status:** version 1.0. The packages follow semantic versioning; [Stability](#stability) says what that covers.

Try it at [entrypad.devshroff.com](https://entrypad.devshroff.com): drag a card onto the books, step through a month of a sample business, or [start a blank book](https://entrypad.devshroff.com/editor/?example=blank) of your own in the editor.

## What it does

- Reads entries written the way a general journal lays them out: debits flush left, credits indented.
- Draws T-accounts, A = L + E, the trial balance, the income statement, retained earnings, the balance sheet, the cash flow statement (direct and indirect) and depreciation schedules from the same entries, so they always agree.
- Lets you drag to change the books: post a transaction by dropping its card on an account, reclassify a line by dragging it onto another account, or drag an amount up or down. Every drag has a keyboard equivalent.
- Underlines unbalanced entries and unknown accounts the way a spell checker underlines typos. You can keep working, and the underlines never show up in exports.
- Presents live in the browser, exports PNG, SVG or an animated GIF, embeds a visual in any page that accepts iframes, and draws `entrypad` code blocks in Markdown.
- Accepts rows pasted from Excel or Google Sheets, CSV files, and hledger and ledger journals.

## Using it in your own app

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

The [shorthand reference](docs/shorthand.md) covers the format and the [component reference](docs/components.md) the visuals. The packages are `entrypad` (core, react and export in one install), [`@entrypad/core`](packages/core), [`@entrypad/react`](packages/react), [`@entrypad/export`](packages/export) and [`@entrypad/markdown`](packages/markdown).

Three packs add to the shorthand. Register a pack once with core's `registerPack`, before reading any text. A pack's calculations install and run without React, and its visuals, in the pack's `/react` entry, need `@entrypad/react`.

- [`@entrypad/pack-finance`](packages/pack-finance): corporate finance, with discounted cash flow valuations, NPV, IRR and payback for single projects, and loan schedules.
- [`@entrypad/pack-intermediate`](packages/pack-intermediate): intermediate accounting, with leases, bonds, deferred tax and revenue from contracts with customers.
- [`@entrypad/pack-managerial`](packages/pack-managerial): managerial accounting, with cost-volume-profit and break-even analysis, master and flexible budgets, job costing and standard cost variances.

## A quick look at the format

```
Jan 1  Owner invests cash
  Cash                    10,000
      Common Stock                 10,000

Jan 3  Buy oven, half cash, half note
  Equipment                8,000
      Cash                          4,000
      Notes Payable                 4,000

show t-accounts: Cash, Equipment, Notes Payable
show equation
```

## Roadmap

1. Core: the parser, the ledger model, T-accounts, the accounting equation, and an editor that flags mistakes as you type. Done.
2. First release, 0.1: the full set of statements, schedules, export, embedding, and this website with live demos. Done.
3. Corporate finance: discounted cash flow valuations with a sensitivity grid, NPV, IRR and payback for single projects, and loan schedules, each with a visual you can drag. A valuation can take its base year from the book in the same file, with revenue from the income statement and working capital from the balance sheet. Released as `@entrypad/pack-finance`.
4. Intermediate accounting: leases, bonds, deferred taxes and revenue recognition, each with a schedule the books are checked against and a visual you can drag. Released as `@entrypad/pack-intermediate`.
5. Managerial accounting: cost-volume-profit, budgets, job costing and variances, each with a visual you can drag. The books are checked against the job cost sheets. Released as `@entrypad/pack-managerial`.
6. Editing on phones and tablets: a layout for small screens, an entry form, and a tap or a step button for every drag. Done.
7. Version 1.0: every package's public entry points covered by a stability promise, after an independent review of the accounting, the arithmetic, the parser, the interface, security, accessibility, the docs and the tests. Done.

## Development

You need Node 24 or later and pnpm 10. With Corepack, `corepack enable` picks up the pnpm version pinned in `package.json`. Without it, install pnpm with `npm install -g pnpm@10`.

```
pnpm install     # install dependencies
pnpm dev         # run the site locally at http://localhost:5173
pnpm test        # unit tests
pnpm typecheck   # TypeScript checks across every package
pnpm build       # build the packages and the site
pnpm e2e         # browser tests
pnpm examples    # regenerate the sample books in examples/
pnpm check:packages  # after pnpm build: pack each package and import it as npm would install it
```

Before the first `pnpm e2e`, install the test browsers once with `pnpm --filter @entrypad/site exec playwright install chromium webkit`. The browser tests build the site and serve it on port 4173 themselves (`ENTRYPAD_E2E_PORT` picks another), and stop if something else is already on that port. To test a server you started there yourself, set `ENTRYPAD_E2E_REUSE=1`.

`pnpm dev` serves the public site (the landing page at `/`, the editor at `/editor/`, the embed player at `/embed/` and the references at `/docs/`) and six development pages that aren't published:

- `/dev/`, an index of every page, public and development.
- `/markdown/`, a docs page written in Markdown. Its `entrypad` code block is drawn as plain SVG on the page, then becomes draggable once the client script runs.
- `/visuals/`, every visual on a sample book, with step-through, and each pack's visuals on its own examples.
- `/touch-probe/`, to open on a phone or tablet: the viewport and keyboard figures, the form inputs and a T-account drag.
- `/spike/`, the original prototype of dragging entries onto T-accounts.
- `/fonts/`, a typeface comparison.

To try them on a phone, run `pnpm --filter @entrypad/site dev:phone` and open the network address it prints on a phone on the same Wi-Fi.

`examples/` holds sample books for invented businesses, and samples for each pack:

- a month each of a bakery (`sunrise-bakery.entrypad`), a bike shop (`spoke-and-chain-bikes.entrypad`) and a consulting firm (`northfield-advisory.entrypad`), and the bakery's full year (`sunrise-bakery-2026.entrypad`). Each has an `.expected.json` with its balances, trial balance, accounting equation, financial statements, cash flow statement and depreciation schedules.
- For the finance pack, single projects (`projects.entrypad`) with their NPV, IRR and payback, and `dcf.ts`, which works out the figures for the pack's DCF models.
- For the intermediate pack, leases, bonds, deferred tax and customer contracts (`leases`, `bonds`, `deferred-tax` and `contracts`), and Copperline Fabrication's year (`copperline-fabrication-2027.entrypad`), which has all four in one book.
- For the managerial pack, cost-volume-profit (`cvp` and `cvp-sales-mix`), master and flexible budgets (`budgets`), standard costs and variances (`variances` and `variances-signed`), and a month each of three job shops (`cedar-and-pine-cabinetry`, `brightwater-signs` and `millrace-machine-works`; `cedar-and-pine-month-end` posts the Cedar & Pine jobs as month-end summaries).

The `.ts` file behind each sample works its figures out with plain arithmetic and none of Entrypad's code, and the tests check Entrypad against the `.expected.json` files they write. Run `pnpm examples` to regenerate the books, projects, budgets, cost-volume-profit, jobs, leases, variances and Copperline Fabrication; `bonds.ts`, `contracts.ts` and `deferred-tax.ts` run on their own, as in `node examples/bonds.ts`.

The repo is a pnpm workspace. `packages/core` has no React dependency. It holds the book model, the shorthand parser, the checks behind the underlines, hledger and spreadsheet import, hledger export, and the views: ledger, accounting equation, trial balance, financial statements, cash flow statement and depreciation schedules. `packages/react` holds the visuals, `packages/export` exports them as SVG, PNG and GIF, `packages/markdown` draws `entrypad` code blocks in Markdown through remark, rehype or markdown-it plugins, and `packages/pack-finance`, `packages/pack-intermediate` and `packages/pack-managerial` hold the three packs. `apps/site` is the website and `apps/obsidian` the Obsidian plugin.

## Stability

Entrypad follows semantic versioning. A breaking change to any of these comes only in a new major version:

- the main entry of every package: `entrypad`, `@entrypad/core`, `@entrypad/react`, `@entrypad/export`, `@entrypad/markdown` and the three packs;
- each pack's `/react` entry, such as `@entrypad/pack-finance/react`;
- `@entrypad/markdown/client`, which brings a rendered page's figures to life;
- `@entrypad/core/exact`, the exact arithmetic the packs build on;
- the `Pack` interface, which a pack written outside this repo implements;
- the shorthand format: a book with no errors in 1.0 means the same thing in every 1.x release, with the same entries, accounts, amounts and dates. Later 1.x releases can add new keywords, blocks and settings, but never change what an existing book says. If a statement or schedule turns out to be worked out wrongly, the fix can still come in a 1.x release, and its changelog says so.

`@entrypad/react/pack-kit` is outside this promise. It holds the building blocks of Entrypad's own visuals, and any release may change it. So may anything a package doesn't export from one of the entries above.

## Credits

Entrypad builds its drag interactions on [Dragology](https://github.com/declarative-dragging/dragology), the declarative dragging library by Josh Horowitz and Andrew Blinn. Their project site, [Declarative Dragging](https://declarative-dragging.github.io/), inspired this one.

## Licence

MIT. Copyright (c) 2026 Dev Shroff. See [LICENSE](LICENSE).
