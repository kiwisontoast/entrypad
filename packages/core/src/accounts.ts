import { defaultSettings } from "./settings.js";
import type { EntrypadSettings } from "./settings.js";
import type { Account } from "./types.js";

type MatchSettings = Pick<EntrypadSettings, "accounts">;

/** Spaces, tabs and non-breaking spaces. */
const SPACE_RUN = /[\s ]+/g;

/** The form of a name that `matchAccount` compares, under the `accounts.*` settings. */
export function normaliser(s: EntrypadSettings["accounts"]): (text: string) => string {
  return (text) => {
    let t = text.trim();
    if (s.collapseSpaces) t = t.replace(SPACE_RUN, " ");
    if (s.ignoreCase) t = t.toLowerCase();
    return t;
  };
}

interface MatchIndex {
  names: Map<string, Account>;
  aliases: Map<string, Account>;
  ids: Map<string, Account>;
}

const indexCache = new WeakMap<readonly Account[], Map<string, MatchIndex>>();

function settingsKey(s: EntrypadSettings["accounts"]): string {
  return `${+s.ignoreCase}${+s.collapseSpaces}${+s.matchAliases}${+s.matchIds}`;
}

/**
 * Builds lookup tables once per chart and settings combination. The first
 * account to claim a key keeps it, so chart order breaks ties.
 */
function indexFor(chart: readonly Account[], s: EntrypadSettings["accounts"]): MatchIndex {
  let byKey = indexCache.get(chart);
  if (!byKey) indexCache.set(chart, (byKey = new Map()));
  const key = settingsKey(s);
  const cached = byKey.get(key);
  if (cached) return cached;

  const norm = normaliser(s);
  const index: MatchIndex = { names: new Map(), aliases: new Map(), ids: new Map() };
  const claim = (map: Map<string, Account>, text: string, account: Account) => {
    const k = norm(text);
    if (k && !map.has(k)) map.set(k, account);
  };
  for (const account of chart) {
    claim(index.names, account.name, account);
    if (s.matchAliases) for (const alias of account.aliases ?? []) claim(index.aliases, alias, account);
    if (s.matchIds) claim(index.ids, account.id, account);
  }
  byKey.set(key, index);
  return index;
}

/**
 * Finds the account a posting names, following the `accounts.*` settings.
 * A full name wins over an alias, and an alias over an id. Returns undefined
 * when nothing matches.
 *
 * The lookup index is cached per chart array, so treat a chart as immutable:
 * build a new array to change it.
 */
export function matchAccount(
  name: string,
  chart: readonly Account[],
  settings: MatchSettings = defaultSettings(),
): Account | undefined {
  const s = settings.accounts;
  const key = normaliser(s)(name);
  if (!key) return undefined;
  const index = indexFor(chart, s);
  return index.names.get(key) ?? index.aliases.get(key) ?? index.ids.get(key);
}

/** Rows of the edit distance table, kept between calls so comparing many names allocates nothing. */
let tableRows = [new Int32Array(64), new Int32Array(64), new Int32Array(64)];
/** Cells of the table filled so far, over all calls, for a budget of work. */
let cellsFilled = 0;

/**
 * Edit distance counting insertions, deletions, substitutions and swaps of
 * two neighbouring characters (optimal string alignment).
 *
 * With `max`, the answer is exact up to `max` and `max + 1` for anything
 * further. Only the diagonal band of the table within `max` of the corner
 * is filled, and the work stops once a whole row is over `max` (row minima
 * never fall), so it takes O(min(a, b) * max) time rather than O(a * b).
 * Two strings whose lengths differ by more than `max` cost nothing.
 */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  // A cell further than `band` from the diagonal costs more than `band` to reach, so it can't
  // lie on a path within `max`: such cells read as `over`. Without a cap the band is the whole table.
  const band = Math.min(max, Math.max(a.length, b.length));
  const over = band + 1;
  const cols = b.length + 1;
  if (tableRows[0]!.length < cols) {
    const size = Math.max(cols, 2 * tableRows[0]!.length);
    tableRows = [new Int32Array(size), new Int32Array(size), new Int32Array(size)];
  }
  // The rows are reused, so every cell a row reads is written first: each row writes its band
  // and the cells either side of it, which covers what the next two rows read.
  let [prevPrev, prev, row] = tableRows as [Int32Array, Int32Array, Int32Array];
  for (let j = 0; j <= Math.min(b.length, band); j++) prev[j] = j;
  if (band < b.length) prev[band + 1] = over;
  for (let i = 1; i <= a.length; i++) {
    const from = Math.max(1, i - band);
    const to = Math.min(b.length, i + band);
    cellsFilled += to - from + 1;
    // The cell left of the band is either in the first column or outside the band.
    row[from - 1] = i <= band ? i : over;
    let least = row[from - 1]!;
    for (let j = from; j <= to; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, prevPrev[j - 2]! + 1);
      }
      row[j] = d;
      if (d < least) least = d;
    }
    if (to < b.length) row[to + 1] = over;
    if (least > max) return max + 1;
    const spare = prevPrev;
    prevPrev = prev;
    prev = row;
    row = spare;
  }
  const distance = prev[b.length]!;
  return distance > max ? max + 1 : distance;
}

const loose = (text: string) => text.trim().replace(SPACE_RUN, " ").toLowerCase();

/**
 * How far `query` is from `candidate`, exact up to `max` and above `max`
 * beyond it. A candidate that starts with the query, or contains it as
 * whole words, counts as close: "Accumulated Depreciation" is near
 * "Accumulated Depreciation, Equipment".
 */
function score(query: string, candidate: string, max: number): number {
  const distance = editDistance(query, candidate, max);
  if (query.length >= 3 && candidate.length >= query.length) {
    const at = candidate.indexOf(query);
    const before = candidate[at - 1];
    const after = candidate[at + query.length];
    const wholeWords = at >= 0 && (at === 0 || !/[a-z0-9]/.test(before!)) && (after === undefined || !/[a-z0-9]/.test(after));
    if (wholeWords) return Math.min(distance, 1.5);
  }
  return distance;
}

/** The largest score still worth suggesting for a query of this length. */
const threshold = (length: number) => Math.max(2, Math.ceil(length * 0.4));

/**
 * Names longer than this get no suggestions. A typo of a real account name
 * is far shorter, and the limit keeps each comparison small.
 */
const SUGGEST_MAX_LENGTH = 100;

/**
 * The work allowed for all the suggestions in one check of a book, in
 * steps: one per name or alias compared, one per 16 characters it has, and
 * one per cell of an edit distance table filled. That is a few tenths of a
 * second. A book with a few hundred accounts can have several hundred
 * different misspelt names before it runs out; a book made to be slow,
 * with thousands of long, similar names against thousands of accounts,
 * stops getting suggestions instead of taking minutes.
 */
const SUGGEST_BUDGET = 50_000_000;

/** Each chart's names and aliases, loosened once rather than on every lookup. */
const looseCache = new WeakMap<readonly Account[], string[][]>();

function looseTexts(chart: readonly Account[]): string[][] {
  let texts = looseCache.get(chart);
  if (!texts) {
    texts = chart.map((account) => [account.name, ...(account.aliases ?? [])].map(loose));
    looseCache.set(chart, texts);
  }
  return texts;
}

/** The nearest accounts, or none once `budget` runs out partway. */
function nearest(name: string, chart: readonly Account[], limit: number, budget?: { left: number }): Account[] {
  const query = loose(name);
  if (!query || query.length > SUGGEST_MAX_LENGTH) return [];
  const max = threshold(query.length);
  const texts = looseTexts(chart);
  const ranked: { account: Account; score: number; order: number }[] = [];
  for (let order = 0; order < chart.length; order++) {
    let best = Infinity;
    for (const text of texts[order]!) {
      const filled = cellsFilled;
      best = Math.min(best, score(query, text, max));
      if (budget) {
        budget.left -= 1 + (text.length >> 4) + cellsFilled - filled;
        if (budget.left < 0) return [];
      }
    }
    if (best <= max) ranked.push({ account: chart[order]!, score: best, order });
  }
  ranked.sort((a, b) => a.score - b.score || a.order - b.order);
  return ranked.slice(0, limit).map((r) => r.account);
}

/**
 * The nearest accounts to a name that matched nothing, best first, for a
 * "did you mean" fix. Compares against names and aliases without regard to
 * case or spacing, and leaves out anything too far away to be a typo.
 * Names over 100 characters get none.
 *
 * Like `matchAccount`, this caches per chart array, so treat a chart as
 * immutable.
 */
export function suggestAccounts(name: string, chart: readonly Account[], limit = 3): Account[] {
  return nearest(name, chart, limit);
}

/**
 * `suggestAccounts` for every unknown name in one check of a book: each
 * different name is worked out once, and all of them share a fixed amount
 * of work, after which the rest get no suggestions.
 */
export function accountSuggester(chart: readonly Account[], limit = 3, budget = SUGGEST_BUDGET): (name: string) => Account[] {
  const found = new Map<string, Account[]>();
  const left = { left: budget };
  return (name) => {
    let accounts = found.get(name);
    if (!accounts) found.set(name, (accounts = nearest(name, chart, limit, left)));
    return accounts;
  };
}
