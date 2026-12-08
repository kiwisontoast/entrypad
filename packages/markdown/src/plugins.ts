import { escapeHtml, renderBlock } from "./render.js";
import type { BlockOptions } from "./render.js";

/** The fence language that marks an Entrypad block. */
export const LANGUAGE = "entrypad";

const isEntrypad = (info: string | null | undefined) => (info ?? "").trim().split(/\s+/)[0] === LANGUAGE;

// The few shapes of markdown-it, mdast and hast the plugins touch, so none
// of those libraries is a dependency. The plugins work with any recent version.

interface FenceToken {
  info: string;
  content: string;
}
type FenceRule = (tokens: FenceToken[], idx: number, options: unknown, env: unknown, self: unknown) => string;
interface MarkdownItLike {
  renderer: { rules: { fence?: FenceRule } };
}

/**
 * A markdown-it plugin: ` ```entrypad ` blocks become Entrypad visuals.
 * Works in Marp and anywhere else built on markdown-it. With markdown-it's
 * default `html: false`, raw HTML in a document is escaped, so the output
 * is safe to show whoever wrote the document.
 *
 *     md.use(markdownItEntrypad, { width: 720 })
 */
export function markdownItEntrypad(md: MarkdownItLike, options: BlockOptions = {}): void {
  const fallback = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
    const token = tokens[idx]!;
    if (isEntrypad(token.info)) return renderBlock(token.content, options);
    return fallback ? fallback(tokens, idx, opts, env, self) : `<pre><code>${escapeHtml(token.content)}</code></pre>\n`;
  };
}

interface MdNode {
  type: string;
  lang?: string | null;
  value?: string;
  children?: MdNode[];
}

/**
 * A remark plugin: ` ```entrypad ` blocks become Entrypad visuals, as raw
 * HTML nodes. Keeping them means letting all raw HTML through, including
 * any in the document itself, so use this only for documents you trust
 * completely. For anything else, use `rehypeEntrypad` after rehype-sanitize.
 *
 *     remark().use(remarkEntrypad).use(remarkHtml, { sanitize: false }) // trusted documents only
 */
export function remarkEntrypad(options: BlockOptions = {}) {
  return (tree: MdNode): void => {
    const visit = (node: MdNode) => {
      if (node.type === "code" && isEntrypad(node.lang)) {
        const html = renderBlock(node.value ?? "", options);
        node.type = "html";
        node.value = html;
        delete node.lang;
        return;
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  value?: string;
  children?: HastNode[];
}

const textOf = (node: HastNode): string => node.value ?? (node.children ?? []).map(textOf).join("");

/** The text of an entrypad block as remark-rehype writes it, `<pre><code class="language-entrypad">`, if the node is one. */
function entrypadSource(node: HastNode): string | undefined {
  if (node.type !== "element" || node.tagName !== "pre" || node.children?.length !== 1) return undefined;
  const code = node.children[0]!;
  if (code.type !== "element" || code.tagName !== "code") return undefined;
  const classes = code.properties?.className;
  const names = Array.isArray(classes) ? classes : typeof classes === "string" ? classes.split(/\s+/) : [];
  if (!names.includes(`language-${LANGUAGE}`)) return undefined;
  // remark-rehype ends the code with a newline the fence didn't have.
  return textOf(code).replace(/\n$/, "");
}

/**
 * A rehype plugin: entrypad code blocks become Entrypad visuals. Use it
 * after rehype-sanitize, which leaves the blocks as plain code, so the
 * sanitiser never sees the figures and nothing else in the document gets
 * through unsanitised:
 *
 *     remark()
 *       .use(remarkRehype)
 *       .use(rehypeSanitize)
 *       .use(rehypeEntrypad, { width: 720 })
 *       .use(rehypeStringify, { allowDangerousHtml: true })
 *
 * The figures are `raw` nodes, which is why rehype-stringify needs
 * `allowDangerousHtml`. remark-rehype must keep its default, which drops
 * the document's own HTML, so the figures are the only raw HTML left.
 */
export function rehypeEntrypad(options: BlockOptions = {}) {
  return (tree: HastNode): void => {
    const visit = (node: HastNode) => {
      node.children?.forEach((child, i) => {
        const source = entrypadSource(child);
        if (source === undefined) visit(child);
        else node.children![i] = { type: "raw", value: renderBlock(source, options) };
      });
    };
    visit(tree);
  };
}
