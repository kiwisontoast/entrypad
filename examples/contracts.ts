/**
 * Writes `contracts.entrypad`, customer contracts for the intermediate
 * pack's `contract` block (ASC 606), and `contracts.expected.json`, their
 * transaction prices, allocations and positions worked out here with plain
 * BigInt arithmetic. Run it with `node examples/contracts.ts` from the repo
 * root.
 *
 * Nothing in this file uses Entrypad's code, and the routes differ from the
 * pack's:
 *
 * - allocation is integer cross-multiplication: each obligation's share is
 *   floor(price x SSP / total SSP) with its remainder, and the cents left
 *   over go one each to the largest remainders, then the larger share, then
 *   the earlier line (the footing written out, rather than rounding each
 *   share and correcting the total);
 * - days are counted on a day number from the civil calendar (Howard
 *   Hinnant's days-from-civil), not on JavaScript dates;
 * - months are counted by stepping month by month from the range's start,
 *   each an equal share that accrues over the month's own days;
 * - the receivable and the consideration paid or due come from walking the
 *   bills and collections in date order: a collection pays off what is
 *   owed and any excess is cash in advance, which a later bill uses up
 *   first (ASC 606-10-45-2: a contract liability arises when payment is made
 *   or due, whichever is earlier).
 *
 * Every figure is a dollar string with cents, so it can be checked by hand.
 *
 * Excel or Google Sheets cross-check, per contract (SSPs in B2:Bn, the
 * price to allocate in B1):
 *
 * - allocation: `=ROUND(B1*B2/SUM(B$2:B$n), 2)` per obligation, plus the
 *   `footing` the expected file lists for it (a cent on the line that took
 *   one, nothing on the rest);
 * - over time by days: `=ROUND(allocation*(MIN(date, end) - start + 1)/(end - start + 1), 2)`;
 * - expected value: `=SUMPRODUCT(amounts, probabilities)`.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface ObligationSpec {
  name: string;
  /** Integer cents, or the residual approach. */
  ssp: number | "residual";
  at?: string;
  over?: [start: string, end: string];
  /** Basis points measured at each date, in date order. */
  progress?: [bp: number, date: string][];
}

export interface VariableSpec {
  name: string;
  /** Integer cents and basis points. */
  outcomes: [cents: number, bp: number][];
  method?: "expected-value" | "most-likely";
  constrain?: number;
  to?: string[];
}

export interface ContractSpec {
  name: string;
  price: number;
  from: string;
  obligations: ObligationSpec[];
  variables: VariableSpec[];
  bills: [cents: number, date: string][];
  collects: [cents: number, date: string][];
  note: string;
}

const $ = (dollars: number) => Math.round(dollars * 100);
const pct = (percent: number) => Math.round(percent * 100);

const CONTRACTS: ContractSpec[] = [
  {
    name: "Boat and mooring",
    price: $(32_500),
    from: "2026-03-01",
    obligations: [
      { name: "Boat", ssp: $(30_000), at: "2026-03-01" },
      { name: "Mooring", ssp: $(5_000), over: ["2026-03-01", "2027-02-28"] },
    ],
    variables: [],
    bills: [[$(32_500), "2026-03-01"]],
    collects: [],
    note: "PwC Viewpoint RR 5-1: a discount spread over a boat and a year of mooring by relative standalone selling price.",
  },
  {
    name: "Riverside canopy",
    price: $(100_000),
    from: "2026-07-01",
    obligations: [
      {
        name: "Canopy",
        ssp: $(147_500),
        progress: [
          [pct(30), "2026-12-31"],
          [pct(80), "2027-06-30"],
          [pct(100), "2027-09-30"],
        ],
      },
    ],
    variables: [
      {
        name: "Completion bonus",
        outcomes: [
          [$(50_000), pct(60)],
          [$(45_000), pct(30)],
          [$(40_000), pct(10)],
        ],
      },
    ],
    bills: [
      [$(50_000), "2026-10-01"],
      [$(50_000), "2027-04-01"],
      [$(47_500), "2027-10-01"],
    ],
    collects: [],
    note: "The outcomes of PwC Viewpoint RR 4-1, three of them, so expected value; recognized by measured progress.",
  },
  {
    name: "Workshop series",
    price: $(10_000),
    from: "2026-09-01",
    obligations: [
      { name: "Workshop 1", ssp: $(4_000), at: "2026-09-15" },
      { name: "Workshop 2", ssp: $(4_000), at: "2026-10-15" },
      { name: "Workshop 3", ssp: $(4_000), at: "2026-11-15" },
    ],
    variables: [],
    bills: [[$(10_000), "2026-09-01"]],
    collects: [[$(10_000), "2026-09-30"]],
    note: "Three equal shares of a third of a cent each: the footing gives the missing cent to the earliest.",
  },
  {
    name: "Shop software",
    price: $(100_000),
    from: "2026-07-01",
    obligations: [
      { name: "License", ssp: "residual", at: "2026-07-01" },
      { name: "Installation", ssp: $(10_000), at: "2026-07-15" },
      { name: "Support", ssp: $(20_000), over: ["2026-07-01", "2027-06-30"] },
    ],
    variables: [{ name: "Go-live bonus", outcomes: [[$(6_000), pct(85)]], to: ["Installation"] }],
    bills: [
      [$(100_000), "2026-07-01"],
      [$(6_000), "2026-07-15"],
    ],
    collects: [],
    note: "A residual SSP, a bonus with two outcomes (so most likely amount) directed to one obligation.",
  },
  {
    name: "Fleet maintenance",
    price: $(24_000),
    from: "2026-01-15",
    obligations: [{ name: "Maintenance", ssp: $(24_000), over: ["2026-01-15", "2027-01-14"] }],
    variables: [
      {
        name: "Uptime bonus",
        outcomes: [
          [$(3_000), pct(50)],
          [$(1_500), pct(30)],
          [0, pct(20)],
        ],
        constrain: $(1_000),
      },
    ],
    bills: [
      [$(6_250), "2026-01-15"],
      [$(6_250), "2026-04-15"],
      [$(6_250), "2026-07-15"],
      [$(6_250), "2026-10-15"],
    ],
    collects: [
      [$(6_250), "2026-02-14"],
      [$(6_250), "2026-05-15"],
      [$(6_250), "2026-08-14"],
    ],
    note: "Own case: an expected value of 1,950 constrained to 1,000, a service starting mid-month, and collections.",
  },
  {
    name: "Deposit",
    price: $(12_000),
    from: "2026-01-01",
    obligations: [{ name: "Service", ssp: $(12_000), over: ["2026-01-01", "2026-12-31"] }],
    variables: [],
    bills: [],
    collects: [[$(12_000), "2026-01-01"]],
    note: "Own case: paid in full in advance with no bill, so the cash received is a contract liability, never a contract asset or a negative receivable.",
  },
];

const abs = (n: bigint) => (n < 0n ? -n : n);

/** Rounds num/den (den > 0) to a whole number, half away from zero. */
function roundHalf(num: bigint, den: bigint): bigint {
  const q = (2n * abs(num) + den) / (2n * den);
  return num < 0n ? -q : q;
}

/** Cents as dollars with thousands separators and cents: "-1,234.50". */
function dollars(cents: bigint | number): string {
  const c = BigInt(cents);
  const a = abs(c);
  const whole = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${c < 0n ? "-" : ""}${whole}.${(a % 100n).toString().padStart(2, "0")}`;
}

/** Days since 1970-01-01 for a civil date (Howard Hinnant's days_from_civil). */
function dayNumber(iso: string): number {
  let y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

const monthLength = (y: number, m: number) => (m === 2 ? (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** The start dates of each month of a range, stepping a month at a time from its start (the day kept, or the month's last day). */
function monthStarts(start: string, end: string): string[] {
  const y0 = Number(start.slice(0, 4));
  const m0 = Number(start.slice(5, 7));
  const d0 = Number(start.slice(8, 10));
  const out: string[] = [];
  for (let k = 0; ; k++) {
    const y = y0 + Math.floor((m0 - 1 + k) / 12);
    const m = ((m0 - 1 + k) % 12) + 1;
    const date = iso(y, m, Math.min(d0, monthLength(y, m)));
    if (date > end) return out;
    out.push(date);
  }
}

/** Expected value or most likely amount, with a single listed outcome implying nothing at the rest of the probability. */
function estimateOf(v: VariableSpec): { method: "expected-value" | "most-likely"; estimate: bigint; included: bigint } {
  const outcomes = v.outcomes.length === 1 ? [...v.outcomes, [0, 10_000 - v.outcomes[0]![1]] as [number, number]] : v.outcomes;
  const method = v.method ?? (outcomes.length === 2 ? "most-likely" : "expected-value");
  let estimate: bigint;
  if (method === "expected-value") {
    // Sum of cents x basis points, over 10,000, rounded once.
    estimate = roundHalf(
      outcomes.reduce((t, [c, bp]) => t + BigInt(c) * BigInt(bp), 0n),
      10_000n,
    );
  } else {
    // The most probable outcome; on a tie, the larger amount.
    let best = outcomes[0]!;
    for (const o of outcomes) if (o[1] > best[1] || (o[1] === best[1] && o[0] > best[0])) best = o;
    estimate = BigInt(best[0]);
  }
  const included = v.constrain !== undefined && BigInt(v.constrain) < estimate ? BigInt(v.constrain) : estimate;
  return { method, estimate, included };
}

/**
 * Splits `total` cents over weights: floor(total x w / sum) each, then the
 * cents left over one at a time by largest remainder, then larger weight,
 * then earlier line. Also returns how far each share is from its share
 * rounded on its own (half up), which is the footing an Excel check adds.
 */
function split(total: bigint, weights: bigint[]): { shares: bigint[]; footing: bigint[] } {
  const sum = weights.reduce((a, b) => a + b, 0n);
  const shares = weights.map((w) => (total * w) / sum);
  const remainders = weights.map((w) => (total * w) % sum);
  let left = total - shares.reduce((a, b) => a + b, 0n);
  const order = weights
    .map((_, i) => i)
    .sort((i, j) => {
      if (remainders[i] !== remainders[j]) return remainders[j]! > remainders[i]! ? 1 : -1;
      if (weights[i] !== weights[j]) return weights[j]! > weights[i]! ? 1 : -1;
      return i - j;
    });
  for (const i of order) {
    if (left === 0n) break;
    shares[i]! += 1n;
    left -= 1n;
  }
  const footing = weights.map((w, i) => shares[i]! - roundHalf(total * w, sum));
  return { shares, footing };
}

type Basis = "days" | "months";

/** Revenue recognised for one obligation by a date, rounded once. */
function recognized(o: ObligationSpec, allocated: bigint, date: string, basis: Basis): bigint {
  if (o.at) return date >= o.at ? allocated : 0n;
  if (o.over) {
    const [start, end] = o.over;
    if (date < start) return 0n;
    const upTo = date < end ? date : end;
    if (basis === "days") {
      const done = BigInt(dayNumber(upTo) - dayNumber(start) + 1);
      const all = BigInt(dayNumber(end) - dayNumber(start) + 1);
      return roundHalf(allocated * done, all);
    }
    // Each month an equal share; the month holding the date accrues over its own days, the last one running to the range's end.
    const starts = monthStarts(start, end);
    const k = monthStarts(start, upTo).length;
    const from = dayNumber(starts[k - 1]!);
    const length = BigInt((k < starts.length ? dayNumber(starts[k]!) : dayNumber(end) + 1) - from);
    const elapsed = BigInt(dayNumber(upTo) - from + 1);
    return roundHalf(allocated * (BigInt(k - 1) * length + elapsed), BigInt(starts.length) * length);
  }
  let measured = 0;
  for (const [bp, at] of o.progress!) if (at <= date) measured = bp;
  return roundHalf(allocated * BigInt(measured), 10_000n);
}

export interface ExpectedPosition {
  date: string;
  /** Revenue to date for each obligation, in line order. */
  byObligation: string[];
  revenue: string;
  billed: string;
  collected: string;
  receivable: string;
  contractAsset: string;
  contractLiability: string;
}

export interface ExpectedContract {
  name: string;
  price: string;
  variables: { name: string; method: string; estimate: string; included: string }[];
  transactionPrice: string;
  /** `footing` is the allocation less the share rounded on its own: "0.01" for the line that took a cent, "0.00" for most. */
  obligations: { name: string; ssp: string; residual: boolean; allocated: string; footing: string }[];
  /** At each month end from the start's month to the last date's, and at each date the contract names. */
  positions: ExpectedPosition[];
  /** The same dates with `revenue.overTimeBasis months`. */
  positionsByMonths: ExpectedPosition[];
  note: string;
}

export function expectedFor(c: ContractSpec): ExpectedContract {
  const variables = c.variables.map((v) => ({ v, ...estimateOf(v) }));
  const included = variables.reduce((t, x) => t + x.included, 0n);
  const tp = BigInt(c.price) + included;
  const directed = variables.filter((x) => x.v.to).reduce((t, x) => t + x.included, 0n);
  const undirected = tp - directed;
  const given = c.obligations.reduce((t, o) => t + (o.ssp === "residual" ? 0n : BigInt(o.ssp)), 0n);
  const ssps = c.obligations.map((o) => (o.ssp === "residual" ? undirected - given : BigInt(o.ssp)));

  const main = split(undirected, ssps);
  const allocated = [...main.shares];
  const footing = [...main.footing];
  for (const x of variables) {
    if (!x.v.to) continue;
    const targets = c.obligations.map((o, i) => (x.v.to!.includes(o.name) ? i : -1)).filter((i) => i >= 0);
    const part = split(
      x.included,
      targets.map((i) => ssps[i]!),
    );
    targets.forEach((i, k) => {
      allocated[i]! += part.shares[k]!;
      footing[i]! += part.footing[k]!;
    });
  }

  const named = [
    c.from,
    ...c.obligations.flatMap((o) => [o.at, ...(o.over ?? []), ...(o.progress ?? []).map(([, d]) => d)]),
    ...c.bills.map(([, d]) => d),
    ...c.collects.map(([, d]) => d),
  ].filter((d): d is string => d !== undefined);
  const first = named.reduce((a, b) => (a < b ? a : b));
  const last = named.reduce((a, b) => (a > b ? a : b));
  const monthEnds: string[] = [];
  for (let k = Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7)) - 1; ; k++) {
    const y = Math.floor(k / 12);
    const m = (k % 12) + 1;
    if (iso(y, m, 1) > last) break;
    monthEnds.push(iso(y, m, monthLength(y, m)));
  }
  const dates = [...new Set([...monthEnds, ...named])].sort();

  const positions = (basis: Basis): ExpectedPosition[] =>
    dates.map((date) => {
      const by = c.obligations.map((o, i) => recognized(o, allocated[i]!, date, basis));
      const revenue = by.reduce((a, b) => a + b, 0n);
      const billed = c.bills.reduce((t, [cents, d]) => (d <= date ? t + BigInt(cents) : t), 0n);
      const collected = c.collects.reduce((t, [cents, d]) => (d <= date ? t + BigInt(cents) : t), 0n);
      // Walk the bills and collections to the date: what is owed, and cash received ahead of any bill.
      let owed = 0n;
      let advance = 0n;
      const moves = [...c.bills.map(([cents, d]) => [d, BigInt(cents)] as const), ...c.collects.map(([cents, d]) => [d, -BigInt(cents)] as const)]
        .filter(([d]) => d <= date)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      for (const [, amount] of moves) {
        if (amount > 0n) {
          const used = advance < amount ? advance : amount;
          advance -= used;
          owed += amount - used;
        } else {
          const paid = owed < -amount ? owed : -amount;
          owed -= paid;
          advance += -amount - paid;
        }
      }
      // Consideration paid or due: everything collected plus what is still owed.
      const net = revenue - (collected + owed);
      return {
        date,
        byObligation: by.map(dollars),
        revenue: dollars(revenue),
        billed: dollars(billed),
        collected: dollars(collected),
        receivable: dollars(owed),
        contractAsset: dollars(net > 0n ? net : 0n),
        contractLiability: dollars(net < 0n ? -net : 0n),
      };
    });

  return {
    name: c.name,
    price: dollars(c.price),
    variables: variables.map((x) => ({ name: x.v.name, method: x.method, estimate: dollars(x.estimate), included: dollars(x.included) })),
    transactionPrice: dollars(tp),
    obligations: c.obligations.map((o, i) => ({
      name: o.name,
      ssp: dollars(ssps[i]!),
      residual: o.ssp === "residual",
      allocated: dollars(allocated[i]!),
      footing: dollars(footing[i]!),
    })),
    positions: positions("days"),
    positionsByMonths: positions("months"),
    note: c.note,
  };
}

/** An amount as the shorthand writes it: no cents when there are none. */
function amount(cents: number): string {
  const whole = Math.floor(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return cents % 100 ? `${whole}.${String(cents % 100).padStart(2, "0")}` : whole;
}

const percent = (bp: number) => `${Math.floor(bp / 100)}${bp % 100 ? `.${String(bp % 100).padStart(2, "0").replace(/0$/, "")}` : ""}%`;

/** The shorthand: every contract, each followed by `show contract`. */
export function contractShorthand(): string {
  const parts = CONTRACTS.map((c) => {
    const lines = [`# ${c.note}`, `contract "${c.name}" price ${amount(c.price)} from ${c.from}`];
    for (const o of c.obligations) {
      const ssp = o.ssp === "residual" ? "residual" : amount(o.ssp);
      const when = o.at
        ? `at ${o.at}`
        : o.over
          ? `over ${o.over[0]}..${o.over[1]}`
          : `progress ${o.progress!.map(([bp, d]) => `${percent(bp)} at ${d}`).join(", ")}`;
      lines.push(`obligation "${o.name}" ssp ${ssp} ${when}`);
    }
    for (const v of c.variables) {
      const outcomes = v.outcomes.map(([cents, bp]) => `${amount(cents)} ${percent(bp)}`).join(" ");
      const method = v.method ? ` method ${v.method}` : "";
      const constrain = v.constrain !== undefined ? ` constrain ${amount(v.constrain)}` : "";
      const to = v.to ? ` to ${v.to.map((n) => `"${n}"`).join(", ")}` : "";
      lines.push(`variable "${v.name}" ${outcomes}${method}${constrain}${to}`);
    }
    for (const [cents, d] of c.bills) lines.push(`bill ${amount(cents)} on ${d}`);
    for (const [cents, d] of c.collects) lines.push(`collect ${amount(cents)} on ${d}`);
    lines.push("show contract");
    return lines.join("\n");
  });
  return `# Customer contracts for the intermediate pack (ASC 606): allocation, recognition and contract balances.\n\n${parts.join("\n\n")}\n`;
}

export interface ContractSample {
  slug: string;
  text: string;
  expected: { contracts: ExpectedContract[] };
}

export function contractSamples(): ContractSample[] {
  return [{ slug: "contracts", text: contractShorthand(), expected: { contracts: CONTRACTS.map(expectedFor) } }];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = new URL(".", import.meta.url);
  for (const s of contractSamples()) {
    writeFileSync(new URL(`${s.slug}.entrypad`, dir), s.text);
    writeFileSync(new URL(`${s.slug}.expected.json`, dir), JSON.stringify(s.expected, null, 2) + "\n");
  }
}
