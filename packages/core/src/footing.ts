/**
 * Footing: making a statement column add up to its total once each figure
 * is rounded for display.
 *
 * A book that records cents but shows whole dollars rounds every figure on
 * its own (`formatCents`, half up), so a column of rounded lines can miss
 * its rounded total by a dollar or two. Published financial statements
 * avoid this by rounding a line the other way, and these helpers do the
 * same, choosing the line with cents whose rounding went furthest (the
 * largest remainder method). Amounts stay exact; only what is shown changes.
 */

/** The display unit in cents: a dollar in a whole-dollar book, a cent otherwise. */
const unitOf = (decimals: 0 | 2) => (decimals === 2 ? 1 : 100);

/**
 * Rounds integer cents to the display unit the way `formatCents` does:
 * half up on the absolute value, so -50.50 shows as (51). With two
 * decimals the amount is already in the display unit and comes back as is.
 */
export function roundToUnit(cents: number, decimals: 0 | 2): number {
  const unit = unitOf(decimals);
  if (unit === 1) return cents;
  const abs = Math.abs(cents);
  const rest = abs % unit;
  const rounded = abs - rest + (rest * 2 >= unit ? unit : 0);
  return cents < 0 && rounded !== 0 ? -rounded : rounded;
}

/**
 * Rounds each value to the display unit so that the rounded values add up
 * exactly to the rounded total, by the largest remainder method. Each value
 * is first rounded on its own; any difference left over is then spread one
 * unit at a time over the lines whose rounding went furthest the other way
 * (to add a unit, the lines rounded down the most), the larger line and
 * then the earlier one on a tie, going round again only if the difference
 * is larger than the number of such lines.
 *
 * A line already in whole units has nothing to round, so it never moves
 * while a line with cents can take the difference: 25,000 of common stock
 * stays 25,000. `fixed` marks lines that must keep their own rounding, such
 * as a figure carried in from another statement. Whole-unit lines are used
 * only when no line with cents is free, and fixed lines only when every
 * line is fixed. With two decimals nothing is rounded, so the values come
 * back unchanged.
 *
 * Integer arithmetic throughout: values and total are integer cents, and so
 * is every value returned.
 */
export function footColumn(values: readonly number[], total: number, decimals: 0 | 2, fixed?: readonly boolean[]): number[] {
  const unit = unitOf(decimals);
  return spread(
    values,
    total,
    decimals,
    values.map((v, i) => !fixed?.[i] && v % unit !== 0),
    values.map((_, i) => !fixed?.[i]),
  );
}

/**
 * The work of `footColumn`, with the lines that may move given directly:
 * `movable` lines take the difference first, then the other `free` lines,
 * then any line.
 */
function spread(values: readonly number[], total: number, decimals: 0 | 2, movable: readonly boolean[], free: readonly boolean[]): number[] {
  if (decimals === 2) return [...values];
  const unit = unitOf(decimals);
  const shown = values.map((v) => roundToUnit(v, decimals));
  let diff = (roundToUnit(total, decimals) - shown.reduce((sum, v) => sum + v, 0)) / unit;
  if (diff === 0 || shown.length === 0) return shown;
  const direction = diff > 0 ? 1 : -1;
  const all = values.map((_, i) => i);
  let pool = all.filter((i) => movable[i]);
  if (pool.length === 0) pool = all.filter((i) => free[i]);
  if (pool.length === 0) pool = all;
  // How far rounding took each line away from the direction it now has to
  // move, in cents: the larger, the sooner it moves. Array sort is stable,
  // so lines that tie on both keys keep their order.
  const owed = (i: number) => direction * (values[i]! - shown[i]!);
  const order = pool.sort((a, b) => owed(b) - owed(a) || Math.abs(values[b]!) - Math.abs(values[a]!));
  for (let k = 0; diff !== 0; k++) {
    const i = order[k % order.length]!;
    shown[i]! += direction * unit;
    diff -= direction;
  }
  return shown.map((v) => v || 0);
}

/** One figure on a statement: a line, or a total made up of parts. */
export interface FootNode {
  /** Identifies the figure in the result. Unique within one tree. */
  id: string;
  /** The exact figure in integer cents, signed as the statement shows it. */
  value: number;
  /** How the figure counts towards its parent's total: -1 for a figure that is taken away, such as expenses. Default 1. */
  sign?: 1 | -1;
  /** Keep this figure's own rounding, e.g. net income on every statement it appears on. */
  fixed?: boolean;
  /** The figures this one is the total of. Their signed values must add up to `value`. */
  parts?: readonly FootNode[];
}

/** A figure is fixed when it says so, or when every one of its parts is. */
const isFixed = (node: FootNode): boolean => node.fixed === true || (node.parts !== undefined && node.parts.length > 0 && node.parts.every(isFixed));

/**
 * Whether a figure can take a rounding difference without moving a line
 * that is already in whole units: a free line with cents, or a total with
 * such a line somewhere inside it.
 */
const canAbsorb = (node: FootNode, unit: number): boolean =>
  node.fixed !== true && (node.parts?.length ? node.parts.some((p) => canAbsorb(p, unit)) : node.value % unit !== 0);

/**
 * Foots a whole statement, from the top down: the root shows its own
 * rounding, then each total's parts are footed to the figure the total
 * shows (`footColumn`), and so on down to the lines. Where a total is the
 * sum of subtotals that don't add up, the subtotal rounded furthest the
 * other way takes the difference and its own lines are footed to that, so
 * the unit lands on a line inside it. Only a subtotal holding a free line
 * with cents is chosen while there is one, so a line in whole units (or a
 * fixed one) is never moved to make a total add up. A subtotal therefore
 * shows its own rounding unless that would stop its parent from adding up.
 * Returns the figure to show for every node, by id. With two decimals every
 * figure is shown exactly.
 */
export function footTree(root: FootNode, decimals: 0 | 2): Map<string, number> {
  const unit = unitOf(decimals);
  const out = new Map<string, number>();
  const place = (node: FootNode, shown: number) => {
    out.set(node.id, shown);
    if (!node.parts?.length) return;
    const signs = node.parts.map((p) => p.sign ?? 1);
    const footed = spread(
      node.parts.map((p, i) => signs[i]! * p.value),
      shown,
      decimals,
      node.parts.map((p) => canAbsorb(p, unit)),
      node.parts.map((p) => !isFixed(p)),
    );
    node.parts.forEach((p, i) => place(p, signs[i]! * footed[i]! || 0));
  };
  place(root, roundToUnit(root.value, decimals));
  return out;
}
