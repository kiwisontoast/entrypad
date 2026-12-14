import type { KeywordReader } from "@entrypad/core";

/**
 * The `bond` keyword (decision 30): it starts a bond line only before a
 * quoted name, so a debit such as `Bond Interest Payable 750` at the first
 * column stays a posting. The words are the parts of a bond line (`on` and
 * `for` belong inside a `retire` part, so they aren't listed).
 */
export const bondKeyword = {
  keyword: "bond",
  named: true,
  words: ["face", "coupon", "yield", "price", "costs", "term", "payments", "from", "issued", "retire", "account", "discount", "premium", "interest"],
} as const satisfies KeywordReader;
