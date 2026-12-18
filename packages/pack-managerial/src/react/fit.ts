import { textWidth } from "@entrypad/react/pack-kit";

/**
 * Laying a table's columns out from the width it has, rather than from one
 * breakpoint: each column as wide as its widest text, so no two figures on
 * a row run into each other at any width.
 */

/** A column: its heading (one or more lines) and every figure under it. */
export interface FitColumn {
  head: readonly string[];
  cells: readonly string[];
}

export interface ColumnFit {
  /** Whether each column is drawn; one left out keeps its place in the drawing, empty. */
  shown: boolean[];
  /** The right edge of each column's figures (a column left out shares its neighbour's). */
  right: number[];
  /** The left edge of each column, its gap included. */
  left: number[];
  /** The type size of the figures; the headings are a point smaller. */
  size: number;
}

/** Room between two columns, and between the labels and the first column. */
const GAP = 10;
/** The widest a column grows when there is room to spare, so the figures stay near their labels. */
const MOST = 110;

/** The widest of some texts at a type size; bold text is drawn a little wider. */
export const widest = (texts: readonly string[], size: number, bold = false) => Math.max(0, ...texts.map((t) => textWidth(t, size) * (bold ? 1.06 : 1)));

/**
 * Headings are measured with this much to spare. `textWidth` estimates a
 * width from the characters, and the semibold headings come out wider than
 * the estimate in some browsers (Chrome on Linux and Android), enough for two
 * neighbouring headings to touch on a narrow phone.
 */
const HEAD_SPARE = 1.1;

/** The smallest type a column is kept at; below it, columns are left out first. */
const COMFORTABLE = 11;

/**
 * The columns of a table between `left` (where the row labels start) and
 * `right` (the right edge of the last column). Every column at the largest
 * type size in `sizes` that fits, down to 11 pixels; where none does, the
 * columns in `drop` are left out in that order, each time at the largest
 * size from 11 pixels up that fits; and where even that fails, the smaller
 * sizes with every column in `drop` left out. The labels' widest text is
 * measured at the same size. Spare room is shared out, up to `MOST` a
 * column. O(columns × cells × sizes).
 */
export function fitColumns(left: number, right: number, labels: readonly string[], columns: readonly FitColumn[], drop: readonly number[], sizes: readonly number[]): ColumnFit {
  const room = right - left;
  const comfortable = sizes.filter((size) => size >= COMFORTABLE);
  const tries: [number, number][] = [
    ...Array.from({ length: drop.length + 1 }, (_, k) => comfortable.map((size): [number, number] => [k, size])).flat(),
    ...sizes.filter((size) => size < COMFORTABLE).map((size): [number, number] => [drop.length, size]),
  ];
  let last: ColumnFit | undefined;
  for (const [k, size] of tries) {
    const labelW = widest(labels, size, true) + GAP;
    const needs = columns.map((c) => Math.max(widest(c.cells, size, true), widest(c.head, size - 1, true) * HEAD_SPARE) + GAP);
    const out = new Set(drop.slice(0, k));
    const shown = columns.map((_, i) => !out.has(i));
    const count = shown.filter(Boolean).length;
    const need = labelW + needs.reduce((sum, w, i) => sum + (shown[i] ? w : 0), 0);
    const spare = Math.max(0, room - need);
    const widths = needs.map((w) => Math.max(w, Math.min(MOST, w + spare / Math.max(1, count))));
    const right_: number[] = [];
    const left_: number[] = [];
    let edge = right;
    for (let i = columns.length - 1; i >= 0; i--) {
      right_[i] = edge;
      if (shown[i]) edge -= widths[i]!;
      left_[i] = edge;
    }
    last = { shown, right: right_, left: left_, size };
    if (need <= room) return last;
  }
  return last!;
}

/**
 * A title that fits across `room`: the first of `texts` (the fullest first)
 * that fits at a type size from `size` down to `least`, else the last one at
 * the size that fits it, never under `least`.
 */
export function fitTitle(texts: readonly string[], room: number, size: number, least: number): { text: string; size: number } {
  for (const text of texts) {
    const fits = Math.min(size, Math.floor((room / Math.max(1, widest([text], size, true))) * size * 2) / 2);
    if (fits >= least) return { text, size: fits };
  }
  const text = texts[texts.length - 1]!;
  return { text, size: least };
}
