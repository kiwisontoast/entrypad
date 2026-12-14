import { formatAmount } from "@entrypad/core";
import type { Model, SourceRange, TextChange } from "@entrypad/core";
import { formatPercent } from "../rates.js";
import type { ContractInputs } from "./read.js";

/**
 * The changes that bring a `contract` block's text in line with new
 * inputs, as a drag or key press reports them: each changed value (the
 * price, a selling price, a date, a progress measurement, an outcome, a
 * constraint, a bill or a collection) is rewritten where it stands, and
 * nothing else moves. Dates are written as ISO dates. `next` must have the
 * same lines as the model (a visual changes values, never lines); when it
 * doesn't, nothing is changed.
 */
export function contractChanges(text: string, model: Model<ContractInputs>, next: ContractInputs): TextChange[] {
  const was = model.data;
  const changes: TextChange[] = [];
  const put = (at: SourceRange | undefined, before: unknown, after: unknown, insert: () => string) => {
    if (at && before !== after) changes.push({ ...at, insert: insert() });
  };
  const same =
    was.obligations.length === next.obligations.length &&
    was.variables.length === next.variables.length &&
    was.bills.length === next.bills.length &&
    was.collections.length === next.collections.length &&
    was.obligations.every((o, i) => o.satisfied.kind === next.obligations[i]!.satisfied.kind) &&
    was.variables.every((v, i) => v.outcomes.length === next.variables[i]!.outcomes.length);
  if (!same) return [];
  // Only the dates a source points at can move: the inception is the `from` date when there is one.
  if (was.sources.from) put(was.sources.from, was.inception, next.inception, () => next.inception);
  put(was.sources.price, was.price, next.price, () => formatAmount(next.price));

  was.obligations.forEach((o, i) => {
    const n = next.obligations[i]!;
    if (o.ssp !== "residual" && n.ssp !== "residual") put(o.sources.ssp, o.ssp, n.ssp, () => formatAmount(n.ssp as number));
    const s = o.satisfied;
    const t = n.satisfied;
    if (s.kind === "at" && t.kind === "at") put(o.sources.at, s.date, t.date, () => t.date);
    if (s.kind === "over" && t.kind === "over") {
      put(o.sources.start, s.start, t.start, () => t.start);
      put(o.sources.end, s.end, t.end, () => t.end);
    }
    if (s.kind === "progress" && t.kind === "progress" && s.points.length === t.points.length) {
      s.points.forEach((p, k) => {
        const q = t.points[k]!;
        put(p.sources.bp, p.bp, q.bp, () => formatPercent(q.bp));
        put(p.sources.date, p.date, q.date, () => q.date);
      });
    }
  });

  was.variables.forEach((v, i) => {
    const n = next.variables[i]!;
    v.outcomes.forEach((o, k) => {
      const q = n.outcomes[k]!;
      put(o.sources.amount, o.amount, q.amount, () => formatAmount(q.amount));
      put(o.sources.bp, o.bp, q.bp, () => formatPercent(q.bp));
    });
    if (v.constrain !== undefined && n.constrain !== undefined) put(v.sources.constrain, v.constrain, n.constrain, () => formatAmount(n.constrain!));
  });

  for (const [list, nextList] of [
    [was.bills, next.bills],
    [was.collections, next.collections],
  ] as const) {
    list.forEach((m, i) => {
      const n = nextList[i]!;
      put(m.sources.amount, m.amount, n.amount, () => formatAmount(n.amount));
      put(m.sources.date, m.date, n.date, () => n.date);
    });
  }
  return changes.sort((a, b) => a.from - b.from);
}
