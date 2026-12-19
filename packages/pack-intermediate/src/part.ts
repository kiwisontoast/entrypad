import type { KeywordReader, Pack, ReadContext, SourceRange } from "@entrypad/core";

/**
 * One area of the intermediate pack (leases, bonds, deferred tax, revenue):
 * everything a pack can register, without the id. `intermediatePack` joins
 * the parts, so each area keeps its accounts, blocks, directives, settings,
 * checks and rules in its own folder.
 *
 * Adapted from the finance pack's helper of the same name, which that pack
 * doesn't export, with accounts added. Both can give way to one in core.
 */
export type PackPart = Omit<Pack, "id">;

const LISTS = ["accounts", "settings", "checks", "blocks", "directives", "visuals", "bookRules", "modelRules", "cashFlowAdjustments", "cashFlowClasses"] as const;

/** Joins parts into one pack, keeping each list in part order. Their balance sheet parts, accreting debt and investing cash are given in part order too. */
export function joinParts(id: string, parts: readonly PackPart[]): Pack {
  const pack: Pack = { id };
  for (const key of LISTS) {
    const items = parts.flatMap((p) => (p[key] ?? []) as readonly unknown[]);
    if (items.length) (pack as unknown as Record<string, unknown>)[key] = items;
  }
  const accreting = parts.flatMap((p) => (p.cashFlowAccretingDebt ? [p.cashFlowAccretingDebt] : []));
  if (accreting.length) pack.cashFlowAccretingDebt = (book) => accreting.flatMap((debt) => debt(book));
  const investing = parts.flatMap((p) => (p.cashFlowInvesting ? [p.cashFlowInvesting] : []));
  if (investing.length) pack.cashFlowInvesting = (book) => investing.flatMap((cash) => cash(book));
  const splits = parts.flatMap((p) => (p.balanceSheetParts ? [p.balanceSheetParts] : []));
  if (splits.length) pack.balanceSheetParts = (book, at) => splits.flatMap((split) => split(book, at));
  return pack;
}

/**
 * Stands in for an area's reader until that area is built: the keyword is
 * registered (so a line with a quoted name after it is the area's, and a
 * posting such as `Lease Liability 1,000` stays a posting), and the line is
 * flagged as not read yet. Each area replaces it with its real `read`.
 */
export function notReadYet(keyword: KeywordReader, what: string) {
  return (line: { from: number; start: number; end: number } | { header: { from: number; start: number; end: number } }, context: ReadContext): undefined => {
    const l = "header" in line ? line.header : line;
    const source: SourceRange = { from: l.from + l.start, to: l.from + l.end };
    context.report({ code: "unreadable-line", message: `${what} aren't read yet: this part of the intermediate pack is still being built (${keyword.keyword})`, target: { source } });
    return undefined;
  };
}
