import { formatAmount } from "@entrypad/core";
import type { Model, SourceRange, TextChange } from "@entrypad/core";
import { formatPercent } from "../rates.js";
import type { DeferredTaxInputs } from "./read.js";

/**
 * Replaces a value, keeping its right edge where it was when spaces sit
 * before it: a longer value takes spaces from before it (leaving at least
 * one), a shorter one adds them, so amounts lined up in columns stay lined
 * up. Adapted from the finance pack's `projectChanges`.
 */
function rightAligned(text: string, at: SourceRange, insert: string): TextChange {
  let gap = 0;
  while (at.from - gap - 1 >= 0 && (text[at.from - gap - 1] === " " || text[at.from - gap - 1] === "\t")) gap++;
  // A tab's width is unknown here, so only a run of plain spaces is resized.
  if (gap === 0 || text.slice(at.from - gap, at.from).includes("\t")) return { ...at, insert };
  const want = gap + (at.to - at.from) - insert.length;
  return { from: at.from - gap, to: at.to, insert: " ".repeat(Math.max(1, want)) + insert };
}

/** The indentation of the line holding an offset. */
function indentAt(text: string, at: number): string {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  return /^[ \t]*/.exec(text.slice(start))![0];
}

/**
 * The changes that bring a `deferred-tax` block's text in line with new
 * inputs, as a drag or key press in the `DeferredTax` visual reports them:
 * a rate line's rate or its `from` year, a year's pretax income, or a
 * year's valuation allowance. Only the changed values are rewritten
 * (amounts keep their right edge). A block with no `valuation-allowance`
 * line gets one, after its last line, when an allowance is set. Any other
 * difference between the two inputs is left alone.
 */
export function deferredTaxChanges(text: string, model: Model<DeferredTaxInputs>, next: DeferredTaxInputs): TextChange[] {
  const was = model.data;
  const changes: TextChange[] = [];

  was.rates.forEach((rate, i) => {
    const now = next.rates[i];
    if (!now) return;
    if (now.bp !== rate.bp) changes.push({ ...rate.sources.rate, insert: formatPercent(now.bp) });
    if (now.from !== undefined && rate.from !== undefined && now.from !== rate.from && rate.sources.from) {
      changes.push({ ...rate.sources.from, insert: String(now.from) });
    }
  });

  was.pretax.values.forEach((value, i) => {
    const now = next.pretax.values[i];
    if (typeof value === "number" && typeof now === "number" && now !== value) changes.push(rightAligned(text, was.pretax.sources[i]!, formatAmount(now)));
  });

  if (was.allowance && next.allowance) {
    was.allowance.amounts.values.forEach((value, i) => {
      const now = next.allowance!.amounts.values[i];
      if (now !== undefined && now !== value) changes.push(rightAligned(text, was.allowance!.amounts.sources[i]!, formatAmount(now)));
    });
  } else if (!was.allowance && next.allowance && next.allowance.amounts.values.some((v) => v !== 0)) {
    const nl = text.includes("\r\n") ? "\r\n" : "\n";
    const indent = indentAt(text, was.sources.last.from);
    const amounts = next.allowance.amounts.values.map(formatAmount).join(" ");
    // At the end of the last line, after any comment on it.
    const eol = text.indexOf("\n", was.sources.last.to);
    const end = eol === -1 ? text.length : text[eol - 1] === "\r" ? eol - 1 : eol;
    changes.push({ from: end, to: end, insert: `${nl}${indent}valuation-allowance ${amounts}` });
  }
  return changes;
}
