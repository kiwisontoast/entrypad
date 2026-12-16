import { readFileSync } from "node:fs";
import MarkdownIt from "markdown-it";
import type { Plugin } from "vite";
import { britishLeft, toAmerican } from "./american.js";

/** GitHub-style heading slugs, so the spec's own `#settings` links work. */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Where each document in docs/ is on the site, so a link from one to another works on both. */
const SITE_PAGES: Record<string, string> = {
  "shorthand.md": "/docs/",
  "components.md": "/docs/components/",
  "finance.md": "/docs/finance/",
  "intermediate.md": "/docs/intermediate/",
  "managerial.md": "/docs/managerial/",
};

/** A link between the documents, as the site has it: `shorthand.md#settings` is `/docs/#settings`. Any other link is kept. */
export function siteLink(href: string): string {
  const m = /^(?:\.\/)?([a-z-]+\.md)(#.*)?$/.exec(href);
  const page = m && SITE_PAGES[m[1]!];
  return page ? `${page}${m[2] ?? ""}` : href;
}

/** Renders a Markdown reference page: heading anchors, and a contents list of its second-level headings. */
export function renderReference(markdown: string): { body: string; contents: string; title: string } {
  const md = new MarkdownIt({ html: false, linkify: false });
  const seen = new Map<string, number>();
  const sections: { id: string; text: string }[] = [];
  let title = "";
  md.core.ruler.push("entrypad_heading_ids", (state) => {
    state.tokens.forEach((token, i) => {
      if (token.type !== "heading_open") return;
      const text = state.tokens[i + 1]?.content ?? "";
      if (token.tag === "h1" && !title) title = text;
      let id = slug(text);
      const n = seen.get(id) ?? 0;
      seen.set(id, n + 1);
      if (n) id = `${id}-${n}`;
      token.attrSet("id", id);
      if (token.tag === "h2") sections.push({ id, text });
    });
    // Wide tables scroll sideways on narrow screens, so they take keyboard focus too.
    for (const token of state.tokens) if (token.type === "table_open") token.attrSet("tabindex", "0");
    // Links between the documents go to their pages on the site.
    for (const token of state.tokens) for (const child of token.children ?? []) if (child.type === "link_open") child.attrSet("href", siteLink(String(child.attrGet("href") ?? "")));
  });
  // Code blocks scroll sideways on narrow screens, so they take keyboard focus.
  const fence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => fence(tokens, idx, options, env, self).replace(/^<pre>/, '<pre tabindex="0">');
  const body = md.render(markdown);
  const contents = sections.map((s) => `<li><a href="#${s.id}">${escapeHtml(s.text)}</a></li>`).join("");
  return { body, contents, title };
}

/**
 * Leaves out the parts of a document marked `<!-- not-on-site -->` to
 * `<!-- /not-on-site -->`: written and kept in the repository, but not yet
 * on the site.
 */
export const offSite = (markdown: string) => markdown.replace(/<!-- not-on-site -->[\s\S]*?<!-- \/not-on-site -->\r?\n?/g, "");

/** Prose only: what the dialect check should read. */
export const prose = (markdown: string) => markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");

/**
 * Fills a page's `<!--reference:NAME-->` and `<!--contents-->` markers with
 * the Markdown document `sources[NAME]`, converted to American English for
 * the site. The build stops if a British spelling gets through, so the site
 * never mixes the two.
 */
export function referencePages(sources: Record<string, string>): Plugin {
  return {
    name: "entrypad-reference-pages",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        const marker = /<!--reference:([a-z-]+)-->/.exec(html);
        if (!marker) return html;
        const path = sources[marker[1]!];
        if (!path) throw new Error(`No Markdown source for reference page "${marker[1]}"`);
        const american = toAmerican(offSite(readFileSync(path, "utf8")));
        const left = britishLeft(prose(american));
        if (left.length) throw new Error(`British spellings left in ${path}: ${left.join(", ")} (add them to src/docs/american.ts)`);
        const { body, contents } = renderReference(american);
        return html.replace(marker[0], body).replace("<!--contents-->", contents);
      },
    },
  };
}
