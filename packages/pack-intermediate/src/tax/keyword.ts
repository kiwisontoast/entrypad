import type { KeywordReader } from "@entrypad/core";

/**
 * The `deferred-tax` keyword (decision 30): it starts the block only before
 * a quoted name, like the finance pack's `model`. `years` is the other word
 * of its line.
 */
export const taxKeyword = {
  keyword: "deferred-tax",
  named: true,
  words: ["years"],
} as const satisfies KeywordReader;
