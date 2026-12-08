import { formatAmount, formatAsset, formatEntry, formatLife, formatOpening } from "./format.js";
import type { EntryContext } from "./format.js";
import { assetValueSpans } from "./parse/asset.js";
import { OPENING_ENTRY_ID, parse } from "./parse/parse.js";
import type { ParseOptions } from "./parse/parse.js";
import { normalizeSpaces } from "./parse/text.js";
import { backSpaces } from "./parse/tokens.js";
import { defaultSettings } from "./settings.js";
import type { EntrypadSettings } from "./settings.js";
import type { Account, Asset, Book, Entry, EntryTag } from "./types.js";

/** Replace `text.slice(from, to)` with `insert`. The same shape CodeMirror uses. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** Applies non-overlapping changes, given in any order. */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
  let out = text;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
/** Offset of the start of the next line, or the end of the text. */
const nextLineStart = (text: string, at: number) => {
  const nl = text.indexOf("\n", at);
  return nl === -1 ? text.length : nl + 1;
};
const isBlankLine = (text: string, from: number) => /^[ \t   ]*(\r?\n|$)/.test(text.slice(from, nextLineStart(text, from)));

/**
 * Text as the parser reads it: with `parsing.normalizeSpaces` on, a
 * non-breaking space counts as an ordinary one. Each is one character
 * replaced by one, so offsets into the result hold for the original text.
 */
const readable = (text: string, settings: EntrypadSettings) => (settings.parsing.normalizeSpaces ? normalizeSpaces(text) : text);

/** An entry's postings, without where they came from or amounts the parser filled in. */
const linesMeaning = (entry: Entry) =>
  JSON.stringify(entry.lines.map((l) => ({ account: l.account, side: l.side, amount: l.blank ? null : l.amount })));
const sameLines = (a: Entry, b: Entry) => linesMeaning(a) === linesMeaning(b);

/** Where an entry's header line ends, before any line break. */
function headerEnd(text: string, entry: Entry): number {
  const { from, to } = entry.source!;
  const nlAt = text.indexOf("\n", from);
  let end = nlAt === -1 || nlAt > to ? to : nlAt;
  if (text[end - 1] === "\r") end--;
  return end;
}

/**
 * The change that gives an entry new tags by rewriting only the tag groups
 * at the end of its header (before the colon, in the one-line form). Other
 * groups, spacing and the memo stay as written. Returns undefined when the
 * header can't be changed this way, and the caller rewrites the entry.
 */
function tagChange(
  text: string,
  existing: Entry,
  tags: readonly EntryTag[],
  settings: EntrypadSettings,
  resolved: EntrypadSettings,
  options: ParseOptions,
): TextChange | undefined {
  const from = existing.source!.from;
  const end = headerEnd(text, existing);
  const header = readable(text.slice(from, end), resolved);
  if (resolved.parsing.endOfLineComments && /[#;]/.test(header)) return undefined;

  // The tags end the header, or come just before the colon of a one-line entry.
  let tagsEnd = header.length;
  if (existing.lines.some((l) => l.source && l.source.line.from < end)) {
    const slash = /[ \t]\/(?=[ \t]|$)/.exec(header);
    if (!slash) return undefined;
    tagsEnd = -1;
    for (let i = slash.index; i >= 0; i--) {
      if (header[i] === ":" && (header[i + 1] === " " || header[i + 1] === "\t")) {
        tagsEnd = i;
        break;
      }
    }
    if (tagsEnd < 0) return undefined;
  }
  const oneLine = tagsEnd < header.length;

  // Step back over the groups, as the parser reads them.
  const groupsEnd = backSpaces(header, tagsEnd);
  let groupsStart = groupsEnd;
  let before = groupsEnd;
  while (before > 0 && header[before - 1] === "]") {
    const open = header.lastIndexOf("[", before - 1);
    if (open < 0 || (open > 0 && header[open - 1] !== " " && header[open - 1] !== "\t")) break;
    groupsStart = open;
    before = backSpaces(header, open);
  }

  // Only the groups are rewritten; the spacing before them stays as written.
  const group = tags.length ? `[${tags.join(", ")}]` : "";
  let change: TextChange;
  if (groupsStart < groupsEnd) {
    change = group ? { from: from + groupsStart, to: from + groupsEnd, insert: group } : { from: from + before, to: from + groupsEnd, insert: "" };
  } else {
    if (!group) return undefined;
    change = { from: from + groupsEnd, to: from + groupsEnd, insert: (oneLine || !existing.memo ? " " : "   ") + group };
  }

  // Check the result reads back as the same entry with the new tags.
  const reread = parse(applyChanges(text, [change]), settings, options).book.entries.find((e) => e.id === existing.id);
  const ok =
    reread !== undefined &&
    reread.date === existing.date &&
    reread.memo === existing.memo &&
    (reread.tags ?? []).join() === tags.join() &&
    sameLines(reread, existing);
  return ok ? change : undefined;
}

/**
 * The changes that rewrite one entry in the text and touch nothing else, so
 * a drag in a visual never reformats the rest of the user's file.
 *
 * - An entry that exists is replaced in place, within its source range. Its
 *   header line is kept exactly as written if the date, memo and tags are
 *   unchanged.
 * - `null` deletes the entry, with one blank line after it.
 * - An id that isn't in the text adds the entry at the end.
 * - The opening balances (`open` lines, which can be scattered) are written
 *   where the first `open` line was, and the other `open` lines removed.
 *
 * Changing an entry's year can change the year inferred for undated-year
 * entries below it; the visuals never change dates, so this rarely matters.
 */
export function entryChanges(
  text: string,
  entryId: string,
  entry: Entry | null,
  settings: EntrypadSettings = defaultSettings(),
  options: ParseOptions = {},
): TextChange[] {
  const { book, resolved } = parse(text, settings, options);
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const index = book.entries.findIndex((e) => e.id === entryId);
  const existing = book.entries[index];

  if (entryId === OPENING_ENTRY_ID) {
    const block = entry?.lines.length ? formatOpening(entry, book.chart, nl) : "";
    const lines = existing?.lines.flatMap((l) => (l.source ? [l.source.line] : [])) ?? [];
    if (!lines.length) {
      if (!block) return [];
      const first = book.entries.find((e) => e.id !== OPENING_ENTRY_ID && e.source);
      const at = first ? lineStart(text, first.source!.from) : text.length;
      const before = at === text.length && text.length && !text.endsWith("\n") ? nl : "";
      return [{ from: at, to: at, insert: before + block + nl + (first ? nl : "") }];
    }
    const [head, ...rest] = lines;
    const changes: TextChange[] = rest.map((r) => ({ from: lineStart(text, r.from), to: nextLineStart(text, r.to), insert: "" }));
    if (block) changes.push({ from: lineStart(text, head!.from), to: head!.to, insert: block });
    else changes.push({ from: lineStart(text, head!.from), to: nextLineStart(text, head!.to), insert: "" });
    return changes;
  }

  const above = (index === -1 ? book.entries : book.entries.slice(0, index)).filter((e) => e.id !== OPENING_ENTRY_ID && e.date);
  const ctx: EntryContext = {
    chart: book.chart,
    settings: resolved,
    ...(book.period && { period: book.period }),
    ...(above.length && { previousYear: +above[above.length - 1]!.date!.slice(0, 4) }),
  };

  if (!existing?.source) {
    if (!entry) return [];
    const gap = !text.length ? "" : text.endsWith(nl + nl) || text === nl ? "" : text.endsWith("\n") ? nl : nl + nl;
    return [{ from: text.length, to: text.length, insert: gap + formatEntry(entry, ctx, nl) + nl }];
  }

  const { from, to } = existing.source;
  if (entry) {
    // Only the tags changed: rewrite the tags on the header and nothing else,
    // so a retag in a visual keeps the entry as the user wrote it.
    const tagsChanged = (existing.tags ?? []).join() !== (entry.tags ?? []).join();
    if (tagsChanged && existing.date === entry.date && existing.memo === entry.memo && sameLines(existing, entry)) {
      const retagged = tagChange(text, existing, entry.tags ?? [], settings, resolved, options);
      if (retagged) return [retagged];
    }
    const formatted = formatEntry(entry, ctx, nl);
    // Keep the header as the user wrote it when its date, memo and tags are
    // unchanged, unless it holds postings itself (the one-line form).
    const nlAt = text.indexOf("\n", from);
    let headerEnd = nlAt === -1 || nlAt > to ? to : nlAt;
    if (text[headerEnd - 1] === "\r") headerEnd--;
    const sameHeader =
      existing.date === entry.date &&
      existing.memo === entry.memo &&
      (existing.tags ?? []).join() === (entry.tags ?? []).join() &&
      !existing.lines.some((l) => l.source && l.source.line.from < headerEnd);
    if (!sameHeader) return [{ from, to, insert: formatted }];
    const body = formatted.indexOf(nl);
    return [{ from, to, insert: text.slice(from, headerEnd) + (body === -1 ? "" : formatted.slice(body)) }];
  }

  let end = nextLineStart(text, to);
  if (end < text.length && isBlankLine(text, end)) end = nextLineStart(text, end);
  return [{ from: lineStart(text, from), to: end, insert: "" }];
}

/** An entry's meaning, without where it came from in the text. */
function meaning(entry: Entry): string {
  return JSON.stringify({
    date: entry.date,
    memo: entry.memo,
    tags: entry.tags,
    lines: entry.lines.map((l) => ({
      account: l.account,
      side: l.side,
      // A blank amount is rewritten blank, so its filled-in value doesn't count.
      amount: l.blank ? null : l.amount,
    })),
  });
}

/** An asset's meaning, without where it came from in the text. */
function assetMeaning(asset: Asset): string {
  const { source: _source, ...rest } = asset;
  return JSON.stringify(
    Object.entries(rest)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * The changes that rewrite one `asset` line. When only the cost, salvage
 * or life changed, just those values are rewritten, so the line keeps its
 * order and wording; any other change writes the whole line afresh.
 */
function assetLineChanges(text: string, was: Asset, next: Asset, chart: readonly Account[], settings: EntrypadSettings): TextChange[] {
  const { from, to } = was.source!;
  const whole: TextChange[] = [{ from, to, insert: formatAsset(next, chart) }];
  const fixed = ["name", "account", "method", "units", "usage", "from"] as const;
  if (fixed.some((k) => JSON.stringify(was[k]) !== JSON.stringify(next[k]))) return whole;
  if ((was.life === undefined) !== (next.life === undefined)) return whole;
  // The parts are found as the parser reads the line, so a non-breaking space between two parts doesn't join them.
  const spans = assetValueSpans(readable(text.slice(from, to), settings));
  if (!spans?.cost) return whole;

  const out: TextChange[] = [];
  const at = (span: { from: number; to: number }, insert: string) => out.push({ from: from + span.from, to: from + span.to, insert });
  // A salvage value the line leaves out goes straight after the cost.
  const addSalvage = was.salvage !== next.salvage && !spans.salvage ? ` salvage ${formatAmount(next.salvage)}` : "";
  if (was.cost !== next.cost) at(spans.cost, formatAmount(next.cost) + addSalvage);
  else if (addSalvage) at({ from: spans.cost.to, to: spans.cost.to }, addSalvage);
  if (was.salvage !== next.salvage && spans.salvage) at(spans.salvage, formatAmount(next.salvage));
  if (was.life !== next.life) {
    if (!spans.life) return whole;
    at(spans.life, formatLife(next.life!));
  }
  return out;
}

/**
 * The changes that bring the `asset` lines in line with `assets`, matched
 * by id: a changed asset rewrites its own line (see assetLineChanges), a
 * new one is added after the last asset line (or before the first entry),
 * and a removed one loses its line.
 */
function assetChanges(text: string, assets: readonly Asset[], settings: EntrypadSettings, options: ParseOptions): TextChange[] {
  const { book, resolved } = parse(text, settings, options);
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const current = (book.assets ?? []).filter((a) => a.source);
  const byId = new Map(current.map((a) => [a.id, a]));
  const keep = new Set(assets.map((a) => a.id));
  const changes: TextChange[] = [];
  const added: string[] = [];
  for (const asset of assets) {
    const was = byId.get(asset.id);
    if (!was) added.push(formatAsset(asset, book.chart));
    else if (assetMeaning(was) !== assetMeaning(asset)) changes.push(...assetLineChanges(text, was, asset, book.chart, resolved));
  }
  for (const was of current) {
    if (!keep.has(was.id)) changes.push({ from: lineStart(text, was.source!.from), to: nextLineStart(text, was.source!.to), insert: "" });
  }
  if (added.length) {
    const last = current[current.length - 1];
    const first = book.entries.find((e) => e.source);
    if (last) {
      const at = last.source!.to;
      changes.push({ from: at, to: at, insert: added.map((line) => nl + line).join("") });
    } else if (first) {
      const at = lineStart(text, first.source!.from);
      changes.push({ from: at, to: at, insert: added.join(nl) + nl + nl });
    } else {
      const before = text.length && !text.endsWith("\n") ? nl : "";
      changes.push({ from: text.length, to: text.length, insert: before + added.join(nl) + nl });
    }
  }
  return changes;
}

/**
 * The changes that turn the text for `before` into text for `after`,
 * touching only the entries and `asset` lines that differ. A visual
 * reports a drag as a new book; this is how the editor writes it back.
 * Entries and assets are matched by id.
 */
export function bookChanges(
  text: string,
  before: Book,
  after: Book,
  settings: EntrypadSettings = defaultSettings(),
  options: ParseOptions = {},
): TextChange[] {
  const old = new Map(before.entries.map((e) => [e.id, e]));
  const kept = new Set(after.entries.map((e) => e.id));
  const changes: TextChange[] = [];
  for (const entry of after.entries) {
    const was = old.get(entry.id);
    if (!was || meaning(was) !== meaning(entry)) changes.push(...entryChanges(text, entry.id, entry, settings, options));
  }
  for (const entry of before.entries) {
    if (!kept.has(entry.id)) changes.push(...entryChanges(text, entry.id, null, settings, options));
  }

  const oldAssets = new Map((before.assets ?? []).map((a) => [a.id, a]));
  const newAssets = after.assets ?? [];
  const assetsChanged =
    newAssets.length !== oldAssets.size ||
    newAssets.some((a) => {
      const was = oldAssets.get(a.id);
      return !was || assetMeaning(was) !== assetMeaning(a);
    });
  if (assetsChanged) changes.push(...assetChanges(text, newAssets, settings, options));
  return changes;
}

/** Returns the text with one entry rewritten, added or deleted. See `entryChanges`. */
export function editEntry(
  text: string,
  entryId: string,
  entry: Entry | null,
  settings: EntrypadSettings = defaultSettings(),
  options: ParseOptions = {},
): string {
  return applyChanges(text, entryChanges(text, entryId, entry, settings, options));
}
