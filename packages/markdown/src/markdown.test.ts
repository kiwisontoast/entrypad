import { Marp } from "@marp-team/marp-core";
import MarkdownIt from "markdown-it";
import { remark } from "remark";
import remarkHtml from "remark-html";
import remarkRehype from "remark-rehype";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { parse } from "@entrypad/core";
// @entrypad/react has no tests of its own; its Schedule handle is checked here, from its source, since nudgeAsset is not public.
import { nudgeAsset } from "../../react/src/Schedule.js";
import { describe, expect, it } from "vitest";
import { markdownItEntrypad, rehypeEntrypad, remarkEntrypad } from "./plugins.js";
import { renderBlock } from "./render.js";

const block = `Jan 1  Owner invests cash
  Cash                    10,000
      Common Stock                 10,000

Jan 3  Buy equipment for cash
  Equipment                4,000
      Cash                          4,000

show t-accounts: Cash, Equipment
show equation
`;

const doc = `# Opening entries

Some prose first.

\`\`\`entrypad
${block}\`\`\`

\`\`\`js
const notTouched = 1 < 2;
\`\`\`
`;

/** A document with HTML of its own that must never reach the page. */
const hostile = `Hello <img src=x onerror=alert(document.domain)>

<script>alert(1)</script>

[link](javascript:alert(1))

\`\`\`entrypad
Jan 1 x
  Cash 10
      Common Stock 10
\`\`\`
`;

/** Text drawn in the figure's SVG, without the markup. */
const drawn = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("renderBlock", () => {
  const html = renderBlock(block);

  it("draws each visual the show lines name, in order, as plain SVG", () => {
    expect([...html.matchAll(/data-visual="([a-z-]+)"/g)].map((m) => m[1])).toEqual(["t-accounts", "equation"]);
    expect(html).toContain("<svg");
    // Only the accounts named: Cash and Equipment, not Common Stock.
    expect(drawn(html)).toContain("Cash");
    expect(drawn(html)).toContain("Equipment");
    expect(html).not.toContain('id="t-common-stock"');
    // Cash 10,000 less 4,000.
    expect(drawn(html)).toContain("6,000");
  });

  it("leaves no trace of the drag engine and no squiggles", () => {
    expect(html).not.toMatch(/dragology/i);
    expect(html).not.toContain("data-entrypad-drag");
    expect(html).not.toMatch(/id="dx-/);
  });

  it("marks its figure with an attribute HTML sanitisers drop, so the client script knows it", () => {
    expect(html).toMatch(/^<figure class="entrypad" entrypad-figure data-entrypad-source="/);
  });

  it("carries the block's text, escaped, for the client script", () => {
    const attr = /data-entrypad-source="([^"]*)"/.exec(html)![1]!;
    const text = attr.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    expect(text).toBe(block);
    expect(renderBlock('Jan 1 "Quoted" & <odd>: Cash 1 / Common Stock 1\n')).toContain("&quot;Quoted&quot; &amp; &lt;odd&gt;");
  });

  it("shows T-accounts when no show line names a visual it can draw", () => {
    expect([...renderBlock("Jan 1 Invest: Cash 100 / Common Stock 100\n").matchAll(/data-visual="([a-z-]+)"/g)].map((m) => m[1])).toEqual([
      "t-accounts",
    ]);
  });

  it("draws the trial balance and the statements as plain SVG too", () => {
    const html = renderBlock(`${block}
show trial-balance
show statement-flow
`);
    expect([...html.matchAll(/data-visual="([a-z-]+)"/g)].map((m) => m[1])).toEqual(["t-accounts", "equation", "trial-balance", "statement-flow"]);
    expect(drawn(html)).toContain("Balance Sheet");
    expect(html).not.toMatch(/dragology/i);
  });

  it("draws the cash flow statement by the method the show line names, and a depreciation schedule", () => {
    const html = renderBlock(
      `${block}asset "Oven" account Equipment cost 4,000 salvage 0 life 4 years method straight-line from 2026-01-03
show cash-flow: direct
show schedule
`,
    );
    expect([...html.matchAll(/data-visual="([a-z-]+)"/g)].map((m) => m[1])).toEqual(["t-accounts", "equation", "cash-flow", "schedule"]);
    expect(drawn(html)).toContain("Statement of Cash Flows");
    expect(drawn(html)).toContain("Oven");
    // Page controls stay out of a static figure.
    expect(html).not.toContain("<button");
    expect(html).not.toMatch(/dragology/i);
  });

  it("draws nothing that takes the focus or acts as a control, since a static figure is one image", () => {
    const html = renderBlock(`Jan 2  Sell for cash
  Cash                       500
      Sales Revenue                    500

Jan 5  Pay rent
  Rent Expense               200
      Cash                             200

show cash-flow: direct
`);
    // The direct method's classes are drawn, closed, but not as buttons.
    expect(html).toContain("data-entrypad-cash-class");
    expect(html).toContain('role="img"');
    expect(html).not.toMatch(/tabindex|role="(button|slider|spinbutton)"| aria-(expanded|pressed|valuetext)=/);
  });

  it("foots the balance sheet's cash as one figure, so no other line moves beyond a rounding of its amount", () => {
    const texts = (html: string) => [...html.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!.trim()).filter(Boolean);
    const after = (t: string[], label: string) => Number(t[t.indexOf(label) + 1]!.replace(/,/g, ""));
    // Cash and Petty Cash (110.50 and 100.50) both round up, to 111 and 101, but together they are 211.
    const t = texts(
      renderBlock(`book "B" period 2026-01-01..2026-01-31
open Cash 100.50
open Petty Cash 100.50
open Accounts Receivable 10.25
open Common Stock 211.25

Jan 5 Sale: Cash 10 / Service Revenue 10

show statement-flow
show cash-flow
`),
    );
    // Accounts Receivable is 10.25, so it shows as 10 or 11.
    expect([10, 11]).toContain(after(t, "Accounts Receivable"));
    // Cash and Petty Cash on the balance sheet add up to the cash flow statement's ending cash.
    expect(after(t, "Cash") + after(t, "Petty Cash")).toBe(after(t, "Cash at end of period"));
    expect(after(t, "Cash at end of period")).toBe(211);
    expect(after(t, "Total assets")).toBe(221);
  });

  it("keeps every cash flow line within a dollar of its amount when net income's own rounding pulls the other way", () => {
    const texts = (html: string) => [...html.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!.trim()).filter(Boolean);
    const after = (t: string[], label: string) => Number(t[t.indexOf(label) + 1]!.replace(/,/g, ""));
    // Net income (1,000.50) keeps its own rounding, 1,001. Operating (1,100.55) and investing (200.55)
    // both round up, one more than the net change (1,301.10) shows, so one of them has to give a dollar back.
    const t = texts(
      renderBlock(`book "B" period 2026-01-01..2026-12-31
open Cash 1,000
open Equipment 5,000
open Common Stock 6,000

Jan 10 Fees: Cash 1,100.55 / Service Revenue 1,100.55

Jun 1 Sell equipment at its cost [investing]: Cash 200.55 / Equipment 200.55

Dec 31 Depreciation [adjusting]: Depreciation Expense 100.05 / Accumulated Depreciation, Equipment 100.05

show cash-flow: indirect
`),
    );
    expect(after(t, "Net income")).toBe(1_001);
    // Depreciation of 100.05 shows as 100 or 101, never 99.
    expect([100, 101]).toContain(after(t, "Depreciation Expense"));
    expect(after(t, "Cash at end of period")).toBe(2_301);
  });

  it("draws overdrawn cash as a bank overdraft under current liabilities", () => {
    const t = [
      ...renderBlock(`book "B" period 2026-01-01..2026-12-31
open Cash 1,000
open Common Stock 1,000

Jan 7 Rent: Rent Expense 6,000 / Cash 6,000

show statement-flow
`).matchAll(/<text[^>]*>([^<]*)<\/text>/g),
    ].map((m) => m[1]!.trim());
    const balanceSheet = t.slice(t.indexOf("Balance Sheet"));
    expect(balanceSheet.slice(balanceSheet.indexOf("Current liabilities"), balanceSheet.indexOf("Current liabilities") + 3)).toEqual([
      "Current liabilities",
      "Bank overdraft",
      "5,000",
    ]);
    expect(balanceSheet[balanceSheet.indexOf("Total assets") + 1]).toBe("0");
    expect(balanceSheet).not.toContain("Cash");
  });

  it("writes a width that isn't a positive number as the default", () => {
    const text = "Jan 1 Invest: Cash 100 / Common Stock 100\n";
    for (const width of ['720" onmouseover="alert(1)', -5, Number.NaN, Infinity] as unknown as number[]) {
      const html = renderBlock(text, { width });
      expect(html).toContain('data-entrypad-width="720"');
      expect(html).not.toContain("onmouseover");
    }
    expect(renderBlock(text, { width: 640 })).toContain('data-entrypad-width="640"');
  });

  it("still draws a book with mistakes in it", () => {
    const html = renderBlock("Jan 1  Owner invests\n  Cash  10,000\n      Common Stock  9,000\n");
    expect(drawn(html)).toContain("10,000");
  });

  it("draws a schedule quickly whatever life an asset line asks for, a 100-year one included", () => {
    const asset = (life: string, method = "straight-line") =>
      `asset "Hall" account Buildings cost 1,000,000 life ${life} method ${method} from 2026-01-01\nshow schedule\n`;
    const started = performance.now();
    // Beyond 100 years the line is flagged and left out, so there is no schedule to draw.
    for (const life of ["10000 years", "1000000 years"]) {
      expect(renderBlock(asset(life)).length).toBeLessThan(20_000);
      expect(renderBlock(asset(life, "double-declining")).length).toBeLessThan(20_000);
    }
    const longest = renderBlock(asset("100 years"));
    expect(drawn(longest)).toContain("Hall");
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("lets the schedule's life handle go no further than an asset line can say", () => {
    const asset = parse('asset "Hall" account Buildings cost 1,000,000 life 99 years from 2026-01-01\n').book.assets![0]!;
    expect(nudgeAsset(asset, "life", 1).life).toBe(1_200);
    expect(nudgeAsset(asset, "life", 5).life).toBe(1_200);
    const months = parse('asset "Hall" account Buildings cost 1,000,000 life 1199 months from 2026-01-01\n').book.assets![0]!;
    expect(nudgeAsset(months, "life", 3).life).toBe(1_200);
  });
});

describe("markdownItEntrypad", () => {
  it("turns entrypad fences into figures and leaves other fences alone", () => {
    const md = new MarkdownIt().use(markdownItEntrypad);
    const html = md.render(doc);
    expect(html).toContain("<h1>Opening entries</h1>");
    expect(html.match(/<figure class="entrypad"/g)).toHaveLength(1);
    expect(html).toContain('<code class="language-js">const notTouched = 1 &lt; 2;');
  });

  it("escapes other code blocks when the host has no fence rule of its own", () => {
    const md = new MarkdownIt();
    delete (md.renderer.rules as { fence?: unknown }).fence;
    md.use(markdownItEntrypad);
    expect(md.render("```js\n<img src=x onerror=alert(1)>\n```\n")).toBe("<pre><code>&lt;img src=x onerror=alert(1)&gt;\n</code></pre>\n");
  });

  it("escapes the document's own HTML with markdown-it's default settings", () => {
    const html = new MarkdownIt().use(markdownItEntrypad).render(hostile);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html.match(/<figure class="entrypad"/g)).toHaveLength(1);
  });

  it("works in a Marp deck", () => {
    const marp = new Marp().use(markdownItEntrypad, { width: 640 });
    const { html } = marp.render(`---\nmarp: true\n---\n\n# Slide one\n\n\`\`\`entrypad\n${block}\`\`\`\n\n---\n\n# Slide two\n`);
    expect(html.match(/<section/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('<figure class="entrypad"');
    expect(html).toContain('data-entrypad-width="640"');
  });
});

describe("remarkEntrypad", () => {
  // Only for trusted documents: keeping the raw figures keeps all raw HTML.
  it("turns entrypad code blocks into figures", async () => {
    const file = await remark().use(remarkEntrypad).use(remarkHtml, { sanitize: false }).process(doc);
    const html = String(file);
    expect(html).toContain("<h1>Opening entries</h1>");
    expect(html.match(/<figure class="entrypad"/g)).toHaveLength(1);
    expect(html).toContain('<code class="language-js">');
  });
});

describe("rehypeEntrypad", () => {
  const safely = async (markdown: string, stringify: { allowDangerousHtml?: boolean } = { allowDangerousHtml: true }) =>
    String(await remark().use(remarkRehype).use(rehypeSanitize).use(rehypeEntrypad).use(rehypeStringify, stringify).process(markdown));

  it("turns entrypad code blocks into figures after sanitising, leaving other code blocks as code", async () => {
    const html = await safely(doc);
    expect(html).toContain("<h1>Opening entries</h1>");
    expect(html.match(/<figure class="entrypad"/g)).toHaveLength(1);
    expect(html).toContain('<code class="language-js">const notTouched = 1 &#x3C; 2;');
  });

  it("draws a block exactly as remarkEntrypad does", async () => {
    const figure = (html: string) => /<figure[\s\S]*<\/figure>/.exec(html)![0];
    const trusted = String(await remark().use(remarkEntrypad).use(remarkHtml, { sanitize: false }).process(doc));
    expect(figure(await safely(doc))).toBe(figure(trusted));
  });

  it("lets none of the document's own HTML through", async () => {
    const html = await safely(hostile);
    expect(html.match(/<figure class="entrypad"/g)).toHaveLength(1);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("javascript:");
  });

  it("writes the figures as escaped text, not HTML, if rehype-stringify isn't told to keep them", async () => {
    const html = await safely(doc, {});
    expect(html).not.toContain("<figure");
    expect(html).toContain("&#x3C;figure");
  });
});
