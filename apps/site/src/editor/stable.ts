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

/** Whether a value is positions only: a position, or a record or list of them, as a model block's `sources` (a list has one per year, say). */
function isPositions(value: unknown): boolean {
  if (isPosition(value)) return true;
  const values = Array.isArray(value) ? value : isPlain(value) ? Object.values(value) : [];
  return values.length > 0 && values.every(isPositions);
}

/** Whether a member is where something sits in the text: a `source`, or a model's `sources`. */
const isPlace = (key: string, a: unknown, b: unknown) => (key === "source" || key === "sources") && isPositions(a) && isPositions(b);

/**
 * Whether two values have the same content, apart from positions (`source`
 * and `sources`). Plain objects and arrays are compared member by member;
 * anything else (numbers, strings, functions) must be identical.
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
    if (isPlace(key, x[key], y[key])) continue;
    if (!sameContent(x[key], y[key])) return false;
  }
  return true;
}

/** `next`, or `previous` when the two have the same content (see `sameContent`). */
export function keep<T>(previous: T | undefined, next: T): T {
  return previous !== undefined && sameContent(previous, next) ? previous : next;
}

/**
 * Gives `kept` the positions of `next`, which has the same content, in
 * place: each `source` and `sources` member is replaced by `next`'s. Only
 * for values the visuals alone hold (`keepPlaced` makes them), since it
 * changes them.
 */
function takePositions(kept: unknown, next: unknown): void {
  if (Array.isArray(kept) && Array.isArray(next)) {
    kept.forEach((item, i) => takePositions(item, next[i]));
    return;
  }
  if (!isPlain(kept) || !isPlain(next)) return;
  for (const key of Object.keys(next)) {
    if (isPlace(key, kept[key], next[key])) kept[key] = next[key];
    else takePositions(kept[key], next[key]);
  }
}

/** The visuals' own copies of values, which `takePositions` may change. */
const placed = new WeakSet<object>();

/**
 * As `keep` for a list (the findings, or the model blocks), but the values
 * kept take the positions of the text as it now reads. Some visuals read
 * positions as well as drawing the content: a project's findings are those
 * inside its block, and a drag in a model is written back at its values'
 * places. Each item is kept on its own, matched with the earlier item at the
 * same place in the list or, failing that, any earlier one with the same
 * content, so a block added above another doesn't make it new. The list is
 * the earlier one when every item is.
 *
 * The values given out are copies the visuals alone hold, so moving their
 * positions never changes a reading of the text.
 */
export function keepPlaced<T extends object>(previous: readonly T[] | undefined, next: readonly T[]): readonly T[] {
  const unused = new Set(previous ?? []);
  const take = (was: T | undefined, item: T): T | undefined => {
    if (was === undefined || !unused.has(was) || !placed.has(was) || !sameContent(was, item)) return undefined;
    unused.delete(was);
    takePositions(was, item);
    return was;
  };
  // Where an item would be had items been added or taken out before it.
  const shift = (previous?.length ?? 0) - next.length;
  const out = next.map((item, i) => {
    // A long list (the findings) looks only there; a short one (the models) looks everywhere.
    const elsewhere = () => (next.length > 20 ? undefined : [...unused].reduce<T | undefined>((found, was) => found ?? take(was, item), undefined));
    const same = take(previous?.[i], item) ?? take(previous?.[i + shift], item) ?? elsewhere();
    if (same) return same;
    const copy = structuredClone(item);
    placed.add(copy);
    return copy;
  });
  return previous && out.length === previous.length && out.every((item, i) => item === previous[i]) ? previous : out;
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/**
 * `next`, with every part that has the same content as the matching part of
 * `previous` (by key, or by position in an array) replaced by that part. So
 * when one entry changes, the chart and every other entry are still the
 * objects the visuals already have.
 */
export function share<T>(previous: T | undefined, next: T): T {
  if (previous === undefined || sameContent(previous, next)) return previous ?? next;
  if (Array.isArray(previous) && Array.isArray(next)) return next.map((item, i) => share(previous[i], item)) as T;
  if (isPlain(previous) && isPlain(next)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(next)) out[key] = Object.hasOwn(previous, key) ? share(previous[key], next[key]) : next[key];
    return out as T;
  }
  return next;
}
