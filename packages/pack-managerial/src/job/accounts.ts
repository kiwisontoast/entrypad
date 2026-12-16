import type { Account } from "@entrypad/core";

/**
 * The manufacturing accounts job costing posts to, which core's chart
 * doesn't have. The pack adds them to the default chart while it is
 * registered, so books don't declare them.
 *
 * Manufacturing Overhead is a clearing account: actual overhead is debited
 * to it, applied overhead credited, and what is left at the period's end is
 * under- or overapplied overhead, closed to cost of goods sold or prorated.
 * It is an asset, so an interim balance sheet carries any balance rather
 * than an income statement, and it can fall on either side, since an
 * overapplied balance is a credit. Core's `odd-side` and `abnormal-balance`
 * leave it alone; `job-overhead-open` is the finding for a balance nobody
 * has disposed of.
 */
export const jobAccounts: readonly Account[] = [
  {
    id: "raw-materials",
    name: "Raw Materials",
    type: "asset",
    normal: "debit",
    group: "current-assets",
    aliases: ["Raw Materials Inventory", "Materials Inventory"],
  },
  {
    id: "work-in-process",
    name: "Work in Process",
    type: "asset",
    normal: "debit",
    group: "current-assets",
    aliases: ["Work in Process Inventory", "WIP"],
  },
  {
    id: "finished-goods",
    name: "Finished Goods",
    type: "asset",
    normal: "debit",
    group: "current-assets",
    aliases: ["Finished Goods Inventory"],
  },
  {
    id: "manufacturing-overhead",
    name: "Manufacturing Overhead",
    type: "asset",
    normal: "debit",
    group: "current-assets",
    aliases: ["Factory Overhead"],
    eitherSide: true,
  },
];
