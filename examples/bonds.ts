/**
 * Writes `bonds.entrypad`, a handful of bonds for the intermediate pack's
 * `bond` directive, and `bonds.expected.json`, their prices, effective
 * rates and schedules worked out here with plain BigInt arithmetic. Run it
 * with `node examples/bonds.ts` from the repo root.
 *
 * Nothing in this file uses Entrypad's code, and the routes differ from the
 * pack's:
 *
 * - the price from a yield is the closed form c(1 - (1 + y)^-n)/y + F(1 + y)^-n
 *   as one integer fraction (the pack sums discount factors);
 * - the effective rate from a price or issue costs comes from Newton's
 *   method on integers scaled by 10^30, run to 10^-20 a period, then cut to
 *   14 decimal places (the pack bisects on the exact present value, keeping
 *   the lower end, which is the same cut);
 * - day counts are this file's own 30/360 and calendar day counts.
 *
 * Each schedule then follows the rules in docs/intermediate.md: interest is
 * the opening carrying amount times the rate per period, rounded half up
 * once, and the final period takes whatever brings the carrying amount to
 * face; straight-line spreads the discount or premium in whole cents, the
 * last period taking the rest; a retirement between coupon dates takes the
 * period's coupon and amortisation pro rata by day count.
 *
 * To cross-check a bond in Excel or Google Sheets, with the face in B1, the
 * coupon rate in B2, the yield in B3, coupons a year in B4, the number of
 * periods in B5 and the carrying amount after issue costs in B6:
 *
 *     Price:                          =ROUND(PV(B3/B4, B5, -B1*B2/B4, -B1), 2)
 *     Yield from a price:             =YIELD(settlement, maturity, B2, price/B1*100, 100, B4, 0)
 *     Effective annual rate:          =RATE(B5, B1*B2/B4, -B6, B1) * B4
 *     Interest in a period:           =ROUND(opening * B3/B4, 2)
 *     Straight-line amortisation:     =ROUNDDOWN((B1 - B6)/B5, 2), the last period taking the rest
 *     30/360 days:                    =DAYS360(start, end, FALSE)
 *
 * PRICE(settlement, maturity, B2, B3, 100, B4, 0) gives the price per 100
 * of face, so =ROUND(PRICE(...) * B1/100, 2) agrees with the first formula
 * when the coupon per period is a whole number of cents. Each bond's own
 * formulas are in its `excel` field.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** A retirement: face retired and price paid, in cents, on an ISO date. */
export interface RetireSpec {
  face: number;
  on: string;
  price: number;
}

export interface BondSpec {
  name: string;
  /** Cents. */
  face: number;
  /** Basis points a year. */
  coupon: number;
  yield?: number;
  /** Cents, excluding accrued interest. */
  price?: number;
  costs?: number;
  /** Months to maturity. */
  term: number;
  perYear: 1 | 2;
  from: string;
  issued?: string;
  retire?: RetireSpec[];
  /** Work out the straight-line schedule too. */
  straightLine?: boolean;
  note: string;
}

const $ = (dollars: number) => Math.round(dollars * 100);

const BONDS: BondSpec[] = [
  {
    name: "Series A notes",
    face: $(100_000),
    coupon: 800,
    yield: 1000,
    term: 60,
    perYear: 2,
    from: "2026-01-01",
    straightLine: true,
    note: "The textbook discount: 8% semiannual coupons sold to yield 10%, priced at 92,278.27.",
  },
  {
    name: "Series A notes, called",
    face: $(100_000),
    coupon: 800,
    yield: 1000,
    term: 60,
    perYear: 2,
    from: "2026-01-01",
    retire: [{ face: $(100_000), on: "2028-07-01", price: $(98_000) }],
    note: "The same bonds, all retired on a coupon date for 98,000: a loss.",
  },
  {
    name: "Series A notes, called between coupons",
    face: $(100_000),
    coupon: 800,
    yield: 1000,
    term: 60,
    perYear: 2,
    from: "2026-01-01",
    retire: [{ face: $(100_000), on: "2028-09-01", price: $(98_000) }],
    note: "All retired two months into a coupon period: interest and the discount written off to that date are pro rata on 30/360.",
  },
  {
    name: "Series A notes, partly called",
    face: $(100_000),
    coupon: 800,
    yield: 1000,
    term: 60,
    perYear: 2,
    from: "2026-01-01",
    retire: [
      { face: $(40_000), on: "2028-09-01", price: $(39_000) },
      { face: $(20_000), on: "2029-07-01", price: $(19_000) },
    ],
    note: "Two partial retirements, one between coupons at a loss and one on a coupon date at a gain; the rest runs to maturity.",
  },
  {
    name: "Premium notes",
    face: $(100_000),
    coupon: 1000,
    yield: 800,
    term: 36,
    perYear: 1,
    from: "2026-01-01",
    straightLine: true,
    note: "A premium: 10% annual coupons sold to yield 8%.",
  },
  {
    name: "Term bonds",
    face: $(200_000),
    coupon: 600,
    price: $(194_000),
    costs: $(3_000),
    term: 120,
    perYear: 2,
    from: "2026-01-01",
    note: "Sold at 97 with issue costs of 3,000, so the effective rate comes from the carrying amount of 191,000.",
  },
  {
    name: "Mortgage bonds",
    face: $(50_000),
    coupon: 600,
    price: $(50_000),
    term: 120,
    perYear: 2,
    from: "2026-01-01",
    issued: "2026-04-01",
    note: "Sold at par three months after their date, so buyers pay the interest accrued since 1 January.",
  },
  {
    name: "Zero-coupon notes",
    face: $(10_000),
    coupon: 0,
    yield: 600,
    term: 36,
    perYear: 1,
    from: "2026-01-01",
    note: "No coupons: all of the interest is the discount, written off by the effective rate.",
  },
];

// ---------------------------------------------------------------------------
// Integer helpers.

/** Rounds n / d half up on the absolute value (d > 0). */
function roundHalf(n: bigint, d: bigint): bigint {
  const a = n < 0n ? -n : n;
  const q = (2n * a + d) / (2n * d);
  return n < 0n ? -q : q;
}

/** Cents as dollars with two places and thousands commas, a minus sign for a negative figure. */
function dollars(cents: bigint | number): string {
  const c = BigInt(cents);
  const a = c < 0n ? -c : c;
  const whole = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${c < 0n ? "-" : ""}${whole}.${(a % 100n).toString().padStart(2, "0")}`;
}

/** n / d written to a number of places, rounded half up. */
function decimal(n: bigint, d: bigint, places: number): string {
  const scale = 10n ** BigInt(places);
  const q = roundHalf(n * scale, d);
  const a = q < 0n ? -q : q;
  const digits = a.toString().padStart(places + 1, "0");
  const text = places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
  return q < 0n ? `-${text}` : text;
}

/** Writes cents as a bond line writes an amount: no cents when they are zero. */
function amount(cents: number): string {
  const whole = Math.floor(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return cents % 100 ? `${whole}.${String(cents % 100).padStart(2, "0")}` : whole;
}

const percent = (bp: number) => `${bp / 100}%`;

// ---------------------------------------------------------------------------
// Dates, this file's own.

function parts(iso: string): [number, number, number] {
  return [Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10))];
}

function monthLength(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** The date `months` after `iso`, on the same day or the month's last day when it is shorter. */
function monthsAfter(iso: string, months: number): string {
  const [y, m, d] = parts(iso);
  const total = y * 12 + m - 1 + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  const nd = Math.min(d, monthLength(ny, nm));
  return `${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

/** Calendar days from a to b. */
function calendarDays(a: string, b: string): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return (Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000;
}

/** Excel's DAYS360(a, b, FALSE), the US method as Microsoft's VBA reference describes it. */
function thirty360(a: string, b: string): number {
  const [ay, am, ad0] = parts(a);
  const [by, bm0, bd0] = parts(b);
  let ad = ad0;
  if (ad === 31 || (am === 2 && ad === monthLength(ay, 2))) ad = 30;
  let bm = bm0;
  let bd = bd0;
  if (bd === 31) {
    if (ad < 30) {
      bd = 1;
      bm += 1;
    } else bd = 30;
  }
  return (by - ay) * 360 + (bm - am) * 30 + (bd - ad);
}

type DayCount = "30/360" | "actual/actual";

/** The fraction of a coupon period from `start` to `t`, as [days, days in the period]. */
function periodFraction(start: string, end: string, t: string, perYear: number, count: DayCount): [bigint, bigint] {
  if (t === end) return [1n, 1n];
  if (count === "30/360") return [BigInt(thirty360(start, t)), BigInt(360 / perYear)];
  return [BigInt(calendarDays(start, t)), BigInt(calendarDays(start, end))];
}

// ---------------------------------------------------------------------------
// Price, by the closed form.

/** The coupon per period on a face amount, in cents, rounded once. */
const couponOn = (face: bigint, b: BondSpec) => roundHalf(face * BigInt(b.coupon), 10_000n * BigInt(b.perYear));

/** c(1 - (1 + y)^-n)/y + F(1 + y)^-n with y = bp / (10,000 q), as one fraction, rounded once. */
function priceFromYield(b: BondSpec): bigint {
  const F = BigInt(b.face);
  const c = couponOn(F, b);
  const n = BigInt(b.term / (12 / b.perYear));
  const D = 10_000n * BigInt(b.perYear);
  const y = BigInt(b.yield!);
  if (y === 0n) return c * n + F;
  const up = (D + y) ** n;
  const down = D ** n;
  // c D (up - down) / (y up) + F down / up, over y up.
  return roundHalf(c * D * (up - down) + F * y * down, y * up);
}

// ---------------------------------------------------------------------------
// The effective rate, by Newton's method on scaled integers.

const S = 10n ** 30n;
/** The rate per period as an exact fraction [num, den]. */
type Rate = [bigint, bigint];

/** Present value (cents times S) of n coupons c and face F at a rate j (times S), with its derivative. */
function pvAndSlope(c: bigint, F: bigint, n: number, j: bigint): [bigint, bigint] {
  const v = (S * S) / (S + j);
  let vk = S;
  let pv = 0n;
  let slope = 0n;
  for (let k = 1; k <= n; k++) {
    const vk1 = (vk * v) / S;
    pv += c * vk1;
    // d/dj of (1 + j)^-k is -k (1 + j)^-(k + 1).
    slope -= (BigInt(k) * c * ((vk1 * v) / S));
    vk = vk1;
  }
  pv += F * vk;
  slope -= (BigInt(n) * F * ((vk * v) / S));
  return [pv, slope];
}

/** The exact present value at m / 10^14 a period, by the closed form, compared with a carrying amount: -1, 0 or 1. */
function comparePv(c: bigint, F: bigint, n: number, m: bigint, carrying: bigint): number {
  const T = 10n ** 14n;
  const N = BigInt(n);
  const up = (T + m) ** N;
  const down = T ** N;
  // PV = c T (up - down) / (m up) + F down / up; m > 0 here.
  const lhs = c * T * (up - down) + F * m * down;
  const rhs = carrying * m * up;
  return lhs === rhs ? 0 : lhs > rhs ? 1 : -1;
}

/**
 * The rate per period at which the coupons and face are worth the
 * carrying amount, cut to 14 decimal places: the m with m / 10^14 at or
 * below the root and (m + 1) / 10^14 above it.
 */
function effectiveRate(c: bigint, F: bigint, n: number, carrying: bigint, guess: bigint): bigint {
  let j = guess * (S / 10_000n);
  for (let i = 0; i < 200; i++) {
    const [pv, slope] = pvAndSlope(c, F, n, j);
    const step = ((pv - carrying * S) * S) / slope;
    j -= step;
    if ((step < 0n ? -step : step) < 10n ** 10n) break;
    if (i === 199) throw new Error("Newton's method didn't settle");
  }
  const cut = 10n ** 16n;
  let m = j / cut;
  const rest = j % cut;
  // Within 10^-19 of a cut point the scaled value can't decide it; the exact closed form does.
  if (rest < 10n ** 11n || rest > cut - 10n ** 11n) {
    const near = (j + cut / 2n) / cut;
    m = comparePv(c, F, n, near, carrying) >= 0 ? near : near - 1n;
  }
  return m;
}

// ---------------------------------------------------------------------------
// Schedules.

interface Row {
  number: number;
  date: string;
  opening: bigint;
  coupon: bigint;
  interest: bigint;
  amortization: bigint;
  retired: bigint;
  closing: bigint;
}

interface Retirement {
  date: string;
  face: bigint;
  price: bigint;
  carrying: bigint;
  retiredCarrying: bigint;
  couponToDate: bigint;
  amortizationToDate: bigint;
  interestToDate: bigint;
  gain: bigint;
}

/** Floor of a / b for a, b > 0 or a = 0. */
const floorDiv = (a: bigint, b: bigint) => (a >= 0n ? a / b : -((-a + b - 1n) / b));

/** Whole cents a period: floor(|X| / n) each, the last taking the rest; the sign follows X. */
function spread(total: bigint, n: number): bigint[] {
  const sign = total < 0n ? -1n : 1n;
  const a = total * sign;
  const each = a / BigInt(n);
  return Array.from({ length: n }, (_, i) => sign * (i === n - 1 ? a - each * BigInt(n - 1) : each));
}

function schedule(b: BondSpec, rate: Rate, carrying0: bigint, method: "effective-interest" | "straight-line", count: DayCount, accrued: bigint) {
  const months = 12 / b.perYear;
  const n = b.term / months;
  const rows: Row[] = [];
  const retirements: Retirement[] = [];
  const pending = [...(b.retire ?? [])].sort((x, y) => (x.on < y.on ? -1 : x.on > y.on ? 1 : 0));
  let O = BigInt(b.face);
  let C = carrying0;
  let line: bigint[] = method === "straight-line" ? spread(O - C, n) : [];
  let lineFrom = 1;
  let unearned = accrued;
  for (let k = 1; k <= n && O > 0n; k++) {
    const start = monthsAfter(b.from, (k - 1) * months);
    const end = monthsAfter(b.from, k * months);
    const Ok = O;
    const ck = couponOn(Ok, b);
    // The period's full amortisation on the bonds outstanding at its start.
    let ak: bigint;
    if (method === "effective-interest") ak = k === n ? Ok - C : roundHalf(C * rate[0], rate[1]) - ck;
    else ak = line[k - lineFrom]!;
    const row: Row = { number: k, date: end, opening: C, coupon: 0n, interest: 0n, amortization: 0n, retired: 0n, closing: 0n };
    let at: [bigint, bigint] = [0n, 1n];
    let retiredHere = false;
    let toDate = { coupon: 0n, amortization: 0n };
    while (pending.length && pending[0]!.on <= end) {
      const r = pending.shift()!;
      const f = periodFraction(start, end, r.on, b.perYear, count);
      // The stretch from the last event to the retirement, as a fraction of the period: f - at.
      const [dn, dd] = [f[0] * at[1] - at[0] * f[1], f[1] * at[1]];
      const couponPart = roundHalf(couponOn(O, b) * dn, dd);
      const amortPart = roundHalf(ak * O * dn, Ok * dd);
      toDate = { coupon: toDate.coupon + couponPart, amortization: toDate.amortization + amortPart };
      const X = C + amortPart;
      const R = BigInt(r.face);
      const Xr = roundHalf(X * R, O);
      retirements.push({
        date: r.on,
        face: R,
        price: BigInt(r.price),
        carrying: X,
        retiredCarrying: Xr,
        couponToDate: toDate.coupon,
        amortizationToDate: toDate.amortization,
        interestToDate: toDate.coupon + toDate.amortization - unearned,
        gain: Xr - BigInt(r.price),
      });
      row.coupon += couponPart;
      row.amortization += amortPart;
      row.retired += Xr;
      C = X - Xr;
      O -= R;
      at = f;
      retiredHere = true;
    }
    if (O > 0n) {
      const [dn, dd] = [at[1] - at[0], at[1]];
      const couponPart = roundHalf(couponOn(O, b) * dn, dd);
      const amortPart = k === n ? O - C : roundHalf(ak * O * dn, Ok * dd);
      row.coupon += couponPart;
      row.amortization += amortPart;
      C += amortPart;
    }
    row.interest = row.coupon + row.amortization - unearned;
    unearned = 0n;
    row.closing = C;
    rows.push(row);
    if (retiredHere && method === "straight-line" && O > 0n && k < n) {
      line = spread(O - C, n - k);
      lineFrom = k + 1;
    }
  }
  return { rows, retirements };
}

// ---------------------------------------------------------------------------
// Expected figures.

export interface ExpectedRow {
  number: number;
  date: string;
  opening: string;
  coupon: string;
  interest: string;
  amortization: string;
  retired: string;
  closing: string;
}

export interface ExpectedBond {
  name: string;
  line: string;
  periods: number;
  /** The coupon per period on the whole face. */
  coupon: string;
  price: string;
  carrying: string;
  /** Price over face, to 0.01%. */
  priceOfFace: string;
  /** The effective rate per period: the exact yield over q, or m / 10^14 from the solver. */
  rate: { perPeriod: string; m: string | null; annual: string };
  accruedInterest: { "30/360": string; "actual/actual": string } | null;
  rows: ExpectedRow[];
  totalInterest: string;
  retirements: {
    date: string;
    face: string;
    price: string;
    carrying: string;
    retiredCarrying: string;
    couponToDate: string;
    amortizationToDate: string;
    interestToDate: string;
    gain: string;
  }[];
  straightLine: { rows: ExpectedRow[] } | null;
  /** Actual/actual accrued interest changes the first period's interest; that row under it. */
  actualFirstRow: ExpectedRow | null;
  excel: Record<string, string>;
  note: string;
}

const rowOut = (r: Row): ExpectedRow => ({
  number: r.number,
  date: r.date,
  opening: dollars(r.opening),
  coupon: dollars(r.coupon),
  interest: dollars(r.interest),
  amortization: dollars(r.amortization),
  retired: dollars(r.retired),
  closing: dollars(r.closing),
});

/** The bond line, written the way docs/intermediate.md shows it. */
export function lineOf(b: BondSpec): string {
  const term = b.term % 12 === 0 ? `${b.term / 12} years` : `${b.term} months`;
  const pricing = b.yield !== undefined ? `yield ${percent(b.yield)}` : `price ${amount(b.price!)}`;
  const costs = b.costs ? ` costs ${amount(b.costs)}` : "";
  const issued = b.issued ? ` issued ${b.issued}` : "";
  const retire = (b.retire ?? []).map((r) => ` retire ${amount(r.face)} on ${r.on} for ${amount(r.price)}`).join("");
  const payments = b.perYear === 2 ? "semiannually" : "annually";
  return `bond "${b.name}" face ${amount(b.face)} coupon ${percent(b.coupon)} ${pricing}${costs} term ${term} payments ${payments} from ${b.from}${issued}${retire}`;
}

function accruedAt(b: BondSpec, count: DayCount): bigint {
  if (!b.issued) return 0n;
  const end = monthsAfter(b.from, 12 / b.perYear);
  const [d, D] = periodFraction(b.from, end, b.issued, b.perYear, count);
  return roundHalf(BigInt(b.face) * BigInt(b.coupon) * d, 10_000n * BigInt(b.perYear) * D);
}

export function expectedFor(b: BondSpec): ExpectedBond {
  const F = BigInt(b.face);
  const c = couponOn(F, b);
  const n = b.term / (12 / b.perYear);
  const price = b.price !== undefined ? BigInt(b.price) : priceFromYield(b);
  const carrying = price - BigInt(b.costs ?? 0);
  let rate: Rate;
  let m: bigint | null = null;
  if (b.yield !== undefined && !b.costs) rate = [BigInt(b.yield), 10_000n * BigInt(b.perYear)];
  else {
    m = effectiveRate(c, F, n, carrying, BigInt(b.coupon) / BigInt(b.perYear) || 100n);
    rate = [m, 10n ** 14n];
  }
  const accrued = accruedAt(b, "30/360");
  const ei = schedule(b, rate, carrying, "effective-interest", "30/360", accrued);
  const sl = b.straightLine ? schedule(b, rate, carrying, "straight-line", "30/360", accrued) : null;
  const actual = b.issued ? schedule(b, rate, carrying, "effective-interest", "actual/actual", accruedAt(b, "actual/actual")) : null;
  const q = b.perYear;
  const excel: Record<string, string> = {
    cells: `B1 = ${b.face / 100}; B2 = ${percent(b.coupon)}; B3 = ${b.yield !== undefined ? percent(b.yield) : "(the yield)"}; B4 = ${q}; B5 = ${n}; B6 = ${dollars(carrying).replace(/,/g, "")}`,
  };
  if (b.yield !== undefined) {
    excel.price = "=ROUND(PV(B3/B4, B5, -B1*B2/B4, -B1), 2)";
    excel.priceByPRICE = `=ROUND(PRICE(DATE(${b.from.slice(0, 4)},${+b.from.slice(5, 7)},${+b.from.slice(8, 10)}), maturity, B2, B3, 100, B4, 0) * B1/100, 2)`;
  } else {
    excel.yield = `=YIELD(DATE(${b.from.slice(0, 4)},${+b.from.slice(5, 7)},${+b.from.slice(8, 10)}), maturity, B2, ${dollars(price).replace(/,/g, "")}/B1*100, 100, B4, 0)`;
  }
  excel.effectiveAnnualRate = "=RATE(B5, B1*B2/B4, -B6, B1) * B4";
  excel.firstInterest = "=ROUND(B6 * RATE(B5, B1*B2/B4, -B6, B1), 2)";
  if (b.straightLine) excel.straightLine = "=ROUNDDOWN(ABS(B1 - B6)/B5, 2)";
  if (b.issued) excel.days = `=DAYS360(DATE(${b.from.slice(0, 4)},${+b.from.slice(5, 7)},${+b.from.slice(8, 10)}), DATE(${b.issued.slice(0, 4)},${+b.issued.slice(5, 7)},${+b.issued.slice(8, 10)}), FALSE)`;
  return {
    name: b.name,
    line: lineOf(b),
    periods: n,
    coupon: dollars(c),
    price: dollars(price),
    carrying: dollars(carrying),
    priceOfFace: `${decimal(price * 100n, F, 2)}%`,
    rate: {
      perPeriod: decimal(rate[0], rate[1], 14),
      m: m === null ? null : m.toString(),
      annual: `${decimal(rate[0] * BigInt(q) * 100n, rate[1], 2)}%`,
    },
    accruedInterest: b.issued ? { "30/360": dollars(accrued), "actual/actual": dollars(accruedAt(b, "actual/actual")) } : null,
    rows: ei.rows.map(rowOut),
    totalInterest: dollars(ei.rows.reduce((s, r) => s + r.interest, 0n)),
    retirements: ei.retirements.map((r) => ({
      date: r.date,
      face: dollars(r.face),
      price: dollars(r.price),
      carrying: dollars(r.carrying),
      retiredCarrying: dollars(r.retiredCarrying),
      couponToDate: dollars(r.couponToDate),
      amortizationToDate: dollars(r.amortizationToDate),
      interestToDate: dollars(r.interestToDate),
      gain: dollars(r.gain),
    })),
    straightLine: sl && { rows: sl.rows.map(rowOut) },
    actualFirstRow: actual && rowOut(actual.rows[0]!),
    excel,
    note: b.note,
  };
}

/** The shorthand: a book line, then every bond with its note. */
export function bondShorthand(): string {
  const parts = BONDS.map((b) => `# ${b.note}\n${lineOf(b)}`);
  return `# Bonds for the intermediate pack: prices, effective rates, schedules and retirements.\n\nbook "Bond examples" period 2026-01-01..2026-12-31\n\n${parts.join("\n\n")}\n\nshow bond\n`;
}

export interface BondSample {
  slug: string;
  text: string;
  expected: { bonds: ExpectedBond[] };
}

export function bondSamples(): BondSample[] {
  return [{ slug: "bonds", text: bondShorthand(), expected: { bonds: BONDS.map(expectedFor) } }];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = new URL(".", import.meta.url);
  for (const s of bondSamples()) {
    writeFileSync(new URL(`${s.slug}.entrypad`, dir), s.text);
    writeFileSync(new URL(`${s.slug}.expected.json`, dir), JSON.stringify(s.expected, null, 2) + "\n");
    console.log(`Wrote ${s.slug}: ${s.expected.bonds.length} bonds`);
  }
}
