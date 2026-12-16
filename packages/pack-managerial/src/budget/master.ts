/**
 * The master budget (section 6 of the Phase 5 plan): the operating
 * schedules by period, the cash budget with its line of credit, and the
 * year's budgeted income statement and balance sheet.
 *
 * Quantities are exact fractions throughout. Money is worked out exactly
 * and rounded once per figure to the budget's unit (whole dollars unless
 * `budget.decimals` is 2); a schedule with several lines is footed both
 * ways with `footGrid`, and every rounded figure is carried into the
 * schedules it feeds (decision 122), so each schedule adds up as printed and
 * the balance sheet balances to the unit.
 */
import { add, cents, div, fraction, mul, ONE, rate, sub, sum, ZERO } from "../exact.js";
import type { Fraction } from "../exact.js";
import { footGrid, footTo, roundTo } from "../footing.js";
import type { Unit } from "../footing.js";
import { formatMoney, formatQuantity, formatUnitAmount } from "../quantity.js";
import { lineOfCredit } from "./financing.js";
import { expand, periodCount, periodLabels } from "./read.js";
import type { BudgetInputs } from "./read.js";
import type { BudgetSettings } from "./settings.js";
import { budgetStatements } from "./statements.js";
import type { BudgetStatements } from "./statements.js";

/** A line of a schedule: one figure per period and, where it means something, one for the year. */
export type BudgetLine = {
  /** Stable within a budget, such as `production.units` or `cash.ending`. */
  id: string;
  /** What users see, in American English. */
  label: string;
  /** Shown with a rule above it: a total or a line worked out from those above. */
  total?: boolean;
} & (
  | {
      /** Units, pounds or hours: exact, shown to two decimal places at most. */
      kind: "quantity";
      values: Fraction[];
      year?: Fraction;
    }
  | {
      /** Integer cents in the budget's unit, as carried into later schedules. */
      kind: "money";
      values: number[];
      year?: number;
    }
  | {
      /** An amount per unit in cents, exact, shown to the cent. */
      kind: "per-unit";
      values: Fraction[];
    }
);

export interface BudgetSchedule {
  /** `sales`, `production`, `material.0`, `purchases`, `labor`, `overhead`, `selling`, `collections`, `payments` or `cash`. */
  id: string;
  title: string;
  lines: BudgetLine[];
}

/** A unit cost and its parts, exact and as shown (cents, footed to the total). */
export interface UnitCost {
  materials: Fraction;
  labor: Fraction;
  overhead: Fraction;
  total: Fraction;
  shown: { materials: number; labor: number; overhead: number; total: number };
}

export interface MasterBudget {
  name?: string;
  year: number;
  /** Q1 to Q4, or Jan to Dec. */
  periods: string[];
  decimals: 0 | 2;
  unit: Unit;
  schedules: BudgetSchedule[];
  /** Absorption cost per unit: materials, labor and overhead at the predetermined rate. */
  unitCost: UnitCost;
  /** Variable manufacturing cost per unit: materials, labor and variable overhead. */
  variableUnitCost: UnitCost;
  /** The predetermined overhead rate: the year's overhead over the year's base, in cents per labor hour or per unit. */
  overheadRate?: { rate: Fraction; per: "labor-hour" | "unit" };
  statements: BudgetStatements;
  /** Cash at the end of each period, and the minimum to keep. */
  endingCash: number[];
  minimumCash?: number;
  /** The line of credit still owed at year end. */
  loanOutstanding: number;
  /** Periods whose production, and materials (by index) whose purchases, come out negative. */
  negative: { production: number[]; purchases: { material: number; periods: number[] }[] };
  /** Collection and payment rates added up, in basis points. */
  collectionsTotal?: number;
  paymentsTotal?: number;
  /**
   * For linked highlight: each figure, as `<line id>@<period from 0>` or
   * `<line id>@year`, mapped to the figures it is worked out from.
   */
  links: Record<string, string[]>;
}

/** Collections or payments: the opening balance's row, then a row for each period's sales or purchases, by period. */
interface SpreadGrid {
  cells: number[][];
  columnTotals: number[];
  rowTotals: number[];
  total: number;
}

const range = (n: number) => Array.from({ length: n }, (_, k) => k);
const ceil = (x: Fraction): Fraction => fraction(x.num >= 0n ? (x.num + x.den - 1n) / x.den : -(-x.num / x.den));
const total = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** Works out a master budget from what its block says. */
export function masterBudget(inputs: BudgetInputs, settings: BudgetSettings, name?: string): MasterBudget {
  const m = periodCount(inputs.grain);
  const K = range(m);
  const periods = periodLabels(inputs.grain);
  const unit = settings.unit;
  const round = (x: Fraction) => roundTo(x, unit);
  /** A money total from the block, rounded to the budget's unit. */
  const money = (c: number) => roundTo(cents(c), unit);
  const moneyList = (list: readonly number[]) => expand(list, m, 0).map(money);
  const zeros = () => K.map(() => 0);
  const links: Record<string, string[]> = {};
  /** Records that each period's figure on `id` is worked out from the given figures. */
  const link = (id: string, from: (k: number) => (string | false | undefined)[]) => {
    for (const k of K) links[`${id}@${k}`] = from(k).filter((x): x is string => !!x);
  };
  const linkYear = (id: string, from: string[]) => (links[`${id}@year`] = from);
  const allPeriods = (id: string) => K.map((k) => `${id}@${k}`);
  const schedules: BudgetSchedule[] = [];

  // 1. Sales.
  const units = expand(inputs.sales, m, 0).map((n) => fraction(n));
  const price = expand(inputs.price, m, ZERO);
  const revenue = footGrid([units.map((u, k) => mul(u, price[k]!))], unit).cells[0]!;
  schedules.push({
    id: "sales",
    title: "Sales budget",
    lines: [
      { id: "sales.units", label: "Units sold", kind: "quantity", values: units, year: sum(units) },
      { id: "sales.price", label: "Selling price per unit", kind: "per-unit", values: price },
      { id: "sales.revenue", label: "Sales revenue", kind: "money", values: revenue, year: total(revenue), total: true },
    ],
  });
  link("sales.revenue", (k) => [`sales.units@${k}`, `sales.price@${k}`]);
  linkYear("sales.units", allPeriods("sales.units"));
  linkYear("sales.revenue", allPeriods("sales.revenue"));

  // 2. Production in units.
  const fg = inputs.finishedGoods;
  const fgEnding = fg.ending;
  const nextSales = (k: number) => (k + 1 < m ? units[k + 1]! : inputs.next !== undefined ? fraction(inputs.next) : ZERO);
  const endingFG = K.map((k) => {
    if (!fgEnding) return ZERO;
    if ("units" in fgEnding) return fraction(expand(fgEnding.units, m, 0)[k]!);
    if (k === m - 1 && fg.closing !== undefined) return fraction(fg.closing);
    const target = mul(nextSales(k), rate(fgEnding.rate));
    return settings.wholeUnits ? ceil(target) : target;
  });
  const openingFG = K.map((k) => (k === 0 ? fraction(fg.opening) : endingFG[k - 1]!));
  const neededFG = K.map((k) => add(units[k]!, endingFG[k]!));
  const production = K.map((k) => sub(neededFG[k]!, openingFG[k]!));
  schedules.push({
    id: "production",
    title: "Production budget",
    lines: [
      { id: "production.sales", label: "Units sold", kind: "quantity", values: units, year: sum(units) },
      { id: "production.ending", label: "Add: ending finished goods", kind: "quantity", values: endingFG, year: endingFG[m - 1]! },
      { id: "production.needed", label: "Total units needed", kind: "quantity", values: neededFG, year: add(sum(units), endingFG[m - 1]!), total: true },
      { id: "production.opening", label: "Less: opening finished goods", kind: "quantity", values: openingFG, year: openingFG[0]! },
      { id: "production.units", label: "Units to produce", kind: "quantity", values: production, year: sum(production), total: true },
    ],
  });
  link("production.sales", (k) => [`sales.units@${k}`]);
  link("production.ending", (k) => [fgEnding && "rate" in fgEnding && !(k === m - 1 && fg.closing !== undefined) && k + 1 < m && `sales.units@${k + 1}`]);
  link("production.needed", (k) => [`production.sales@${k}`, `production.ending@${k}`]);
  link("production.opening", (k) => [k > 0 && `production.ending@${k - 1}`]);
  link("production.units", (k) => [`production.needed@${k}`, `production.opening@${k}`]);
  linkYear("production.units", allPeriods("production.units"));

  // 3. Direct materials, one schedule per material, with purchase costs footed across materials.
  const materials = inputs.materials.map((mat) => {
    const needs = production.map((p) => mul(p, mat.perUnit));
    const end = mat.ending;
    const list = end && "quantities" in end ? expand(end.quantities, m, ZERO) : undefined;
    const ending = K.map((k) => (!end ? ZERO : list ? list[k]! : "rate" in end && k < m - 1 ? mul(needs[k + 1]!, rate(end.rate)) : (mat.closing ?? ZERO)));
    const opening = K.map((k) => (k === 0 ? mat.opening : ending[k - 1]!));
    const needed = K.map((k) => add(needs[k]!, ending[k]!));
    const purchases = K.map((k) => sub(needed[k]!, opening[k]!));
    return { mat, needs, ending, opening, needed, purchases, cost: purchases.map((q) => mul(q, mat.price)) };
  });
  const purchaseGrid = materials.length ? footGrid(materials.map((x) => x.cost), unit) : { cells: [], columnTotals: zeros() };
  const purchases = purchaseGrid.columnTotals;
  materials.forEach((x, i) => {
    const id = `material.${i}`;
    const word = x.mat.unitWord ? ` (${x.mat.unitWord})` : "";
    const costs = purchaseGrid.cells[i]!;
    schedules.push({
      id,
      title: `Direct materials budget: ${x.mat.name}`,
      lines: [
        { id: `${id}.production`, label: "Units to produce", kind: "quantity", values: production, year: sum(production) },
        { id: `${id}.needs`, label: `Needed for production${word}`, kind: "quantity", values: x.needs, year: sum(x.needs) },
        { id: `${id}.ending`, label: `Add: ending inventory${word}`, kind: "quantity", values: x.ending, year: x.ending[m - 1]! },
        { id: `${id}.needed`, label: `Total needed${word}`, kind: "quantity", values: x.needed, year: add(sum(x.needs), x.ending[m - 1]!), total: true },
        { id: `${id}.opening`, label: `Less: opening inventory${word}`, kind: "quantity", values: x.opening, year: x.opening[0]! },
        { id: `${id}.purchases`, label: `To purchase${word}`, kind: "quantity", values: x.purchases, year: sum(x.purchases), total: true },
        { id: `${id}.price`, label: "Price per unit of material", kind: "per-unit", values: K.map(() => x.mat.price) },
        { id: `${id}.cost`, label: "Cost of purchases", kind: "money", values: costs, year: total(costs), total: true },
      ],
    });
    link(`${id}.production`, (k) => [`production.units@${k}`]);
    link(`${id}.needs`, (k) => [`${id}.production@${k}`]);
    link(`${id}.ending`, (k) => [x.mat.ending && "rate" in x.mat.ending && k < m - 1 && `${id}.needs@${k + 1}`]);
    link(`${id}.needed`, (k) => [`${id}.needs@${k}`, `${id}.ending@${k}`]);
    link(`${id}.opening`, (k) => [k > 0 && `${id}.ending@${k - 1}`]);
    link(`${id}.purchases`, (k) => [`${id}.needed@${k}`, `${id}.opening@${k}`]);
    link(`${id}.cost`, (k) => [`${id}.purchases@${k}`]);
    linkYear(`${id}.cost`, allPeriods(`${id}.cost`));
  });
  /** Where each period's purchase cost total is: one material's cost line, or the total line across several. */
  const purchasesId = materials.length === 1 ? "material.0.cost" : "purchases.total";
  if (materials.length > 1) {
    schedules.push({
      id: "purchases",
      title: "Direct materials purchases",
      lines: [
        ...materials.map((x, i): BudgetLine => ({ id: `purchases.${i}`, label: x.mat.name, kind: "money", values: purchaseGrid.cells[i]!, year: total(purchaseGrid.cells[i]!) })),
        { id: "purchases.total", label: "Total cost of purchases", kind: "money", values: purchases, year: total(purchases), total: true },
      ],
    });
    materials.forEach((_, i) => link(`purchases.${i}`, (k) => [`material.${i}.cost@${k}`]));
    link("purchases.total", (k) => materials.map((_, i) => `purchases.${i}@${k}`));
  }

  // 4. Direct labor.
  const labor = inputs.labor;
  const hours = labor ? production.map((p) => mul(p, labor.hours)) : K.map(() => ZERO);
  const laborCost = labor ? footGrid([hours.map((h) => mul(h, labor.rate))], unit).cells[0]! : zeros();
  if (labor) {
    schedules.push({
      id: "labor",
      title: "Direct labor budget",
      lines: [
        { id: "labor.production", label: "Units to produce", kind: "quantity", values: production, year: sum(production) },
        { id: "labor.hours", label: "Direct labor hours", kind: "quantity", values: hours, year: sum(hours) },
        { id: "labor.rate", label: "Rate per hour", kind: "per-unit", values: K.map(() => labor.rate) },
        { id: "labor.cost", label: "Direct labor cost", kind: "money", values: laborCost, year: total(laborCost), total: true },
      ],
    });
    link("labor.production", (k) => [`production.units@${k}`]);
    link("labor.hours", (k) => [`labor.production@${k}`]);
    link("labor.cost", (k) => [`labor.hours@${k}`]);
    linkYear("labor.cost", allPeriods("labor.cost"));
  }

  // 5. Manufacturing overhead, and 6. selling and administrative: a variable part and a fixed part, of which depreciation is non-cash.
  const overhead = inputs.overhead;
  const ohBase = overhead?.per === "unit" ? production : hours;
  const ohGrid = overhead ? footGrid([ohBase.map((b) => mul(b, overhead.rate)), moneyList(overhead.fixed).map(cents)], unit) : undefined;
  const ohVariable = ohGrid?.cells[0] ?? zeros();
  const ohFixed = ohGrid?.cells[1] ?? zeros();
  const ohTotal = ohGrid?.columnTotals ?? zeros();
  const ohDepreciation = overhead ? moneyList(overhead.depreciation) : zeros();
  const ohCash = K.map((k) => ohTotal[k]! - ohDepreciation[k]!);
  if (overhead) {
    const base = overhead.per === "unit" ? { id: "overhead.base", label: "Units to produce", from: "production.units" } : { id: "overhead.base", label: "Direct labor hours", from: "labor.hours" };
    schedules.push({
      id: "overhead",
      title: "Manufacturing overhead budget",
      lines: [
        { id: base.id, label: base.label, kind: "quantity", values: ohBase, year: sum(ohBase) },
        { id: "overhead.variable", label: "Variable overhead", kind: "money", values: ohVariable, year: total(ohVariable) },
        { id: "overhead.fixed", label: "Fixed overhead", kind: "money", values: ohFixed, year: total(ohFixed) },
        { id: "overhead.total", label: "Total overhead", kind: "money", values: ohTotal, year: total(ohTotal), total: true },
        { id: "overhead.depreciation", label: "Less: depreciation", kind: "money", values: ohDepreciation, year: total(ohDepreciation) },
        { id: "overhead.cash", label: "Cash paid for overhead", kind: "money", values: ohCash, year: total(ohCash), total: true },
      ],
    });
    link("overhead.base", (k) => [`${base.from}@${k}`]);
    link("overhead.variable", (k) => [`overhead.base@${k}`]);
    link("overhead.total", (k) => [`overhead.variable@${k}`, `overhead.fixed@${k}`]);
    link("overhead.cash", (k) => [`overhead.total@${k}`, `overhead.depreciation@${k}`]);
    linkYear("overhead.total", allPeriods("overhead.total"));
  }

  const selling = inputs.selling;
  const sellingByRevenue = selling !== undefined && "ofSales" in selling;
  const sVariableExact = !selling
    ? K.map(() => ZERO)
    : "perUnit" in selling
      ? units.map((u) => mul(u, selling.perUnit))
      : revenue.map((r) => mul(cents(r), rate(selling.ofSales)));
  const sGrid = selling ? footGrid([sVariableExact, moneyList(selling.fixed).map(cents)], unit) : undefined;
  const sVariable = sGrid?.cells[0] ?? zeros();
  const sFixed = sGrid?.cells[1] ?? zeros();
  const sTotal = sGrid?.columnTotals ?? zeros();
  const sDepreciation = selling ? moneyList(selling.depreciation) : zeros();
  const sCash = K.map((k) => sTotal[k]! - sDepreciation[k]!);
  if (selling) {
    schedules.push({
      id: "selling",
      title: "Selling and administrative budget",
      lines: [
        sellingByRevenue
          ? { id: "selling.base", label: "Sales revenue", kind: "money", values: revenue, year: total(revenue) }
          : { id: "selling.base", label: "Units sold", kind: "quantity", values: units, year: sum(units) },
        { id: "selling.variable", label: "Variable expenses", kind: "money", values: sVariable, year: total(sVariable) },
        { id: "selling.fixed", label: "Fixed expenses", kind: "money", values: sFixed, year: total(sFixed) },
        { id: "selling.total", label: "Total expenses", kind: "money", values: sTotal, year: total(sTotal), total: true },
        { id: "selling.depreciation", label: "Less: depreciation", kind: "money", values: sDepreciation, year: total(sDepreciation) },
        { id: "selling.cash", label: "Cash paid for expenses", kind: "money", values: sCash, year: total(sCash), total: true },
      ],
    });
    link("selling.base", (k) => [sellingByRevenue ? `sales.revenue@${k}` : `sales.units@${k}`]);
    link("selling.variable", (k) => [`selling.base@${k}`]);
    link("selling.total", (k) => [`selling.variable@${k}`, `selling.fixed@${k}`]);
    link("selling.cash", (k) => [`selling.total@${k}`, `selling.depreciation@${k}`]);
    linkYear("selling.total", allPeriods("selling.total"));
  }

  // 7. Unit product cost: absorption (overhead at the year's predetermined rate) and variable.
  const materialsPerUnit = sum(inputs.materials.map((x) => mul(x.perUnit, x.price)));
  const laborPerUnit = labor ? mul(labor.hours, labor.rate) : ZERO;
  const basePerUnit = overhead?.per === "unit" ? ONE : labor ? labor.hours : ZERO;
  const yearBase = sum(ohBase);
  const ohRate = overhead && yearBase.num !== 0n ? div(cents(total(ohTotal)), yearBase) : ZERO;
  const unitCost = costOf(materialsPerUnit, laborPerUnit, mul(ohRate, basePerUnit));
  const variableUnitCost = costOf(materialsPerUnit, laborPerUnit, overhead ? mul(overhead.rate, basePerUnit) : ZERO);

  // 8 and 9. Collections and payments: a period's amount collected or paid over the following periods by the rate list.
  // Each period's amount is collected to the unit: its instalments in the year are rounded on their own, and the
  // last of them takes what is left of the year's share rounded once. A period's collections are the sum of its cells.
  const spread = (amounts: readonly number[], opening: number, rates: readonly number[]): SpreadGrid => {
    const cells: number[][] = [K.map((k) => (k === 0 ? opening : 0))];
    for (const j of K) {
      const row = K.map(() => 0);
      const due = K.filter((k) => k >= j && k - j < rates.length);
      const parts = due.map((k) => mul(cents(amounts[j]!), rate(rates[k - j]!)));
      const whole = round(sum(parts));
      let given = 0;
      due.forEach((k, i) => {
        row[k] = i < due.length - 1 ? round(parts[i]!) : whole - given;
        given += row[k]!;
      });
      cells.push(row);
    }
    const columnTotals = K.map((k) => total(cells.map((r) => r[k]!)));
    const rowTotals = cells.map(total);
    return { cells, columnTotals, rowTotals, total: total(columnTotals) };
  };
  const openingReceivables = money(inputs.opening.receivables);
  const openingPayables = money(inputs.opening.payables);
  const collectionsGrid = spread(revenue, openingReceivables, inputs.collections ?? [10_000]);
  const paymentsGrid = spread(purchases, openingPayables, inputs.purchasesPaid ?? [10_000]);
  const collections = collectionsGrid.columnTotals;
  const payments = paymentsGrid.columnTotals;
  const spreadLines = (prefix: string, grid: SpreadGrid, openingLabel: string, from: (j: number) => string): BudgetLine[] => [
    { id: `${prefix}.opening`, label: openingLabel, kind: "money", values: grid.cells[0]!, year: grid.rowTotals[0]! },
    ...K.map((j): BudgetLine => ({ id: `${prefix}.from.${j}`, label: from(j), kind: "money", values: grid.cells[j + 1]!, year: grid.rowTotals[j + 1]! })),
    { id: `${prefix}.total`, label: prefix === "collections" ? "Total collections" : "Total payments", kind: "money", values: grid.columnTotals, year: grid.total, total: true },
  ];
  schedules.push({
    id: "collections",
    title: "Expected cash collections",
    lines: spreadLines("collections", collectionsGrid, "Opening accounts receivable", (j) => `${periods[j]} sales`),
  });
  K.forEach((j) => link(`collections.from.${j}`, (k) => [k >= j && `sales.revenue@${j}`]));
  link("collections.total", (k) => ["collections.opening", ...K.map((j) => `collections.from.${j}`)].map((id) => k === 0 || id !== "collections.opening" ? `${id}@${k}` : false));
  schedules.push({
    id: "payments",
    title: "Expected payments for materials",
    lines: spreadLines("payments", paymentsGrid, "Opening accounts payable", (j) => `${periods[j]} purchases`),
  });
  K.forEach((j) => link(`payments.from.${j}`, (k) => [k >= j && `${purchasesId}@${j}`]));
  link("payments.total", (k) => ["payments.opening", ...K.map((j) => `payments.from.${j}`)].map((id) => k === 0 || id !== "payments.opening" ? `${id}@${k}` : false));

  // 10 and 11. The cash budget, period by period, with the line of credit.
  const capex = moneyList(inputs.capex);
  const dividends = moneyList(inputs.dividends);
  const taxPayments = moneyList(inputs.taxPayments);
  const minimum = inputs.minimumCash !== undefined ? money(inputs.minimumCash) : undefined;
  const openingLoan = money(inputs.opening.loan);
  const borrow = inputs.borrow;
  const multiple = Math.max(unit === "cent" ? 1 : 100, borrow?.multiple !== undefined ? money(borrow.multiple) : 0);
  const credit = borrow
    ? lineOfCredit({
        rate: borrow.rate,
        multiple,
        periods: m,
        ...(minimum !== undefined && { minimum }),
        convention: settings.interest,
        repayInMultiples: settings.repayInMultiples,
        unit,
        opening: openingLoan,
      })
    : undefined;
  const cash = { opening: zeros(), available: zeros(), disbursements: zeros(), excess: zeros(), borrowing: zeros(), repayment: zeros(), interest: zeros(), financing: zeros(), ending: zeros() };
  let running = money(inputs.opening.cash);
  for (const k of K) {
    cash.opening[k] = running;
    cash.available[k] = running + collections[k]!;
    cash.disbursements[k] = payments[k]! + laborCost[k]! + ohCash[k]! + sCash[k]! + capex[k]! + dividends[k]! + taxPayments[k]!;
    cash.excess[k] = cash.available[k]! - cash.disbursements[k]!;
    const step = credit?.step(k, cash.excess[k]!) ?? { borrowing: 0, repayment: 0, interest: 0 };
    cash.borrowing[k] = step.borrowing;
    cash.repayment[k] = step.repayment;
    cash.interest[k] = step.interest;
    cash.financing[k] = step.borrowing - step.repayment - step.interest;
    cash.ending[k] = cash.excess[k]! + cash.financing[k]!;
    running = cash.ending[k]!;
  }
  const flow = (id: string, label: string, values: number[], extra: Partial<BudgetLine> = {}): BudgetLine => ({ id, label, kind: "money", values, year: total(values), ...extra }) as BudgetLine;
  const cashLines: BudgetLine[] = [
    { id: "cash.opening", label: "Opening cash", kind: "money", values: cash.opening, year: cash.opening[0]! },
    flow("cash.collections", "Add: collections from customers", collections),
    { id: "cash.available", label: "Total cash available", kind: "money", values: cash.available, year: cash.opening[0]! + total(collections), total: true },
    flow("cash.materials", "Less: materials", payments),
    ...(labor ? [flow("cash.labor", "Less: direct labor", laborCost)] : []),
    ...(overhead ? [flow("cash.overhead", "Less: manufacturing overhead", ohCash)] : []),
    ...(selling ? [flow("cash.selling", "Less: selling and administrative", sCash)] : []),
    ...(inputs.capex.length ? [flow("cash.capex", "Less: equipment purchases", capex)] : []),
    ...(inputs.dividends.length ? [flow("cash.dividends", "Less: dividends", dividends)] : []),
    ...(inputs.taxPayments.length ? [flow("cash.tax", "Less: income tax", taxPayments)] : []),
    flow("cash.disbursements", "Total disbursements", cash.disbursements, { total: true }),
    { id: "cash.excess", label: "Excess (deficiency) of cash", kind: "money", values: cash.excess, year: cash.opening[0]! + total(collections) - total(cash.disbursements), total: true },
    ...(borrow
      ? [
          flow("cash.borrowing", "Borrowing", cash.borrowing),
          flow("cash.repayment", "Repayment", cash.repayment),
          flow("cash.interest", "Interest", cash.interest),
          flow("cash.financing", "Total financing", cash.financing, { total: true }),
        ]
      : []),
    { id: "cash.ending", label: "Ending cash", kind: "money", values: cash.ending, year: cash.ending[m - 1]!, total: true },
  ];
  schedules.push({ id: "cash", title: "Cash budget", lines: cashLines });
  const disbursed = cashLines.filter((l) => /^cash\.(materials|labor|overhead|selling|capex|dividends|tax)$/.test(l.id)).map((l) => l.id);
  link("cash.opening", (k) => [k > 0 && `cash.ending@${k - 1}`]);
  link("cash.collections", (k) => [`collections.total@${k}`]);
  link("cash.available", (k) => [`cash.opening@${k}`, `cash.collections@${k}`]);
  link("cash.materials", (k) => [`payments.total@${k}`]);
  link("cash.labor", (k) => [labor && `labor.cost@${k}`]);
  link("cash.overhead", (k) => [overhead && `overhead.cash@${k}`]);
  link("cash.selling", (k) => [selling && `selling.cash@${k}`]);
  link("cash.disbursements", (k) => disbursed.map((id) => `${id}@${k}`));
  link("cash.excess", (k) => [`cash.available@${k}`, `cash.disbursements@${k}`]);
  if (borrow) {
    link("cash.borrowing", (k) => [`cash.excess@${k}`]);
    link("cash.repayment", (k) => [`cash.excess@${k}`]);
    link("cash.interest", (k) => [`cash.borrowing@${k}`, k > 0 && `cash.borrowing@${k - 1}`]);
    link("cash.financing", (k) => [`cash.borrowing@${k}`, `cash.repayment@${k}`, `cash.interest@${k}`]);
  }
  link("cash.ending", (k) => [`cash.excess@${k}`, borrow && `cash.financing@${k}`]);
  for (const id of cashLines.map((l) => l.id)) links[`${id}@year`] ??= allPeriods(id);
  links["cash.opening@year"] = ["cash.opening@0"];
  links["cash.ending@year"] = [`cash.ending@${m - 1}`];

  // 12 and 13. The year's income statement and balance sheet.
  const rawMaterialsValue = (pick: (x: (typeof materials)[number]) => Fraction) => round(sum(materials.map((x) => mul(pick(x), x.mat.price))));
  const statements = budgetStatements({
    costing: settings.costing,
    unit,
    revenue: total(revenue),
    purchases: total(purchases),
    rawMaterials: { opening: rawMaterialsValue((x) => x.mat.opening), closing: rawMaterialsValue((x) => x.ending[m - 1]!) },
    finishedGoods: {
      openingUnits: fraction(fg.opening),
      closingUnits: endingFG[m - 1]!,
      openingCost: fg.cost !== undefined ? money(fg.cost) : undefined,
    },
    unitCost: unitCost.total,
    variableUnitCost: variableUnitCost.total,
    labor: total(laborCost),
    overhead: { variable: total(ohVariable), fixed: total(ohFixed), depreciation: total(ohDepreciation) },
    selling: { variable: total(sVariable), fixed: total(sFixed), depreciation: total(sDepreciation) },
    interest: total(cash.interest) + (credit?.accrued() ?? 0),
    interestPayable: credit?.accrued() ?? 0,
    taxRate: inputs.tax,
    cash: cash.ending[m - 1]!,
    receivables: openingReceivables + total(revenue) - total(collections),
    payables: openingPayables + total(purchases) - total(payments),
    lineOfCredit: credit?.balance() ?? openingLoan,
    capex: total(capex),
    dividends: total(dividends),
    taxPayments: total(taxPayments),
    opening: {
      cash: money(inputs.opening.cash),
      receivables: openingReceivables,
      payables: openingPayables,
      equipment: money(inputs.opening.equipment),
      loan: openingLoan,
      taxPayable: money(inputs.opening.taxPayable),
    },
  });
  // The statements' figures, as `statement.<figure id>`, linked to the year totals they come from and to each other.
  const statementLinks: Record<string, (string | false | undefined)[]> = {
    sales: ["sales.revenue@year"],
    "manufacturing.materials.purchases": [`${purchasesId}@year`],
    "manufacturing.materials.used": ["statement.manufacturing.materials.available", "statement.manufacturing.materials.closing"],
    "manufacturing.labor": [labor && "labor.cost@year"],
    "manufacturing.overhead": [overhead && (settings.costing === "variable" ? "overhead.variable@year" : "overhead.total@year")],
    "manufacturing.manufactured": ["statement.manufacturing.materials.used", "statement.manufacturing.labor", "statement.manufacturing.overhead"],
    "cogs.manufactured": ["statement.manufacturing.manufactured"],
    cogs: ["statement.cogs.available", "statement.cogs.closing"],
    grossMargin: ["statement.sales", "statement.cogs"],
    selling: [selling && "selling.total@year"],
    variableSelling: [selling && "selling.variable@year"],
    fixedSelling: [selling && "selling.fixed@year"],
    fixedOverhead: [overhead && "overhead.fixed@year"],
    contributionMargin: ["statement.sales", "statement.cogs", "statement.variableSelling"],
    interest: [borrow && "cash.interest@year"],
    incomeBeforeTax: ["statement.operatingIncome", "statement.interest"],
    tax: ["statement.incomeBeforeTax"],
    netIncome: ["statement.incomeBeforeTax", "statement.tax"],
    cash: ["cash.ending@year"],
    receivables: ["sales.revenue@year", "collections.total@year"],
    payables: [`${purchasesId}@year`, "payments.total@year"],
    lineOfCredit: [borrow && "cash.borrowing@year", borrow && "cash.repayment@year"],
    rawMaterials: ["statement.manufacturing.materials.closing"],
    finishedGoods: ["statement.cogs.closing"],
    equity: ["statement.equity.opening", "statement.netIncome"],
  };
  for (const [id, from] of Object.entries(statementLinks)) links[`statement.${id}`] = from.filter((x): x is string => !!x);

  return {
    ...(name !== undefined && { name }),
    year: inputs.year,
    periods,
    decimals: settings.decimals,
    unit,
    schedules,
    unitCost,
    variableUnitCost,
    ...(overhead && { overheadRate: { rate: ohRate, per: overhead.per } }),
    statements,
    endingCash: cash.ending,
    ...(minimum !== undefined && { minimumCash: minimum }),
    loanOutstanding: credit?.balance() ?? openingLoan,
    negative: {
      production: K.filter((k) => production[k]!.num < 0n),
      purchases: materials.map((x, i) => ({ material: i, periods: K.filter((k) => x.purchases[k]!.num < 0n) })).filter((x) => x.periods.length),
    },
    ...(inputs.collections && { collectionsTotal: total(inputs.collections) }),
    ...(inputs.purchasesPaid && { paymentsTotal: total(inputs.purchasesPaid) }),
    links,
  };
}

/** A unit cost from its three parts, exact, and as shown: each part to the cent, footed to the total rounded once. */
function costOf(materials: Fraction, labor: Fraction, overhead: Fraction): UnitCost {
  const exact = add(add(materials, labor), overhead);
  const footed = footTo([materials, labor, overhead], "cent");
  return { materials, labor, overhead, total: exact, shown: { materials: footed.parts[0]!, labor: footed.parts[1]!, overhead: footed.parts[2]!, total: footed.total } };
}

/** A line's figures as shown, one per period and then the year (empty where the line has no year figure). */
export function shownLine(line: BudgetLine, decimals: 0 | 2): string[] {
  switch (line.kind) {
    case "quantity":
      return [...line.values.map(formatQuantity), line.year ? formatQuantity(line.year) : ""];
    case "money":
      return [...line.values.map((c) => formatMoney(c, decimals)), line.year !== undefined ? formatMoney(line.year, decimals) : ""];
    case "per-unit":
      return [...line.values.map((c) => formatUnitAmount(c)), ""];
  }
}

/** Every line of every schedule by id. */
export function budgetLines(budget: MasterBudget): Map<string, BudgetLine> {
  return new Map(budget.schedules.flatMap((s) => s.lines.map((l) => [l.id, l] as const)));
}
