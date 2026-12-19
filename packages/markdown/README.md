# @entrypad/markdown

Draws `entrypad` code blocks in Markdown as [Entrypad](https://entrypad.devshroff.com) visuals: T-accounts, journal entry cards, the accounting equation, the trial balance, the financial statements, the cash flow statement and depreciation schedules, as well as any registered pack's visuals. It has plugins for remark and markdown-it, so it works in docs sites and in Markdown slide tools such as Marp.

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

Leave markdown-it's `html` option off, as it is by default. Any HTML written in a document then shows as plain text, so the output is safe to publish whoever wrote the document. Turning `html` on lets that HTML onto the page, scripts included.

## remark and rehype

Sanitise the document first, then let `rehypeEntrypad` draw the figures. The sanitiser runs before any figure exists, treats the blocks as ordinary code and checks the rest of the document as usual.

```sh
npm install remark remark-rehype rehype-sanitize rehype-stringify
```

```ts
import { remark } from "remark";
import remarkRehype from "remark-rehype";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { rehypeEntrypad } from "@entrypad/markdown";

const html = String(
  await remark()
    .use(remarkRehype)
    .use(rehypeSanitize)
    .use(rehypeEntrypad, { width: 720 })
    .use(rehypeStringify, { allowDangerousHtml: true })
    .process(source),
);
```

remark-rehype drops any HTML written in the document unless told otherwise, so keep its default. The figures are then the only raw HTML left, and rehype-stringify needs `allowDangerousHtml` to write them out; without it they appear as escaped text. Never add rehype-raw, or `allowDangerousHtml` on remark-rehype, to this pipeline: either one lets a document's own HTML through.

`remarkEntrypad` does the same job earlier, turning each block into raw HTML in the Markdown tree. Keeping those blocks means keeping every bit of raw HTML in the document, so use it only for documents you wrote yourself:

```ts
import remarkHtml from "remark-html";
import { remarkEntrypad } from "@entrypad/markdown";

// Trusted documents only: this passes the document's own HTML through unchanged.
const html = String(await remark().use(remarkEntrypad).use(remarkHtml, { sanitize: false }).process(source));
```

## Making the figures live

```ts
import { hydrateEntrypad } from "@entrypad/markdown/client";

hydrateEntrypad();
```

Each figure becomes the same visuals, now draggable, with the highlight linked across a figure's visuals. A drag changes only what that reader sees. Load the fonts your site uses for body text; the visuals use Source Sans 3 when the page has it and the system sans-serif otherwise.

`hydrateEntrypad` takes over only the figures the plugins drew, which carry an `entrypad-figure` attribute. HTML sanitisers drop attributes they don't know, so a figure a visitor writes into a comment on the same page stays as written. That is one more reason to sanitise a document before the plugins draw its figures, as above: a sanitiser run afterwards strips the attribute from the real figures too.

Figures drawn by this package are part of your page and send nothing anywhere. Entrypad's embed player, which shows a visual in an iframe, is different: embedded visuals count their views with GoatCounter, so a page that embeds one has its visitors' browsers send GoatCounter a request with their IP address, browser details and screen width, and the address of the embedding site without its path. The book and anything typed are never sent, and a browser set to Do Not Track or Global Privacy Control sends nothing.

## Visuals from packs

Blocks can show a pack's visuals too, such as the finance pack's `show dcf`, `show npv` and `show loan`. Register the pack with core, and its visuals here with `registerBlockVisuals`:

```ts
import { registerPack } from "@entrypad/core";
import { registerBlockVisuals } from "@entrypad/markdown";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";

registerPack(financePack);
registerBlockVisuals(financeVisuals);
```

Do both wherever blocks are drawn: on the server, before the plugins run, and in the browser bundle that calls `hydrateEntrypad`. `isBlockVisual(name)` says whether a block can show a visual of that name, and `unregisterBlockVisuals` takes visuals away again.

## Drawing blocks yourself

The plugins are built on a few functions a host can use directly, as the Obsidian plugin does:

- `renderBlock(source, options)` gives the HTML of one block's figure, with each visual drawn as plain SVG.
- `visualsFor(parsed)` lists the visuals a block shows, by name: those its `show` lines name, or T-accounts when they name none.
- `blockVisual(name, parsed, book, width, onBookChange)` draws one of them as a React element, live when `onBookChange` is given.
- `blockVisuals` lists core's visuals by name, and `LANGUAGE` is the fence language the plugins look for, `entrypad`.

## Stability

From version 1.0.0, this package follows semantic versioning: a breaking change to its main entry, `@entrypad/markdown`, or to `@entrypad/markdown/client` comes only in a new major version.

## Licence

MIT
