import type { BalanceSheetAt, BalanceSheetPart } from "@entrypad/core";

/** The balance sheet's line for deferred tax netted to a liability, or to an asset. */
export const NET_DEFERRED_TAX_LIABILITY = "Deferred tax liability, net";
export const NET_DEFERRED_TAX_ASSET = "Deferred tax asset, net";

const ASSET = "deferred-tax-asset";
const ALLOWANCE = "valuation-allowance-for-deferred-tax-assets";
const LIABILITY = "deferred-tax-liability";

/**
 * Deferred tax as one net noncurrent figure, as US GAAP presents it (ASU
 * 2015-17): when the book holds both a deferred tax asset and a deferred tax
 * liability, the asset, its valuation allowance and the liability are shown
 * together on one line, under long-term liabilities when the liability is
 * the larger, and under other assets otherwise. A book that keeps only one
 * of the accounts, or keeps deferred tax net in one account already, is
 * shown as it is. Presentation only: the accounts, the trial balance and the
 * cash flow statement are unchanged, and with `balanceSheet.splitBalances`
 * off each account is shown gross.
 */
export function deferredTaxBalanceSheetParts(_book: unknown, { balance }: BalanceSheetAt): BalanceSheetPart[] {
  const asset = balance(ASSET);
  const allowance = balance(ALLOWANCE);
  const liability = balance(LIABILITY);
  if (asset <= 0 || liability <= 0) return [];
  const netAsset = asset - Math.max(0, allowance) - liability > 0;
  const group = netAsset ? "other-assets" : "long-term-liabilities";
  const label = netAsset ? NET_DEFERRED_TAX_ASSET : NET_DEFERRED_TAX_LIABILITY;
  return [
    { account: ASSET, amount: asset, group, label },
    ...(allowance > 0 ? [{ account: ALLOWANCE, amount: allowance, group, label } as const] : []),
    { account: LIABILITY, amount: liability, group, label },
  ];
}
