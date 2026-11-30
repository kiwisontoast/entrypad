# @entrypad/markdown

Draws `entrypad` code blocks in Markdown as [Entrypad](https://entrypad.devshroff.com) visuals: T-accounts, journal entry cards, the accounting equation, the trial balance, the financial statements, the cash flow statement and depreciation schedules. It has plugins for remark and markdown-it, so it works in docs sites and in Markdown slide tools such as Marp.

````md
```entrypad
Jan 1  Owner invests cash
  Cash                    10,000
      Common Stock                 10,000

show t-accounts: Cash, Common Stock
```
````

The block's `show` lines choose the visuals (T-accounts when there are none). On the server each one is drawn as plain SVG, so the page reads well with no script; in the browser a small client script makes them draggable.

```sh
npm install @entrypad/markdown react react-dom
```

## markdown-it (and Marp)

```ts
import MarkdownIt from "markdown-it";
import { markdownItEntrypad } from "@entrypad/markdown";

const md = new MarkdownIt().use(markdownItEntrypad, { width: 720 });
const html = md.render(source);
```

With Marp, `new Marp().use(markdownItEntrypad)`.

## remark

```ts
import { remark } from "remark";
import remarkHtml from "remark-html";
import { remarkEntrypad } from "@entrypad/markdown";

const html = String(await remark().use(remarkEntrypad).use(remarkHtml, { sanitize: false }).process(source));
```

The plugin turns each block into raw HTML, so a rehype pipeline needs `allowDangerousHtml` (or rehype-raw) to keep it.

## Making the figures live

```ts
import { hydrateEntrypad } from "@entrypad/markdown/client";

hydrateEntrypad();
```

Each figure becomes the same visuals, now draggable, with the highlight linked across a figure's visuals. A drag changes only what that reader sees. Load the fonts your site uses for body text; the visuals use Source Sans 3 when the page has it and the system sans-serif otherwise.

## Licence

MIT
