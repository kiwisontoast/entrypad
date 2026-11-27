import type { SourceRange } from "./types.js";

/** A line of one of the blocks an import writes: the `line`th line of block `block`, counting from 0. */
export interface BlockLine {
  block: number;
  line: number;
}

/**
 * Joins the blocks an import writes with a blank line between each, and
 * finds where a line of a block ended up: from its first character that
 * isn't a space to its end, ready to underline.
 */
export function joinBlocks(blocks: readonly string[]): { text: string; range: (at: BlockLine) => SourceRange | undefined } {
  const starts: number[] = [];
  let offset = 0;
  for (const b of blocks) {
    starts.push(offset);
    offset += b.length + 2;
  }
  const text = blocks.join("\n\n") + (blocks.length ? "\n" : "");
  const range = ({ block, line }: BlockLine): SourceRange | undefined => {
    const b = blocks[block];
    if (b === undefined) return undefined;
    const lines = b.split("\n");
    if (line < 0 || line >= lines.length) return undefined;
    let from = starts[block]!;
    for (let i = 0; i < line; i++) from += lines[i]!.length + 1;
    const content = lines[line]!;
    const lead = content.length - content.trimStart().length;
    return { from: from + lead, to: from + content.trimEnd().length };
  };
  return { text, range };
}
