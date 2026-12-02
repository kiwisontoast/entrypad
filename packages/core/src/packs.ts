/**
 * Packs: how a set of features, such as the corporate finance pack, plugs
 * into core without core knowing about it.
 *
 * A pack is a plain value. Registering it adds its settings and checks to
 * the registry (so `set` lines, `resolveSettings` and the settings screen
 * know them), its block and directive keywords to the parser, its visuals to
 * the names a `show` line accepts, and its rules to `diagnose` and
 * `diagnoseModels`. Nothing is registered on import: an app calls
 * `registerPack` once, before it reads any text.
 */
import type { Diagnostic, Severity } from "./diagnostics.js";
import type { Rule } from "./rules.js";
import type { EntrypadSettings, SettingSpec, SettingValue } from "./settings.js";
import type { Book, Model, SourceRange } from "./types.js";

/** A pack's setting: a registry entry with its default. */
export type PackSetting = SettingSpec & { default: SettingValue };

/** A pack's check, which gets a `diagnostics.<code>` setting like core's. */
export interface PackCheck {
  code: string;
  severity: Exclude<Severity, "off">;
  /** Plain-language name for the settings screen. */
  label: string;
}

/** One line of text handed to a pack's reader. */
export interface PackLine {
  /** The whole line, with non-breaking spaces made ordinary when that setting is on. */
  text: string;
  /** Offset of the line's first character in the file. */
  from: number;
  /** Offset within the line of the first character that isn't a space. */
  start: number;
  /** Offset within the line just past the content: trailing spaces and any end-of-line comment excluded. */
  end: number;
  /** Display column of the first character that isn't a space, with tabs expanded. */
  column: number;
}

/**
 * A block's text: its keyword line, then every line below it up to the next
 * blank line or directive. Comment lines are left out.
 */
export interface PackBlock {
  keyword: string;
  header: PackLine;
  body: PackLine[];
  /** From the start of the keyword to the end of the last line's content. */
  source: SourceRange;
}

/** A finding while reading; its severity is looked up in `diagnostics.<code>`. */
export interface ReadFinding {
  code: string;
  message: string;
  target: Diagnostic["target"];
}

export interface ReadContext {
  /** The book as read so far: its name, period, chart and assets, but no entries yet. */
  book: Book;
  settings: EntrypadSettings;
  report: (finding: ReadFinding) => void;
}

export interface BlockReader {
  keyword: string;
  /** Returns the model, or undefined when the block can't be read (after reporting why). */
  read: (block: PackBlock, context: ReadContext) => Omit<Model, "pack" | "kind" | "source"> | undefined;
}

export interface DirectiveReader {
  keyword: string;
  /** Returns what the line says, which goes in `book.directives[keyword]`, or undefined after reporting why not. */
  read: (line: PackLine, context: ReadContext) => unknown;
}

/** What a model rule checks: one model, with the book and the other models in its file. */
export interface ModelSubject {
  model: Model;
  book: Book;
  models: readonly Model[];
}

export interface Pack {
  /** Short and stable, e.g. "finance". */
  id: string;
  settings?: readonly PackSetting[];
  checks?: readonly PackCheck[];
  blocks?: readonly BlockReader[];
  directives?: readonly DirectiveReader[];
  /** Names a `show` line can use, e.g. "dcf". */
  visuals?: readonly string[];
  bookRules?: readonly Rule<Book>[];
  modelRules?: readonly Rule<ModelSubject>[];
}

/** Core's own directive keywords, which no pack can take. */
export const CORE_DIRECTIVES = ["book", "open", "account", "asset", "show", "set"] as const;

let packs: readonly Pack[] = [];
let version = 0;

/** Core's own names, which `registerPack` (in register.ts, to keep imports one way) passes in. */
export interface CoreNames {
  settings: readonly string[];
  checks: readonly string[];
  visuals: readonly string[];
}

/**
 * Adds a pack, or replaces the one registered under the same id. Throws if
 * it would take a keyword, visual, setting or check code that core or
 * another pack already uses, since that is a mistake in the pack.
 */
export function addPack(pack: Pack, coreNames: CoreNames) {
  const others = packs.filter((p) => p.id !== pack.id);
  const taken = (kind: string, name: string, core: readonly string[], own: (p: Pack) => readonly string[]) => {
    const owner = core.includes(name) ? "core" : others.find((p) => own(p).includes(name))?.id;
    if (owner) throw new Error(`Pack "${pack.id}" can't use the ${kind} "${name}": ${owner === "core" ? "core" : `pack "${owner}"`} already does`);
  };
  const keywordsOf = (p: Pack) => [...(p.blocks ?? []), ...(p.directives ?? [])].map((r) => r.keyword);
  const settingsOf = (p: Pack) => (p.settings ?? []).map((s) => s.key);
  const checksOf = (p: Pack) => (p.checks ?? []).map((c) => c.code);
  const visualsOf = (p: Pack) => p.visuals ?? [];

  const own = { keywords: keywordsOf(pack), settings: settingsOf(pack), checks: checksOf(pack), visuals: visualsOf(pack) };
  for (const names of Object.values(own)) {
    const dupe = names.find((n, i) => names.indexOf(n) !== i);
    if (dupe) throw new Error(`Pack "${pack.id}" lists "${dupe}" twice`);
  }
  for (const k of own.keywords) {
    if (!/^[a-z][a-z-]*$/.test(k)) throw new Error(`Pack "${pack.id}" has a keyword that isn't lowercase letters: "${k}"`);
    taken("keyword", k, CORE_DIRECTIVES, keywordsOf);
  }
  for (const s of pack.settings ?? []) {
    if (!/^[a-z][A-Za-z]*\.[a-z][A-Za-z]*$/.test(s.key) || s.key.startsWith("diagnostics.")) {
      throw new Error(`Pack "${pack.id}" has a setting key that isn't section.name: "${s.key}"`);
    }
    taken("setting", s.key, coreNames.settings, settingsOf);
  }
  for (const c of own.checks) taken("check code", c, coreNames.checks, checksOf);
  for (const v of own.visuals) taken("visual", v, coreNames.visuals, visualsOf);

  packs = [...others, pack];
  version++;
}

/** Removes a pack. Mainly for tests. */
export function unregisterPack(id: string) {
  const before = packs.length;
  packs = packs.filter((p) => p.id !== id);
  if (packs.length !== before) version++;
}

/** The registered packs, in the order they were first registered. */
export function registeredPacks(): readonly Pack[] {
  return packs;
}

/** Changes whenever the registry does, so derived tables can be cached. */
export function packsVersion(): number {
  return version;
}

/** Every pack's block keywords, mapped to their readers and packs. */
export function packBlockReaders(): Map<string, { pack: Pack; reader: BlockReader }> {
  return new Map(packs.flatMap((pack) => (pack.blocks ?? []).map((reader) => [reader.keyword, { pack, reader }] as const)));
}

export function packDirectiveReaders(): Map<string, { pack: Pack; reader: DirectiveReader }> {
  return new Map(packs.flatMap((pack) => (pack.directives ?? []).map((reader) => [reader.keyword, { pack, reader }] as const)));
}
