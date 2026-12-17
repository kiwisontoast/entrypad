/**
 * Job costing samples for the managerial pack: three invented job shops,
 * each a month's book with its overhead rate and job cost sheets, written to
 * `<slug>.entrypad`, and `jobs.expected.json` with every figure the pack
 * shows, worked out here with plain BigInt arithmetic.
 *
 * Nothing in this file uses Entrypad's code, and the route differs from the
 * pack's: the rate is kept as an integer numerator over an integer
 * denominator (cents of estimated overhead over hours or cents of labor),
 * hours as an integer over a power of ten, and each line's overhead is
 * rounded half up by integer division; the control totals add up each job
 * once at the month end rather than date by date; proration is worked out
 * on a common denominator and footed by its own largest remainder
 * routine. The book's entries are written from these figures, so the
 * reconciliation checks have a correct book to stay quiet on.
 *
 * To cross-check a case in a spreadsheet: overhead on a line is
 * ROUND(hours * estimated overhead / estimated base, 2), or ROUND(labor cost
 * * rate, 2) on a labor-cost base; a job's cost is materials + labor + its
 * lines' overhead (+ any opening cost); a prorated share is
 * amount * weight / SUM(weights), rounded, with any cent left over given to
 * the share that rounding moved furthest the other way.
 */

import { writeFileSync } from "node:fs";

type Kind = "opening" | "materials" | "labor" | "machine-hours" | "finished" | "sold";

interface Line {
  /** Day of the case's month. */
  day: number;
  kind: Kind;
  /** Dollars as written: "8,000". */
  amount?: string;
  /** Hours as written: "240", "47". */
  hours?: string;
  opening?: { materials: string; labor: string; overhead: string };
}

interface Job {
  number: string;
  description?: string;
  lines: Line[];
}

type Base = "labor-hours" | "machine-hours" | "labor-cost";

/** A book entry the case writes besides the jobs' own: purchases and actual overhead. */
interface Other {
  day: number;
  memo: string;
  tags?: string;
  dr: [string, string][];
  cr: [string, string][];
}

export interface Case {
  slug: string;
  business: string;
  year: number;
  month: number;
  note: string;
  /** The overhead-rate line as written. */
  rateLine: string;
  /** The rate: estimated overhead in cents over the base (hours, or labor cost in cents), as integers. */
  rate: { base: Base; overhead: bigint; over: string };
  /** `set` lines. */
  settings: string[];
  disposal: "cogs" | "prorate";
  open: [string, string][];
  others: Other[];
  jobs: Job[];
  /** Codes of the findings the case's book is expected to draw with its settings. */
  findings: string[];
  /**
   * How the book records the jobs' costs: an entry per kind on each day
   * (the default), or one summary entry per kind on the month's last day.
   */
  posting?: "daily" | "month-end";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const CASES: Case[] = [
  {
    slug: "cedar-and-pine-cabinetry",
    business: "Cedar & Pine Cabinetry",
    year: 2027,
    month: 3,
    note: "Labor-hour rate of $30.00 from estimates; three jobs ending the month sold, finished and in process; underapplied overhead closed to cost of goods sold.",
    rateLine: 'overhead-rate "Plant, 2027" estimated 480,000 over 16,000 labor-hours',
    rate: { base: "labor-hours", overhead: 48_000_000n, over: "16,000" },
    settings: [],
    disposal: "cogs",
    open: [
      ["Cash", "60,000"],
      ["Equipment", "120,000"],
      ["Common Stock", "180,000"],
    ],
    others: [
      { day: 1, memo: "Materials purchased on account", dr: [["Raw Materials", "20,000"]], cr: [["Accounts Payable", "20,000"]] },
      { day: 1, memo: "Factory rent for March", tags: "operating", dr: [["Manufacturing Overhead", "3,400"]], cr: [["Cash", "3,400"]] },
      { day: 15, memo: "Indirect materials: glue, fasteners and sandpaper", dr: [["Manufacturing Overhead", "1,200"]], cr: [["Raw Materials", "1,200"]] },
      { day: 27, memo: "Indirect labor: supervision and cleanup", dr: [["Manufacturing Overhead", "3,800"]], cr: [["Wages Payable", "3,800"]] },
      { day: 31, memo: "Factory utilities for March", dr: [["Manufacturing Overhead", "2,100"]], cr: [["Utilities Payable", "2,100"]] },
      { day: 31, memo: "Depreciation of shop equipment", dr: [["Manufacturing Overhead", "4,500"]], cr: [["Accumulated Depreciation, Equipment", "4,500"]] },
    ],
    jobs: [
      {
        number: "J-301",
        description: "Kitchen, Alder Street",
        lines: [
          { day: 3, kind: "materials", amount: "8,000" },
          { day: 10, kind: "materials", amount: "2,500" },
          { day: 13, kind: "labor", amount: "6,000", hours: "240" },
          { day: 20, kind: "finished" },
          { day: 25, kind: "sold", amount: "40,000" },
        ],
      },
      {
        number: "J-302",
        description: "Vanities, Ridge Road",
        lines: [
          { day: 10, kind: "materials", amount: "5,200" },
          { day: 27, kind: "labor", amount: "4,400", hours: "176" },
          { day: 28, kind: "finished" },
        ],
      },
      {
        number: "J-303",
        description: "Library shelving",
        lines: [
          { day: 24, kind: "materials", amount: "3,100" },
          { day: 27, kind: "labor", amount: "1,500", hours: "60" },
        ],
      },
    ],
    findings: ["job-misapplied-share"],
  },
  {
    slug: "brightwater-signs",
    business: "Brightwater Signs",
    year: 2027,
    month: 4,
    note: "Overhead at 150% of labor cost; one job brought forward with its March cost; overapplied overhead closed to cost of goods sold.",
    rateLine: 'overhead-rate "Sign shop, 2027" estimated 270,000 over 180,000 labor-cost',
    rate: { base: "labor-cost", overhead: 27_000_000n, over: "180,000" },
    settings: [],
    disposal: "cogs",
    open: [
      ["Cash", "30,000"],
      ["Work in Process", "4,000"],
      ["Equipment", "90,000"],
      ["Common Stock", "124,000"],
    ],
    others: [
      { day: 1, memo: "Vinyl, aluminum and acrylic on account", dr: [["Raw Materials", "8,000"]], cr: [["Accounts Payable", "8,000"]] },
      { day: 1, memo: "Shop rent for April", tags: "operating", dr: [["Manufacturing Overhead", "2,500"]], cr: [["Cash", "2,500"]] },
      { day: 9, memo: "Indirect materials: adhesives and inks", dr: [["Manufacturing Overhead", "650"]], cr: [["Raw Materials", "650"]] },
      { day: 30, memo: "Indirect labor: shop supervisor", dr: [["Manufacturing Overhead", "2,400"]], cr: [["Wages Payable", "2,400"]] },
      { day: 30, memo: "Shop utilities for April", dr: [["Manufacturing Overhead", "1,100"]], cr: [["Utilities Payable", "1,100"]] },
      { day: 30, memo: "Depreciation of the router and printers", dr: [["Manufacturing Overhead", "3,000"]], cr: [["Accumulated Depreciation, Equipment", "3,000"]] },
    ],
    jobs: [
      {
        number: "S-11",
        description: "Storefront sign, Harbor Bakery",
        lines: [
          { day: 1, kind: "opening", opening: { materials: "1,500", labor: "1,000", overhead: "1,500" } },
          { day: 2, kind: "materials", amount: "600" },
          { day: 6, kind: "labor", amount: "2,000" },
          { day: 12, kind: "finished" },
          { day: 15, kind: "sold", amount: "18,000" },
        ],
      },
      {
        number: "S-12",
        description: "Wayfinding signs, Lakeside Clinic",
        lines: [
          { day: 5, kind: "materials", amount: "3,500" },
          { day: 19, kind: "labor", amount: "4,000" },
          { day: 26, kind: "finished" },
        ],
      },
      {
        number: "S-13",
        description: "Menu boards",
        lines: [
          { day: 22, kind: "materials", amount: "1,200" },
          { day: 28, kind: "labor", amount: "800" },
        ],
      },
    ],
    findings: ["job-misapplied-share"],
  },
  {
    slug: "millrace-machine-works",
    business: "Millrace Machine Works",
    year: 2027,
    month: 5,
    note: "Machine-hour rate of $33.333... (250,000 over 7,500 hours), so each job's overhead rounds; overapplied overhead prorated on the overhead applied in each ending balance.",
    rateLine: 'overhead-rate "Machine shop, 2027" estimated 250,000 over 7,500 machine-hours',
    rate: { base: "machine-hours", overhead: 25_000_000n, over: "7,500" },
    settings: ["set job.disposal prorate"],
    disposal: "prorate",
    open: [
      ["Cash", "40,000"],
      ["Equipment", "150,000"],
      ["Common Stock", "190,000"],
    ],
    others: [
      { day: 1, memo: "Bar stock and castings on account", dr: [["Raw Materials", "10,000"]], cr: [["Accounts Payable", "10,000"]] },
      { day: 12, memo: "Indirect materials: cutting fluid and inserts", dr: [["Manufacturing Overhead", "300"]], cr: [["Raw Materials", "300"]] },
      { day: 31, memo: "Indirect labor: setup and maintenance", dr: [["Manufacturing Overhead", "900"]], cr: [["Wages Payable", "900"]] },
      { day: 31, memo: "Shop power for May", dr: [["Manufacturing Overhead", "650"]], cr: [["Utilities Payable", "650"]] },
      { day: 31, memo: "Depreciation of the machining centers", dr: [["Manufacturing Overhead", "1,250"]], cr: [["Accumulated Depreciation, Equipment", "1,250"]] },
    ],
    jobs: [
      {
        number: "M-1",
        description: "Pump housings",
        lines: [
          { day: 3, kind: "materials", amount: "4,000" },
          { day: 6, kind: "labor", amount: "2,200" },
          { day: 7, kind: "machine-hours", hours: "47" },
          { day: 14, kind: "finished" },
          { day: 18, kind: "sold", amount: "14,500" },
        ],
      },
      {
        number: "M-2",
        description: "Gear blanks",
        lines: [
          { day: 10, kind: "materials", amount: "2,600" },
          { day: 17, kind: "labor", amount: "1,500" },
          { day: 17, kind: "machine-hours", hours: "28" },
          { day: 24, kind: "finished" },
        ],
      },
      {
        number: "M-3",
        description: "Valve bodies",
        lines: [
          { day: 20, kind: "materials", amount: "1,900" },
          { day: 26, kind: "labor", amount: "900" },
          { day: 27, kind: "machine-hours", hours: "19" },
        ],
      },
    ],
    findings: [],
  },
];

// The Cedar & Pine month again, with its job costs posted once a month, in summary entries.
CASES.push({
  ...CASES[0]!,
  slug: "cedar-and-pine-month-end",
  note: "The Cedar & Pine Cabinetry month with its job costs posted as month-end summaries, one entry per kind on March 31; the jobs and every figure are the same.",
  posting: "month-end",
});

/** "8,000" or "1,566.67" to cents. */
function cents(dollars: string): bigint {
  const [whole, frac = ""] = dollars.replace(/,/g, "").split(".");
  return BigInt(whole!) * 100n + BigInt(frac.padEnd(2, "0"));
}

/** "16,000" or "862.5" as an integer over a power of ten. */
function decimal(text: string): [bigint, bigint] {
  const [whole, frac = ""] = text.replace(/,/g, "").split(".");
  return [BigInt(whole! + frac), 10n ** BigInt(frac.length)];
}

/** n / d rounded half up on its absolute value, for a positive d. */
function roundHalf(n: bigint, d: bigint): bigint {
  const a = n < 0n ? -n : n;
  const q = (2n * a + d) / (2n * d);
  return n < 0n ? -q : q;
}

/** Cents as the expected figures write them: two decimals, a minus sign when negative. */
function dollars(c: bigint): string {
  const a = c < 0n ? -c : c;
  const whole = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${c < 0n ? "-" : ""}${whole}.${(a % 100n).toString().padStart(2, "0")}`;
}

/** Cents as the shorthand writes them: no decimals for whole dollars. */
function written(c: bigint): string {
  const text = dollars(c);
  return text.endsWith(".00") ? text.slice(0, -3) : text;
}

const iso = (k: Case, day: number) => `${k.year}-${String(k.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** The rate's denominator in the units a line's base is measured in, as an integer pair: rate = overhead / (over_n / over_d). */
function overheadOn(k: Case, line: Line): bigint | undefined {
  const [overN, overD] = k.rate.base === "labor-cost" ? [cents(k.rate.over), 1n] : decimal(k.rate.over);
  let baseN: bigint;
  let baseD: bigint;
  if (k.rate.base === "labor-cost") {
    if (line.kind !== "labor") return undefined;
    [baseN, baseD] = [cents(line.amount!), 1n];
  } else if (k.rate.base === "labor-hours") {
    if (line.kind !== "labor" || !line.hours) return undefined;
    [baseN, baseD] = decimal(line.hours);
  } else {
    if (line.kind !== "machine-hours") return undefined;
    [baseN, baseD] = decimal(line.hours!);
  }
  // base * overhead / over, with each decimal's power of ten brought across.
  return roundHalf(baseN * k.rate.overhead * overD, baseD * overN);
}

interface JobFigures {
  number: string;
  materials: bigint;
  labor: bigint;
  /** Opening overhead plus overhead applied in the month. */
  overhead: bigint;
  /** Overhead applied in the month alone. */
  applied: bigint;
  cost: bigint;
  status: "in process" | "finished" | "sold";
}

function figuresOf(k: Case, job: Job): JobFigures {
  let materials = 0n;
  let labor = 0n;
  let opening = 0n;
  let applied = 0n;
  let status: JobFigures["status"] = "in process";
  for (const line of job.lines) {
    if (line.kind === "opening") {
      materials += cents(line.opening!.materials);
      labor += cents(line.opening!.labor);
      opening += cents(line.opening!.overhead);
    }
    if (line.kind === "materials") materials += cents(line.amount!);
    if (line.kind === "labor") labor += cents(line.amount!);
    applied += overheadOn(k, line) ?? 0n;
    if (line.kind === "finished") status = "finished";
    if (line.kind === "sold") status = "sold";
  }
  return { number: job.number, materials, labor, overhead: opening + applied, applied, cost: materials + labor + opening + applied, status };
}

/**
 * Shares of an amount in proportion to weights, rounded half up and then
 * footed to the amount: a cent at a time goes to (or comes from) the share
 * whose rounding went furthest the other way, the larger share first on a
 * tie, then the earlier.
 */
function prorate(amount: bigint, weights: bigint[]): bigint[] {
  const total = weights.reduce((a, b) => a + b, 0n);
  const exact = weights.map((w) => amount * w); // each over `total`
  const shares = exact.map((n) => roundHalf(n, total));
  let left = amount - shares.reduce((a, b) => a + b, 0n);
  while (left !== 0n) {
    const step = left > 0n ? 1n : -1n;
    // How far each share sits below its exact value, over `total`.
    const below = exact.map((n, i) => n - shares[i]! * total);
    let pick = 0;
    for (let i = 1; i < shares.length; i++) {
      const better = step > 0n ? below[i]! > below[pick]! : below[i]! < below[pick]!;
      const tie = below[i] === below[pick] && (exact[i]! < 0n ? -exact[i]! : exact[i]!) > (exact[pick]! < 0n ? -exact[pick]! : exact[pick]!);
      if (better || tie) pick = i;
    }
    shares[pick]! += step;
    left -= step;
  }
  return shares;
}

interface ExpectedEntry {
  date: string;
  kind: string;
  debits: [string, string][];
  credits: [string, string][];
}

export interface ExpectedJobCase {
  slug: string;
  business: string;
  period: { start: string; end: string };
  rate: string;
  jobs: { number: string; materials: string; labor: string; overhead: string; cost: string; status: string }[];
  atEnd: { workInProcess: string; finishedGoods: string; costOfGoodsSold: string; applied: string };
  actual: string;
  /** Actual less applied: positive when underapplied. */
  underapplied: string;
  toCostOfGoodsSold: { costOfGoodsSold: string };
  prorated: Record<"appliedOverhead" | "endingBalances", { shares: Record<"workInProcess" | "finishedGoods" | "costOfGoodsSold", string>; after: Record<"workInProcess" | "finishedGoods" | "costOfGoodsSold", string> }>;
  /** Every journal entry the jobs imply, then the disposal the case's settings ask for. */
  entries: ExpectedEntry[];
  /** The month's statement of cash flows. */
  cashFlow: ExpectedCashFlow;
  findings: string[];
  note: string;
}

/**
 * The statement of cash flows, worked out from the book's postings with
 * plain sums. Every cash payment in these shops is an operating one, such as
 * the factory rent. By the indirect method, depreciation is added back
 * whichever account it was charged to (here manufacturing overhead, from
 * which it goes into the jobs' cost), and each current account shows the
 * change in its balance over the month.
 */
interface ExpectedCashFlow {
  operating: string;
  investing: string;
  financing: string;
  beginningCash: string;
  endingCash: string;
  indirect: {
    netIncome: string;
    depreciation: string;
    /** The change in each current asset with a different balance at the end, as its effect on cash. */
    currentAssets: Record<string, string>;
    /** The change in each current liability with a different balance at the end, as its effect on cash. */
    currentLiabilities: Record<string, string>;
    operating: string;
  };
  /** Investing and financing activities settled without cash: none in these shops. */
  nonCash: { memo: string; amount: string }[];
}

/**
 * Where each account the job shops use goes on the statement of cash flows,
 * as an accountant would place it. Manufacturing Overhead gathers the month's
 * actual overhead until it is applied to the jobs, so it is a current asset.
 */
const PLACES: Record<string, "cash" | "current-asset" | "current-liability" | "equipment" | "accumulated-depreciation" | "equity" | "revenue" | "expense"> = {
  Cash: "cash",
  "Accounts Receivable": "current-asset",
  "Raw Materials": "current-asset",
  "Work in Process": "current-asset",
  "Finished Goods": "current-asset",
  "Manufacturing Overhead": "current-asset",
  Equipment: "equipment",
  "Accumulated Depreciation, Equipment": "accumulated-depreciation",
  "Accounts Payable": "current-liability",
  "Wages Payable": "current-liability",
  "Utilities Payable": "current-liability",
  "Common Stock": "equity",
  "Sales Revenue": "revenue",
  "Cost of Goods Sold": "expense",
};

function cashFlowOf(k: Case, entries: ExpectedEntry[]): ExpectedCashFlow {
  const place = (account: string) => {
    const p = PLACES[account];
    if (!p) throw new Error(`${k.slug}: ${account} has no place on the statement of cash flows`);
    return p;
  };
  // The month's postings, debits positive: the other entries, then the jobs' own.
  const moved = new Map<string, bigint>();
  const post = (account: string, c: bigint) => moved.set(account, (moved.get(account) ?? 0n) + c);
  for (const o of k.others) {
    const cash = [...o.dr, ...o.cr].some(([a]) => place(a) === "cash");
    if (cash && o.tags !== "operating") throw new Error(`${k.slug}, ${o.memo}: every cash payment here is operating, and is tagged so`);
    for (const [a, d] of o.dr) post(a, cents(d));
    for (const [a, d] of o.cr) post(a, -cents(d));
  }
  for (const e of entries) {
    for (const [a, d] of e.debits) post(a, cents(d));
    for (const [a, d] of e.credits) post(a, -cents(d));
  }
  if (entries.some((e) => [...e.debits, ...e.credits].some(([a]) => place(a) === "cash"))) throw new Error(`${k.slug}: the jobs' own entries move no cash`);
  const of = (p: ReturnType<typeof place>) => [...moved].filter(([a]) => place(a) === p);
  const sum = (rows: [string, bigint][]) => rows.reduce((t, [, c]) => t + c, 0n);
  const operating = sum(of("cash"));
  const beginning = k.open.filter(([a]) => place(a) === "cash").reduce((t, [, d]) => t + cents(d), 0n);
  // Revenue is credited and expenses debited: net income is minus their sum.
  const netIncome = -(sum(of("revenue")) + sum(of("expense")));
  const depreciation = -sum(of("accumulated-depreciation"));
  const effects = (p: "current-asset" | "current-liability") =>
    Object.fromEntries(
      of(p)
        .filter(([, c]) => c !== 0n)
        .map(([a, c]) => [a, -c] as const),
    );
  const currentAssets = effects("current-asset");
  const currentLiabilities = effects("current-liability");
  const indirect = netIncome + depreciation + Object.values({ ...currentAssets, ...currentLiabilities }).reduce((t, c) => t + c, 0n);
  if (indirect !== operating) throw new Error(`${k.slug}: the indirect method reaches ${indirect}, not the ${operating} of cash paid and received`);
  if (sum(of("equipment")) !== 0n || sum(of("equity")) !== 0n) throw new Error(`${k.slug}: no investing or financing in the month`);
  const shown = (r: Record<string, bigint>) => Object.fromEntries(Object.entries(r).map(([a, c]) => [a, dollars(c)]));
  return {
    operating: dollars(operating),
    investing: dollars(0n),
    financing: dollars(0n),
    beginningCash: dollars(beginning),
    endingCash: dollars(beginning + operating),
    indirect: {
      netIncome: dollars(netIncome),
      depreciation: dollars(depreciation),
      currentAssets: shown(currentAssets),
      currentLiabilities: shown(currentLiabilities),
      operating: dollars(indirect),
    },
    nonCash: [],
  };
}

const KIND_ORDER = ["materials", "labor", "overhead", "finished", "sold", "sale", "disposal"];

function expectedFor(k: Case): { text: string; expected: ExpectedJobCase } {
  const last = DAYS[k.month - 1]!;
  const period = { start: iso(k, 1), end: iso(k, last) };
  const figures = k.jobs.map((j) => figuresOf(k, j));
  const sum = (f: (j: JobFigures) => bigint, status?: JobFigures["status"]) => figures.filter((j) => !status || j.status === status).reduce((t, j) => t + f(j), 0n);
  const wip = sum((j) => j.cost, "in process");
  const fg = sum((j) => j.cost, "finished");
  const cogs = sum((j) => j.cost, "sold");
  const applied = sum((j) => j.applied);
  const actual = k.others.reduce((t, o) => t + o.dr.filter(([a]) => a === "Manufacturing Overhead").reduce((s, [, d]) => s + cents(d), 0n), 0n);
  const under = actual - applied;

  const byApplied = prorate(under, [sum((j) => j.applied, "in process"), sum((j) => j.applied, "finished"), sum((j) => j.applied, "sold")]);
  const byBalances = prorate(under, [wip, fg, cogs]);
  const after = (s: bigint[]) => ({ workInProcess: dollars(wip + s[0]!), finishedGoods: dollars(fg + s[1]!), costOfGoodsSold: dollars(cogs + s[2]!) });
  const named = (s: bigint[]) => ({ workInProcess: dollars(s[0]!), finishedGoods: dollars(s[1]!), costOfGoodsSold: dollars(s[2]!) });

  // The entries the jobs imply, a summary entry per kind and date.
  const entries: ExpectedEntry[] = [];
  const days = [...new Set(k.jobs.flatMap((j) => j.lines.map((l) => l.day)))].sort((a, b) => a - b);
  if (!days.includes(last)) days.push(last);
  for (const day of days) {
    const totals: Record<string, bigint> = {};
    const bump = (kind: string, c: bigint) => (totals[kind] = (totals[kind] ?? 0n) + c);
    k.jobs.forEach((job, i) => {
      for (const line of job.lines) {
        if (line.day !== day) continue;
        if (line.kind === "materials") bump("materials", cents(line.amount!));
        if (line.kind === "labor") bump("labor", cents(line.amount!));
        const o = overheadOn(k, line);
        if (o) bump("overhead", o);
        if (line.kind === "finished") bump("finished", figures[i]!.cost);
        if (line.kind === "sold") {
          bump("sold", figures[i]!.cost);
          if (line.amount) bump("sale", cents(line.amount));
        }
      }
    });
    const date = iso(k, day);
    const pair: Record<string, [string, string]> = {
      materials: ["Work in Process", "Raw Materials"],
      labor: ["Work in Process", "Wages Payable"],
      overhead: ["Work in Process", "Manufacturing Overhead"],
      finished: ["Finished Goods", "Work in Process"],
      sold: ["Cost of Goods Sold", "Finished Goods"],
      sale: ["Accounts Receivable", "Sales Revenue"],
    };
    for (const kind of KIND_ORDER) {
      const c = totals[kind];
      if (!c) continue;
      entries.push({ date, kind, debits: [[pair[kind]![0], dollars(c)]], credits: [[pair[kind]![1], dollars(c)]] });
    }
  }
  if (under !== 0n) {
    const shares = k.disposal === "cogs" ? [0n, 0n, under] : byApplied;
    const accounts = ["Work in Process", "Finished Goods", "Cost of Goods Sold"];
    const lines = shares.map((s, i) => [accounts[i]!, s] as const).filter(([, s]) => s !== 0n);
    const debits: [string, string][] = lines.filter(([, s]) => s > 0n).map(([a, s]) => [a, dollars(s)]);
    const credits: [string, string][] = lines.filter(([, s]) => s < 0n).map(([a, s]) => [a, dollars(-s)]);
    if (under > 0n) credits.push(["Manufacturing Overhead", dollars(under)]);
    else debits.unshift(["Manufacturing Overhead", dollars(-under)]);
    entries.push({ date: period.end, kind: "disposal", debits, credits });
  }

  const rateShown =
    k.rate.base === "labor-cost"
      ? `${(() => {
          // Percent to 0.01%, trailing zeros dropped.
          const over = cents(k.rate.over);
          const bp = roundHalf(k.rate.overhead * 10_000n, over);
          const whole = bp / 100n;
          const frac = (bp % 100n).toString().padStart(2, "0").replace(/0+$/, "");
          return `${whole}${frac ? `.${frac}` : ""}%`;
        })()} of labor cost`
      : `$${dollars(roundHalf(k.rate.overhead * decimal(k.rate.over)[1], decimal(k.rate.over)[0]))} per ${k.rate.base === "labor-hours" ? "labor hour" : "machine hour"}`;

  const expected: ExpectedJobCase = {
    slug: k.slug,
    business: k.business,
    period,
    rate: rateShown,
    jobs: figures.map((f) => ({ number: f.number, materials: dollars(f.materials), labor: dollars(f.labor), overhead: dollars(f.overhead), cost: dollars(f.cost), status: f.status })),
    atEnd: { workInProcess: dollars(wip), finishedGoods: dollars(fg), costOfGoodsSold: dollars(cogs), applied: dollars(applied) },
    actual: dollars(actual),
    underapplied: dollars(under),
    toCostOfGoodsSold: { costOfGoodsSold: dollars(cogs + under) },
    prorated: {
      appliedOverhead: { shares: named(byApplied), after: after(byApplied) },
      endingBalances: { shares: named(byBalances), after: after(byBalances) },
    },
    entries,
    cashFlow: cashFlowOf(k, entries),
    findings: k.findings,
    note: k.note,
  };
  return { text: shorthand(k, entries), expected };
}

/** The case as a `.entrypad` file: the book and its entries, then the overhead rate and the jobs. */
function shorthand(k: Case, implied: ExpectedEntry[]): string {
  const dayOf = (date: string) => Number(date.slice(8, 10));
  const label = (day: number) => `${MONTHS[k.month - 1]} ${day}`;
  const monthEnd = k.posting === "month-end";
  const memo = (e: ExpectedEntry): { memo: string; tags?: string } => {
    // Month-end summaries cover every job with that kind of cost in the month.
    const on = (kind: string) =>
      k.jobs
        .filter((j) =>
          j.lines.some((l) => (monthEnd || l.day === dayOf(e.date)) && (l.kind === kind || (kind === "overhead" && overheadOn(k, l)) || (kind === "sale" && l.kind === "sold" && l.amount))),
        )
        .map((j) => j.number)
        .join(", ");
    if (monthEnd && e.kind !== "disposal") {
      const what: Record<string, string> = { materials: "Materials requisitioned", labor: "Direct labor", overhead: "Overhead applied", finished: "Jobs finished", sold: "Cost of jobs sold", sale: "Jobs sold on account" };
      return { memo: `${what[e.kind]} in ${MONTH_NAMES[k.month - 1]}: ${on(e.kind)}` };
    }
    if (e.kind === "materials") return { memo: `Requisition materials for ${on("materials")}` };
    if (e.kind === "labor") return { memo: `Direct labor on ${on("labor")}` };
    if (e.kind === "overhead") return { memo: `Apply overhead to ${on("overhead")}` };
    if (e.kind === "finished") return { memo: `${on("finished")} finished` };
    if (e.kind === "sold") return { memo: `Cost of ${on("sold")}` };
    if (e.kind === "sale") return { memo: `Sell ${on("sale")} on account` };
    const over = e.debits.some(([a]) => a === "Manufacturing Overhead");
    return { memo: `${over ? "Overapplied" : "Underapplied"} overhead ${k.disposal === "cogs" ? "closed to cost of goods sold" : "prorated"}`, tags: "adjusting" };
  };
  // A month-end book posts each kind once, on the last day, for the month's total.
  const last = DAYS[k.month - 1]!;
  const posted: ExpectedEntry[] = monthEnd
    ? [
        ...KIND_ORDER.filter((kind) => kind !== "disposal").flatMap((kind) => {
          const of = implied.filter((e) => e.kind === kind);
          if (!of.length) return [];
          const total = of.reduce((t, e) => t + cents(e.debits[0]![1]), 0n);
          return [{ date: iso(k, last), kind, debits: [[of[0]!.debits[0]![0], dollars(total)]], credits: [[of[0]!.credits[0]![0], dollars(total)]] } as ExpectedEntry];
        }),
        ...implied.filter((e) => e.kind === "disposal"),
      ]
    : implied;
  const all = [
    ...k.others.map((o, i) => ({ day: o.day, order: i, memo: o.memo, tags: o.tags, dr: o.dr, cr: o.cr })),
    ...posted.map((e, i) => ({ day: dayOf(e.date), order: 100 + i, ...memo(e), dr: e.debits.map(([a, d]) => [a, written(cents(d))] as [string, string]), cr: e.credits.map(([a, d]) => [a, written(cents(d))] as [string, string]) })),
  ].sort((a, b) => a.day - b.day || a.order - b.order);

  const out: string[] = [`# ${k.business}, ${MONTH_NAMES[k.month - 1]} ${k.year}`, `# ${k.note}`];
  const end = DAYS[k.month - 1]!;
  out.push(`book "${k.business}" period ${iso(k, 1)}..${iso(k, end)}`, ...k.settings, "");
  for (const [account, amount] of k.open) out.push(`open ${account} ${amount}`);
  out.push("");
  for (const t of all) {
    out.push(`${label(t.day).padEnd(6)} ${t.memo}${t.tags ? `   [${t.tags}]` : ""}`);
    const width = Math.max(...[...t.dr, ...t.cr].map(([a]) => a.length)) + 4;
    for (const [account, amount] of t.dr) out.push(`  ${account.padEnd(width)}${amount.padStart(10)}`);
    for (const [account, amount] of t.cr) out.push(`      ${account.padEnd(width)}${" ".repeat(10)}${amount.padStart(10)}`);
    out.push("");
  }
  out.push(k.rateLine, "");
  for (const job of k.jobs) {
    out.push(`job "${job.number}"${job.description ? ` "${job.description}"` : ""}`);
    for (const line of job.lines) {
      const what =
        line.kind === "opening"
          ? `opening materials ${line.opening!.materials} labor ${line.opening!.labor} overhead ${line.opening!.overhead}`
          : line.kind === "materials"
            ? `materials ${line.amount}`
            : line.kind === "labor"
              ? `labor ${line.amount}${line.hours ? ` hours ${line.hours}` : ""}`
              : line.kind === "machine-hours"
                ? `machine-hours ${line.hours}`
                : line.kind === "sold" && line.amount
                  ? `sold for ${line.amount}`
                  : line.kind;
      out.push(`  ${label(line.day).padEnd(6)}  ${what}`);
    }
    out.push("");
  }
  out.push("show job-costs");
  return out.join("\n") + "\n";
}

/** A job shop by its slug, as `workJobs` takes it. */
export function jobCase(slug: string): Case {
  const k = CASES.find((c) => c.slug === slug);
  if (!k) throw new Error(`No job shop ${slug}`);
  return k;
}

/** A job shop's figures, worked out here; exported so a test can check the jobs after one of them changes. */
export const workJobs = (k: Case): ExpectedJobCase => expectedFor(k).expected;

export interface JobSample {
  slug: string;
  text: string;
}

/** The job shops (Cedar & Pine twice, posted daily and at the month end): each one's shorthand, and every case's expected figures for `jobs.expected.json`. */
export function jobSamples(): { files: JobSample[]; expected: { cases: ExpectedJobCase[] } } {
  const worked = CASES.map(expectedFor);
  return { files: worked.map((w, i) => ({ slug: CASES[i]!.slug, text: w.text })), expected: { cases: worked.map((w) => w.expected) } };
}

/** Writes each job shop's `.entrypad` file and `jobs.expected.json` into a folder. */
export function writeJobSamples(dir: URL): void {
  const { files, expected } = jobSamples();
  for (const f of files) writeFileSync(new URL(`${f.slug}.entrypad`, dir), f.text);
  writeFileSync(new URL("jobs.expected.json", dir), JSON.stringify(expected, null, 2) + "\n");
  console.log(`Wrote ${files.length} job shops`);
}
