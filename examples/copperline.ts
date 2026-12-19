/**
 * Writes `copperline-fabrication-2027.entrypad`, a full year of books for an
 * invented metal fabricator with every area of the intermediate pack in it,
 * and `copperline-fabrication-2027.expected.json`, its figures. Run it with
 * `node examples/generate.ts` from the repo root, which writes every sample.
 *
 * Copperline Fabrication opens on 1 January 2027 with its owners' cash and
 * five-year bonds, leases a workshop (an operating lease, paid monthly in
 * advance and rising 3% a year) and, from March, a flatbed truck (a finance
 * lease by the present value test), buys a CNC plasma table in April that it
 * depreciates straight-line for its books and by MACRS for tax, and works
 * two customer contracts beside its everyday jobs: a dockside gantry with
 * installation and a year of maintenance, and mill stairs measured by
 * progress with an early-finish bonus.
 *
 * Nothing in this file uses Entrypad's code. The schedules come from the
 * other generators in this folder, each worked by its own route (closed-form
 * annuities for the leases, the closed-form price and integer arithmetic for
 * the bond, the reversal schedule for deferred tax, exact allocation and
 * recognition for the contracts), and every entry that records a lease, the
 * bond, deferred tax or a contract is written from those schedules, so the
 * pack's checks should find nothing to say. The statements are worked out
 * here with plain sums on integer cents, from the activity this file gives
 * each transaction on the statement of cash flows: lease payments on the
 * operating lease and the interest part of the finance lease are operating,
 * the finance lease's principal is financing, and a lease commencement is a
 * noncash activity, disclosed at the lease liability.
 */
import { expectedFor as bondFigures, lineOf as bondLine } from "./bonds.ts";
import type { BondSpec } from "./bonds.ts";
import { expectedFor as contractFigures } from "./contracts.ts";
import type { ContractSpec } from "./contracts.ts";
import { expectedFor as taxFigures } from "./deferred-tax.ts";
import type { CaseSpec } from "./deferred-tax.ts";
import { expectedFor as leaseFigures, lineFor as leaseLine } from "./leases.ts";
import type { LeaseSpec } from "./leases.ts";

type Kind = "asset" | "liability" | "equity" | "revenue" | "expense";
type Normal = "debit" | "credit";
/** Where an account goes on the statements, as an accountant would present it. */
type Place =
  | "cash"
  | "current-asset"
  | "property-plant-equipment"
  | "other-asset"
  | "current-liability"
  | "long-term-liability"
  | "stock"
  | "dividends"
  | "revenue"
  | "cost-of-sales"
  | "operating-expense"
  | "other-expense"
  | "income-tax";
type Section = "operating" | "investing" | "financing";
/**
 * The classes of operating cash receipts and payments US GAAP asks the
 * direct method to show at a minimum (ASC 230-10-45-25), with cash paid to
 * suppliers and to employees told apart, and cash paid for operating leases
 * as a further breakdown of other operating cash payments.
 */
type DirectClass =
  | "customers"
  | "interest-and-dividends-received"
  | "other-receipts"
  | "suppliers"
  | "employees"
  | "interest-paid"
  | "income-taxes-paid"
  | "operating-leases"
  | "other-payments";
/** The order the statement lists them in, suppliers and employees together as one class. */
const DIRECT_ORDER = [
  "customers",
  "interest-and-dividends-received",
  "other-receipts",
  "suppliers-and-employees",
  "interest-paid",
  "income-taxes-paid",
  "operating-leases",
  "other-payments",
] as const;

const ACCOUNTS: Record<string, { kind: Kind; normal: Normal; place: Place }> = {
  Cash: { kind: "asset", normal: "debit", place: "cash" },
  "Accounts Receivable": { kind: "asset", normal: "debit", place: "current-asset" },
  "Contract Asset": { kind: "asset", normal: "debit", place: "current-asset" },
  "Unbilled Receivables": { kind: "asset", normal: "debit", place: "current-asset" },
  Inventory: { kind: "asset", normal: "debit", place: "current-asset" },
  "Prepaid Insurance": { kind: "asset", normal: "debit", place: "current-asset" },
  Equipment: { kind: "asset", normal: "debit", place: "property-plant-equipment" },
  "Accumulated Depreciation, Equipment": { kind: "asset", normal: "credit", place: "property-plant-equipment" },
  "Finance Lease Right-of-Use Asset": { kind: "asset", normal: "debit", place: "property-plant-equipment" },
  "Operating Lease Right-of-Use Asset": { kind: "asset", normal: "debit", place: "other-asset" },
  "Accounts Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Interest Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Income Taxes Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Contract Liability": { kind: "liability", normal: "credit", place: "current-liability" },
  "Customer Deposits": { kind: "liability", normal: "credit", place: "current-liability" },
  "Bonds Payable": { kind: "liability", normal: "credit", place: "long-term-liability" },
  "Discount on Bonds Payable": { kind: "liability", normal: "debit", place: "long-term-liability" },
  "Operating Lease Liability": { kind: "liability", normal: "credit", place: "long-term-liability" },
  "Finance Lease Liability": { kind: "liability", normal: "credit", place: "long-term-liability" },
  "Deferred Tax Liability": { kind: "liability", normal: "credit", place: "long-term-liability" },
  "Common Stock": { kind: "equity", normal: "credit", place: "stock" },
  Dividends: { kind: "equity", normal: "debit", place: "dividends" },
  "Sales Revenue": { kind: "revenue", normal: "credit", place: "revenue" },
  "Contract Revenue": { kind: "revenue", normal: "credit", place: "revenue" },
  "Service Revenue": { kind: "revenue", normal: "credit", place: "revenue" },
  "Cost of Goods Sold": { kind: "expense", normal: "debit", place: "cost-of-sales" },
  "Wages Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Utilities Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Insurance Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Depreciation Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Operating Lease Cost": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Amortization Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Interest Expense": { kind: "expense", normal: "debit", place: "other-expense" },
  "Income Tax Expense": { kind: "expense", normal: "debit", place: "income-tax" },
};

type Posting = [account: string, cents: number];

interface Txn {
  month: number;
  day: number;
  memo: string;
  /** Tags written on the entry: a cash flow section where an entry's accounts don't make it plain, or `adjusting`. */
  tags?: string[];
  /** The cash flow section by the transaction's economic nature, for the expected statements. */
  activity: Section;
  /**
   * For a transaction with operating cash, its class on a statement of cash
   * flows by the direct method, by what the cash was received or paid for.
   */
  direct?: DirectClass;
  dr: Posting[];
  cr: Posting[];
  /** A lease commencement: the lease liability taken on for the right-of-use asset, disclosed as a noncash activity. */
  noncash?: number;
}

const YEAR = 2027;
const $ = (dollars: number) => Math.round(dollars * 100);
const pad2 = (n: number) => String(n).padStart(2, "0");
const DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const lastDay = (month: number) => DAYS_IN[month - 1]!;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (month: number) => new Date(Date.UTC(YEAR, month - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
const isoOf = (month: number, day: number) => `${YEAR}-${pad2(month)}-${pad2(day)}`;

/** "1,234.56" or "-200.00" (as the other generators write figures) to cents. */
function cents(dollars: string): number {
  const negative = dollars.startsWith("-") || dollars.startsWith("(");
  const [whole, frac = "00"] = dollars.replace(/[-,()]/g, "").split(".");
  const value = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return negative ? -value : value;
}

/** Cents as the shorthand writes them: 10,000 or 1,234.56. */
function money(c: number): string {
  const whole = Math.floor(c / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return c % 100 ? `${whole}.${pad2(c % 100)}` : whole;
}

/** Cents as the expected figures write them: always two decimals, a minus sign if negative. */
function dollars(c: number): string {
  const text = money(Math.abs(c));
  return (c < 0 ? "-" : "") + (text.includes(".") ? text : `${text}.00`);
}

/** A small seeded generator, so the book comes out the same every run. */
function seeded(seed: number) {
  let state = seed;
  return (min: number, max: number) => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return min + (state % (max - min + 1));
  };
}

// ---------------------------------------------------------------------------
// The instruments, as the other generators take them.

const WORKSHOP: LeaseSpec = {
  name: "Workshop on Foundry Road",
  payment: $(4_500),
  frequency: "monthly",
  timing: "advance",
  escalation: 300,
  term: 60,
  termText: "5 years",
  rate: 600,
  from: `${YEAR}-01-01`,
  fairValue: $(1_200_000),
  life: 480,
  lifeText: "40 years",
  note: "",
  source: "",
};

const TRUCK: LeaseSpec = {
  name: "Flatbed truck",
  payment: $(1_450),
  frequency: "monthly",
  timing: "arrears",
  term: 48,
  termText: "48 months",
  rate: 700,
  from: `${YEAR}-03-01`,
  fairValue: $(62_000),
  life: 72,
  lifeText: "6 years",
  note: "",
  source: "",
};

const BOND: BondSpec = {
  name: "Series A notes",
  face: $(200_000),
  coupon: 600,
  yield: 700,
  term: 60,
  perYear: 2,
  from: `${YEAR}-01-01`,
  note: "",
};

const MACHINE = { name: "CNC plasma table", cost: $(84_000), lifeMonths: 84, from: `${YEAR}-04-01` };
/** MACRS percentages for 7-year property, half-year convention, in basis points. */
const MACRS_7 = [1429, 2449, 1749, 1249, 893, 892, 893, 446];
const ASSET_LINE = `asset "${MACHINE.name}" account Equipment cost ${money(MACHINE.cost)} salvage 0 life ${MACHINE.lifeMonths / 12} years method straight-line from ${MACHINE.from}`;
/** Pretax income the company projects for 2028 to 2034, for the deferred tax block; 2027's comes from the book. */
const PROJECTED = [$(150_000), $(160_000), $(170_000), $(175_000), $(180_000), $(185_000), $(190_000)];

interface ContractBook {
  spec: ContractSpec;
  /** The revenue account of each obligation, in line order. */
  revenue: string[];
  asset: string;
  liability: string;
  /** Lines naming the balance accounts, when they aren't the defaults. */
  accountLines: string[];
}

const GANTRY: ContractBook = {
  spec: {
    name: "Dockside gantry",
    price: $(96_000),
    from: `${YEAR}-02-01`,
    obligations: [
      { name: "Gantry", ssp: $(90_000), at: `${YEAR}-06-30` },
      { name: "Installation", ssp: $(12_000), over: [`${YEAR}-07-01`, `${YEAR}-07-31`] },
      { name: "Maintenance", ssp: $(6_000), over: [`${YEAR}-08-01`, `${YEAR + 1}-07-31`] },
    ],
    variables: [],
    bills: [
      [$(30_000), `${YEAR}-02-01`],
      [$(50_000), `${YEAR}-06-30`],
      [$(16_000), `${YEAR}-08-01`],
    ],
    collects: [
      [$(30_000), `${YEAR}-02-10`],
      [$(50_000), `${YEAR}-07-20`],
      [$(16_000), `${YEAR}-08-25`],
    ],
    note: "",
  },
  revenue: ["Contract Revenue", "Contract Revenue", "Service Revenue"],
  asset: "Contract Asset",
  liability: "Contract Liability",
  accountLines: [],
};

const STAIRS: ContractBook = {
  spec: {
    name: "Mill stairs and railings",
    price: $(38_000),
    from: `${YEAR}-09-01`,
    obligations: [
      {
        name: "Stairs and railings",
        ssp: $(40_000),
        progress: [
          [2500, `${YEAR}-09-30`],
          [6000, `${YEAR}-10-31`],
          [10_000, `${YEAR}-11-30`],
        ],
      },
    ],
    variables: [{ name: "Early finish bonus", outcomes: [[$(2_000), 7000]] }],
    bills: [
      [$(19_000), `${YEAR}-10-01`],
      [$(21_000), `${YEAR}-12-15`],
    ],
    collects: [[$(19_000), `${YEAR}-10-20`]],
    note: "",
  },
  revenue: ["Contract Revenue"],
  asset: "Unbilled Receivables",
  liability: "Customer Deposits",
  accountLines: ['contract-asset "Unbilled Receivables"', 'contract-liability "Customer Deposits"'],
};

const CONTRACTS = [GANTRY, STAIRS];

/** The contract block as the shorthand writes it, with each obligation's revenue account. */
function contractBlock(c: ContractBook): string[] {
  const s = c.spec;
  const percent = (bp: number) => `${bp / 100}%`;
  const lines = [`contract "${s.name}" price ${money(s.price)} from ${s.from}`];
  s.obligations.forEach((o, i) => {
    const when = o.at ? `at ${o.at}` : o.over ? `over ${o.over[0]}..${o.over[1]}` : `progress ${o.progress!.map(([bp, d]) => `${percent(bp)} at ${d}`).join(", ")}`;
    lines.push(`obligation "${o.name}" ssp ${money(o.ssp as number)} ${when} account "${c.revenue[i]}"`);
  });
  for (const v of s.variables) lines.push(`variable "${v.name}" ${v.outcomes.map(([c2, bp]) => `${money(c2)} ${percent(bp)}`).join(" ")}`);
  for (const [c2, d] of s.bills) lines.push(`bill ${money(c2)} on ${d}`);
  for (const [c2, d] of s.collects) lines.push(`collect ${money(c2)} on ${d}`);
  lines.push(...c.accountLines);
  return lines;
}

// ---------------------------------------------------------------------------
// The year's transactions.

interface Built {
  txns: Txn[];
  taxCase: CaseSpec;
}

function build(): Built {
  const rand = seeded(YEAR);
  const byMonth: Txn[][] = Array.from({ length: 13 }, () => []);
  const add = (t: Txn) => byMonth[t.month]!.push(t);

  // Opening the business.
  add({ month: 1, day: 1, memo: "Owners invest cash", tags: ["financing"], activity: "financing", dr: [["Cash", $(120_000)]], cr: [["Common Stock", $(120_000)]] });
  const bond = bondFigures(BOND);
  const price = cents(bond.price);
  add({
    month: 1,
    day: 1,
    memo: "Issue the Series A notes",
    tags: ["financing"],
    activity: "financing",
    dr: [
      ["Cash", price],
      ["Discount on Bonds Payable", BOND.face - price],
    ],
    cr: [["Bonds Payable", BOND.face]],
  });

  // The workshop: an operating lease paid on the 1st of each month. Each month end records the
  // month's single cost, the right-of-use asset's amortisation and the liability's accretion.
  const workshop = leaseFigures(WORKSHOP);
  const firstPayment = cents(workshop.yearPayments[0]!);
  add({
    month: 1,
    day: 1,
    memo: "Commence the workshop lease and pay January's rent",
    tags: ["operating"],
    activity: "operating",
    // An operating lease's payments are operating activities (ASC 842-20-45-5(c)), on a line of their own.
    direct: "operating-leases",
    noncash: cents(workshop.liability),
    dr: [["Operating Lease Right-of-Use Asset", cents(workshop.rightOfUse)]],
    cr: [
      ["Operating Lease Liability", cents(workshop.liability)],
      ["Cash", firstPayment],
    ],
  });
  for (let m = 1; m <= 12; m++) {
    const row = workshop.rows[m - 1]!;
    add({
      month: m,
      day: lastDay(m),
      memo: `Workshop lease cost for ${monthName(m)}`,
      tags: ["adjusting"],
      activity: "operating",
      dr: [["Operating Lease Cost", cents(row.expense)]],
      cr: [
        ["Operating Lease Right-of-Use Asset", cents(row.amortization)],
        ["Operating Lease Liability", cents(row.interest)],
      ],
    });
    // The payment at the end of the period is next month's rent, paid on the 1st.
    if (m < 12) {
      add({ month: m + 1, day: 1, memo: `Pay ${monthName(m + 1)}'s workshop rent`, tags: ["operating"], activity: "operating", direct: "operating-leases", dr: [["Operating Lease Liability", cents(row.payment)]], cr: [["Cash", cents(row.payment)]] });
    }
  }

  // The truck: a finance lease from 1 March, paid monthly in arrears. Each month end accrues the
  // interest on the liability and amortises the asset; the payment on the 1st settles the interest
  // (operating) and repays principal (financing).
  const truck = leaseFigures(TRUCK);
  const truckStart = +TRUCK.from.slice(5, 7);
  add({
    month: truckStart,
    day: 1,
    memo: "Commence the flatbed truck lease",
    activity: "financing",
    noncash: cents(truck.liability),
    dr: [["Finance Lease Right-of-Use Asset", cents(truck.rightOfUse)]],
    cr: [["Finance Lease Liability", cents(truck.liability)]],
  });
  for (let m = truckStart; m <= 12; m++) {
    const row = truck.rows[m - truckStart]!;
    add({ month: m, day: lastDay(m), memo: `Interest on the truck lease for ${monthName(m)}`, tags: ["adjusting"], activity: "operating", dr: [["Interest Expense", cents(row.interest)]], cr: [["Finance Lease Liability", cents(row.interest)]] });
    add({ month: m, day: lastDay(m), memo: `Amortize the truck for ${monthName(m)}`, tags: ["adjusting"], activity: "operating", dr: [["Amortization Expense", cents(row.amortization)]], cr: [["Finance Lease Right-of-Use Asset", cents(row.amortization)]] });
    if (m < 12) {
      const interest = cents(row.interest);
      const principal = cents(row.payment) - interest;
      add({ month: m + 1, day: 1, memo: "Pay interest on the truck lease", tags: ["operating"], activity: "operating", direct: "interest-paid", dr: [["Finance Lease Liability", interest]], cr: [["Cash", interest]] });
      add({ month: m + 1, day: 1, memo: "Pay down the truck lease", tags: ["financing"], activity: "financing", dr: [["Finance Lease Liability", principal]], cr: [["Cash", principal]] });
    }
  }

  // The bonds: the July coupon, and the second half year's interest accrued at the year end.
  const [first, second] = bond.rows;
  add({
    month: 7,
    day: 1,
    memo: "Pay the Series A coupon",
    tags: ["operating"],
    activity: "operating",
    direct: "interest-paid",
    dr: [["Interest Expense", cents(first!.interest)]],
    cr: [
      ["Discount on Bonds Payable", cents(first!.amortization)],
      ["Cash", cents(first!.coupon)],
    ],
  });
  add({
    month: 12,
    day: 31,
    memo: "Accrue interest on the Series A notes",
    tags: ["adjusting"],
    activity: "operating",
    dr: [["Interest Expense", cents(second!.interest)]],
    cr: [
      ["Discount on Bonds Payable", cents(second!.amortization)],
      ["Interest Payable", cents(second!.coupon)],
    ],
  });

  // The plasma table, depreciated straight-line from its first month, which counts in full. The
  // book's period is the calendar year, so that is the fiscal year: this year takes the cost times
  // its months over the life, rounded to the cent, and each month takes that over the months
  // rounded down, with the cents in December.
  const machineMonth = +MACHINE.from.slice(5, 7);
  add({ month: machineMonth, day: 1, memo: "Buy a CNC plasma table", tags: ["investing"], activity: "investing", dr: [["Equipment", MACHINE.cost]], cr: [["Cash", MACHINE.cost]] });
  const machineMonths = 12 - machineMonth + 1;
  const machineYear = Math.round((MACHINE.cost * machineMonths) / MACHINE.lifeMonths);
  const monthly = Math.floor(machineYear / machineMonths);
  for (let m = machineMonth; m <= 12; m++) {
    const amount = m === 12 ? machineYear - monthly * (machineMonths - 1) : monthly;
    add({ month: m, day: lastDay(m), memo: "Depreciate the plasma table", tags: ["adjusting"], activity: "operating", dr: [["Depreciation Expense", amount]], cr: [["Accumulated Depreciation, Equipment", amount]] });
  }

  // The gantry: billed for a deposit, delivered at the end of June, installed in July, then a year
  // of maintenance recognised by days and recorded at each month end.
  const gantry = contractFigures(GANTRY.spec);
  const at = (figures: typeof gantry, date: string) => figures.positions.find((p) => p.date === date)!;
  const alloc = gantry.obligations.map((o) => cents(o.allocated));
  add({ month: 2, day: 1, memo: "Bill the gantry deposit", activity: "operating", dr: [["Accounts Receivable", $(30_000)]], cr: [["Contract Liability", $(30_000)]] });
  add({ month: 2, day: 10, memo: "Collect the gantry deposit", activity: "operating", direct: "customers", dr: [["Cash", $(30_000)]], cr: [["Accounts Receivable", $(30_000)]] });
  add({ month: 3, day: 10, memo: "Steel and parts for the gantry, on account", activity: "operating", dr: [["Inventory", $(36_000)]], cr: [["Accounts Payable", $(36_000)]] });
  add({ month: 4, day: 10, memo: "Pay for the gantry steel", activity: "operating", direct: "suppliers", dr: [["Accounts Payable", $(36_000)]], cr: [["Cash", $(36_000)]] });
  add({ month: 6, day: 30, memo: "Bill the gantry on delivery", activity: "operating", dr: [["Accounts Receivable", $(50_000)]], cr: [["Contract Liability", $(50_000)]] });
  add({ month: 6, day: 30, memo: "Deliver the gantry", activity: "operating", dr: [["Contract Liability", alloc[0]!]], cr: [["Contract Revenue", alloc[0]!]] });
  add({ month: 6, day: 30, memo: "Cost of the gantry", activity: "operating", dr: [["Cost of Goods Sold", $(36_000)]], cr: [["Inventory", $(36_000)]] });
  add({ month: 7, day: 20, memo: "Collect the delivery bill", activity: "operating", direct: "customers", dr: [["Cash", $(50_000)]], cr: [["Accounts Receivable", $(50_000)]] });
  add({ month: 7, day: 31, memo: "Gantry installed", tags: ["adjusting"], activity: "operating", dr: [["Contract Asset", alloc[1]!]], cr: [["Contract Revenue", alloc[1]!]] });
  add({
    month: 8,
    day: 1,
    memo: "Bill the installation and the year's maintenance",
    activity: "operating",
    dr: [["Accounts Receivable", $(16_000)]],
    cr: [
      ["Contract Asset", alloc[1]!],
      ["Contract Liability", $(16_000) - alloc[1]!],
    ],
  });
  add({ month: 8, day: 25, memo: "Collect the maintenance bill", activity: "operating", direct: "customers", dr: [["Cash", $(16_000)]], cr: [["Accounts Receivable", $(16_000)]] });
  for (let m = 8; m <= 12; m++) {
    const done = cents(at(gantry, isoOf(m, lastDay(m))).byObligation[2]!) - (m === 8 ? 0 : cents(at(gantry, isoOf(m - 1, lastDay(m - 1))).byObligation[2]!));
    add({ month: m, day: lastDay(m), memo: `Gantry maintenance for ${monthName(m)}`, tags: ["adjusting"], activity: "operating", dr: [["Contract Liability", done]], cr: [["Service Revenue", done]] });
  }

  // The stairs, measured by progress at each month end, with the bonus in the final bill.
  const stairs = contractFigures(STAIRS.spec);
  const stairsTo = (m: number) => cents(at(stairs, isoOf(m, lastDay(m))).revenue);
  add({ month: 9, day: 3, memo: "Steel for the mill stairs, on account", activity: "operating", dr: [["Inventory", $(14_000)]], cr: [["Accounts Payable", $(14_000)]] });
  add({ month: 9, day: 30, memo: "Mill stairs, a quarter done", tags: ["adjusting"], activity: "operating", dr: [["Unbilled Receivables", stairsTo(9)]], cr: [["Contract Revenue", stairsTo(9)]] });
  add({
    month: 10,
    day: 1,
    memo: "Bill the first half of the mill stairs",
    activity: "operating",
    dr: [["Accounts Receivable", $(19_000)]],
    cr: [
      ["Unbilled Receivables", stairsTo(9)],
      ["Customer Deposits", $(19_000) - stairsTo(9)],
    ],
  });
  add({ month: 10, day: 18, memo: "Pay for the stairs steel", activity: "operating", direct: "suppliers", dr: [["Accounts Payable", $(14_000)]], cr: [["Cash", $(14_000)]] });
  add({ month: 10, day: 20, memo: "Collect the first stairs bill", activity: "operating", direct: "customers", dr: [["Cash", $(19_000)]], cr: [["Accounts Receivable", $(19_000)]] });
  const october = stairsTo(10) - stairsTo(9);
  const deposit = $(19_000) - stairsTo(9);
  add({
    month: 10,
    day: 31,
    memo: "Mill stairs, 60% done",
    tags: ["adjusting"],
    activity: "operating",
    dr: [
      ["Customer Deposits", deposit],
      ["Unbilled Receivables", october - deposit],
    ],
    cr: [["Contract Revenue", october]],
  });
  add({ month: 11, day: 30, memo: "Mill stairs finished early", tags: ["adjusting"], activity: "operating", dr: [["Unbilled Receivables", stairsTo(11) - stairsTo(10)]], cr: [["Contract Revenue", stairsTo(11) - stairsTo(10)]] });
  add({ month: 11, day: 30, memo: "Cost of the mill stairs", activity: "operating", dr: [["Cost of Goods Sold", $(14_000)]], cr: [["Inventory", $(14_000)]] });
  add({ month: 12, day: 15, memo: "Bill the rest of the mill stairs, with the bonus", activity: "operating", dr: [["Accounts Receivable", $(21_000)]], cr: [["Unbilled Receivables", $(21_000)]] });

  // The everyday job shop: steel on account, paid the next month; jobs billed twice a month and
  // collected within the month after; wages, utilities and insurance.
  add({ month: 1, day: 4, memo: "Insure the shop for a year", activity: "operating", direct: "suppliers", dr: [["Prepaid Insurance", $(7_200)]], cr: [["Cash", $(7_200)]] });
  let steelOwed = 0;
  let lateBill = 0;
  let inventory = 0;
  for (let m = 1; m <= 12; m++) {
    const steel = $(rand(15_000, 21_000));
    add({ month: m, day: 5, memo: "Steel and consumables on account", activity: "operating", dr: [["Inventory", steel]], cr: [["Accounts Payable", steel]] });
    inventory += steel;
    const early = $(rand(21_000, 31_000));
    const late = $(rand(21_000, 31_000));
    add({ month: m, day: 8, memo: "Bill shop jobs", activity: "operating", dr: [["Accounts Receivable", early]], cr: [["Sales Revenue", early]] });
    add({ month: m, day: 15, memo: "Pay wages for the first half", activity: "operating", direct: "employees", dr: [["Wages Expense", $(9_800)]], cr: [["Cash", $(9_800)]] });
    if (steelOwed) add({ month: m, day: 18, memo: `Pay ${monthName(m - 1)}'s steel bill`, activity: "operating", direct: "suppliers", dr: [["Accounts Payable", steelOwed]], cr: [["Cash", steelOwed]] });
    steelOwed = steel;
    add({ month: m, day: 20, memo: "Customers pay for jobs", activity: "operating", direct: "customers", dr: [["Cash", lateBill + early]], cr: [["Accounts Receivable", lateBill + early]] });
    add({ month: m, day: 22, memo: "Bill shop jobs", activity: "operating", dr: [["Accounts Receivable", late]], cr: [["Sales Revenue", late]] });
    lateBill = late;
    const power = rand(160_000, 260_000);
    add({ month: m, day: 25, memo: "Pay the electricity and gas", activity: "operating", direct: "suppliers", dr: [["Utilities Expense", power]], cr: [["Cash", power]] });
    add({ month: m, day: lastDay(m) - 1, memo: "Pay wages for the second half", activity: "operating", direct: "employees", dr: [["Wages Expense", $(9_800)]], cr: [["Cash", $(9_800)]] });
    const used = Math.min($(rand(13_000, 19_000)), inventory - $(2_000));
    inventory -= used;
    add({ month: m, day: lastDay(m), memo: `Steel and consumables used in ${monthName(m)}`, tags: ["adjusting"], activity: "operating", dr: [["Cost of Goods Sold", used]], cr: [["Inventory", used]] });
    add({ month: m, day: lastDay(m), memo: "One month of insurance", tags: ["adjusting"], activity: "operating", dr: [["Insurance Expense", $(600)]], cr: [["Prepaid Insurance", $(600)]] });
  }
  add({ month: 12, day: 20, memo: "Pay a dividend", tags: ["financing"], activity: "financing", dr: [["Dividends", $(12_000)]], cr: [["Cash", $(12_000)]] });

  // Each month in date order; entries on the same day keep the order they were added in.
  const txns = byMonth.flatMap((list) => [...list].sort((a, b) => a.day - b.day));

  // Income taxes: pretax income from the entries above, and the deferred tax on the plasma table.
  const signed = (kind: Kind) =>
    txns.reduce((sum, t) => sum + [...t.dr.map(([a, c]) => [a, c] as Posting), ...t.cr.map(([a, c]) => [a, -c] as Posting)].reduce((s, [a, c]) => (ACCOUNTS[a]!.kind === kind ? s + c : s), 0), 0);
  const pretax = -signed("revenue") - signed("expense");
  const taxCase: CaseSpec = {
    id: "Copperline",
    name: "Copperline Fabrication",
    note: "",
    first: YEAR,
    last: YEAR + 7,
    pretax: [pretax, ...PROJECTED],
    rates: [{ bp: 2100 }],
    differences: [
      {
        kind: "linked",
        name: MACHINE.name,
        assetLine: ASSET_LINE,
        cost: MACHINE.cost,
        lifeMonths: MACHINE.lifeMonths,
        inService: [YEAR, machineMonth],
        method: "macrs 7-year",
        percentages: MACRS_7,
      },
    ],
    nondeductible: [],
    taxExempt: [],
  };
  const tax = taxFigures(taxCase).years[0]!;
  txns.push({
    month: 12,
    day: 31,
    memo: "Income taxes for the year",
    tags: ["adjusting"],
    activity: "operating",
    dr: [["Income Tax Expense", cents(tax.total)]],
    cr: [
      ["Income Taxes Payable", cents(tax.currentTax)],
      ["Deferred Tax Liability", cents(tax.liability)],
    ],
  });
  return { txns, taxCase };
}

// ---------------------------------------------------------------------------
// The shorthand.

const NAME = "Copperline Fabrication";
const SLUG = `copperline-fabrication-${YEAR}`;
const INTRO =
  "A metal fabricator's first year: owners' cash and five-year bonds, an operating lease on its workshop and a finance lease on a truck, a plasma table depreciated straight-line for the books and by MACRS for tax, everyday shop jobs, and two customer contracts, a dockside gantry with installation and maintenance and mill stairs measured by progress.";

function writeShorthand(b: Built): string {
  const out: string[] = [
    `# ${NAME}, ${YEAR}`,
    `# ${INTRO}`,
    `book "${NAME}" period ${YEAR}-01-01..${YEAR}-12-31`,
    'account "Contract Revenue" revenue',
    'account "Unbilled Receivables" asset',
    'account "Customer Deposits" liability',
    ASSET_LINE,
    leaseLine(WORKSHOP),
    leaseLine(TRUCK),
    bondLine(BOND),
    "",
  ];
  for (const t of b.txns) {
    const date = `${MONTHS[t.month - 1]} ${t.day}`.padEnd(6);
    const tags = t.tags?.length ? `   [${t.tags.join(", ")}]` : "";
    out.push(`${date} ${t.memo}${tags}`);
    const width = Math.max(...[...t.dr, ...t.cr].map(([a]) => a.length)) + 4;
    for (const [account, c] of t.dr) out.push(`  ${account.padEnd(width)}${money(c).padStart(10)}`);
    for (const [account, c] of t.cr) out.push(`      ${account.padEnd(width)}${" ".repeat(10)}${money(c).padStart(10)}`);
    out.push("");
  }
  const amount = (c: number) => money(c);
  out.push(
    `deferred-tax "${NAME}" years ${b.taxCase.first}..${b.taxCase.last}`,
    `pretax-income book ${PROJECTED.map(amount).join(" ")}`,
    "rate 21%",
    `depreciation "${MACHINE.name}" tax macrs 7-year`,
    "show deferred-tax",
    "",
  );
  for (const c of CONTRACTS) out.push(...contractBlock(c), `show contract: ${c.spec.name}`, "");
  out.push(`show lease: ${WORKSHOP.name}`, `show lease: ${TRUCK.name}`, `show bond: ${BOND.name}`, "show cash-flow");
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// The expected figures, with plain sums.

export interface CopperlineExpected {
  book: string;
  period: { start: string; end: string };
  entries: number;
  /** Closing balance of every account used, on its normal side; a minus sign means an abnormal balance. */
  balances: Record<string, string>;
  trialBalance: { debits: string; credits: string; rows: Record<string, { debit: string } | { credit: string }> };
  equation: { assets: string; liabilities: string; equity: string; netIncome: string };
  incomeStatement: {
    revenue: string;
    costOfSales: string;
    grossProfit: string;
    operatingExpenses: string;
    operatingIncome: string;
    otherRevenue: string;
    otherExpenses: string;
    incomeBeforeTaxes: string;
    incomeTaxes: string;
    netIncome: string;
  };
  retainedEarnings: { beginning: string; netIncome: string; dividends: string; ending: string };
  balanceSheet: {
    currentAssets: string;
    propertyPlantEquipment: string;
    otherAssets: string;
    totalAssets: string;
    currentLiabilities: string;
    longTermLiabilities: string;
    totalLiabilities: string;
    contributedCapital: string;
    retainedEarnings: string;
    totalEquity: string;
    totalLiabilitiesAndEquity: string;
  };
  cashFlow: {
    operating: string;
    investing: string;
    financing: string;
    netChange: string;
    beginningCash: string;
    endingCash: string;
    indirect: {
      netIncome: string;
      /** Noncash items in net income, as an accountant lists them, with their total. */
      depreciation: string;
      rightOfUseAmortization: string;
      bondDiscountAmortization: string;
      deferredIncomeTaxes: string;
      /** The operating lease: its cost less the cash paid, the noncash part of its single lease cost. */
      operatingLease: string;
      /** Interest the finance lease accrued into its liability, a noncash expense. */
      financeLeaseInterestAdded: string;
      /** Interest paid out of the liability: the year's payments settle the interest accrued before them, all but December's, which next year's first payment settles. */
      financeLeaseInterestPaid: string;
      adjustments: string;
      /** Change in each current asset other than cash, from operating activities, as its effect on cash. */
      currentAssets: Record<string, string>;
      /** Change in each current liability, from operating activities, as its effect on cash. */
      currentLiabilities: Record<string, string>;
      operating: string;
    };
    /** Activities settled without cash: each lease commencement, at the lease liability. */
    nonCash: { date: string; memo: string; amount: string }[];
    /** Disclosed with the indirect method: the interest and the income taxes paid in the year, as positive figures. */
    supplemental: { interestPaid: string; incomeTaxesPaid: string };
    /**
     * The operating section by the direct method: each class's cash and how
     * many entries are in it, in statement order, with cash paid to
     * suppliers and to employees as one class.
     */
    direct: Record<string, { amount: string; entries: number }>;
  };
  leases: {
    name: string;
    type: "finance" | "operating";
    liability: string;
    rightOfUse: string;
    /** What the year records: interest or accretion, cash paid, amortisation and the expense or single cost. */
    year: { interest: string; paid: string; amortization: string; expense: string };
    /**
     * The liability at the year end, with the payment due the next day; the part of it the next 12
     * months' payments repay, which the balance sheet shows under current liabilities (the rest stays
     * long-term); and the right-of-use asset.
     */
    atYearEnd: { liability: string; current: string; asset: string };
  }[];
  bond: { name: string; price: string; discount: string; effectiveRate: string; year: { interest: string; couponsPaid: string; amortization: string }; atYearEnd: { carrying: string; interestPayable: string } };
  deferredTax: {
    pretaxIncome: string;
    bookDepreciation: string;
    taxDepreciation: string;
    temporaryDifference: string;
    taxableIncome: string;
    currentTax: string;
    deferredTaxLiability: string;
    deferredTaxExpense: string;
    totalTaxExpense: string;
    effectiveRate: string;
  };
  contracts: {
    name: string;
    transactionPrice: string;
    obligations: { name: string; allocated: string; recognizedThisYear: string }[];
    atYearEnd: { revenue: string; billed: string; collected: string; receivable: string; contractAsset: string; contractLiability: string };
  }[];
}

function expectedFor(b: Built): CopperlineExpected {
  const net = new Map<string, number>();
  for (const t of b.txns) {
    const dr = t.dr.reduce((s, [, c]) => s + c, 0);
    const cr = t.cr.reduce((s, [, c]) => s + c, 0);
    if (dr !== cr) throw new Error(`${t.memo}: debits ${dr} don't equal credits ${cr}`);
    for (const [a, c] of t.dr) net.set(a, (net.get(a) ?? 0) + c);
    for (const [a, c] of t.cr) net.set(a, (net.get(a) ?? 0) - c);
    for (const [a] of [...t.dr, ...t.cr]) if (!ACCOUNTS[a]) throw new Error(`Unknown account: ${a}`);
  }

  const balances: Record<string, string> = {};
  const rows: CopperlineExpected["trialBalance"]["rows"] = {};
  const totals = { asset: 0, liability: 0, equity: 0, revenue: 0, expense: 0 };
  const byPlace = new Map<Place, number>();
  let debits = 0;
  let credits = 0;
  for (const [account, { kind, normal, place }] of Object.entries(ACCOUNTS)) {
    if (!net.has(account)) continue;
    const n = net.get(account)!;
    balances[account] = dollars(normal === "debit" ? n : -n);
    if (n > 0) {
      debits += n;
      rows[account] = { debit: dollars(n) };
    } else if (n < 0) {
      credits -= n;
      rows[account] = { credit: dollars(-n) };
    }
    const signedBalance = kind === "asset" || kind === "expense" ? n : -n;
    totals[kind] += signedBalance;
    byPlace.set(place, (byPlace.get(place) ?? 0) + signedBalance);
  }
  const at = (place: Place) => byPlace.get(place) ?? 0;
  const netIncome = totals.revenue - totals.expense;
  const grossProfit = at("revenue") - at("cost-of-sales");
  const operatingIncome = grossProfit - at("operating-expense");
  const incomeBeforeTaxes = operatingIncome - at("other-expense");
  if (incomeBeforeTaxes - at("income-tax") !== netIncome) throw new Error("The income statement doesn't reach net income");
  const dividends = at("dividends") === 0 ? 0 : -at("dividends");
  const endingRE = netIncome - dividends;
  const currentAssets = at("cash") + at("current-asset");
  const totalAssets = currentAssets + at("property-plant-equipment") + at("other-asset");
  const totalLiabilities = at("current-liability") + at("long-term-liability");
  const totalEquity = at("stock") + endingRE;
  if (totalAssets !== totalLiabilities + totalEquity) throw new Error("The balance sheet doesn't balance");

  // Cash flow, direct: each transaction's cash in its activity.
  const cashOf = (t: Txn) => t.dr.filter(([a]) => a === "Cash").reduce((s, [, c]) => s + c, 0) - t.cr.filter(([a]) => a === "Cash").reduce((s, [, c]) => s + c, 0);
  const flows: Record<Section, number> = { operating: 0, investing: 0, financing: 0 };
  let running = 0;
  for (const t of b.txns) {
    flows[t.activity] += cashOf(t);
    running += cashOf(t);
    if (running < 0) throw new Error(`Cash goes below zero at ${t.memo}`);
  }
  const netChange = flows.operating + flows.investing + flows.financing;
  if (netChange !== at("cash")) throw new Error("The cash flows don't reach the cash balance");

  // Direct method: each transaction's operating cash in the class written down with it.
  const byClass = new Map<string, { cents: number; entries: number }>();
  for (const t of b.txns) {
    if (t.activity !== "operating" || cashOf(t) === 0) continue;
    if (!t.direct) throw new Error(`${t.memo}: operating cash needs its direct method class`);
    const received = t.direct === "customers" || t.direct === "interest-and-dividends-received" || t.direct === "other-receipts";
    if (received !== cashOf(t) > 0) throw new Error(`${t.memo}: ${t.direct} doesn't fit cash ${cashOf(t) > 0 ? "received" : "paid"}`);
    const line = t.direct === "suppliers" || t.direct === "employees" ? "suppliers-and-employees" : t.direct;
    const was = byClass.get(line) ?? { cents: 0, entries: 0 };
    byClass.set(line, { cents: was.cents + cashOf(t), entries: was.entries + 1 });
  }
  if ([...byClass.values()].reduce((sum, c) => sum + c.cents, 0) !== flows.operating) throw new Error("The direct method's classes don't add up to the operating total");
  const direct = Object.fromEntries(DIRECT_ORDER.filter((c) => byClass.has(c)).map((c) => [c, { amount: dollars(byClass.get(c)!.cents), entries: byClass.get(c)!.entries }]));

  // Indirect: net income, the noncash items in it, and the change in each current account from operating activities.
  const change = new Map<string, number>();
  for (const t of b.txns) {
    if (t.activity !== "operating") continue;
    for (const [a, c] of t.dr) change.set(a, (change.get(a) ?? 0) + c);
    for (const [a, c] of t.cr) change.set(a, (change.get(a) ?? 0) - c);
  }
  const workingCapital = (place: Place) => {
    const out: Record<string, string> = {};
    let sum = 0;
    for (const [account, info] of Object.entries(ACCOUNTS)) {
      const debitIncrease = change.get(account) ?? 0;
      if (info.place !== place || debitIncrease === 0) continue;
      out[account] = dollars(-debitIncrease);
      sum -= debitIncrease;
    }
    return { out, sum };
  };
  const ca = workingCapital("current-asset");
  const cl = workingCapital("current-liability");
  const posted = (account: string, side: "dr" | "cr", memo?: RegExp) =>
    b.txns.filter((t) => !memo || memo.test(t.memo)).reduce((s, t) => s + t[side].filter(([a]) => a === account).reduce((x, [, c]) => x + c, 0), 0);
  const depreciation = posted("Depreciation Expense", "dr");
  const rightOfUseAmortization = posted("Amortization Expense", "dr");
  const bondDiscountAmortization = posted("Discount on Bonds Payable", "cr");
  const deferredIncomeTaxes = posted("Deferred Tax Liability", "cr");
  const operatingLease = posted("Operating Lease Cost", "dr") - posted("Operating Lease Liability", "dr") - b.txns.filter((t) => /workshop lease and pay/.test(t.memo)).reduce((s, t) => s - cashOf(t), 0);
  const financeLeaseInterestAdded = posted("Interest Expense", "dr", /truck lease/);
  const financeLeaseInterestPaid = posted("Finance Lease Liability", "dr", /^Pay interest on the truck lease/);
  const adjustments = depreciation + rightOfUseAmortization + bondDiscountAmortization + deferredIncomeTaxes + operatingLease + financeLeaseInterestAdded - financeLeaseInterestPaid;
  const indirectOperating = netIncome + adjustments + ca.sum + cl.sum;
  if (indirectOperating !== flows.operating) throw new Error(`The indirect method reaches ${indirectOperating}, not the direct method's ${flows.operating}`);

  // The instruments' own figures for the year.
  const leases = [WORKSHOP, TRUCK].map((spec) => {
    const f = leaseFigures(spec);
    const start = +spec.from.slice(5, 7);
    const yearRows = f.rows.slice(0, 13 - start);
    const sum = (key: "interest" | "amortization" | "expense") => yearRows.reduce((s, r) => s + cents(r[key]), 0);
    const paidAtStart = spec.timing === "advance" ? cents(f.yearPayments[0]!) : 0;
    // Every period's payment but the last, which falls due on 1 January.
    const paid = paidAtStart + yearRows.slice(0, -1).reduce((s, r) => s + cents(r.payment), 0);
    const last = yearRows[yearRows.length - 1]!;
    // The current portion: what the 12 payments due in the next year repay of what is owed at the
    // year end. Each repays its amount less the interest of the period it ends, which accrues after
    // the year end, except the first: on 1 January it ends December, whose interest is already in the
    // liability (accrued into it at the month end), so all of it counts.
    const due = f.rows.filter((r) => r.date > `${YEAR}-12-31` && r.date <= `${YEAR + 1}-12-31`);
    if (due.length !== 12 || due[0] !== last) throw new Error(`${spec.name}: expected 12 monthly payments in ${YEAR + 1}, the first settling December`);
    const current = due.reduce((s, r) => s + cents(r.payment) - cents(r.interest), 0) + cents(last.interest);
    return {
      name: spec.name,
      type: f.type,
      liability: f.liability,
      rightOfUse: f.rightOfUse,
      year: { interest: dollars(sum("interest")), paid: dollars(paid), amortization: dollars(sum("amortization")), expense: dollars(sum("expense")) },
      // The last period's payment falls due on 1 January, so it is still owed at the year end.
      atYearEnd: { liability: dollars(cents(last.closing) + cents(last.payment)), current: dollars(current), asset: last.asset },
      current,
    };
  });
  // Shown apart on the balance sheet: moved from long-term to current liabilities, with total liabilities unchanged.
  const leasesCurrent = leases.reduce((s, l) => s + l.current, 0);
  const bf = bondFigures(BOND);
  const [r1, r2] = bf.rows;
  const bondCarrying = cents(r2!.closing);
  const tax = taxFigures(b.taxCase);
  const t0 = tax.years[0]!;
  const dep = tax.depreciation!.find((d) => d.year === YEAR)!;
  const contracts = CONTRACTS.map((c) => {
    const f = contractFigures(c.spec);
    const end = f.positions.find((p) => p.date === `${YEAR}-12-31`)!;
    return {
      name: c.spec.name,
      transactionPrice: f.transactionPrice,
      obligations: f.obligations.map((o, i) => ({ name: o.name, allocated: o.allocated, recognizedThisYear: end.byObligation[i]! })),
      atYearEnd: { revenue: end.revenue, billed: end.billed, collected: end.collected, receivable: end.receivable, contractAsset: end.contractAsset, contractLiability: end.contractLiability },
    };
  });

  return {
    book: NAME,
    period: { start: `${YEAR}-01-01`, end: `${YEAR}-12-31` },
    entries: b.txns.length,
    balances,
    trialBalance: { debits: dollars(debits), credits: dollars(credits), rows },
    equation: { assets: dollars(totals.asset), liabilities: dollars(totals.liability), equity: dollars(totals.equity + netIncome), netIncome: dollars(netIncome) },
    incomeStatement: {
      revenue: dollars(at("revenue")),
      costOfSales: dollars(at("cost-of-sales")),
      grossProfit: dollars(grossProfit),
      operatingExpenses: dollars(at("operating-expense")),
      operatingIncome: dollars(operatingIncome),
      otherRevenue: dollars(0),
      otherExpenses: dollars(at("other-expense")),
      incomeBeforeTaxes: dollars(incomeBeforeTaxes),
      incomeTaxes: dollars(at("income-tax")),
      netIncome: dollars(netIncome),
    },
    retainedEarnings: { beginning: dollars(0), netIncome: dollars(netIncome), dividends: dollars(dividends), ending: dollars(endingRE) },
    balanceSheet: {
      currentAssets: dollars(currentAssets),
      propertyPlantEquipment: dollars(at("property-plant-equipment")),
      otherAssets: dollars(at("other-asset")),
      totalAssets: dollars(totalAssets),
      currentLiabilities: dollars(at("current-liability") + leasesCurrent),
      longTermLiabilities: dollars(at("long-term-liability") - leasesCurrent),
      totalLiabilities: dollars(totalLiabilities),
      contributedCapital: dollars(at("stock")),
      retainedEarnings: dollars(endingRE),
      totalEquity: dollars(totalEquity),
      totalLiabilitiesAndEquity: dollars(totalLiabilities + totalEquity),
    },
    cashFlow: {
      operating: dollars(flows.operating),
      investing: dollars(flows.investing),
      financing: dollars(flows.financing),
      netChange: dollars(netChange),
      beginningCash: dollars(0),
      endingCash: dollars(netChange),
      indirect: {
        netIncome: dollars(netIncome),
        depreciation: dollars(depreciation),
        rightOfUseAmortization: dollars(rightOfUseAmortization),
        bondDiscountAmortization: dollars(bondDiscountAmortization),
        deferredIncomeTaxes: dollars(deferredIncomeTaxes),
        operatingLease: dollars(operatingLease),
        financeLeaseInterestAdded: dollars(financeLeaseInterestAdded),
        financeLeaseInterestPaid: dollars(financeLeaseInterestPaid),
        adjustments: dollars(adjustments),
        currentAssets: ca.out,
        currentLiabilities: cl.out,
        operating: dollars(indirectOperating),
      },
      nonCash: b.txns.filter((t) => t.noncash).map((t) => ({ date: isoOf(t.month, t.day), memo: t.memo, amount: dollars(t.noncash!) })),
      // The cash the transactions written down as interest paid and as income taxes paid took out.
      supplemental: { interestPaid: dollars(-(byClass.get("interest-paid")?.cents ?? 0)), incomeTaxesPaid: dollars(-(byClass.get("income-taxes-paid")?.cents ?? 0)) },
      direct,
    },
    leases: leases.map(({ current: _current, ...lease }) => lease),
    bond: {
      name: BOND.name,
      price: bf.price,
      discount: dollars(BOND.face - cents(bf.price)),
      effectiveRate: bf.rate.annual,
      year: {
        interest: dollars(cents(r1!.interest) + cents(r2!.interest)),
        couponsPaid: r1!.coupon,
        amortization: dollars(cents(r1!.amortization) + cents(r2!.amortization)),
      },
      atYearEnd: { carrying: dollars(bondCarrying), interestPayable: r2!.coupon },
    },
    deferredTax: {
      pretaxIncome: t0.pretax,
      bookDepreciation: dep.book,
      taxDepreciation: dep.tax,
      temporaryDifference: t0.balances[0]!,
      taxableIncome: t0.taxableIncome,
      currentTax: t0.currentTax,
      deferredTaxLiability: t0.liability,
      deferredTaxExpense: t0.deferredExpense,
      totalTaxExpense: t0.total,
      effectiveRate: t0.effectiveRate,
    },
    contracts,
  };
}

export interface CopperlineSample {
  slug: string;
  text: string;
  expected: CopperlineExpected;
}

/**
 * The instruments as the other generators take them, and the deferred tax
 * case worked from the year's entries, so a test can work out what each
 * schedule becomes when one of its values changes.
 */
export function copperlineInstruments(): { leases: LeaseSpec[]; bond: BondSpec; contracts: ContractSpec[]; taxCase: CaseSpec } {
  return { leases: [WORKSHOP, TRUCK], bond: BOND, contracts: CONTRACTS.map((c) => c.spec), taxCase: build().taxCase };
}

export function copperlineSample(): CopperlineSample {
  const built = build();
  return { slug: SLUG, text: writeShorthand(built), expected: expectedFor(built) };
}
