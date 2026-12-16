/**
 * The budgeted income statement and balance sheet for the year, the last
 * steps of the master budget. Every figure comes in already
 * rounded to the budget's unit, as the schedules carry it, and each derived
 * line is the difference of carried figures, so the statements add up as
 * printed and the balance sheet balances by construction.
 */
import { cents, mul, rate } from "../exact.js";
import type { Fraction } from "../exact.js";
import { roundTo } from "../footing.js";
import type { Unit } from "../footing.js";

export interface StatementInputs {
  costing: "absorption" | "variable";
  unit: Unit;
  /** Year totals from the schedules, integer cents. */
  revenue: number;
  purchases: number;
  rawMaterials: { opening: number; closing: number };
  finishedGoods: { openingUnits: Fraction; closingUnits: Fraction; openingCost?: number | undefined };
  /** Exact cents per unit. */
  unitCost: Fraction;
  variableUnitCost: Fraction;
  labor: number;
  overhead: { variable: number; fixed: number; depreciation: number };
  selling: { variable: number; fixed: number; depreciation: number };
  /** Interest expense for the year: paid, plus any accrued at year end. */
  interest: number;
  interestPayable: number;
  /** Basis points. */
  taxRate: number;
  /** Year-end balances from the cash budget and the schedules. */
  cash: number;
  receivables: number;
  payables: number;
  lineOfCredit: number;
  capex: number;
  dividends: number;
  taxPayments: number;
  opening: { cash: number; receivables: number; payables: number; equipment: number; loan: number; taxPayable: number };
}

/** One line of a statement, integer cents. */
export interface StatementLine {
  id: string;
  label: string;
  cents: number;
  /** A line worked out from those above it, shown with a rule. */
  total?: boolean;
}

export interface BudgetStatements {
  costing: "absorption" | "variable";
  /** Cost of goods manufactured: materials used, labor and overhead (all of it, or the variable part). */
  manufacturing: StatementLine[];
  income: StatementLine[];
  balanceSheet: { assets: StatementLine[]; liabilities: StatementLine[]; equity: StatementLine[] };
  /** Opening equity is what balances the opening balance sheet; then net income in and dividends out. */
  equity: { opening: number; netIncome: number; dividends: number; closing: number };
  /** Every figure above by id, for tests and tools. */
  figures: Record<string, number>;
  /** Total assets equal total liabilities and equity. Always true unless something upstream is wrong. */
  balanced: boolean;
}

export function budgetStatements(s: StatementInputs): BudgetStatements {
  const round = (x: Fraction) => roundTo(x, s.unit);
  const variable = s.costing === "variable";
  const unitCost = variable ? s.variableUnitCost : s.unitCost;
  const fgOpening = !variable && s.finishedGoods.openingCost !== undefined ? s.finishedGoods.openingCost : round(mul(s.finishedGoods.openingUnits, unitCost));
  const fgClosing = round(mul(s.finishedGoods.closingUnits, unitCost));

  const available = s.rawMaterials.opening + s.purchases;
  const materialsUsed = available - s.rawMaterials.closing;
  const overhead = variable ? s.overhead.variable : s.overhead.variable + s.overhead.fixed;
  const manufactured = materialsUsed + s.labor + overhead;
  const manufacturing: StatementLine[] = [
    { id: "materials.opening", label: "Opening raw materials", cents: s.rawMaterials.opening },
    { id: "materials.purchases", label: "Add: purchases of raw materials", cents: s.purchases },
    { id: "materials.available", label: "Raw materials available for use", cents: available, total: true },
    { id: "materials.closing", label: "Less: ending raw materials", cents: s.rawMaterials.closing },
    { id: "materials.used", label: "Direct materials used", cents: materialsUsed, total: true },
    { id: "labor", label: "Direct labor", cents: s.labor },
    { id: "overhead", label: variable ? "Variable manufacturing overhead" : "Manufacturing overhead applied", cents: overhead },
    { id: "manufactured", label: variable ? "Variable cost of goods manufactured" : "Cost of goods manufactured", cents: manufactured, total: true },
  ];

  const goodsAvailable = fgOpening + manufactured;
  const cogs = goodsAvailable - fgClosing;
  const cogsLines: StatementLine[] = [
    { id: "cogs.opening", label: "Opening finished goods", cents: fgOpening },
    { id: "cogs.manufactured", label: variable ? "Add: variable cost of goods manufactured" : "Add: cost of goods manufactured", cents: manufactured },
    { id: "cogs.available", label: "Goods available for sale", cents: goodsAvailable, total: true },
    { id: "cogs.closing", label: "Less: ending finished goods", cents: fgClosing },
    { id: "cogs", label: variable ? "Variable cost of goods sold" : "Cost of goods sold", cents: cogs, total: true },
  ];
  let operatingIncome: number;
  const income: StatementLine[] = [{ id: "sales", label: "Sales", cents: s.revenue }, ...cogsLines];
  if (variable) {
    const contribution = s.revenue - cogs - s.selling.variable;
    operatingIncome = contribution - s.overhead.fixed - s.selling.fixed;
    income.push(
      { id: "variableSelling", label: "Variable selling and administrative expenses", cents: s.selling.variable },
      { id: "contributionMargin", label: "Contribution margin", cents: contribution, total: true },
      { id: "fixedOverhead", label: "Fixed manufacturing overhead", cents: s.overhead.fixed },
      { id: "fixedSelling", label: "Fixed selling and administrative expenses", cents: s.selling.fixed },
    );
  } else {
    const gross = s.revenue - cogs;
    const sellingTotal = s.selling.variable + s.selling.fixed;
    operatingIncome = gross - sellingTotal;
    income.push({ id: "grossMargin", label: "Gross margin", cents: gross, total: true }, { id: "selling", label: "Selling and administrative expenses", cents: sellingTotal });
  }
  const beforeTax = operatingIncome - s.interest;
  // Tax on the year's income before taxes, worked out once, so a period's loss offsets the year's other periods.
  // A loss for the year gets no tax benefit: nothing refunded, and no deferred tax asset for the loss carried forward.
  const tax = beforeTax > 0 ? round(mul(cents(beforeTax), rate(s.taxRate))) : 0;
  const netIncome = beforeTax - tax;
  income.push(
    { id: "operatingIncome", label: "Operating income", cents: operatingIncome, total: true },
    { id: "interest", label: "Interest expense", cents: s.interest },
    { id: "incomeBeforeTax", label: "Income before income taxes", cents: beforeTax, total: true },
    { id: "tax", label: "Income tax expense", cents: tax },
    { id: "netIncome", label: "Net income", cents: netIncome, total: true },
  );

  const o = s.opening;
  const openingAssets = o.cash + o.receivables + s.rawMaterials.opening + fgOpening + o.equipment;
  const openingEquity = openingAssets - (o.payables + o.loan + o.taxPayable);
  const closingEquity = openingEquity + netIncome - s.dividends;
  const equipment = o.equipment + s.capex - s.overhead.depreciation - s.selling.depreciation;
  const currentAssets = s.cash + s.receivables + s.rawMaterials.closing + fgClosing;
  const totalAssets = currentAssets + equipment;
  const taxPayable = o.taxPayable + tax - s.taxPayments;
  const totalLiabilities = s.payables + s.lineOfCredit + s.interestPayable + taxPayable;
  const assets: StatementLine[] = [
    { id: "cash", label: "Cash", cents: s.cash },
    { id: "receivables", label: "Accounts receivable", cents: s.receivables },
    { id: "rawMaterials", label: "Raw materials", cents: s.rawMaterials.closing },
    { id: "finishedGoods", label: "Finished goods", cents: fgClosing },
    { id: "currentAssets", label: "Total current assets", cents: currentAssets, total: true },
    { id: "equipment", label: "Property and equipment, net", cents: equipment },
    { id: "totalAssets", label: "Total assets", cents: totalAssets, total: true },
  ];
  const liabilities: StatementLine[] = [
    { id: "payables", label: "Accounts payable", cents: s.payables },
    { id: "lineOfCredit", label: "Line of credit", cents: s.lineOfCredit },
    { id: "interestPayable", label: "Interest payable", cents: s.interestPayable },
    { id: "taxPayable", label: "Income tax payable", cents: taxPayable },
    { id: "totalLiabilities", label: "Total liabilities", cents: totalLiabilities, total: true },
  ];
  const equity: StatementLine[] = [
    { id: "equity", label: "Stockholders' equity", cents: closingEquity },
    { id: "totalLiabilitiesAndEquity", label: "Total liabilities and stockholders' equity", cents: totalLiabilities + closingEquity, total: true },
  ];
  const figures: Record<string, number> = {};
  for (const l of [...manufacturing.map((x) => ({ ...x, id: `manufacturing.${x.id}` })), ...income, ...assets, ...liabilities, ...equity]) figures[l.id] = l.cents;
  figures["equity.opening"] = openingEquity;
  return {
    costing: s.costing,
    manufacturing,
    income,
    balanceSheet: { assets, liabilities, equity },
    equity: { opening: openingEquity, netIncome, dividends: s.dividends, closing: closingEquity },
    figures,
    balanced: totalAssets === totalLiabilities + closingEquity,
  };
}
