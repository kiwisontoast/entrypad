/**
 * Writes `budgets.entrypad`, master budgets for the managerial pack's
 * `budget` block, and `budgets.expected.json`, every figure they show
 * worked out here with plain BigInt fractions. Nothing in this file uses
 * Entrypad's code, and the routes differ from the pack's where the rules
 * allow:
 *
 * - production and purchases come from cumulative totals (units produced
 *   to date are units sold to date plus the ending target less the opening
 *   inventory), not period by period;
 * - the line of credit is found by brute force: borrowing counts up one
 *   multiple at a time from the first, and repayments count down from the
 *   whole balance, rather than starting from a worked-out estimate;
 * - the income statement and balance sheet are read off a double-entry
 *   ledger: every period's sales, collections, purchases, payments, costs,
 *   capital spending, dividends and financing are posted to accounts, the
 *   year-end entries move materials, labor and overhead through work in
 *   process and finished goods into cost of goods sold, and the ledger
 *   must balance before any figure is written.
 *
 * What can't differ is the pack's rounding rule: each figure is
 * rounded once, half up, to the budget's unit; a schedule's columns are
 * footed by largest remainder and its year column is the sum of the
 * footed figures; rounded figures are carried forward. That is coded here
 * on its own, from the rule's words.
 *
 * Cases 1 to 3 were also worked by hand; case 4 is a monthly budget whose
 * figures exist only here. The flexible budgets, below, are a golden also
 * worked by hand and a second whose columns have to be footed.
 *
 * To cross-check a case in a spreadsheet, round with ROUND(x, 0) (or 2) at
 * each schedule figure and carry the rounded figure; where a column has
 * several lines, round the column total and give any difference to the
 * line that was rounded furthest the other way.
 */

// ---------------------------------------------------------------------------
// Exact fractions, on their own.

type Q = { n: bigint; d: bigint };

const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a || 1n;
};
function q(n: bigint | number, d: bigint | number = 1n): Q {
  let N = BigInt(n);
  let D = BigInt(d);
  if (D < 0n) [N, D] = [-N, -D];
  const g = gcd(N, D);
  return { n: N / g, d: D / g };
}
const plus = (a: Q, b: Q) => q(a.n * b.d + b.n * a.d, a.d * b.d);
const minus = (a: Q, b: Q) => q(a.n * b.d - b.n * a.d, a.d * b.d);
const times = (a: Q, b: Q) => q(a.n * b.n, a.d * b.d);
const over = (a: Q, b: Q) => q(a.n * b.d, a.d * b.n);
const total = (xs: Q[]) => xs.reduce(plus, q(0));
const cmp = (a: Q, b: Q) => {
  const x = a.n * b.d - b.n * a.d;
  return x < 0n ? -1 : x > 0n ? 1 : 0;
};
const absQ = (a: Q) => (a.n < 0n ? q(-a.n, a.d) : a);
const Z = q(0);

/** A decimal as written ("2.50", "1,000", "0.0125") as an exact fraction. */
function dec(text: string): Q {
  const t = text.replace(/[$,]/g, "");
  const [w, f = ""] = t.split(".");
  return q(BigInt(w! + f), 10n ** BigInt(f.length));
}
/** A decimal of dollars as exact cents. */
const centsOf = (text: string) => times(dec(text), q(100));
/** "20%" as a fraction. */
const pct = (text: string) => over(dec(text.replace("%", "")), q(100));

/** Rounds exact cents half away from zero to a multiple of `unit` cents. */
function roundUnit(x: Q, unit: bigint): bigint {
  const scaled = q(x.n, x.d * unit);
  const a = scaled.n < 0n ? -scaled.n : scaled.n;
  const r = (2n * a + scaled.d) / (2n * scaled.d);
  return (scaled.n < 0n ? -r : r) * unit;
}

/**
 * Largest remainder, written out again here: round each part, then
 * move a unit at a time on the parts whose rounding went furthest the other
 * way, the larger part first on a tie, then the earlier.
 */
function foot(parts: Q[], unit: bigint, given?: bigint): { parts: bigint[]; total: bigint } {
  const want = given ?? roundUnit(total(parts), unit);
  const shown = parts.map((p) => roundUnit(p, unit));
  let left = (want - shown.reduce((a, b) => a + b, 0n)) / unit;
  if (left !== 0n) {
    const up = left > 0n;
    // How far each part's rounding went the wrong way for this direction.
    const owed = parts.map((p, i) => (up ? minus(p, q(shown[i]!)) : minus(q(shown[i]!), p)));
    const order = parts.map((_, i) => i).sort((i, j) => cmp(owed[j]!, owed[i]!) || cmp(absQ(parts[j]!), absQ(parts[i]!)) || i - j);
    for (let k = 0; left !== 0n; k = (k + 1) % order.length) {
      shown[order[k]!]! += up ? unit : -unit;
      left += up ? -1n : 1n;
    }
  }
  return { parts: shown, total: want };
}

/** A grid footed down each column; the year column is each row's sum. */
function footColumns(rows: Q[][], unit: bigint): { cells: bigint[][]; columns: bigint[]; years: bigint[] } {
  const width = rows[0]?.length ?? 0;
  const cells = rows.map(() => [] as bigint[]);
  const columns: bigint[] = [];
  for (let c = 0; c < width; c++) {
    const f = foot(
      rows.map((r) => r[c]!),
      unit,
    );
    f.parts.forEach((v, r) => cells[r]!.push(v));
    columns.push(f.total);
  }
  return { cells, columns, years: cells.map((r) => r.reduce((a, b) => a + b, 0n)) };
}

// ---------------------------------------------------------------------------
// Writing figures as the pack shows them.

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Integer cents as money: whole dollars or cents, negatives in parentheses. */
function money(c: bigint, decimals: 0 | 2): string {
  const a = c < 0n ? -c : c;
  const text = decimals === 2 ? `${group((a / 100n).toString())}.${(a % 100n).toString().padStart(2, "0")}` : group(((a + 50n) / 100n).toString());
  return c < 0n ? `(${text})` : text;
}

/** A fraction to `places` decimals, half away from zero; trailing zeros dropped when `trim`. */
function decimal(x: Q, places: number, trim: boolean): { neg: boolean; text: string } {
  const s = 10n ** BigInt(places);
  const a = x.n < 0n ? -x.n : x.n;
  const r = (2n * a * s + x.d) / (2n * x.d);
  const digits = r.toString().padStart(places + 1, "0");
  let fracPart = places ? digits.slice(-places) : "";
  if (trim) fracPart = fracPart.replace(/0+$/, "");
  const whole = places ? digits.slice(0, -places) : digits;
  return { neg: x.n < 0n && r !== 0n, text: group(whole) + (fracPart ? `.${fracPart}` : "") };
}
/** A quantity to at most two places, a minus sign when negative. */
const quantity = (x: Q) => {
  const w = decimal(x, 2, true);
  return (w.neg ? "-" : "") + w.text;
};
/** Exact cents per unit, to the cent. */
const perUnit = (c: Q) => decimal(q(c.n, c.d * 100n), 2, false).text;

// ---------------------------------------------------------------------------
// The cases.

export interface BudgetSpec {
  name: string;
  year: number;
  grain: "quarter" | "month";
  sales: number[];
  next?: number;
  price: string[];
  finishedGoods?: { ending?: string; endingUnits?: number[]; opening?: number; cost?: string; closing?: number };
  materials: { name: string; perUnit: string; word: string; price: string; ending?: string; endingQuantities?: string[]; opening?: string; closing?: string }[];
  labor?: { hours: string; rate: string };
  overhead?: { rate: string; per: "labor-hour" | "unit"; fixed?: string[]; depreciation?: string[] };
  selling?: { perUnit?: string; ofSales?: string; fixed?: string[]; depreciation?: string[] };
  collections?: string[];
  purchasesPaid?: string[];
  opening: { cash?: string; receivables?: string; payables?: string; equipment?: string; loan?: string; taxPayable?: string };
  minimumCash?: string;
  borrow?: { rate: string; multiple?: string };
  capex?: string[];
  dividends?: string[];
  taxPayments?: string[];
  tax?: string;
  note: string;
}

export interface BudgetOptions {
  decimals: 0 | 2;
  costing: "absorption" | "variable";
  interest: "each-period" | "with-repayment";
  wholeUnits: boolean;
  repayInMultiples: boolean;
}

const DEFAULTS: BudgetOptions = { decimals: 0, costing: "absorption", interest: "each-period", wholeUnits: true, repayInMultiples: true };

/** Case 1, Hilltop Trainers 2027, by quarter. */
const HILLTOP: BudgetSpec = {
  name: "Hilltop Trainers 2027",
  year: 2027,
  grain: "quarter",
  sales: [1000, 1200, 1800, 1400],
  next: 1100,
  price: ["80"],
  finishedGoods: { ending: "20%", opening: 200 },
  materials: [{ name: "Steel", perUnit: "4", word: "lb", price: "2.50", ending: "10%", opening: "440", closing: "460" }],
  labor: { hours: "0.5", rate: "24" },
  overhead: { rate: "6", per: "labor-hour", fixed: ["15,000"], depreciation: ["4,000"] },
  selling: { perUnit: "3", fixed: ["12,000"], depreciation: ["1,000"] },
  collections: ["60%", "40%"],
  purchasesPaid: ["50%", "50%"],
  opening: { cash: "20,000", receivables: "30,000", payables: "6,000", equipment: "150,000" },
  minimumCash: "15,000",
  borrow: { rate: "12%", multiple: "1,000" },
  capex: ["0", "70,000", "0", "0"],
  dividends: ["0", "0", "0", "10,000"],
  tax: "25%",
  note: "A master budget by quarter, with absorption costing and interest paid each quarter.",
};

/**
 * Case 4: a monthly budget. Rubber at 1.75 lb a pair and labor at 0.4 hours
 * keep quantities fractional; selling costs are a share of sales;
 * collections add up to 98%; opening finished goods carry their own cost;
 * the price list is short and repeats its last price; the line of credit
 * is drawn in two months and repaid over three.
 */
const MONTHLY: BudgetSpec = {
  name: "Hilltop Trainers 2028",
  year: 2028,
  grain: "month",
  sales: [300, 320, 380, 520, 640, 700, 560, 480, 400, 360, 340, 420],
  next: 320,
  price: ["80", "80", "80", "80", "80", "80", "84"],
  finishedGoods: { ending: "25%", opening: 90, cost: "3,250" },
  materials: [
    { name: "Rubber", perUnit: "1.75", word: "lb", price: "2.85", ending: "15%", opening: "120", closing: "110.5" },
    { name: "Mesh", perUnit: "0.6", word: "yd", price: "4.15", endingQuantities: ["40"], opening: "35" },
  ],
  labor: { hours: "0.4", rate: "26.50" },
  overhead: { rate: "5.25", per: "labor-hour", fixed: ["4,800"], depreciation: ["1,500"] },
  selling: { ofSales: "6%", fixed: ["3,900"], depreciation: ["300"] },
  collections: ["50%", "35%", "13%"],
  purchasesPaid: ["40%", "60%"],
  opening: { cash: "9,000", receivables: "26,000", payables: "3,100", equipment: "120,000", taxPayable: "2,000" },
  minimumCash: "8,000",
  borrow: { rate: "9%", multiple: "500" },
  capex: ["0", "0", "0", "60,000", "70,000", "0"],
  dividends: ["0", "0", "0", "0", "0", "4,000", "0", "0", "0", "0", "0", "4,000"],
  taxPayments: ["0", "0", "0", "2,000", "0", "0", "0", "0", "9,000", "0"],
  tax: "21%",
  note: "A monthly budget with fractional quantities, a short price list, selling costs as a share of sales and collections that add up to 98%.",
};

export interface BudgetCase {
  spec: BudgetSpec;
  /** Settings the case is read with, as `set` lines would give them. */
  settings: Partial<Record<"budget.decimals" | "budget.costing" | "budget.interest" | "budget.wholeUnits" | "budget.repayInMultiples", string | number | boolean>>;
  /** What this case checks. */
  title: string;
  /** The finding codes the budget draws. */
  findings: string[];
}

const CASES: BudgetCase[] = [
  { spec: HILLTOP, settings: {}, title: "Case 1: by quarter, absorption costing, interest each quarter", findings: [] },
  { spec: HILLTOP, settings: { "budget.decimals": 2 }, title: "Case 1 in cents", findings: [] },
  { spec: HILLTOP, settings: { "budget.costing": "variable" }, title: "Case 2: variable costing", findings: [] },
  { spec: HILLTOP, settings: { "budget.interest": "with-repayment" }, title: "Case 3: interest paid with each repayment", findings: [] },
  { spec: MONTHLY, settings: {}, title: "Case 4: by month", findings: ["budget-collections-total"] },
  { spec: MONTHLY, settings: { "budget.interest": "with-repayment", "budget.repayInMultiples": false, "budget.decimals": 2 }, title: "Case 4 in cents, interest with each repayment, repaid in any amount", findings: ["budget-collections-total"] },
];

function optionsOf(c: BudgetCase): BudgetOptions {
  const s = c.settings;
  return {
    decimals: s["budget.decimals"] === 2 ? 2 : 0,
    costing: s["budget.costing"] === "variable" ? "variable" : "absorption",
    interest: s["budget.interest"] === "with-repayment" ? "with-repayment" : "each-period",
    wholeUnits: s["budget.wholeUnits"] !== false,
    repayInMultiples: s["budget.repayInMultiples"] !== false,
  };
}

// ---------------------------------------------------------------------------
// Shorthand.

export function budgetShorthand(spec: BudgetSpec): string {
  const lines = [`budget "${spec.name}" ${spec.year} by ${spec.grain}`];
  lines.push(`sales ${spec.sales.map((n) => group(String(n))).join(" ")}${spec.next !== undefined ? ` next ${group(String(spec.next))}` : ""}`);
  lines.push(`price ${spec.price.join(" ")}`);
  const fg = spec.finishedGoods;
  if (fg) {
    const parts = ["finished-goods"];
    if (fg.ending) parts.push(`ending ${fg.ending} of next sales`);
    if (fg.endingUnits) parts.push(`ending ${fg.endingUnits.join(" ")}`);
    if (fg.opening !== undefined) parts.push(`opening ${group(String(fg.opening))}`);
    if (fg.cost) parts.push(`cost ${fg.cost}`);
    if (fg.closing !== undefined) parts.push(`closing ${fg.closing}`);
    lines.push(parts.join(" "));
  }
  for (const m of spec.materials) {
    const parts = [`material "${m.name}" ${m.perUnit} ${m.word} per unit at ${m.price}`];
    if (m.ending) parts.push(`ending ${m.ending} of next needs`);
    if (m.endingQuantities) parts.push(`ending ${m.endingQuantities.join(" ")}`);
    if (m.opening) parts.push(`opening ${m.opening}`);
    if (m.closing) parts.push(`closing ${m.closing}`);
    lines.push(parts.join(" "));
  }
  if (spec.labor) lines.push(`labor ${spec.labor.hours} hours per unit at ${spec.labor.rate}`);
  const cost = (word: string, lead: string, c: { fixed?: string[]; depreciation?: string[] }) =>
    [word, lead, c.fixed && `fixed ${c.fixed.join(" ")}`, c.depreciation && `depreciation ${c.depreciation.join(" ")}`].filter(Boolean).join(" ");
  if (spec.overhead) lines.push(cost("overhead", `${spec.overhead.rate} per ${spec.overhead.per}`, spec.overhead));
  if (spec.selling) lines.push(cost("selling", spec.selling.ofSales ? `${spec.selling.ofSales} of sales` : `${spec.selling.perUnit} per unit`, spec.selling));
  if (spec.collections) lines.push(`collections ${spec.collections.join(" ")}`);
  if (spec.purchasesPaid) lines.push(`purchases-paid ${spec.purchasesPaid.join(" ")}`);
  const o = spec.opening;
  const opening = (["cash", "receivables", "payables", "equipment", "loan", "taxPayable"] as const).filter((k) => o[k]).map((k) => `${k === "taxPayable" ? "tax-payable" : k} ${o[k]}`);
  if (opening.length) lines.push(`opening ${opening.join(" ")}`);
  if (spec.minimumCash) lines.push(`minimum-cash ${spec.minimumCash}`);
  if (spec.borrow) lines.push(`borrow ${spec.borrow.rate}${spec.borrow.multiple ? ` multiple ${spec.borrow.multiple}` : ""}`);
  if (spec.capex) lines.push(`capex ${spec.capex.join(" ")}`);
  if (spec.dividends) lines.push(`dividends ${spec.dividends.join(" ")}`);
  if (spec.taxPayments) lines.push(`tax-payments ${spec.taxPayments.join(" ")}`);
  if (spec.tax) lines.push(`tax ${spec.tax}`);
  return [`# ${spec.note}`, lines[0], ...lines.slice(1).map((l) => `  ${l}`), "show budget"].join("\n");
}

// ---------------------------------------------------------------------------
// Working a budget out.

export interface ExpectedBudget {
  name: string;
  title: string;
  settings: BudgetCase["settings"];
  periods: string[];
  /** Every schedule line by id: one figure per period, then the year ("" where there is none). */
  rows: Record<string, string[]>;
  unitCost: { materials: string; labor: string; overhead: string; total: string };
  variableUnitCost: { materials: string; labor: string; overhead: string; total: string };
  overheadRate: string;
  /** The statements' figures by id. */
  statements: Record<string, string>;
  findings: string[];
}

/** A list by period: a short list repeats its last value, an absent one is all `empty`. */
const byPeriod = <T>(list: readonly T[] | undefined, m: number, empty: T): T[] => Array.from({ length: m }, (_, k) => (list?.length ? list[Math.min(k, list.length - 1)]! : empty));

export function workBudget(c: BudgetCase): ExpectedBudget {
  const spec = c.spec;
  const opt = optionsOf(c);
  const m = spec.grain === "quarter" ? 4 : 12;
  const K = Array.from({ length: m }, (_, k) => k);
  const U = opt.decimals === 2 ? 1n : 100n;
  const r = (x: Q) => roundUnit(x, U);
  const amount = (text: string | undefined) => (text ? r(centsOf(text)) : 0n);
  const amounts = (list: string[] | undefined) => byPeriod(list, m, "0").map((t) => r(centsOf(t)));
  const periods = spec.grain === "quarter" ? ["Q1", "Q2", "Q3", "Q4"] : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const rows: Record<string, string[]> = {};
  const qRow = (id: string, values: Q[], year: Q | undefined) => (rows[id] = [...values.map(quantity), year ? quantity(year) : ""]);
  const mRow = (id: string, values: bigint[], year: bigint | undefined) => (rows[id] = [...values.map((v) => money(v, opt.decimals)), year === undefined ? "" : money(year, opt.decimals)]);
  const uRow = (id: string, values: Q[]) => (rows[id] = [...values.map(perUnit), ""]);
  const sumB = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

  // Sales.
  const sold = byPeriod(spec.sales, m, 0).map((n) => q(n));
  const price = byPeriod(spec.price, m, "0").map(centsOf);
  const revenue = K.map((k) => r(times(sold[k]!, price[k]!)));
  qRow("sales.units", sold, total(sold));
  uRow("sales.price", price);
  mRow("sales.revenue", revenue, sumB(revenue));

  // Production from cumulative totals.
  const fg = spec.finishedGoods ?? {};
  const ceilQ = (x: Q) => q((x.n + x.d - 1n) / x.d);
  const endFG = K.map((k) => {
    if (fg.endingUnits) return q(byPeriod(fg.endingUnits, m, 0)[k]!);
    if (!fg.ending) return Z;
    if (k === m - 1 && fg.closing !== undefined) return q(fg.closing);
    const following = k + 1 < m ? sold[k + 1]! : q(spec.next ?? 0);
    const t = times(following, pct(fg.ending));
    return opt.wholeUnits ? ceilQ(t) : t;
  });
  const openFG = q(fg.opening ?? 0);
  const cumulative = (xs: Q[]) => xs.map((_, k) => total(xs.slice(0, k + 1)));
  const soldToDate = cumulative(sold);
  const madeToDate = K.map((k) => minus(plus(soldToDate[k]!, endFG[k]!), openFG));
  const made = K.map((k) => (k === 0 ? madeToDate[0]! : minus(madeToDate[k]!, madeToDate[k - 1]!)));
  const fgOpenings = K.map((k) => (k === 0 ? openFG : endFG[k - 1]!));
  qRow("production.sales", sold, total(sold));
  qRow("production.ending", endFG, endFG[m - 1]);
  qRow("production.needed", K.map((k) => plus(sold[k]!, endFG[k]!)), plus(total(sold), endFG[m - 1]!));
  qRow("production.opening", fgOpenings, openFG);
  qRow("production.units", made, total(made));

  // Materials, by cumulative needs; purchase costs footed down each period across materials.
  const mats = spec.materials.map((mat, i) => {
    const need = made.map((p) => times(p, dec(mat.perUnit)));
    const end = K.map((k) => {
      if (mat.endingQuantities) return dec(byPeriod(mat.endingQuantities, m, "0")[k]!);
      if (!mat.ending) return Z;
      return k < m - 1 ? times(need[k + 1]!, pct(mat.ending)) : dec(mat.closing!);
    });
    const open = dec(mat.opening ?? "0");
    const needToDate = cumulative(need);
    const boughtToDate = K.map((k) => minus(plus(needToDate[k]!, end[k]!), open));
    const bought = K.map((k) => (k === 0 ? boughtToDate[0]! : minus(boughtToDate[k]!, boughtToDate[k - 1]!)));
    const id = `material.${i}`;
    qRow(`${id}.production`, made, total(made));
    qRow(`${id}.needs`, need, total(need));
    qRow(`${id}.ending`, end, end[m - 1]);
    qRow(`${id}.needed`, K.map((k) => plus(need[k]!, end[k]!)), plus(total(need), end[m - 1]!));
    qRow(`${id}.opening`, K.map((k) => (k === 0 ? open : end[k - 1]!)), open);
    qRow(`${id}.purchases`, bought, total(bought));
    uRow(`${id}.price`, K.map(() => centsOf(mat.price)));
    return { mat, end, open, bought, costExact: bought.map((b) => times(b, centsOf(mat.price))) };
  });
  const purchaseGrid = footColumns(mats.map((x) => x.costExact), U);
  const purchases = mats.length ? purchaseGrid.columns : K.map(() => 0n);
  mats.forEach((_, i) => mRow(`material.${i}.cost`, purchaseGrid.cells[i]!, purchaseGrid.years[i]));
  if (mats.length > 1) {
    mats.forEach((x, i) => mRow(`purchases.${i}`, purchaseGrid.cells[i]!, purchaseGrid.years[i]));
    mRow("purchases.total", purchases, sumB(purchases));
  }

  // Labor.
  const hours = spec.labor ? made.map((p) => times(p, dec(spec.labor!.hours))) : K.map(() => Z);
  const laborCost = spec.labor ? hours.map((h) => r(times(h, centsOf(spec.labor!.rate)))) : K.map(() => 0n);
  if (spec.labor) {
    qRow("labor.production", made, total(made));
    qRow("labor.hours", hours, total(hours));
    uRow("labor.rate", K.map(() => centsOf(spec.labor!.rate)));
    mRow("labor.cost", laborCost, sumB(laborCost));
  }

  // Overhead and selling: a variable line and a fixed line, footed down each period.
  const twoLine = (variable: Q[], fixed: bigint[]) => footColumns([variable, fixed.map((f) => q(f))], U);
  const oh = spec.overhead;
  const ohBase = oh?.per === "unit" ? made : hours;
  const ohGrid = oh ? twoLine(ohBase.map((b) => times(b, centsOf(oh.rate))), amounts(oh.fixed)) : undefined;
  const ohVar = ohGrid?.cells[0] ?? K.map(() => 0n);
  const ohFix = ohGrid?.cells[1] ?? K.map(() => 0n);
  const ohTot = ohGrid?.columns ?? K.map(() => 0n);
  const ohDep = oh ? amounts(oh.depreciation) : K.map(() => 0n);
  const ohCash = K.map((k) => ohTot[k]! - ohDep[k]!);
  if (oh) {
    qRow("overhead.base", ohBase, total(ohBase));
    mRow("overhead.variable", ohVar, sumB(ohVar));
    mRow("overhead.fixed", ohFix, sumB(ohFix));
    mRow("overhead.total", ohTot, sumB(ohTot));
    mRow("overhead.depreciation", ohDep, sumB(ohDep));
    mRow("overhead.cash", ohCash, sumB(ohCash));
  }
  const sell = spec.selling;
  const sGrid = sell
    ? twoLine(
        sell.ofSales ? revenue.map((v) => times(q(v), pct(sell.ofSales!))) : sold.map((u) => times(u, centsOf(sell.perUnit!))),
        amounts(sell.fixed),
      )
    : undefined;
  const sVar = sGrid?.cells[0] ?? K.map(() => 0n);
  const sFix = sGrid?.cells[1] ?? K.map(() => 0n);
  const sTot = sGrid?.columns ?? K.map(() => 0n);
  const sDep = sell ? amounts(sell.depreciation) : K.map(() => 0n);
  const sCash = K.map((k) => sTot[k]! - sDep[k]!);
  if (sell) {
    if (sell.ofSales) mRow("selling.base", revenue, sumB(revenue));
    else qRow("selling.base", sold, total(sold));
    mRow("selling.variable", sVar, sumB(sVar));
    mRow("selling.fixed", sFix, sumB(sFix));
    mRow("selling.total", sTot, sumB(sTot));
    mRow("selling.depreciation", sDep, sumB(sDep));
    mRow("selling.cash", sCash, sumB(sCash));
  }

  // Unit costs: the predetermined overhead rate is the year's overhead over the year's base.
  const matUnit = total(spec.materials.map((x) => times(dec(x.perUnit), centsOf(x.price))));
  const labUnit = spec.labor ? times(dec(spec.labor.hours), centsOf(spec.labor.rate)) : Z;
  const basePerUnit = oh?.per === "unit" ? q(1) : spec.labor ? dec(spec.labor.hours) : Z;
  const yearBase = total(ohBase);
  const ohRate = oh && yearBase.n !== 0n ? over(q(sumB(ohTot)), yearBase) : Z;
  const absUnit = plus(plus(matUnit, labUnit), times(ohRate, basePerUnit));
  const varUnit = plus(plus(matUnit, labUnit), oh ? times(centsOf(oh.rate), basePerUnit) : Z);
  const unitCostOf = (third: Q) => {
    const f = foot([matUnit, labUnit, third], 1n);
    return { materials: perUnit(q(f.parts[0]!)), labor: perUnit(q(f.parts[1]!)), overhead: perUnit(q(f.parts[2]!)), total: perUnit(q(f.total)) };
  };

  // Collections and payments, each period's amount spread by the rate list, footed down each period.
  // Each period's sales (or purchases) are collected (or paid) to the dollar: the share due in the year is
  // rounded once, every instalment but the last is rounded on its own, and the last is what remains. A
  // period's collections are whatever its instalments add up to.
  const spreadOut = (amountsByPeriod: bigint[], opening: bigint, rates: string[]) => {
    const rows: bigint[][] = [K.map((k) => (k === 0 ? opening : 0n))];
    for (const j of K) {
      const lastDue = Math.min(m - 1, j + rates.length - 1);
      const dueShare = total(rates.slice(0, lastDue - j + 1).map(pct));
      const dueInYear = r(times(q(amountsByPeriod[j]!), dueShare));
      let soFar = 0n;
      rows.push(
        K.map((k) => {
          if (k < j || k > lastDue) return 0n;
          const cell = k === lastDue ? dueInYear - soFar : r(times(q(amountsByPeriod[j]!), pct(rates[k - j]!)));
          soFar += cell;
          return cell;
        }),
      );
    }
    const columns = K.map((k) => rows.reduce((a, row) => a + row[k]!, 0n));
    return { cells: rows, columns, years: rows.map((row) => row.reduce((a, b) => a + b, 0n)) };
  };
  const arOpen = amount(spec.opening.receivables);
  const apOpen = amount(spec.opening.payables);
  const coll = spreadOut(revenue, arOpen, spec.collections ?? ["100%"]);
  const pay = spreadOut(purchases, apOpen, spec.purchasesPaid ?? ["100%"]);
  for (const [prefix, g] of [["collections", coll], ["payments", pay]] as const) {
    mRow(`${prefix}.opening`, g.cells[0]!, g.years[0]);
    K.forEach((j) => mRow(`${prefix}.from.${j}`, g.cells[j + 1]!, g.years[j + 1]));
    mRow(`${prefix}.total`, g.columns, sumB(g.columns));
  }

  // The cash budget, with the line of credit found by brute force.
  const capex = amounts(spec.capex);
  const dividends = amounts(spec.dividends);
  const taxPaid = amounts(spec.taxPayments);
  const minimum = spec.minimumCash ? amount(spec.minimumCash) : undefined;
  const loanRate = spec.borrow ? pct(spec.borrow.rate) : Z;
  const step = spec.borrow?.multiple ? amount(spec.borrow.multiple) : U;
  const perPeriodRate = over(loanRate, q(m));
  /** Outstanding borrowings, oldest first: [period drawn, principal]. */
  const owed: [number, bigint][] = spec.opening.loan ? [[0, amount(spec.opening.loan)]] : [];
  const balance = () => owed.reduce((a, [, p]) => a + p, 0n);
  const repayInterest = (amountRepaid: bigint, k: number) => {
    let left = amountRepaid;
    let exact = Z;
    for (const [j, p] of owed) {
      if (left <= 0n) break;
      const part = left < p ? left : p;
      exact = plus(exact, times(times(q(part), loanRate), q(k - j + 1, m)));
      left -= part;
    }
    return r(exact);
  };
  const takeOff = (amountRepaid: bigint) => {
    let left = amountRepaid;
    while (left > 0n) {
      const first = owed[0]!;
      const part = left < first[1] ? left : first[1];
      first[1] -= part;
      left -= part;
      if (first[1] === 0n) owed.shift();
    }
  };
  const cash: Record<string, bigint[]> = {};
  for (const id of ["opening", "available", "disbursements", "excess", "borrowing", "repayment", "interest", "financing", "ending"]) cash[id] = [];
  let onHand = amount(spec.opening.cash);
  for (const k of K) {
    const E = onHand + coll.columns[k]! - (pay.columns[k]! + laborCost[k]! + ohCash[k]! + sCash[k]! + capex[k]! + dividends[k]! + taxPaid[k]!);
    let B = 0n;
    let R = 0n;
    let I = 0n;
    if (spec.borrow) {
      const L = balance();
      if (opt.interest === "each-period") {
        const interestOn = (p: bigint) => r(times(q(p), perPeriodRate));
        if (minimum === undefined) I = interestOn(L);
        else if (E - interestOn(L) < minimum) {
          B = step;
          while (E + B - interestOn(L + B) < minimum) B += step;
          owed.push([k, B]);
          I = interestOn(L + B);
        } else {
          I = interestOn(L);
          const room = E - I - minimum;
          if (room >= L) R = L;
          else if (opt.repayInMultiples) while (R + step <= room) R += step;
          else R = room;
          takeOff(R);
        }
      } else if (minimum !== undefined) {
        if (E < minimum) {
          B = step;
          while (E + B < minimum) B += step;
          owed.push([k, B]);
        } else if (L > 0n) {
          const room = E - minimum;
          const fits = (x: bigint) => x + repayInterest(x, k) <= room;
          if (fits(L)) R = L;
          else if (opt.repayInMultiples) {
            for (let x = (L / step) * step; x > 0n; x -= step) {
              if (fits(x)) {
                R = x;
                break;
              }
            }
          } else {
            for (let x = (room < L ? room : L) / U * U; x > 0n; x -= U) {
              if (fits(x)) {
                R = x;
                break;
              }
            }
          }
          I = R ? repayInterest(R, k) : 0n;
          takeOff(R);
        }
      }
    }
    cash.opening!.push(onHand);
    cash.available!.push(onHand + coll.columns[k]!);
    cash.disbursements!.push(onHand + coll.columns[k]! - E);
    cash.excess!.push(E);
    cash.borrowing!.push(B);
    cash.repayment!.push(R);
    cash.interest!.push(I);
    cash.financing!.push(B - R - I);
    onHand = E + B - R - I;
    cash.ending!.push(onHand);
  }
  const accrued =
    spec.borrow && opt.interest === "with-repayment" ? r(owed.reduce((a, [j, p]) => plus(a, times(times(q(p), loanRate), q(m - j, m))), Z)) : 0n;
  mRow("cash.opening", cash.opening!, cash.opening![0]);
  mRow("cash.collections", coll.columns, sumB(coll.columns));
  mRow("cash.available", cash.available!, cash.opening![0]! + sumB(coll.columns));
  mRow("cash.materials", pay.columns, sumB(pay.columns));
  if (spec.labor) mRow("cash.labor", laborCost, sumB(laborCost));
  if (oh) mRow("cash.overhead", ohCash, sumB(ohCash));
  if (sell) mRow("cash.selling", sCash, sumB(sCash));
  if (spec.capex) mRow("cash.capex", capex, sumB(capex));
  if (spec.dividends) mRow("cash.dividends", dividends, sumB(dividends));
  if (spec.taxPayments) mRow("cash.tax", taxPaid, sumB(taxPaid));
  mRow("cash.disbursements", cash.disbursements!, sumB(cash.disbursements!));
  mRow("cash.excess", cash.excess!, cash.opening![0]! + sumB(coll.columns) - sumB(cash.disbursements!));
  if (spec.borrow) {
    for (const id of ["borrowing", "repayment", "interest", "financing"]) mRow(`cash.${id}`, cash[id]!, sumB(cash[id]!));
  }
  mRow("cash.ending", cash.ending!, cash.ending![m - 1]);

  // The statements, read off a double-entry ledger (debits positive).
  const ledger = new Map<string, bigint>();
  const post = (debit: string, credit: string, a: bigint) => {
    ledger.set(debit, (ledger.get(debit) ?? 0n) + a);
    ledger.set(credit, (ledger.get(credit) ?? 0n) - a);
  };
  const bal = (account: string) => ledger.get(account) ?? 0n;
  const variable = opt.costing === "variable";
  const unitCost = variable ? varUnit : absUnit;
  const rmValue = (pick: (x: (typeof mats)[number]) => Q) => r(total(mats.map((x) => times(pick(x), centsOf(x.mat.price)))));
  const fgOpenValue = !variable && fg.cost ? amount(fg.cost) : r(times(openFG, unitCost));
  const fgCloseValue = r(times(endFG[m - 1]!, unitCost));
  const rmClose = rmValue((x) => x.end[m - 1]!);
  // Opening balances, with equity the balancing figure.
  post("cash", "equity", amount(spec.opening.cash));
  post("receivables", "equity", arOpen);
  post("raw materials", "equity", rmValue((x) => x.open));
  post("finished goods", "equity", fgOpenValue);
  post("equipment", "equity", amount(spec.opening.equipment));
  post("equity", "payables", apOpen);
  post("equity", "line of credit", amount(spec.opening.loan));
  post("equity", "tax payable", amount(spec.opening.taxPayable));
  const openingEquity = -bal("equity");
  for (const k of K) {
    post("receivables", "sales", revenue[k]!);
    post("cash", "receivables", coll.columns[k]!);
    post("raw materials", "payables", purchases[k]!);
    post("payables", "cash", pay.columns[k]!);
    post("work in process", "cash", laborCost[k]!);
    post("overhead", "cash", ohCash[k]!);
    post("overhead", "equipment", ohDep[k]!);
    post("selling", "cash", sCash[k]!);
    post("selling", "equipment", sDep[k]!);
    post("equipment", "cash", capex[k]!);
    post("dividends", "cash", dividends[k]!);
    post("tax payable", "cash", taxPaid[k]!);
    post("cash", "line of credit", cash.borrowing![k]!);
    post("line of credit", "cash", cash.repayment![k]!);
    post("interest", "cash", cash.interest![k]!);
  }
  post("interest", "interest payable", accrued);
  const rmOpenBal = rmValue((x) => x.open);
  post("work in process", "raw materials", bal("raw materials") - rmClose);
  if (variable) {
    post("work in process", "overhead", sumB(ohVar));
    post("fixed overhead", "overhead", sumB(ohFix));
  } else post("work in process", "overhead", bal("overhead"));
  const manufactured = bal("work in process");
  post("finished goods", "work in process", manufactured);
  post("cost of goods sold", "finished goods", bal("finished goods") - fgCloseValue);
  if (bal("overhead") !== 0n || bal("work in process") !== 0n) throw new Error(`${spec.name}: overhead or work in process left over`);
  const sales = -bal("sales");
  const cogs = bal("cost of goods sold");
  const variableSelling = sumB(sVar);
  const fixedSelling = sumB(sFix);
  const operating = sales - cogs - bal("selling") - bal("fixed overhead");
  const beforeTax = operating - bal("interest");
  const tax = beforeTax > 0n ? r(times(q(beforeTax), pct(spec.tax ?? "0%"))) : 0n;
  post("tax expense", "tax payable", tax);
  const netIncome = beforeTax - tax;
  const debits = [...ledger.values()].reduce((a, b) => a + b, 0n);
  if (debits !== 0n) throw new Error(`${spec.name}: the ledger doesn't balance by ${debits}`);
  const assets = ["cash", "receivables", "raw materials", "finished goods", "equipment"].map(bal);
  const liabilities = ["payables", "line of credit", "interest payable", "tax payable"].map((a) => -bal(a));
  const closingEquity = openingEquity + netIncome - bal("dividends");
  if (sumB(assets) !== sumB(liabilities) + closingEquity) throw new Error(`${spec.name}: the balance sheet doesn't balance`);
  if (assets[0] !== cash.ending![m - 1]) throw new Error(`${spec.name}: the ledger's cash isn't the cash budget's`);

  const s: Record<string, bigint> = {
    "manufacturing.materials.opening": rmOpenBal,
    "manufacturing.materials.purchases": sumB(purchases),
    "manufacturing.materials.available": rmOpenBal + sumB(purchases),
    "manufacturing.materials.closing": rmClose,
    "manufacturing.materials.used": rmOpenBal + sumB(purchases) - rmClose,
    "manufacturing.labor": sumB(laborCost),
    "manufacturing.overhead": variable ? sumB(ohVar) : sumB(ohTot),
    "manufacturing.manufactured": manufactured,
    sales,
    "cogs.opening": fgOpenValue,
    "cogs.manufactured": manufactured,
    "cogs.available": fgOpenValue + manufactured,
    "cogs.closing": fgCloseValue,
    cogs,
    ...(variable
      ? {
          variableSelling,
          contributionMargin: sales - cogs - variableSelling,
          fixedOverhead: bal("fixed overhead"),
          fixedSelling,
        }
      : { grossMargin: sales - cogs, selling: bal("selling") }),
    operatingIncome: operating,
    interest: bal("interest"),
    incomeBeforeTax: beforeTax,
    tax,
    netIncome,
    cash: assets[0]!,
    receivables: assets[1]!,
    rawMaterials: assets[2]!,
    finishedGoods: assets[3]!,
    currentAssets: assets[0]! + assets[1]! + assets[2]! + assets[3]!,
    equipment: assets[4]!,
    totalAssets: sumB(assets),
    payables: liabilities[0]!,
    lineOfCredit: liabilities[1]!,
    interestPayable: liabilities[2]!,
    taxPayable: liabilities[3]!,
    totalLiabilities: sumB(liabilities),
    "equity.opening": openingEquity,
    equity: closingEquity,
    totalLiabilitiesAndEquity: sumB(liabilities) + closingEquity,
  };
  const statements: Record<string, string> = {};
  for (const [k, v] of Object.entries(s)) statements[k] = money(v, opt.decimals);

  return {
    name: spec.name,
    title: c.title,
    settings: c.settings,
    periods,
    rows,
    unitCost: unitCostOf(times(ohRate, basePerUnit)),
    variableUnitCost: unitCostOf(oh ? times(centsOf(oh.rate), basePerUnit) : Z),
    overheadRate: perUnit(ohRate),
    statements,
    findings: c.findings,
  };
}

// ---------------------------------------------------------------------------
// Flexible budgets.

export interface FlexibleSpec {
  name: string;
  levels: number[];
  price: string;
  /** In the order written: an amount per unit, a fixed amount, or both, and an actual amount. */
  costs: { name: string; perUnit?: string; fixed?: string; actual?: string }[];
  planned?: number;
  actual?: { units: number; revenue?: string };
  note: string;
}

/** The flexible budget golden, worked by hand, with its performance report. */
const ASSEMBLY: FlexibleSpec = {
  name: "Hilltop assembly, March 2027",
  levels: [9000, 10000, 11000],
  price: "70",
  costs: [
    { name: "Direct materials", perUnit: "18", actual: "189,000" },
    { name: "Direct labor", perUnit: "12", actual: "123,500" },
    { name: "Variable overhead", perUnit: "4.50", actual: "47,900" },
    { name: "Selling, variable", perUnit: "2.50", actual: "25,400" },
    { name: "Fixed overhead", fixed: "60,000", actual: "61,000" },
    { name: "Fixed selling and administrative", fixed: "40,000", actual: "39,500" },
  ],
  planned: 10000,
  actual: { units: 10400, revenue: "724,880" },
  note: "A flexible budget at three activity levels, with a performance report at 10,400 units.",
};

/**
 * Levels only, with amounts per unit in fractions of a cent, a cost with a
 * per-unit part and a fixed part, and a fixed amount with cents that rounds
 * to the dollar: every column has to be footed.
 */
const PACKING: FlexibleSpec = {
  name: "Hilltop packing line, June 2027",
  levels: [4850, 5333, 6017],
  price: "12.35",
  costs: [
    { name: "Cartons", perUnit: "0.4125" },
    { name: "Packing labor", perUnit: "2.155" },
    { name: "Tape and labels", perUnit: "0.0875" },
    { name: "Utilities", perUnit: "0.0625", fixed: "1,150" },
    { name: "Line supervision", fixed: "9,400" },
    { name: "Equipment lease", fixed: "2,725.50" },
  ],
  note: "A flexible budget at three levels, with amounts per unit in fractions of a cent and a mixed cost.",
};

export function flexibleShorthand(f: FlexibleSpec): string {
  const lines = [`flexible-budget "${f.name}"`, `levels ${f.levels.map((n) => group(String(n))).join(" ")}`, `revenue ${f.price} per unit`];
  for (const c of f.costs) lines.push([`cost "${c.name}"`, c.perUnit && `${c.perUnit} per unit`, c.fixed && `fixed ${c.fixed}`].filter(Boolean).join(" "));
  if (f.planned !== undefined) lines.push(`planned ${group(String(f.planned))}`);
  if (f.actual) lines.push(`actual ${group(String(f.actual.units))}${f.actual.revenue ? ` revenue ${f.actual.revenue}` : ""}`);
  for (const c of f.costs) if (c.actual) lines.push(`actual "${c.name}" ${c.actual}`);
  return [`# ${f.note}`, lines[0], ...lines.slice(1).map((l) => `  ${l}`), "show flexible-budget"].join("\n");
}

export interface ExpectedFlexible {
  name: string;
  /** Row ids in order, each with its figures at every level. */
  levels: Record<string, string[]>;
  /** With a performance report, by its own rows (each cost whole): planning, activity variance, flexible, spending variance and actual figures. */
  report?: Record<string, [string, string, string, string, string]>;
}

/** Works a flexible budget out: each column's contribution margin and operating income rounded once, the lines footed to them. */
export function workFlexible(f: FlexibleSpec, decimals: 0 | 2 = 0): ExpectedFlexible {
  const U = decimals === 2 ? 1n : 100n;
  const r = (x: Q) => roundUnit(x, U);
  const variable = f.costs.map((c, i) => ({ c, i })).filter(({ c }) => c.perUnit);
  const fixed = f.costs.map((c, i) => ({ c, i })).filter(({ c }) => c.fixed);
  const ids = ["revenue", ...variable.map(({ i }) => `variable.${i}`), "variableTotal", "contributionMargin", ...fixed.map(({ i }) => `fixed.${i}`), "fixedTotal", "operatingIncome"];
  const fixedAmounts = fixed.map(({ c }) => r(centsOf(c.fixed!)));
  const fixedSum = fixedAmounts.reduce((a, b) => a + b, 0n);
  const column = (units: number): Record<string, bigint> => {
    const n = q(units);
    const revenue = times(n, centsOf(f.price));
    const costs = variable.map(({ c }) => times(n, centsOf(c.perUnit!)));
    // Operating income is rounded once; fixed costs are shown as written, so the contribution margin is
    // income plus fixed costs, and revenue and the variable costs are footed to it.
    const oi = r(minus(minus(revenue, total(costs)), q(fixedSum)));
    const cm = oi + fixedSum;
    const top = foot([revenue, ...costs.map((x) => minus(Z, x))], U, cm);
    const out: Record<string, bigint> = { revenue: top.parts[0]!, contributionMargin: cm, operatingIncome: oi };
    variable.forEach(({ i }, k) => (out[`variable.${i}`] = -top.parts[k + 1]!));
    fixed.forEach(({ i }, k) => (out[`fixed.${i}`] = fixedAmounts[k]!));
    out.variableTotal = variable.reduce((a, { i }) => a + out[`variable.${i}`]!, 0n);
    out.fixedTotal = fixed.reduce((a, { i }) => a + out[`fixed.${i}`]!, 0n);
    if (out.revenue! - out.variableTotal! !== cm || cm - out.fixedTotal! !== oi) throw new Error(`${f.name}: a column doesn't foot`);
    return out;
  };
  const levels: Record<string, string[]> = {};
  const columns = f.levels.map(column);
  for (const id of ids) levels[id] = columns.map((c) => money(c[id]!, decimals));
  if (f.planned === undefined || !f.actual) return { name: f.name, levels };

  // The report keeps each cost on one row, as written: its variable part plus its fixed part, from the footed column.
  const reportIds = ["revenue", ...f.costs.map((_, i) => `cost.${i}`), "totalCosts", "operatingIncome"];
  const asReport = (col: Record<string, bigint>) => {
    const out: Record<string, bigint> = { revenue: col.revenue!, operatingIncome: col.operatingIncome! };
    f.costs.forEach((_, i) => (out[`cost.${i}`] = (col[`variable.${i}`] ?? 0n) + (col[`fixed.${i}`] ?? 0n)));
    out.totalCosts = f.costs.reduce((a, _, i) => a + out[`cost.${i}`]!, 0n);
    if (out.revenue! - out.totalCosts! !== out.operatingIncome) throw new Error(`${f.name}: a report column doesn't foot`);
    return out;
  };
  const planning = asReport(column(f.planned));
  const flexible = asReport(column(f.actual.units));
  const actual: Record<string, bigint> = { revenue: r(centsOf(f.actual.revenue!)) };
  f.costs.forEach((c, i) => (actual[`cost.${i}`] = r(centsOf(c.actual!))));
  actual.totalCosts = f.costs.reduce((a, _, i) => a + actual[`cost.${i}`]!, 0n);
  actual.operatingIncome = actual.revenue! - actual.totalCosts;
  const isCost = (id: string) => id.startsWith("cost") || id === "totalCosts";
  /** A variance from one figure to another, labelled F when it raises operating income. */
  const variance = (id: string, from: bigint, to: bigint) => {
    const d = to - from;
    if (d === 0n) return money(0n, decimals);
    const raises = isCost(id) ? d < 0n : d > 0n;
    return `${money(d < 0n ? -d : d, decimals)} ${raises ? "F" : "U"}`;
  };
  const report: Record<string, [string, string, string, string, string]> = {};
  for (const id of reportIds) {
    report[id] = [
      money(planning[id]!, decimals),
      variance(id, planning[id]!, flexible[id]!),
      money(flexible[id]!, decimals),
      variance(id, flexible[id]!, actual[id]!),
      money(actual[id]!, decimals),
    ];
  }
  return { name: f.name, levels, report };
}

export interface BudgetSample {
  slug: string;
  text: string;
  expected: { budgets: ExpectedBudget[]; flexible: ExpectedFlexible[] };
}

/**
 * Hilltop's 2027 budget with the default settings (case 1) and the assembly
 * line's flexible budget, as `workBudget` and `workFlexible` take them, so a
 * test can work out what they become when a value changes.
 */
export function hilltopCases(): { budget: BudgetCase; flexible: FlexibleSpec } {
  return { budget: CASES[0]!, flexible: ASSEMBLY };
}

/** The master and flexible budgets with their expected figures. */
export function budgetSamples(): BudgetSample[] {
  const specs = [HILLTOP, MONTHLY];
  const flexible = [ASSEMBLY, PACKING];
  const text = `# Master and flexible budgets for the managerial pack. Read case 1 with set budget.costing variable or set budget.interest with-repayment for cases 2 and 3.\n\n${[...specs.map(budgetShorthand), ...flexible.map(flexibleShorthand)].join("\n\n")}\n`;
  return [{ slug: "budgets", text, expected: { budgets: CASES.map(workBudget), flexible: flexible.map((f) => workFlexible(f)) } }];
}
