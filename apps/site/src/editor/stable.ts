/**
 * Keeping what the visuals are given the same object from one keystroke to
 * the next while its content is unchanged. Each keystroke re-reads the whole
 * text into a new book, and every visual redraws (and animates) whenever its
 * book is a new object, even when nothing in it changed: a space typed at the
 * end of the text, a comment, or any edit above an entry, which moves where
 * that entry sits in the text but nothing else about it.
 *
 * Positions in the text (`source` ranges) don't count as content here: no
 * visual draws them, and writing a changed book back into the text finds each
 * entry afresh by its id (see `bookChanges`). Everything else must match
 * exactly, so an unchanged value is only ever reused when it would draw the
 * same thing.
 */

/** Whether a value is a position in the text: a `SourceRange`, or a `LineSource` made of them. */
function isPosition(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.from === "number" && typeof v.to === "number") return Object.keys(v).length === 2;
  return isPosition(v.line) && isPosition(v.account) && (v.amount === undefined || isPosition(v.amount));
}

/**
 * Whether two values have the same content, apart from `source` positions.
 * Plain objects and arrays are compared member by member; anything else
 * (numbers, strings, functions) must be identical.
 */
export function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameContent(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b) || Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(y, key)) return false;
    if (key === "source" && isPosition(x[key]) && isPosition(y[key])) continue;
    if (!sameContent(x[key], y[key])) return false;
  }
  return true;
}

/** `next`, or `previous` when the two have the same content (see `sameContent`). */
export function keep<T>(previous: T | undefined, next: T): T {
  return previous !== undefined && sameContent(previous, next) ? previous : next;
}
