import type { Account } from "@entrypad/core";

/**
 * The variance accounts of a standard cost system. An unfavorable variance
 * is a debit and a favorable one a credit, so each can fall on either side
 * and core's `odd-side` and `abnormal-balance` leave them alone. They are
 * expenses in cost of sales, where they close to cost of goods sold.
 */
const variance = (id: string, name: string): Account => ({
  id,
  name,
  type: "expense",
  normal: "debit",
  group: "cost-of-sales",
  eitherSide: true,
});

export const varianceAccounts: readonly Account[] = [
  variance("materials-price-variance", "Materials Price Variance"),
  variance("materials-quantity-variance", "Materials Quantity Variance"),
  variance("labor-rate-variance", "Labor Rate Variance"),
  variance("labor-efficiency-variance", "Labor Efficiency Variance"),
  variance("variable-overhead-spending-variance", "Variable Overhead Spending Variance"),
  variance("variable-overhead-efficiency-variance", "Variable Overhead Efficiency Variance"),
  variance("fixed-overhead-budget-variance", "Fixed Overhead Budget Variance"),
  variance("fixed-overhead-volume-variance", "Fixed Overhead Volume Variance"),
];
