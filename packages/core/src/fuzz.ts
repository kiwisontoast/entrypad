// Seeded generators for the property tests (writeBack.property.test.ts).
// Every case is reproducible from its seed. Not part of the package's API.
import { usGaapIntroChart } from "./charts/usGaapIntro.js";
import type { Book, Entry } from "./types.js";

/** A small seeded random number generator (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)]!;
  const chance = (p: number) => next() < p;
  return { next, int, pick, chance };
}
export type Random = ReturnType<typeof rng>;

const CHART_NAMES = usGaapIntroChart.map((a) => a.name);
const PLAIN_WORDS = ["Paid", "rent", "for", "March", "supplies", "the", "owner", "invests", "cash", "Bought", "oven", "loan", "bank", "fee", "café", "日本", "💰", "Q1", "2026", "No.", "x"];
const TRICKY_WORDS = ["#12", ";x", "[adjusting]", "[foo]", "[closing, investing]", ":", "/", ",", "$5", "5k", "(1)", '"q"', "dr", "cr", "Jan", "1/2", "-", "a b", "\t", "..", "set", "show", "open", "]", "[", "'", "\\"];

function word(r: Random, tricky = 0.15) {
  return r.chance(tricky) ? r.pick(TRICKY_WORDS) : r.pick(PLAIN_WORDS);
}
function memo(r: Random, tricky = 0.15) {
  const n = r.int(0, 5);
  return Array.from({ length: n }, () => word(r, tricky)).join(r.chance(0.1) ? "  " : " ");
}

function dateText(r: Random): string {
  const m = r.int(1, 12);
  const d = r.chance(0.05) ? r.int(29, 32) : r.int(1, 28);
  const y = r.pick([2025, 2026, 2026, 2026, 2027]);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  switch (r.int(0, 6)) {
    case 0:
      return `${names[m - 1]} ${d}`;
    case 1:
      return `${names[m - 1]} ${d}, ${y}`;
    case 2:
      return `${m}/${d}`;
    case 3:
      return r.chance(0.5) ? `${m}/${d}/${y}` : `${m}/${d}/${String(y).slice(2)}`;
    case 4:
      return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    case 5:
      return "-";
    default:
      return `${names[m - 1]!.toUpperCase()} ${d}`;
  }
}

function amountText(r: Random): string {
  const whole = r.pick([0, 1, 5, 12, 100, 450, 1000, 1200, 12000, 999999, 1234567]);
  const cents = r.chance(0.3) ? r.int(0, 99) : 0;
  const plain = cents ? `${whole}.${String(cents).padStart(2, "0")}` : String(whole);
  const grouped = whole.toLocaleString("en-US") + (cents ? `.${String(cents).padStart(2, "0")}` : "");
  switch (r.int(0, 11)) {
    case 0:
      return plain;
    case 1:
      return grouped;
    case 2:
      return "$" + grouped;
    case 3:
      return `${r.int(1, 99)}k`;
    case 4:
      return `${r.int(1, 9)}.${r.int(1, 9)}k`;
    case 5:
      return `(${grouped})`;
    case 6:
      return `-${plain}`;
    case 7:
      return r.pick(["1,00", "1.234", "5.", "1,2345", "$-5", "-$5", "(-5)", "5)", "0.001k", ".5", "1e3"]);
    default:
      return grouped;
  }
}

function accountName(r: Random): string {
  if (r.chance(0.7)) {
    const n = r.pick(CHART_NAMES);
    return r.chance(0.2) ? n.toLowerCase() : n;
  }
  return r.pick(["A/R", "AR", "cash", "accounts-payable", "Widget Sales", "Form 10k", "Notes Payable (2027)", "dr Stuff", 'Bob\'s "best"', "Petty  Cash", "Cash Box 2", "Supplies, Office", "#1 Supplier", "Fees ; old", "Café Sales", "Asset Retirement Obligation", "Open Orders"]);
}

/** A posting's name as written: quoted when it would otherwise be misread, sometimes quoted anyway. */
function writtenName(r: Random, name: string): string {
  const last = name.split(/\s+/).pop() ?? "";
  const risky = /^[$(-]?[0-9.,]+[kK]?\)?$/.test(last) || /^(dr|cr)\s/i.test(name) || /^[#;"]/.test(name);
  if ((risky || r.chance(0.1)) && !name.includes('"')) return `"${name}"`;
  return name;
}

/** A random, mostly well-formed book as text, with comments, odd amounts, both line endings and the one-line form. */
export function bookText(r: Random): string {
  const out: string[] = [];
  if (r.chance(0.7)) {
    const period = r.chance(0.7) ? ` period ${r.pick(["2026-01-01..2026-12-31", "2026-01-01..2026-01-31", "2025-07-01..2026-06-30", "1/1/2026..12/31/2026", "2025-01-01..2026-12-31"])}` : "";
    out.push(`book "${r.pick(["Shop", "Bakery", ""])}"${period}`);
  }
  if (r.chance(0.2)) {
    out.push(
      r.pick([
        "set parsing.endOfLineComments on",
        "set parsing.blankLineEndsEntry off",
        "set parsing.dateOrder day-first",
        "set parsing.tabWidth 2",
        "set parsing.negativeAmounts other-side",
        "set autofix.inferBlankAmount off",
        "set parsing.oneLineCommas always",
        "set accounts.ignoreCase off",
      ]),
    );
  }
  if (r.chance(0.3)) {
    out.push(r.pick(['account "Widget Sales" revenue', 'account "Café Sales" revenue alias "CS"', 'account "Cash Box 2" asset', 'account "Fees ; old" expense', 'account "Supplies, Office" expense']));
  }
  if (r.chance(0.3)) out.push("");
  const opens = r.chance(0.3) ? r.int(1, 3) : 0;
  for (let i = 0; i < opens; i++) {
    out.push(`open ${writtenName(r, r.pick(["Cash", "Land", "Accounts Payable", "Common Stock"]))}${r.chance(0.2) ? " cr" : ""} ${amountText(r)}`);
  }
  const entries = r.int(0, 7);
  for (let e = 0; e < entries; e++) {
    if (out.length) out.push(r.chance(0.9) ? "" : "   ");
    if (r.chance(0.15)) out.push(r.pick(["# a comment", "; another", "  # indented comment"]));
    const tags = r.chance(0.2) ? `  [${r.pick(["adjusting", "operating", "investing", "closing, financing", "bogus"])}]` : "";
    if (r.chance(0.15)) {
      const credit = r.chance(0.5) ? " " + amountText(r) : "";
      out.push(`${dateText(r)} ${memo(r, 0.05)}${tags}: ${writtenName(r, accountName(r))} ${amountText(r)} / ${writtenName(r, accountName(r))}${credit}`);
      continue;
    }
    out.push(`${dateText(r)}${r.chance(0.9) ? " " + memo(r) : ""}${tags}`);
    const debitIndent = r.pick(["  ", "  ", "\t", "", " "]);
    const creditIndent = debitIndent + r.pick(["    ", "      ", "\t"]);
    const n = r.int(1, 4);
    const blankAt = r.chance(0.3) ? r.int(0, n - 1) : -1;
    for (let i = 0; i < n; i++) {
      const credit = i >= Math.ceil(n / 2);
      const explicit = r.chance(0.08) ? (credit ? "cr " : "dr ") : "";
      const name = writtenName(r, accountName(r));
      const amount = i === blankAt ? "" : " " + r.pick(["", " ", "    "]) + amountText(r);
      out.push(`${credit ? creditIndent : debitIndent}${explicit}${name}${amount}${r.chance(0.1) ? "  " : ""}`);
      if (r.chance(0.08)) out.push(`${debitIndent}# note inside the entry`);
    }
    if (r.chance(0.1)) out.push("# trailing comment");
  }
  if (r.chance(0.2)) out.push(r.pick(["show t-accounts: Cash, Accumulated Depreciation, Equipment", "show equation", "show bogus"]));
  const nl = r.chance(0.3) ? "\r\n" : "\n";
  return out.join(nl) + (r.chance(0.8) ? nl : "");
}

/** What an entry means, without where it came from. Blank amounts count as blank. */
export function entryMeaning(e: Entry): string {
  return JSON.stringify({
    date: e.date ?? null,
    memo: e.memo ?? null,
    tags: e.tags ?? [],
    lines: e.lines.map((l) => [l.account, l.side, l.blank ? null : l.amount]),
  });
}

/** What a book means, without where anything came from. */
export function bookMeaning(b: Book) {
  return {
    name: b.name ?? null,
    period: b.period ?? null,
    chart: JSON.stringify(b.chart),
    entries: b.entries.map((e) => (e.id === "opening" ? "OPEN:" : "") + entryMeaning(e)),
  };
}
