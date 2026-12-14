import type { Account } from "@entrypad/core";

/**
 * The accounts the intermediate pack adds to the default chart while it is
 * registered (decision 31, through `Pack.accounts`), grouped by the area
 * that posts to them. Names are what users type and see, so they are
 * American English. Contra accounts follow core's convention: the type of
 * the account they offset, the opposite normal side, and `contraOf` naming
 * that account's id.
 */

const account = (id: string, name: string, type: Account["type"], group: string, extra: Partial<Account> = {}): Account => ({
  id,
  name,
  type,
  normal: type === "asset" || type === "expense" ? "debit" : "credit",
  group,
  ...extra,
});

/** Right-of-use assets, lease liabilities and lease cost (ASC 842, lessee). */
export const leaseAccounts: readonly Account[] = [
  account("operating-lease-right-of-use-asset", "Operating Lease Right-of-Use Asset", "asset", "other-assets", { aliases: ["Operating ROU Asset"] }),
  account("finance-lease-right-of-use-asset", "Finance Lease Right-of-Use Asset", "asset", "property-plant-equipment", { aliases: ["Finance ROU Asset"] }),
  account("operating-lease-liability", "Operating Lease Liability", "liability", "long-term-liabilities"),
  account("finance-lease-liability", "Finance Lease Liability", "liability", "long-term-liabilities"),
  account("operating-lease-cost", "Operating Lease Cost", "expense", "operating-expenses", { aliases: ["Lease Expense"] }),
  account("amortization-expense", "Amortization Expense", "expense", "operating-expenses"),
];

/** Discount and premium on bonds (Bonds Payable is in core's chart), and the gain or loss on retiring them. */
export const bondAccounts: readonly Account[] = [
  account("discount-on-bonds-payable", "Discount on Bonds Payable", "liability", "long-term-liabilities", {
    normal: "debit",
    contraOf: "bonds-payable",
  }),
  account("premium-on-bonds-payable", "Premium on Bonds Payable", "liability", "long-term-liabilities"),
  account("gain-on-extinguishment-of-debt", "Gain on Extinguishment of Debt", "revenue", "other-revenue"),
  account("loss-on-extinguishment-of-debt", "Loss on Extinguishment of Debt", "expense", "other-expenses"),
];

/** Deferred tax balances and the valuation allowance (ASC 740). Income tax expense and payable are in core's chart. */
export const taxAccounts: readonly Account[] = [
  account("deferred-tax-asset", "Deferred Tax Asset", "asset", "other-assets"),
  account("valuation-allowance-for-deferred-tax-assets", "Valuation Allowance for Deferred Tax Assets", "asset", "other-assets", {
    normal: "credit",
    contraOf: "deferred-tax-asset",
    aliases: ["Valuation Allowance"],
  }),
  account("deferred-tax-liability", "Deferred Tax Liability", "liability", "long-term-liabilities"),
];

/** Contract assets and liabilities (ASC 606). Receivables and revenue accounts are in core's chart. */
export const revenueAccounts: readonly Account[] = [
  account("contract-asset", "Contract Asset", "asset", "current-assets", { aliases: ["Contract Assets"] }),
  account("contract-liability", "Contract Liability", "liability", "current-liabilities", { aliases: ["Contract Liabilities"] }),
];

/** Every account the pack adds, in area order. */
export const intermediateAccounts: readonly Account[] = [...leaseAccounts, ...bondAccounts, ...taxAccounts, ...revenueAccounts];
