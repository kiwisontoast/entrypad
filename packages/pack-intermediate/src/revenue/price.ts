/**
 * Step 3 of ASC 606: the transaction price, the fixed price plus each
 * variable line's estimate, as constrained (decisions 61 and 62).
 */
import { fraction, roundHalfUp, sum } from "../rates.js";
import type { ContractInputs, Variable, VariableMethod } from "./read.js";
import type { RevenueOptions } from "./settings.js";

/** The outcomes a variable line weighs: as listed, and for a single outcome, nothing at the rest of the likelihood. */
export function outcomesOf(v: Pick<Variable, "outcomes">): { amount: number; bp: number }[] {
  const listed = v.outcomes.map((o) => ({ amount: o.amount, bp: o.bp }));
  return listed.length === 1 ? [...listed, { amount: 0, bp: 10_000 - listed[0]!.bp }] : listed;
}

/**
 * The method `auto` picks: the most likely amount when there are two
 * outcomes, the expected value when there are more (ASC 606-10-32-8, as
 * the Deloitte guidance reads it for two outcomes).
 */
export function autoMethod(v: Pick<Variable, "outcomes">): VariableMethod {
  return outcomesOf(v).length === 2 ? "most-likely" : "expected-value";
}

/** The method a variable line is estimated by: its own, or the setting's. */
export function methodOf(v: Pick<Variable, "outcomes" | "method">, setting: RevenueOptions["variableMethod"]): VariableMethod {
  return v.method ?? (setting === "auto" ? autoMethod(v) : setting);
}

/** The sum of each outcome times its likelihood, as one exact fraction rounded once to the cent. */
export function expectedValue(v: Pick<Variable, "outcomes">): number {
  return roundHalfUp(sum(outcomesOf(v).map((o) => fraction(BigInt(o.amount) * BigInt(o.bp), 10_000n))));
}

/** The outcome with the highest likelihood; on a tie, the larger amount. */
export function mostLikely(v: Pick<Variable, "outcomes">): number {
  let best = { amount: 0, bp: -1 };
  for (const o of outcomesOf(v)) if (o.bp > best.bp || (o.bp === best.bp && o.amount > best.amount)) best = o;
  return best.amount;
}

/** One variable line's figures. Amounts in cents. */
export interface VariableEstimate {
  name: string;
  method: VariableMethod;
  /** What the method gives. */
  estimate: number;
  /** The estimate, capped by `constrain` when the line gives one. */
  included: number;
  /** The obligations it goes to, when the line says `to`. */
  to?: string[];
}

/** The transaction price and how it is made up. Amounts in cents. */
export interface TransactionPrice {
  price: number;
  variables: VariableEstimate[];
  /** Price plus every variable line's included amount. */
  total: number;
  /** The included amounts of variable lines with `to`, allocated only to their obligations. */
  directed: number;
  /** The rest, allocated to every obligation. */
  undirected: number;
}

export function transactionPrice(inputs: Pick<ContractInputs, "price" | "variables">, options: Pick<RevenueOptions, "variableMethod">): TransactionPrice {
  const variables = inputs.variables.map((v): VariableEstimate => {
    const method = methodOf(v, options.variableMethod);
    const estimate = method === "expected-value" ? expectedValue(v) : mostLikely(v);
    const included = v.constrain !== undefined ? Math.min(estimate, v.constrain) : estimate;
    return { name: v.name, method, estimate, included, ...(v.to && { to: v.to }) };
  });
  const total = inputs.price + variables.reduce((t, v) => t + v.included, 0);
  const directed = variables.filter((v) => v.to).reduce((t, v) => t + v.included, 0);
  return { price: inputs.price, variables, total, directed, undirected: total - directed };
}
