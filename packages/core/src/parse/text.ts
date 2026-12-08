/** One line of the source, without its line ending. Offsets index the original text. */
export interface SourceLine {
  /** Zero-based line number. */
  index: number;
  text: string;
  from: number;
  to: number;
}

/** A byte order mark, which some editors on Windows put at the start of a file. */
export const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

const LINE_END = /\r\n?|\n/g;

/**
 * Splits text into lines, accepting LF, CRLF and lone CR endings (CR alone
 * is how older Mac files end lines). A byte order mark at the start is
 * skipped, and offsets still index the original text.
 */
export function splitLines(text: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let from = text.startsWith(BYTE_ORDER_MARK) ? 1 : 0;
  let index = 0;
  LINE_END.lastIndex = from;
  for (let m = LINE_END.exec(text); m; m = LINE_END.exec(text)) {
    lines.push({ index: index++, text: text.slice(from, m.index), from, to: m.index });
    from = m.index + m[0].length;
  }
  lines.push({ index, text: text.slice(from), from, to: text.length });
  return lines;
}

/** Non-breaking and figure spaces, common in text pasted from Word or the web. */
const NBSP = /[   ]/g;

/**
 * Replaces non-breaking spaces with ordinary ones. Each is one character
 * replaced by one, so offsets into the line stay valid.
 */
export function normalizeSpaces(text: string): string {
  return text.replace(NBSP, " ");
}

export const isSpace = (ch: string | undefined) => ch === " " || ch === "\t";

/**
 * The display column where a line's text begins, with tabs advancing to the
 * next multiple of `tabWidth`, and the offset of that first character.
 */
export function indentOf(text: string, tabWidth: number): { column: number; start: number } {
  let column = 0;
  let start = 0;
  while (start < text.length && isSpace(text[start])) {
    column = text[start] === "\t" ? (Math.floor(column / tabWidth) + 1) * tabWidth : column + 1;
    start++;
  }
  return { column, start };
}

/** Offset just past the last non-space character at or before `end`. */
export function trimEnd(text: string, end = text.length): number {
  while (end > 0 && isSpace(text[end - 1])) end--;
  return end;
}
