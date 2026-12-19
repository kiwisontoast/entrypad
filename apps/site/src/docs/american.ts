/**
 * The repo's documentation is written in British English; the site is
 * American English, since Entrypad is made for American accountants. This
 * turns the prose of a Markdown document into American spelling and
 * month-first dates. Code blocks, inline code and link targets are left
 * exactly as they are, since they hold shorthand, setting keys and
 * identifiers.
 */

/** Whole words that change. Matched case-insensitively; the first letter's case is kept. */
const WORDS: Record<string, string> = {
  centre: "center",
  centres: "centers",
  centred: "centered",
  licence: "license",
  licences: "licenses",
  catalogue: "catalog",
  catalogues: "catalogs",
  catalogued: "cataloged",
  cataloguing: "cataloging",
  analogue: "analog",
  analogues: "analogs",
  cheque: "check",
  cheques: "checks",
  judgement: "judgment",
  judgements: "judgments",
  defence: "defense",
  fulfil: "fulfill",
  fulfils: "fulfills",
  fulfilment: "fulfillment",
  instalment: "installment",
  instalments: "installments",
  enquiry: "inquiry",
  enquiries: "inquiries",
  ageing: "aging",
  whilst: "while",
  amongst: "among",
  towards: "toward",
  programme: "program",
  programmes: "programs",
  grey: "gray",
  // The verb is "practise" in British English, but "practice" in both in American English.
  practise: "practice",
  practises: "practices",
  practised: "practiced",
  practising: "practicing",
};

/**
 * Stems spelled -our in British English and -or in American English. A stem
 * converts wherever it appears in a word, so suffixes and prefixes come
 * with it: neighbouring, favourable, unfavourable, colourful, honoured.
 */
const OUR_STEMS = [
  "ardour", "armour", "behaviour", "candour", "clamour", "colour", "demeanour", "endeavour", "favour", "fervour",
  "flavour", "harbour", "honour", "humour", "labour", "neighbour", "odour", "parlour", "rancour", "rigour", "rumour",
  "saviour", "savour", "splendour", "succour", "tumour", "valour", "vapour", "vigour",
];
const OUR = new RegExp(`(${OUR_STEMS.map((s) => s.slice(0, -3)).join("|")})our`);

/** Doubled l before -ed and -ing, single in American English. */
const DOUBLE_L = ["cancel", "label", "model", "total", "travel", "signal", "level", "fuel", "channel"];

/**
 * Words ending in -ise that are spelled the same in American English: they
 * aren't verbs formed with -ise, so they never take -ize. Words with these
 * endings are the same too (`SAME_ENDINGS`).
 */
const ISE_SAME = new Set([
  "advertise", "anise", "arise", "cerise", "chastise", "chemise", "compromise", "demise", "denise", "despise", "elise",
  "expertise", "liaise", "louise", "merchandise", "moonrise", "mortise", "paradise", "porpoise", "premise", "promise",
  "reprise", "rise", "sunrise", "surmise", "tortoise", "treatise", "turquoise", "uprise", "valise",
]);

/**
 * Endings that are never a verb's -ise: otherwise and clockwise; advise and
 * supervise; concise and exercise; disguise; franchise; enterprise and
 * surprise; raise and praise; and the rest. ("-mise" and "-rise" aren't
 * here, since minimise and summarise do take -ize.)
 */
const SAME_ENDINGS = ["wise", "vise", "cise", "guise", "chise", "prise", "raise", "noise", "poise", "cruise", "bruise"];

/** Plurals of nouns in -is, which look like a verb's -ises: crises is the plural of crisis. */
const IS_PLURALS = new Set(["crises", "irises", "metropolises", "trellises"]);

const iseSame = (base: string) => ISE_SAME.has(base) || SAME_ENDINGS.some((ending) => base.endsWith(ending));

const keepCase = (from: string, to: string) => (from[0] === from[0]!.toUpperCase() ? to[0]!.toUpperCase() + to.slice(1) : to);

/** One word in American spelling. A word that is already American, or the same in both, comes back unchanged. */
function americanWord(word: string): string {
  const lower = word.toLowerCase();
  const mapped = WORDS[lower];
  if (mapped) return keepCase(word, mapped);
  if (OUR.test(lower)) return keepCase(word, lower.replace(OUR, "$1or"));
  for (const stem of DOUBLE_L) {
    if (lower === `${stem}led`) return keepCase(word, `${stem}ed`);
    if (lower === `${stem}ling`) return keepCase(word, `${stem}ing`);
  }
  // -isation, -ise, -ised, -ises, -ising: -iz- unless the word is the same in both.
  const ise = /^(.+?)is(e|es|ed|ing|ation|ations)$/.exec(lower);
  if (ise && lower.length > 5 && !IS_PLURALS.has(lower) && !iseSame(`${ise[1]}ise`)) return keepCase(word, `${ise[1]}iz${ise[2]}`);
  // analyse, paralyse: -yze.
  const yse = /^(anal|paral|catal|dial|electrol|hydrol)ys(e|es|ed|ing)$/.exec(lower);
  if (yse) return keepCase(word, `${yse[1]}yz${yse[2]}`);
  return word;
}

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
/** Short month names, as tables write them: "3 Feb 2026". */
const SHORT_MONTHS = "Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec";
/** A date still written day first: "9 November 2026", "9 November", "3 Feb 2026". */
const DAY_FIRST = new RegExp(`\\b\\d{1,2} (?:(?:${MONTHS})\\b|(?:${SHORT_MONTHS}) \\d{4}\\b)`, "g");

/** Converts one run of prose (no code in it). */
function convertProse(text: string): string {
  let out = text.replace(/\b[A-Za-z]+\b/g, americanWord);
  // "9 November 2026" -> "November 9, 2026"; "9 November" -> "November 9".
  out = out.replace(new RegExp(`\\b(\\d{1,2}) (${MONTHS}) (\\d{4})\\b`, "g"), "$2 $1, $3");
  out = out.replace(new RegExp(`\\b(\\d{1,2}) (${MONTHS})\\b`, "g"), "$2 $1");
  // "3 Feb 2026" -> "Feb 3, 2026". A short month needs its year, so a phrase such as "2 Mar" is left alone.
  out = out.replace(new RegExp(`\\b(\\d{1,2}) (${SHORT_MONTHS}) (\\d{4})\\b`, "g"), "$2 $1, $3");
  return out;
}

/** Splits a line into prose and inline code (`...`), converting only the prose and keeping link targets. */
function convertLine(line: string): string {
  return line
    .split(/(`[^`]*`|\]\([^)]*\))/)
    .map((part, i) => (i % 2 === 1 ? part : convertProse(part)))
    .join("");
}

/** A Markdown document with its prose in American English. */
export function toAmerican(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let fence: string | null = null;
  return lines
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (marker && (fence === null || marker.startsWith(fence))) {
        fence = fence === null ? marker : null;
        return line;
      }
      return fence === null ? convertLine(line) : line;
    })
    .join("\n");
}

/** Endings an -our word can take. */
const OUR_WORD = /^(.+?our)(s|ed|ing|able|ably|ful|fully|less|ite|ites|er|ers|hood|hoods|ism|ist|ists|al|ally|ly|y|ry|ries)?$/;

/** Words ending in -our that are spelled the same in American English, and words ending in them (downpour, tourist). */
const OUR_SAME = ["hour", "four", "your", "tour", "pour", "sour", "flour", "contour", "detour", "devour", "velour", "glamour", "amour", "dour", "scour"];

/**
 * British spellings still in some text: the words a reviewer should look at.
 * Empty when clean. It flags every word `toAmerican` would change, any -our
 * word it doesn't know, and any date still written day first, so a new one
 * stops the build instead of reaching the site.
 */
export function britishLeft(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(DAY_FIRST)) found.add(m[0]);
  for (const m of text.matchAll(/\b[A-Za-z]+\b/g)) {
    const lower = m[0].toLowerCase();
    if (americanWord(lower) !== lower) found.add(lower);
    const our = OUR_WORD.exec(lower)?.[1];
    if (our && !OUR_SAME.some((same) => our.endsWith(same))) found.add(lower);
  }
  return [...found];
}
