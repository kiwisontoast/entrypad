import type { KeywordReader } from "@entrypad/core";

/**
 * The `contract` keyword (decision 30): it starts the block only before a
 * quoted name, so a debit such as `Contract Asset 4,000` at the first column
 * stays a posting. `price` and `from` are the other words of its line.
 */
export const revenueKeyword = {
  keyword: "contract",
  named: true,
  words: ["price", "from"],
} as const satisfies KeywordReader;
