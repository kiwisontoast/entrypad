/**
 * The standard cost journal entries a `standard-cost` block implies
 * (decision 144): a view worked out from the variances, not checked against
 * the book. Materials go into Raw Materials at standard (or at actual cost
 * with the price variance at use), Work in Process is charged the standard
 * cost allowed for the output, each variance goes to its own account
 * (unfavorable a debit, favorable a credit), and overhead is applied at the
 * standard base allowed. A last entry closes Manufacturing Overhead to the
 * four overhead variance accounts, which leaves it at zero once the book has
 * debited it with the actual overhead.
 *
 * Every amount is a figure the analysis shows, so each entry balances and
 * its variances match the analysis to the cent.
 */
import { defaultChart, formatEntry } from "@entrypad/core";
import type { Entry, EntrypadSettings, Line } from "@entrypad/core";
import type { Variance, VarianceFigures, VarianceKind } from "./variances.js";

/** The account each variance is recorded in. The three-way and two-way combinations have none: their parts are recorded. */
const ACCOUNT: Partial<Record<VarianceKind, string>> = {
  "materials-price": "materials-price-variance",
  "materials-quantity": "materials-quantity-variance",
  "labor-rate": "labor-rate-variance",
  "labor-efficiency": "labor-efficiency-variance",
  "variable-overhead-spending": "variable-overhead-spending-variance",
  "variable-overhead-efficiency": "variable-overhead-efficiency-variance",
  "fixed-overhead-budget": "fixed-overhead-budget-variance",
  "fixed-overhead-volume": "fixed-overhead-volume-variance",
};

/** A posting of an amount in cents; a negative amount goes on the other side. Zero amounts are left out. */
function post(account: string, side: "dr" | "cr", cents: number): Line[] {
  if (cents === 0) return [];
  return [{ account, side: cents > 0 ? side : side === "dr" ? "cr" : "dr", amount: Math.abs(cents) }];
}

/** A variance in its own account: unfavorable (positive) is a debit, favorable a credit. */
const varianceLine = (v: Variance | undefined): Line[] => (v ? post(ACCOUNT[v.kind]!, "dr", v.cents) : []);

/** Debits before credits, so the entry is written with its debits first. */
function entry(id: string, memo: string, lines: Line[]): Entry[] {
  if (!lines.length) return [];
  return [{ id, memo, lines: [...lines.filter((l) => l.side === "dr"), ...lines.filter((l) => l.side === "cr")] }];
}

/**
 * The standard cost entries, in order: for each material its purchase and
 * its issue to production, each labor line, overhead applied, and the
 * overhead variances. Account ids are those of the default chart with the
 * managerial pack registered. A material without an actual line, or
 * overhead that can't be analysed, gives no entry.
 */
export function standardCostEntries(figures: VarianceFigures): Entry[] {
  const out: Entry[] = [];
  figures.materials.forEach((m, i) => {
    const name = m.standard.name;
    const purchase = m.columns.purchase;
    if (m.basis === "purchase" && purchase) {
      out.push(
        ...entry(`standard-cost-buy-${i}`, `Buy ${name} at standard price`, [
          ...post("raw-materials", "dr", purchase.standard),
          ...varianceLine(m.price),
          ...post("accounts-payable", "cr", purchase.actual),
        ]),
      );
    } else if (m.basis === "use" && m.purchaseCost !== undefined) {
      // Carried at actual cost until issued.
      const paid = m.purchaseCost;
      out.push(...entry(`standard-cost-buy-${i}`, `Buy ${name} at actual cost`, [...post("raw-materials", "dr", paid), ...post("accounts-payable", "cr", paid)]));
    }
    const credit = m.basis === "use" ? m.columns.usedActual! : m.columns.usedStandard;
    out.push(
      ...entry(`standard-cost-issue-${i}`, `Issue ${name} to production`, [
        ...post("work-in-process", "dr", m.columns.allowedStandard),
        ...(m.basis === "use" ? varianceLine(m.price) : []),
        ...varianceLine(m.quantity),
        ...post("raw-materials", "cr", credit),
      ]),
    );
  });
  figures.labor.forEach((l, i) => {
    out.push(
      ...entry(`standard-cost-labor-${i}`, `Record ${l.standard.name} labor`, [
        ...post("work-in-process", "dr", l.columns.allowed),
        ...varianceLine(l.rate),
        ...varianceLine(l.efficiency),
        ...post("wages-payable", "cr", l.columns.actual),
      ]),
    );
  });
  const o = figures.overhead;
  if (o) {
    out.push(
      ...entry("standard-cost-overhead-applied", "Apply overhead at standard", [
        ...post("work-in-process", "dr", o.columns.applied),
        ...post("manufacturing-overhead", "cr", o.columns.applied),
      ]),
    );
    out.push(
      ...entry("standard-cost-overhead-variances", "Close overhead to its variances", [
        ...varianceLine(o.variable?.spending),
        ...varianceLine(o.variable?.efficiency),
        ...varianceLine(o.fixed?.budget),
        ...varianceLine(o.fixed?.volume),
        ...post("manufacturing-overhead", "cr", o.total.cents),
      ]),
    );
  }
  return out;
}

/**
 * The entries as shorthand a book can take, each dated `-` (the block has
 * no date), separated by blank lines.
 */
export function standardCostShorthand(entries: readonly Entry[], settings: EntrypadSettings, newline = "\n"): string {
  const ctx = { chart: defaultChart(), settings };
  return entries.map((e) => formatEntry(e, ctx, newline)).join(newline + newline);
}
