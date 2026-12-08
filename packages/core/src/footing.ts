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
 * then any line. `start` gives the figures to start from, when they aren't
 * each value's own rounding.
 */
function spread(
  values: readonly number[],
  total: number,
  decimals: 0 | 2,
  movable: readonly boolean[],
  free: readonly boolean[],
  start?: readonly number[],
): number[] {
  if (decimals === 2) return [...values];
  const unit = unitOf(decimals);
  const shown = start ? [...start] : values.map((v) => roundToUnit(v, decimals));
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

/** The lowest and highest figure a node can show, in cents. */
type Range = readonly [number, number];

/** A range as it counts towards a parent's total: a part taken away (sign -1) turns it round. */
const signed = ([lo, hi]: Range, sign: 1 | -1): Range => (sign === 1 ? [lo, hi] : [-hi, -lo]);

/**
 * The figures each node of a tree can show while every line in it shows a
 * rounding of its amount (the whole unit just below or just above it) and
 * every fixed figure shows its own rounding: a line's range is those two
 * units, a fixed figure's its own rounding, and a total's whatever its parts'
 * ranges add up to. When `strict`, a total is also held to a rounding of its
 * own amount wherever its parts can reach one. `reachable` is false when a
 * fixed total's own rounding is beyond what its parts can show.
 */
function rangesOf(root: FootNode, decimals: 0 | 2, strict: boolean): { ranges: Map<FootNode, Range>; reachable: boolean } {
  const unit = unitOf(decimals);
  const own = (cents: number): Range => [Math.floor(cents / unit) * unit, Math.ceil(cents / unit) * unit];
  const ranges = new Map<FootNode, Range>();
  let reachable = true;
  const walk = (node: FootNode): Range => {
    let range: Range = own(node.value);
    if (node.parts?.length) {
      let lo = 0;
      let hi = 0;
      for (const p of node.parts) {
        const [a, b] = signed(walk(p), p.sign ?? 1);
        lo += a;
        hi += b;
      }
      const [f, c] = range;
      range = strict && Math.max(lo, f) <= Math.min(hi, c) ? [Math.max(lo, f), Math.min(hi, c)] : [lo, hi];
    }
    if (node.fixed) {
      const r = roundToUnit(node.value, decimals);
      if (r < range[0] || r > range[1]) reachable = false;
      range = [r, r];
    }
    ranges.set(node, range);
    return range;
  };
  walk(root);
  return { ranges, reachable };
}

/**
 * Foots a whole statement, from the top down: the root shows its own
 * rounding, then each total's parts are footed to the figure the total
 * shows, and so on down to the lines. Each part starts at its own rounding;
 * a difference goes, one unit at a time, to the parts that rounding moved
 * furthest the other way (the larger part, then the earlier one, on a tie),
 * as in `footColumn`. When a total takes the unit, its own lines are footed
 * to that, so the unit ends up on a line inside it.
 *
 * Every figure stays a rounding of its amount, the unit just below or just
 * above it, wherever the tree allows. Fixed figures make that a constraint
 * on everything around them: net income, say, keeps its own rounding inside
 * the operating section, so the section's other lines have to make up
 * whatever that rounding added. So before footing, `footTree` works out the
 * figures each node can show with its lines held to a rounding of their
 * amounts (`rangesOf`), and a part takes a unit only if it has room for it.
 * A subtotal therefore shows its own rounding unless that would stop its
 * parent from adding up, and a line in whole dollars (or a fixed one) has no
 * room, so it never moves to make a total add up while another can. Where
 * no such figures exist, totals may first go further than a unit from their
 * amounts; only when even that can't work does the difference go on the
 * line or total best placed to take it, as `footColumn` chooses: one with
 * cents, then a free one, then any.
 *
 * Returns the figure to show for every node, by id. With two decimals every
 * figure is shown exactly.
 */
export function footTree(root: FootNode, decimals: 0 | 2): Map<string, number> {
  const unit = unitOf(decimals);
  const out = new Map<string, number>();
  const top = roundToUnit(root.value, decimals);
  // Totals held to a rounding of their own amounts if the lines allow it, and otherwise not.
  const strict = rangesOf(root, decimals, true);
  const [lo, hi] = strict.ranges.get(root)!;
  const { ranges } = strict.reachable && top >= lo && top <= hi ? strict : rangesOf(root, decimals, false);
  const place = (node: FootNode, shown: number) => {
    out.set(node.id, shown);
    if (!node.parts?.length) return;
    const signs = node.parts.map((p) => p.sign ?? 1);
    const values = node.parts.map((p, i) => signs[i]! * p.value);
    const bounds = node.parts.map((p, i) => signed(ranges.get(p)!, signs[i]!));
    // Each part's own rounding, kept to what its lines can show.
    const figures = values.map((v, i) => Math.min(Math.max(roundToUnit(v, decimals), bounds[i]![0]), bounds[i]![1]));
    let diff = shown - figures.reduce((sum, v) => sum + v, 0);
    if (diff !== 0) {
      const direction = diff > 0 ? 1 : -1;
      const room = (i: number) => (direction > 0 ? bounds[i]![1] - figures[i]! : figures[i]! - bounds[i]![0]);
      // How far rounding took each part away from the direction it now has
      // to move: the larger, the sooner it moves. Array sort is stable, so
      // parts that tie on both keys keep their order.
      const owed = (i: number) => direction * (values[i]! - figures[i]!);
      const order = values.map((_, i) => i).sort((a, b) => owed(b) - owed(a) || Math.abs(values[b]!) - Math.abs(values[a]!));
      for (let moved = true; diff !== 0 && moved; ) {
        moved = false;
        for (const i of order) {
          if (diff === 0) break;
          if (room(i) < unit) continue;
          figures[i]! += direction * unit;
          diff -= direction * unit;
          moved = true;
        }
      }
    }
    const footed =
      diff === 0
        ? figures
        : spread(
            values,
            shown,
            decimals,
            node.parts.map((p) => canAbsorb(p, unit)),
            node.parts.map((p) => !isFixed(p)),
            figures,
          );
    node.parts.forEach((p, i) => place(p, signs[i]! * footed[i]! || 0));
  };
  place(root, top);
  return out;
}
