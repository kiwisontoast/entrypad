/**
 * Writes `leases.entrypad`, the four leases of the intermediate pack's plan
 * (two from PwC's Leases guide, two worked by hand), and
 * `leases.expected.json`, their figures worked out here with plain BigInt
 * arithmetic. Nothing in this file uses Entrypad's code, and the route
 * differs from the pack's:
 *
 * - the liability is the closed-form annuity, P(1 - v^k)/r for k payments
 *   in arrears, times (1 + r) in advance, for each lease year's payment,
 *   discounted to commencement by v^(payments before that year), summed as
 *   one fraction, the first payment taken off in advance, and rounded once
 *   (the pack sums each payment's present value instead);
 * - the classification percentages are the same present value, less any
 *   incentive (lease payments are net of incentives, ASC 842-10-30-5(a)),
 *   over the fair value, and the term in months over the life in months,
 *   compared by cross-multiplying;
 * - each schedule is then built from the rounded liability: interest is the
 *   opening balance times the periodic rate, rounded half up, and the last
 *   period's interest is whatever brings the liability to zero; straight-line
 *   amounts are rounded down to the cent with the last period taking the
 *   rest.
 *
 * Each lease carries the Excel or Google Sheets formulas that cross-check
 * it, with the payment in B1, the annual rate in B2, the payments a year in
 * B3 and the number of payments in B4:
 *
 *     Liability, in arrears:          =ROUND(PV(B2/B3, B4, -B1), 2)
 *     Liability, in advance:          =ROUND(PV(B2/B3, B4, -B1, 0, 1) - B1, 2)
 *     Present value, in advance:      =PV(B2/B3, B4, -B1, 0, 1), over the fair value
 *     With escalation, in arrears:    the payments in C2:C61, =ROUND(NPV(B2/B3, C2:C61), 2)
 *     Interest in a period:           =ROUND(opening * B2/B3, 2)
 *     Straight-line cost or amortisation: =ROUNDDOWN(total / periods, 2), the last period taking the rest
 */

type Frequency = "monthly" | "quarterly" | "annually";
type Timing = "advance" | "arrears";

interface LeaseSpec {
  name: string;
  /** Integer cents: the first year's periodic payment. */
  payment: number;
  frequency: Frequency;
  timing: Timing;
  /** Term and life in months. */
  term: number;
  life?: number;
  /** Basis points. */
  rate: number;
  from: string;
  fairValue?: number;
  escalation?: number;
  initialDirectCosts?: number;
  incentive?: number;
  transfersOwnership?: boolean;
  purchaseOption?: number;
  specialized?: boolean;
  type?: "finance" | "operating";
  /** How the line writes the term and life ("5 years" or "36 months"). */
  termText: string;
  lifeText?: string;
  note: string;
  source: string;
}

const $ = (dollars: number) => Math.round(dollars * 100);

const LEASES: LeaseSpec[] = [
  {
    name: "Delivery van",
    payment: $(1_100),
    frequency: "annually",
    timing: "advance",
    term: 60,
    termText: "5 years",
    rate: 700,
    from: "2026-01-01",
    fairValue: $(5_000),
    life: 72,
    lifeText: "6 years",
    note: "A finance lease, paid a year in advance: the present value of the payments is 96.52% of the fair value.",
    source: "PwC Viewpoint, Leases guide, examples LG 3-19, 4-2 and 4-11",
  },
  {
    name: "Company car",
    payment: $(500),
    frequency: "monthly",
    timing: "advance",
    term: 36,
    termText: "36 months",
    rate: 600,
    from: "2026-01-01",
    fairValue: $(30_000),
    life: 72,
    lifeText: "6 years",
    type: "operating",
    note: "An operating lease, paid monthly in advance: one straight-line cost of 500.00 a month.",
    source: "PwC Viewpoint, Leases guide, examples LG 3-21, 4-4 and 4-13",
  },
  {
    name: "Shop on Main Street",
    payment: $(2_000),
    frequency: "monthly",
    timing: "arrears",
    escalation: 300,
    term: 60,
    termText: "5 years",
    rate: 500,
    from: "2026-01-01",
    initialDirectCosts: $(1_500),
    incentive: $(6_000),
    fairValue: $(900_000),
    life: 480,
    lifeText: "40 years",
    note: "An operating lease paid monthly in arrears, rising 3% a year, with initial direct costs and an incentive.",
    source: "Worked by hand for the plan",
  },
  {
    name: "Kiln",
    payment: $(10_000),
    frequency: "annually",
    timing: "arrears",
    term: 36,
    termText: "3 years",
    rate: 800,
    from: "2026-01-01",
    transfersOwnership: true,
    life: 48,
    lifeText: "4 years",
    note: "A finance lease because ownership transfers, so the asset is amortized over its 4-year life rather than the 3-year term.",
    source: "Worked by hand for the plan",
  },
];

// Exact fractions as [numerator, denominator] pairs of BigInts, denominator positive.
type Q = readonly [bigint, bigint];
const abs = (n: bigint) => (n < 0n ? -n : n);
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? abs(a) : gcd(b, a % b));
const q = (n: bigint, d: bigint = 1n): Q => {
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d) || 1n;
  return [n / g, d / g];
};
const plus = (a: Q, b: Q): Q => q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const times = (a: Q, b: Q): Q => q(a[0] * b[0], a[1] * b[1]);
/** a / b as a whole number, rounded half away from zero. */
const roundQ = ([n, d]: Q): bigint => {
  const r = (2n * abs(n) + d) / (2n * d);
  return n < 0n ? -r : r;
};
/** Rounded down (toward zero), for straight-line amounts, which are never negative here. */
const floorQ = ([n, d]: Q): bigint => n / d;

const PER_YEAR: Record<Frequency, number> = { monthly: 12, quarterly: 4, annually: 1 };

/** Cents as dollars with thousands separators: "3,725.93". */
function dollars(cents: bigint | number): string {
  const c = BigInt(cents);
  const a = abs(c);
  const whole = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${c < 0n ? "-" : ""}${whole}.${(a % 100n).toString().padStart(2, "0")}`;
}

/** num/den as a percentage to two places, rounded half up: "96.52%". */
function percent(num: bigint, den: bigint): string {
  const hundredths = roundQ(q(num * 10_000n, den));
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")}%`;
}

/** The ISO date `months` after `iso`, on the same day or the month's last day. */
function monthsAfter(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * The annuity factor for k payments a period apart at a periodic rate
 * bp / den (den = 10,000 times the payments a year): (1 - v^k) / r in
 * arrears, and that times (1 + r) in advance. At a zero rate, k.
 */
function annuity(k: number, bp: bigint, den: bigint, timing: Timing): Q {
  if (bp === 0n) return q(BigInt(k));
  const up = (den + bp) ** BigInt(k);
  const arrears = q((up - den ** BigInt(k)) * den, bp * up);
  return timing === "arrears" ? arrears : times(arrears, q(den + bp, den));
}

interface Row {
  period: number;
  /** The date the period ends, when its payment (if any) falls due. */
  date: string;
  opening: string;
  interest: string;
  payment: string;
  closing: string;
  amortization: string;
  asset: string;
  /** Finance: interest plus amortization. Operating: the single straight-line cost. */
  expense: string;
}

export interface ExpectedLease {
  name: string;
  /** The classification the tests give, and the one in force (the stated type wins). */
  tests: { transfersOwnership: boolean; purchaseOption: boolean; term: string | null; presentValue: string | null; specialized: boolean };
  classifiedAs: "finance" | "operating";
  type: "finance" | "operating";
  /** The first year's payment and each later lease year's, rounded once. */
  yearPayments: string[];
  totalPayments: string;
  /** The present value the classification test uses: every payment and the purchase option, less the incentive. */
  presentValue: string;
  liability: string;
  rightOfUse: string;
  /** Operating: total cost; finance: total amortization (the right-of-use asset). */
  totalExpense: string;
  rows: Row[];
  /** Per lease year: twelve monthly periods, four quarters, or one annual period. */
  years: { year: number; interest: string; payments: string; amortization: string; expense: string; liability: string; asset: string }[];
  excel: { cells: string; liability: string; presentValue: string };
  note: string;
  source: string;
}

function expectedFor(l: LeaseSpec): ExpectedLease {
  const m = PER_YEAR[l.frequency];
  const months = 12 / m;
  const n = l.term / months;
  const den = 10_000n * BigInt(m);
  const bp = BigInt(l.rate);
  const v = (t: number): Q => q(den ** BigInt(t), (den + bp) ** BigInt(t));
  const e = BigInt(l.escalation ?? 0);
  const years = Math.ceil(n / m);
  // Each lease year's payment, rounded once: P (1 + e)^y.
  const yearPay = Array.from({ length: years }, (_, y) => roundQ(q(BigInt(l.payment) * (10_000n + e) ** BigInt(y), 10_000n ** BigInt(y))));
  const pay = (k: number) => yearPay[Math.floor((k - 1) / m)]!;
  const option = BigInt(l.purchaseOption ?? 0);

  // Present value of every payment, year by year in closed form, plus the purchase option at the end.
  let pv: Q = q(0n);
  for (let y = 0; y < years; y++) {
    const count = Math.min(m, n - y * m);
    pv = plus(pv, times(q(yearPay[y]!), times(v(y * m), annuity(count, bp, den, l.timing))));
  }
  pv = plus(pv, times(q(option), v(n)));
  const first = l.timing === "advance" ? yearPay[0]! : 0n;
  const liability = roundQ(plus(pv, q(-first)));
  const rightOfUse = liability + first + BigInt(l.initialDirectCosts ?? 0) - BigInt(l.incentive ?? 0);

  // Classification: the bright lines are 75% and 90%, compared exactly. The present value test
  // counts the payments net of the incentive (ASC 842-10-30-5(a)), received at commencement.
  const pvTested = plus(pv, q(-BigInt(l.incentive ?? 0)));
  const termTest = l.life === undefined ? null : BigInt(l.term) * 100n >= 75n * BigInt(l.life);
  const pvTest = l.fairValue === undefined ? null : pvTested[0] * 100n >= 90n * BigInt(l.fairValue) * pvTested[1];
  const classifiedAs = l.transfersOwnership || l.purchaseOption !== undefined || termTest || pvTest || l.specialized ? "finance" : "operating";
  const type = l.type ?? classifiedAs;

  // The liability: the payment at the end of each period, with the last row bringing it to zero.
  const last = l.timing === "advance" && option === 0n ? n - 1 : n;
  const paymentAfter = (j: number) => (l.timing === "advance" ? (j < n ? pay(j + 1) : 0n) : pay(j)) + (j === n ? option : 0n);
  const amortPeriods = type === "finance" && (l.transfersOwnership || l.purchaseOption !== undefined) ? l.life! / months : n;
  const rowsCount = type === "finance" ? amortPeriods : n;

  const totalPayments = Array.from({ length: n }, (_, i) => pay(i + 1)).reduce((a, b) => a + b, 0n) + option;
  const total = type === "finance" ? rightOfUse : totalPayments + BigInt(l.initialDirectCosts ?? 0) - BigInt(l.incentive ?? 0);
  const spreadOver = type === "finance" ? amortPeriods : n;
  const each = floorQ(q(total, BigInt(spreadOver)));
  const straight = (j: number) => (j < spreadOver ? each : total - each * BigInt(spreadOver - 1));

  const rows: Row[] = [];
  let balance = liability;
  let asset = rightOfUse;
  for (let j = 1; j <= rowsCount; j++) {
    const opening = balance;
    let interest = 0n;
    let paid = 0n;
    if (j <= last) {
      paid = paymentAfter(j);
      interest = j === last ? paid - opening : roundQ(q(opening * bp, den));
    }
    balance = opening + interest - paid;
    const line = j <= spreadOver ? straight(j) : 0n;
    // Finance: amortization is straight-line. Operating: the cost is, and the asset takes the cost less the accretion.
    const amortization = type === "finance" ? line : line - interest;
    asset -= amortization;
    rows.push({
      period: j,
      date: monthsAfter(l.from, j * months),
      opening: dollars(opening),
      interest: dollars(interest),
      payment: dollars(paid),
      closing: dollars(balance),
      amortization: dollars(amortization),
      asset: dollars(asset),
      expense: dollars(type === "finance" ? interest + amortization : line),
    });
  }
  if (balance !== 0n || asset !== 0n) throw new Error(`${l.name}: the schedule doesn't close (${balance}, ${asset})`);

  const cents = (s: string) => BigInt(s.replace(/[,.]/g, ""));
  const byYear: ExpectedLease["years"] = [];
  rows.forEach((r, i) => {
    const y = Math.floor(i / m);
    const year = (byYear[y] ??= { year: y + 1, interest: "0.00", payments: "0.00", amortization: "0.00", expense: "0.00", liability: "0.00", asset: "0.00" });
    year.interest = dollars(cents(year.interest) + cents(r.interest));
    year.payments = dollars(cents(year.payments) + cents(r.payment));
    year.amortization = dollars(cents(year.amortization) + cents(r.amortization));
    year.expense = dollars(cents(year.expense) + cents(r.expense));
    year.liability = r.closing;
    year.asset = r.asset;
  });

  const rate = `${l.rate / 100}%`;
  const pvCall = `PV(B2/B3, B4, -B1${l.timing === "advance" ? ", 0, 1" : ""})`;
  return {
    name: l.name,
    tests: {
      transfersOwnership: !!l.transfersOwnership,
      purchaseOption: l.purchaseOption !== undefined,
      term: l.life === undefined ? null : percent(BigInt(l.term), BigInt(l.life)),
      presentValue: l.fairValue === undefined ? null : percent(pvTested[0], pvTested[1] * BigInt(l.fairValue)),
      specialized: !!l.specialized,
    },
    classifiedAs,
    type,
    yearPayments: yearPay.map(dollars),
    totalPayments: dollars(totalPayments),
    presentValue: dollars(roundQ(pvTested)),
    liability: dollars(liability),
    rightOfUse: dollars(rightOfUse),
    totalExpense: dollars(total),
    rows,
    years: byYear,
    excel: {
      cells: `B1 = ${dollars(l.payment).replace(/,/g, "")}; B2 = ${rate}; B3 = ${m}; B4 = ${n}${l.escalation ? `; the payments in C2:C${n + 1}, each lease year's payment rounded to the cent` : ""}`,
      liability: l.escalation
        ? `=ROUND(NPV(B2/B3, C${l.timing === "advance" ? 3 : 2}:C${n + 1}), 2)`
        : `=ROUND(${pvCall}${l.timing === "advance" ? " - B1" : ""}, 2)`,
      presentValue: l.escalation ? `=NPV(B2/B3, C2:C${n + 1})${l.timing === "advance" ? " * (1 + B2/B3)" : ""}` : `=${pvCall}`,
    },
    note: l.note,
    source: l.source,
  };
}

/** A lease line, as a user would write it. */
function lineFor(l: LeaseSpec): string {
  const amount = (c: number) => {
    const whole = Math.floor(c / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return whole + (c % 100 ? `.${String(c % 100).padStart(2, "0")}` : "");
  };
  const parts = [
    `lease "${l.name}"`,
    `payment ${amount(l.payment)} ${l.frequency} in ${l.timing}`,
    l.escalation ? `escalation ${l.escalation / 100}%` : "",
    `term ${l.termText}`,
    `rate ${l.rate / 100}%`,
    `from ${l.from}`,
    l.initialDirectCosts ? `initial-direct-costs ${amount(l.initialDirectCosts)}` : "",
    l.incentive ? `incentive ${amount(l.incentive)}` : "",
    l.transfersOwnership ? "transfers-ownership" : "",
    l.purchaseOption !== undefined ? `purchase-option ${amount(l.purchaseOption)}` : "",
    l.specialized ? "specialized" : "",
    l.fairValue !== undefined ? `fair-value ${amount(l.fairValue)}` : "",
    l.lifeText ? `life ${l.lifeText}` : "",
    l.type ? `type ${l.type}` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

/** The shorthand: every lease, each followed by `show lease: <name>`. */
export function leaseShorthand(): string {
  const parts = LEASES.map((l) => [`# ${l.note} (${l.source})`, lineFor(l), `show lease: ${l.name}`].join("\n"));
  return `# Leases for the intermediate pack (lessee, ASC 842): classification, the liability and right-of-use asset, and their schedules.\n\n${parts.join("\n\n")}\n`;
}

export interface LeaseSample {
  slug: string;
  text: string;
  expected: { leases: ExpectedLease[] };
}

export function leaseSamples(): LeaseSample[] {
  return [{ slug: "leases", text: leaseShorthand(), expected: { leases: LEASES.map(expectedFor) } }];
}
