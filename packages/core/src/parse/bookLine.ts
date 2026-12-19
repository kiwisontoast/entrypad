/** What a `book` line says: the name, and the period's two dates as written. */
export interface BookLine {
  name: string;
  start?: string;
  end?: string;
}

/** The keyword and the quoted name, in which two double quotes stand for one. */
const HEAD = /^book[ \t]+"((?:[^"]|"")*)"/i;
const PERIOD = /[ \t]+period[ \t]+/iy;
/** The characters `.` doesn't match in a regular expression without the `s` flag. */
const LINE_BREAK = /[\n\r\u2028\u2029]/;
const isBlank = (ch: string | undefined) => ch === " " || ch === "\t";

/**
 * Reads `book "Name"`, optionally followed by `period <start>..<end>`, and
 * returns undefined when the line has another shape. Inside the quotes, two
 * double quotes stand for one, as in every quoted name.
 *
 * The result is exactly what this regular expression gives, with each pair
 * of double quotes in the name made one:
 *
 *     /^book[ \t]+"((?:[^"]|"")*)"(?:[ \t]+period[ \t]+(.+?)[ \t]*\.\.[ \t]*(.+?))?[ \t]*$/i
 *
 * That expression backtracked over runs of spaces, so a long line took time
 * growing with the square of its length (40,000 spaces took about a second,
 * on every keystroke). This reads the line in one pass. The test beside it
 * compares the two on many thousands of generated lines.
 */
export function readBookLine(text: string): BookLine | undefined {
  const head = HEAD.exec(text);
  if (!head) return undefined;
  const name = head[1]!.replace(/""/g, '"');
  const after = head[0].length;
  const period = readPeriod(text, after);
  if (period) return { name, ...period };
  for (let i = after; i < text.length; i++) if (!isBlank(text[i])) return undefined;
  return { name };
}

/** The `period <start>..<end>` part, from `from` to the end of the line. */
function readPeriod(text: string, from: number): { start: string; end: string } | undefined {
  PERIOD.lastIndex = from;
  if (!PERIOD.test(text)) return undefined;
  // `start` is the first character after the spaces that follow "period".
  const start = PERIOD.lastIndex;
  let spaces = start;
  while (isBlank(text[spaces - 1])) spaces--;
  const gap = start - spaces;
  if (LINE_BREAK.test(text.slice(start))) return undefined;

  // The start date takes at least one character, then runs to the first ".."
  // with something after it, leaving out any spaces just before the dots.
  const dots = text.indexOf("..", start + 1);
  if (dots !== -1 && dots + 2 < text.length) {
    let to = dots;
    while (to > start + 1 && isBlank(text[to - 1])) to--;
    return { start: text.slice(start, to), end: endDate(text, dots + 2) };
  }
  // Failing that, the expression gave a space back from the gap after
  // "period", so the start date was that one space and the dots came next.
  if (gap >= 2 && text.startsWith("..", start) && start + 2 < text.length) {
    return { start: text[start - 1]!, end: endDate(text, start + 2) };
  }
  return undefined;
}

/** The end date: the rest of the line without its outer spaces, or its last character if it is all spaces. */
function endDate(text: string, from: number): string {
  let a = from;
  while (a < text.length && isBlank(text[a])) a++;
  if (a === text.length) return text[text.length - 1]!;
  let b = text.length;
  while (isBlank(text[b - 1])) b--;
  return text.slice(a, b);
}
