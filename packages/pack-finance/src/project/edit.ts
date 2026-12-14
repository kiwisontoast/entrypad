import { formatAmount } from "@entrypad/core";
import type { Model, SourceRange, TextChange } from "@entrypad/core";
import { formatPercent } from "@entrypad/core/exact";
import type { ProjectInputs } from "./read.js";

/**
 * Spaces as the reader takes them: with `parsing.normalizeSpaces` on (the
 * default), non-breaking and figure spaces count as ordinary ones, so the
 * reader's offsets can sit next to them.
 */
const isSpace = (ch: string | undefined) => ch !== undefined && /[ \t   ]/.test(ch);

/**
 * Replaces a value written right-aligned in a column, keeping its right
 * edge where it was: a longer value takes spaces from before it (leaving at
 * least one, so a much longer value pushes past the edge), a shorter one
 * adds them.
 */
function rightAligned(text: string, at: SourceRange, insert: string): TextChange {
  let gap = 0;
  while (at.from - gap - 1 >= 0 && isSpace(text[at.from - gap - 1])) gap++;
  // A tab's width is unknown here, so only a run of plain spaces is resized.
  if (text.slice(at.from - gap, at.from).includes("\t")) return { ...at, insert };
  const want = gap + (at.to - at.from) - insert.length;
  if (gap === 0) return { ...at, insert };
  return { from: at.from - gap, to: at.to, insert: " ".repeat(Math.max(1, want)) + insert };
}

/** The indentation of the line holding an offset, as written. */
function indentAt(text: string, at: number): string {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  let end = start;
  while (end < at && isSpace(text[end])) end++;
  return text.slice(start, end);
}

/**
 * The changes that bring a `project` block's text in line with new inputs,
 * as a drag or key press reports them. A changed rate or amount rewrites
 * only that value (amounts keep their right edge, so a column stays
 * aligned). If the years themselves differ, the cash flow lines are written
 * afresh with the first line's indentation, and any comment lines between them
 * go.
 */
export function projectChanges(text: string, model: Model<ProjectInputs>, next: ProjectInputs): TextChange[] {
  const was = model.data;
  const changes: TextChange[] = [];
  if (was.rate !== next.rate) changes.push({ ...was.sources.rate, insert: formatPercent(next.rate) });

  const sameYears = was.flows.length === next.flows.length && was.flows.every((f, i) => f.year === next.flows[i]!.year);
  if (sameYears) {
    was.flows.forEach((f, i) => {
      const amount = next.flows[i]!.amount;
      if (amount !== f.amount) changes.push(rightAligned(text, f.sources.amount, formatAmount(amount)));
    });
    return changes;
  }

  const first = was.flows[0]!;
  const last = was.flows[was.flows.length - 1]!;
  const indent = indentAt(text, first.sources.year.from);
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const amounts = next.flows.map((f) => formatAmount(f.amount));
  const width = Math.max(...amounts.map((a) => a.length));
  const lines = next.flows.map((f, i) => `${f.year}  ${amounts[i]!.padStart(width)}`);
  changes.push({ from: first.sources.year.from, to: last.sources.amount.to, insert: lines.join(nl + indent) });
  return changes;
}
