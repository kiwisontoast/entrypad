import { applyChanges, formatAmount } from "@entrypad/core";
import type { Model, SourceRange, TextChange } from "@entrypad/core";
import { formatPercent, toRate } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";
import { formatMultiple } from "./read.js";
import type { DcfInputs } from "./read.js";

/** The single-value assumptions a drag can change, with the key their source is kept under. */
const SINGLE = [
  ["revenue", "revenue"],
  ["tax", "tax"],
  ["da", "d&a"],
  ["capex", "capex"],
  ["workingCapital", "working-capital"],
  ["wacc", "wacc"],
  ["terminalGrowth", "terminal-growth"],
  ["multiple", "multiple"],
  ["netDebt", "net-debt"],
  ["shares", "shares"],
] as const;

type SingleKey = (typeof SINGLE)[number][0];

/** A value as the model line writes it. */
function written(key: SingleKey, value: number): string {
  switch (key) {
    case "revenue":
    case "netDebt":
      return formatAmount(value);
    case "multiple":
      return formatMultiple(value);
    case "shares":
      return value.toLocaleString("en-US");
    default:
      return formatPercent(toRate(value));
  }
}

/** The whole line for an assumption the model leaves out, for when a drag gives it a value. */
function newLine(key: SingleKey, value: number): string | undefined {
  switch (key) {
    case "da":
      return `d&a ${written(key, value)} of revenue`;
    case "capex":
      return `capex ${written(key, value)} of revenue`;
    case "workingCapital":
      return `working-capital ${written(key, value)} of revenue`;
    case "terminalGrowth":
      return `terminal growth ${written(key, value)}`;
    case "multiple":
      return `terminal multiple ${written(key, value)}`;
    case "netDebt":
      return `net-debt ${written(key, value)}`;
    case "shares":
      return `shares ${written(key, value)}`;
    default:
      return undefined;
  }
}

const sameList = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The changes that rewrite a `model` block to say `next`, touching only the
 * values that differ, so a drag in the DCF visual never reformats the rest
 * of the user's file. `model` is the block as read from `text` (its sources
 * point into it).
 *
 * - A changed value is rewritten where it is written, and nothing else on
 *   its line moves.
 * - A growth or margin list of the same length rewrites only the rates that
 *   changed; a list that grew or shrank is rewritten from its first rate to
 *   its last.
 * - An optional assumption the block leaves out (D&A, capital spending,
 *   working capital, a terminal method, net debt, shares) is added as a new
 *   line at the end of the block.
 *
 * Removing an assumption isn't supported: the visual never does it.
 */
export function modelChanges(text: string, model: Model<DcfInputs>, next: DcfInputs): TextChange[] {
  const was = model.data;
  const sources = was.sources;
  const changes: TextChange[] = [];
  const at = (range: SourceRange, insert: string) => changes.push({ from: range.from, to: range.to, insert });
  const added: string[] = [];

  if (was.firstYear !== next.firstYear || was.lastYear !== next.lastYear) at(sources.years!, `${next.firstYear}..${next.lastYear}`);

  for (const [key, source] of SINGLE) {
    const before = was[key];
    const after = next[key];
    if (after === undefined || before === after) continue;
    const range = sources[source];
    if (range) at(range, written(key, after));
    else {
      const line = newLine(key, after);
      if (line) added.push(line);
    }
  }

  for (const key of ["growth", "margin"] as const) {
    const before = was[key];
    const after = next[key];
    if (sameList(before, after)) continue;
    if (before.length === after.length) {
      after.forEach((r, i) => {
        if (r !== before[i]) at(sources[`${key}.${i}`]!, formatPercent(r));
      });
    } else {
      const from = sources[`${key}.0`]!.from;
      const to = sources[`${key}.${before.length - 1}`]!.to;
      at({ from, to }, after.map((r) => formatPercent(r)).join(" "));
    }
  }

  if (added.length) {
    const nl = text.includes("\r\n") ? "\r\n" : "\n";
    // After the block's last character, which ends its last line.
    let end = model.source.to;
    if (text[end - 1] === "\r") end--;
    changes.push({ from: end, to: end, insert: added.map((l) => nl + l).join("") });
  }
  return changes;
}

/** Returns the text with a model rewritten to say `next`. See `modelChanges`. */
export function editModel(text: string, model: Model<DcfInputs>, next: DcfInputs): string {
  return applyChanges(text, modelChanges(text, model, next));
}

/**
 * The inputs with one year's growth or margin set. A list shorter than the
 * year is filled out with its last rate first, so the later years, which
 * repeat the last rate, follow the new one. When the rate set is the list's
 * last and it repeats the one before, the repeats are trimmed off (they say
 * nothing a shorter list doesn't), so dragging a year out and back leaves
 * the list as it was written. Rates earlier in a list never shorten it.
 */
export function withYearRate(inputs: DcfInputs, key: "growth" | "margin", year: number, r: Rate): DcfInputs {
  const list = [...inputs[key]];
  while (list.length <= year) list.push(list[list.length - 1]!);
  list[year] = r;
  if (year === list.length - 1) while (list.length > 1 && list[list.length - 1] === list[list.length - 2]) list.pop();
  return { ...inputs, [key]: list };
}
