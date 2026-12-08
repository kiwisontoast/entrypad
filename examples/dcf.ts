/**
 * Golden figures for the finance pack's discounted cash flow models, worked
 * out without Entrypad's code. Where the pack keeps exact fractions, this
 * file works in integers scaled by 10^60 and finds the mid-year square
 * root by its own Newton iteration, so the two only agree if both are right.
 *
 * The linked model's base year is read from the full-year bakery's expected
 * figures (`sunrise-bakery-2026.expected.json`), which the generator works
 * out by hand.
 *
 * To cross-check a model in Excel or Google Sheets, with the assumptions in
 * cells: revenue_t = revenue_(t-1) * (1 + growth); EBIT = revenue * margin;
 * FCF = EBIT * (1 - tax) + revenue * d&a - revenue * capex - (NWC_t - NWC_(t-1))
 * with NWC = revenue * working capital; PV = FCF / (1 + wacc)^t (mid-year:
 * ^(t - 0.5)); TV = FCF_n * (1 + g) / (wacc - g) or multiple * (EBIT_n + D&A_n);
 * EV = SUM(PV) + TV / (1 + wacc)^n (a mid-year perpetuity: ^(n - 0.5)).
 */

const SCALE = 10n ** 60n;
const BP = 10_000n;

/** A number held as an integer times 10^-60. */
type Scaled = bigint;

const fromCents = (cents: bigint): Scaled => cents * SCALE;
const times = (a: Scaled, b: Scaled): Scaled => (a * b) / SCALE;
const over = (a: Scaled, b: Scaled): Scaled => (a * SCALE) / b;
const ofBp = (bp: number): Scaled => (BigInt(bp) * SCALE) / BP;
const onePlus = (bp: number): Scaled => SCALE + ofBp(bp);

function power(base: Scaled, n: number): Scaled {
  let out = SCALE;
  for (let i = 0; i < n; i++) out = times(out, base);
  return out;
}

/** Square root of a scaled number by Newton's method on scaled integers. */
function root(x: Scaled): Scaled {
  let guess = x > SCALE ? x : SCALE;
  for (let i = 0; i < 400; i++) {
    const next = (guess + over(x, guess)) / 2n;
    if (next === guess || next + 1n === guess || next - 1n === guess) return next;
    guess = next;
  }
  return guess;
}

/** Rounds a scaled amount of cents to whole cents, half away from zero. */
function toCents(x: Scaled): number {
  const negative = x < 0n;
  const a = negative ? -x : x;
  const whole = a / SCALE;
  const up = (a % SCALE) * 2n >= SCALE ? 1n : 0n;
  const n = Number(whole + up);
  return negative && n !== 0 ? -n : n;
}

export interface DcfCase {
  name: string;
  /** The model block as written. */
  text: string;
  /** Prepend the full-year bakery book to the text. */
  linked?: boolean;
  set?: string[];
  inputs: {
    firstYear: number;
    lastYear: number;
    /** Base-year revenue in cents, when not linked. */
    revenue?: number;
    growth: number[];
    margin: number[];
    tax: number;
    da: number;
    capex: number;
    workingCapital: number;
    wacc: number;
    terminalGrowth?: number;
    /** Hundredths. */
    multiple?: number;
    netDebt: number;
    shares?: number;
    midYear: boolean;
    method: "perpetuity" | "multiple";
  };
}

export interface DcfExpected {
  name: string;
  years: { year: number; revenue: number; ebit: number; fcf: number }[];
  terminalValue: number;
  enterpriseValue: number;
  equityValue: number;
  perShare?: number;
  /** Basis points of enterprise value. */
  terminalShare: number;
}

/** The base year a linked model reads from the full-year bakery's expected figures: revenue, and working capital from the balances. */
export function linkedBase(expected: { incomeStatement: { revenue: string }; balances: Record<string, string> }) {
  const cents = (d: string) => {
    const negative = d.startsWith("-");
    const [w, f = "00"] = d.replace(/[-,]/g, "").split(".");
    const v = Number(w) * 100 + Number(f.padEnd(2, "0"));
    return negative ? -v : v;
  };
  // Working capital: current assets other than cash, less current
  // liabilities other than borrowing (Notes Payable is short-term debt).
  const assets = ["Accounts Receivable", "Inventory", "Supplies", "Prepaid Rent", "Prepaid Insurance"];
  const liabilities = ["Accounts Payable", "Wages Payable", "Interest Payable", "Utilities Payable", "Income Taxes Payable", "Unearned Revenue"];
  const sumOf = (names: string[]) => names.reduce((s, n) => s + (expected.balances[n] ? cents(expected.balances[n]!) : 0), 0);
  return { revenue: cents(expected.incomeStatement.revenue), nwc: sumOf(assets) - sumOf(liabilities) };
}

export function expectedDcf(c: DcfCase, base?: { revenue: number; nwc: number }): DcfExpected {
  const m = c.inputs;
  const at = (list: number[], i: number) => list[Math.min(i, list.length - 1)]!;
  let revenue = fromCents(BigInt(base?.revenue ?? m.revenue!));
  let nwcBefore = base ? fromCents(BigInt(base.nwc)) : times(revenue, ofBp(m.workingCapital));
  const n = m.lastYear - m.firstYear + 1;
  const years: DcfExpected["years"] = [];
  let pvTotal = 0n;
  let lastFcf = 0n;
  let lastEbitda = 0n;
  const halfStep = root(onePlus(m.wacc));
  for (let i = 0; i < n; i++) {
    revenue = times(revenue, onePlus(at(m.growth, i)));
    const ebit = times(revenue, ofBp(at(m.margin, i)));
    const da = times(revenue, ofBp(m.da));
    const capex = times(revenue, ofBp(m.capex));
    const nwc = times(revenue, ofBp(m.workingCapital));
    const fcf = times(ebit, SCALE - ofBp(m.tax)) + da - capex - (nwc - nwcBefore);
    nwcBefore = nwc;
    let growth = power(onePlus(m.wacc), i + 1);
    if (m.midYear) growth = over(growth, halfStep);
    pvTotal += over(fcf, growth);
    years.push({ year: m.firstYear + i, revenue: toCents(revenue), ebit: toCents(ebit), fcf: toCents(fcf) });
    lastFcf = fcf;
    lastEbitda = ebit + da;
  }
  let tv: Scaled;
  let tvGrowth = power(onePlus(m.wacc), n);
  if (m.method === "perpetuity") {
    tv = over(times(lastFcf, onePlus(m.terminalGrowth!)), ofBp(m.wacc) - ofBp(m.terminalGrowth!));
    if (m.midYear) tvGrowth = over(tvGrowth, halfStep);
  } else {
    tv = (lastEbitda * BigInt(m.multiple!)) / 100n;
  }
  const pvTv = over(tv, tvGrowth);
  const ev = pvTotal + pvTv;
  // Equity value is enterprise value as shown less net debt, and value per
  // share is that over the shares, rounded again (proposed decision 171).
  const equity = toCents(ev) - m.netDebt;
  return {
    name: c.name,
    years,
    terminalValue: toCents(tv),
    enterpriseValue: toCents(ev),
    equityValue: equity,
    ...(m.shares && { perShare: toCents(fromCents(BigInt(equity)) / BigInt(m.shares)) }),
    terminalShare: toCents(over(pvTv * BP, ev)),
  };
}

const plan = {
  firstYear: 2027,
  lastYear: 2031,
  revenue: 120_000_000,
  growth: [800],
  margin: [1500],
  tax: 2500,
  da: 400,
  capex: 500,
  workingCapital: 1000,
  wacc: 900,
  terminalGrowth: 250,
  netDebt: 30_000_000,
  shares: 100_000,
  midYear: false,
  method: "perpetuity" as const,
};

const PLAN_TEXT = `model "Sunrise Bakery DCF" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
d&a 4% of revenue
capex 5% of revenue
working-capital 10% of revenue
wacc 9%
terminal growth 2.5%
net-debt 300,000
shares 100,000
`;

/** The models the golden tests read, with their assumptions written out independently of the parser. */
export const dcfCases: DcfCase[] = [
  { name: "The plan's example", text: PLAN_TEXT, inputs: plan },
  { name: "Mid-year discounting", text: PLAN_TEXT, set: ["set dcf.midYear on"], inputs: { ...plan, midYear: true } },
  {
    name: "Exit multiple, mid-year",
    text: PLAN_TEXT.replace("terminal growth 2.5%", "terminal multiple 7.5x"),
    set: ["set dcf.midYear on"],
    inputs: { ...plan, terminalGrowth: undefined, multiple: 750, method: "multiple", midYear: true },
  },
  {
    name: "Linked to the full-year book",
    linked: true,
    text: `model "Sunrise Bakery, five years out" years 2027..2031
base-year from book "Sunrise Bakery"
revenue growth 12% 10% 8% 6% 4%
operating-margin 30% 31% 32% 32.5%
tax 21%
d&a 2.5% of revenue
capex 3% of revenue
working-capital 1.5% of revenue
wacc 11.25%
terminal growth 3%
net-debt -71,157.17
`,
    inputs: {
      firstYear: 2027,
      lastYear: 2031,
      growth: [1200, 1000, 800, 600, 400],
      margin: [3000, 3100, 3200, 3250],
      tax: 2100,
      da: 250,
      capex: 300,
      workingCapital: 150,
      wacc: 1125,
      terminalGrowth: 300,
      netDebt: -7_115_717,
      midYear: false,
      method: "perpetuity",
    },
  },
];
