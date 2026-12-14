import type { KeywordReader } from "@entrypad/core";

/**
 * The `lease` keyword (decision 30): it starts a lease line only before a
 * quoted name, so a debit such as `Lease Liability 1,000` at the first
 * column stays a posting. The words are the parts of a lease line, so a
 * line that leaves out the quotes still reaches the reader to be flagged
 * with how to write it.
 */
export const leaseKeyword = {
  keyword: "lease",
  named: true,
  words: [
    "payment",
    "term",
    "rate",
    "from",
    "type",
    "fair-value",
    "life",
    "transfers-ownership",
    "purchase-option",
    "specialized",
    "escalation",
    "initial-direct-costs",
    "incentive",
    "account",
    "asset",
    "interest",
    "expense",
  ],
} as const satisfies KeywordReader;
