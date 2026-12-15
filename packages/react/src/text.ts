/**
 * Roughly how wide a line of text is in the visuals' typeface (Source Sans
 * 3), in SVG units. On the wide side on purpose: it decides when a line is
 * wrapped or a label is shortened, and doing that a little early is better
 * than a line running off the drawing or into its neighbour. Source Sans 3
 * draws its digits half an em wide.
 */
export function textWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) units += ch === " " ? 0.22 : /[ijlrtfI.,:;'’!|()]/.test(ch) ? 0.3 : /[mwMW%]/.test(ch) ? 0.82 : /[A-Z]/.test(ch) ? 0.58 : 0.5;
  return units * fontSize;
}

/** The text broken at spaces into lines no wider than `room`; a single word wider than that keeps a line of its own. */
export function wrapLines(text: string, room: number, fontSize: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, fontSize) > room) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  lines.push(line);
  return lines;
}

/**
 * The text wrapped onto at most `lines` lines, any further ones running on
 * in the last, then padded with empty lines to `slots`. A drawing that
 * always draws `slots` lines has the same elements in every state, as
 * Dragology needs to blend them; `lines` is the room it has kept, such as
 * the lines the text took when the drawing settled, so that a drag doesn't
 * move what lies under it.
 */
export function fixedLines(text: string, room: number, fontSize: number, lines: number, slots = lines): string[] {
  const wrapped = wrapLines(text, room, fontSize);
  const kept = Math.max(1, Math.min(lines, slots));
  return Array.from({ length: slots }, (_, k) => (k < kept - 1 ? (wrapped[k] ?? "") : k === kept - 1 ? wrapped.slice(k).join(" ") : ""));
}
