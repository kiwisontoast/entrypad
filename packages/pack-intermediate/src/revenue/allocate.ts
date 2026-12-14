/**
 * Step 4 of ASC 606: allocating the transaction price to the performance
 * obligations by relative standalone selling price (decision 63).
 */
import type { ContractInputs } from "./read.js";
import type { TransactionPrice } from "./price.js";

/**
 * The residual standalone selling price (ASC 606-10-32-34(c)): the
 * transaction price less any variable consideration directed elsewhere,
 * less the other obligations' selling prices. Zero or below means the
 * residual approach can't be used, which the reader reports.
 */
export function residualSsp(inputs: Pick<ContractInputs, "obligations">, tp: TransactionPrice): number {
  const others = inputs.obligations.reduce((t, o) => t + (o.ssp === "residual" ? 0 : o.ssp), 0);
  return tp.undirected - others;
}

/**
 * Splits `total` cents over positive weights in proportion, so the shares
 * add up to `total` exactly: each share is total x weight / sum of weights,
 * rounded down to the cent, and the cents left over go one at a time to the
 * shares that lost most in rounding down; on a tie, to the larger share,
 * then to the earlier line (decision 63). This is the largest remainder
 * method. It gives the same shares as `footCents` except when shares tie
 * at exactly half a cent and rounding each half up overshoots: `footCents`
 * then takes the cent back from the larger, earlier share, where decision
 * 63 says the larger, earlier share keeps it (proposed decision 242).
 * Exact in BigInt.
 */
export function largestRemainder(total: number, weights: readonly number[]): number[] {
  if (!weights.length) return [];
  const t = BigInt(total);
  const w = weights.map((x) => BigInt(x));
  const sum = w.reduce((a, b) => a + b, 0n);
  if (sum <= 0n) throw new RangeError("Weights must add up to more than zero");
  const shares = w.map((x) => (t * x) / sum);
  const remainders = w.map((x) => (t * x) % sum);
  let left = t - shares.reduce((a, b) => a + b, 0n);
  const order = w
    .map((_, i) => i)
    .sort((i, j) => {
      if (remainders[i] !== remainders[j]) return remainders[j]! > remainders[i]! ? 1 : -1;
      if (w[i] !== w[j]) return w[j]! > w[i]! ? 1 : -1;
      return i - j;
    });
  for (let k = 0; left > 0n; k++, left--) shares[order[k]!]! += 1n;
  return shares.map(Number);
}

/** One obligation's share of the transaction price. Amounts in cents. */
export interface ObligationAllocation {
  name: string;
  /** The standalone selling price used, the residual worked out. */
  ssp: number;
  residual: boolean;
  /** Its share of the price and undirected variable consideration. */
  shared: number;
  /** Its share of variable consideration directed to it with `to`. */
  directed: number;
  /** The two together. */
  allocated: number;
}

/** The allocation of a contract's transaction price, in obligation order. */
export function allocate(inputs: Pick<ContractInputs, "obligations">, tp: TransactionPrice): ObligationAllocation[] {
  const residual = residualSsp(inputs, tp);
  const ssps = inputs.obligations.map((o) => (o.ssp === "residual" ? Math.max(0, residual) : o.ssp));
  const total = ssps.reduce((a, b) => a + b, 0);
  const shared = total > 0 ? largestRemainder(tp.undirected, ssps) : ssps.map(() => 0);
  const directed = ssps.map(() => 0);
  for (const v of tp.variables) {
    if (!v.to?.length || v.included === 0) continue;
    const targets = inputs.obligations.map((o, i) => (v.to!.includes(o.name) ? i : -1)).filter((i) => i >= 0);
    const weights = targets.map((i) => ssps[i]!);
    if (weights.reduce((a, b) => a + b, 0) <= 0) continue;
    largestRemainder(v.included, weights).forEach((share, k) => (directed[targets[k]!]! += share));
  }
  return inputs.obligations.map((o, i) => ({
    name: o.name,
    ssp: ssps[i]!,
    residual: o.ssp === "residual",
    shared: shared[i]!,
    directed: directed[i]!,
    allocated: shared[i]! + directed[i]!,
  }));
}
