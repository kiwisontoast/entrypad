# @entrypad/pack-finance

The corporate finance pack for [Entrypad](https://entrypad.devshroff.com). It adds three things to Entrypad's shorthand:

- `model` blocks, which value a business by discounted cash flow.
- `project` blocks, which give one investment's NPV, IRR, payback and discounted payback.
- `loan` lines, which give a book's loans their level-payment schedules, check the book's loan entries against them, and show the principal due within a year as the current portion of long-term debt on the balance sheet.

Every figure is worked out exactly: rates are written to four decimal places of a percent at most (`6.875%`) and held exactly, discount factors are fractions, and each figure shown is rounded to the cent once. This is the pack's first release, and its shorthand may still change before 1.0.

```sh
npm install @entrypad/pack-finance @entrypad/core
```

The visuals need `@entrypad/react` and React as well:

```sh
npm install @entrypad/react react react-dom
```

`@entrypad/core` is a peer dependency, so the pack registers with the same copy of core the rest of your app uses. `@entrypad/react` and React are optional peers: the calculations install and run without them.

## Registering the pack

```ts
import { registerPack } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";

registerPack(financePack);
```

Do this once, before reading any text. From then on `parse` reads models and projects into `models` and loans into the book, `diagnose` and `diagnoseModels` run the pack's checks, and `set` lines take its settings. With `entrypad` installed, `registerPack` comes from there too.

## An example

A book with a loan, and a project in the same file:

```entrypad
book "Sunrise Bakery" period 2026-01-01..2026-03-31
loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03

Jan 3  Borrow from the bank   [financing]
  Cash                 6,000
      Notes Payable              6,000

project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000

show loan
show npv
```

```ts
import { parse } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { formatIrrs, formatYears, loansOf, loanSchedule, projectFigures } from "@entrypad/pack-finance";
import type { ProjectInputs } from "@entrypad/pack-finance";

const { book, models, diagnostics } = parse(text);
diagnostics; // []

const schedule = loanSchedule(loansOf(book)[0]!);
schedule.payment; // 18253, in cents: $182.53 a month
schedule.rows[0]; // { number: 1, date: "2026-02-03", opening: 600000, payment: 18253, interest: 3000, principal: 15253, closing: 584747 }

const project = models.find((m) => m.kind === "project") as Model<ProjectInputs>;
const figures = projectFigures(project.data);
figures.npv; // 71132, in cents
formatIrrs(figures.irrs); // "9.68%"
formatYears(figures.payback!, 1); // "3.0"
formatYears(figures.discountedPayback!, 1); // "3.9"
```

`dcf` values a `model` block the same way, and `dcfGrid` gives its sensitivity grid. The main entry doesn't import React, so the calculations also run on a server. The exact arithmetic underneath, in exact rates and fractions, is core's, in `@entrypad/core/exact`.

## The main entry

| Export | What it gives |
| --- | --- |
| `financePack` | The pack, for `registerPack` |
| `dcf(model, book, settings)` | A `model` block's valuation: each year's free cash flow and present value, the terminal value and the bridge to equity value |
| `dcfGrid(result.projection, settings)` | The valuation's sensitivity grid |
| `projectFigures(inputs)` | A `project` block's NPV, IRRs, payback and discounted payback |
| `timedFlows(inputs)` | A project's cash flows on its time line, as `npv`, `irrs`, `payback`, `discountedPayback` and `npvProfile` (NPV at each of several rates) take them |
| `formatIrrs`, `formatIrr` and `formatYears` | IRRs and paybacks written as the visuals write them |
| `loansOf(book)` and `loanSchedule(loan)` | A book's loans, and a loan's level payment and the interest and principal of each payment |
| `loanYears(schedule)` | The payments grouped by calendar year |
| `loanPortions(schedule, date)` | The principal due within a year of a date, and the rest |
| `fitsLoan(loan)` | Whether a loan's schedule is small enough to show: its figures stay within the largest amount Entrypad can draw |
| `modelChanges` and `projectChanges` | The changes that write a visual's new inputs into the text |

## Visuals

`@entrypad/pack-finance/react` has a visual for each, and a `show` line names it:

| Component | Shown by | What it draws |
| --- | --- | --- |
| `Dcf` | `show dcf` | A model's assumptions, each with a handle; free cash flow and its present value year by year; the terminal value; the bridge from enterprise value to equity value; and a sensitivity grid |
| `ProjectCashFlows` | `show npv` | A project's cash flows as bars to drag, a handle for the rate, NPV, IRR and both paybacks, and NPV plotted against the rate |
| `LoanSchedule` | `show loan` | A loan's balance over its term and its payments by year or by payment, with handles for the principal, the rate and the term |

```tsx
import { applyChanges, bookChanges, parse } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { projectChanges } from "@entrypad/pack-finance";
import type { ProjectInputs } from "@entrypad/pack-finance";
import { LoanSchedule, ProjectCashFlows } from "@entrypad/pack-finance/react";
import { useState } from "react";

export function Finance({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  const { book, models, resolved } = parse(text);
  const project = models.find((m) => m.kind === "project") as Model<ProjectInputs>;
  return (
    <>
      <LoanSchedule book={book} onBookChange={(next) => setText(applyChanges(text, bookChanges(text, book, next, resolved)))} />
      <ProjectCashFlows model={project} settings={resolved} onChange={(inputs) => setText(applyChanges(text, projectChanges(text, project, inputs)))} />
    </>
  );
}
```

A drag comes back as a new book or new inputs, and `bookChanges`, `projectChanges` and `modelChanges` (for `Dcf`) write it into the text, rewriting only the values that changed. Leave out `onBookChange` or `onChange` and a visual is read-only. With `staticRender`, each draws plain SVG with no browser APIs, for rendering on a server. Every drag has a keyboard equivalent.

## Markdown and other hosts

`financeVisuals` maps each `show` name (`dcf`, `npv` and `loan`) to its visual, in the shape `@entrypad/react` calls a `PackVisual`, so a host can draw them without knowing the pack. To draw them in `entrypad` code blocks with `@entrypad/markdown`:

```ts
import { registerPack } from "@entrypad/core";
import { registerBlockVisuals } from "@entrypad/markdown";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";

registerPack(financePack);
registerBlockVisuals(financeVisuals);
```

Do both wherever blocks are drawn: on the server, before the Markdown plugins run, and in the browser bundle that calls `hydrateEntrypad`.

## Reference

The [finance reference](https://github.com/kiwisontoast/entrypad/blob/main/docs/finance.md) covers the shorthand for models, projects and loans, how each figure is worked out, how to cross-check them in a spreadsheet, and the pack's settings and checks.

## Stability

From version 1.0.0, this package follows semantic versioning. A breaking change to its main entry, `@entrypad/pack-finance`, or to its `@entrypad/pack-finance/react` entry comes only in a new major version. Anything those two entries don't export is internal and may change in any release.

## Licence

MIT
