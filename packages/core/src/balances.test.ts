import { describe, expect, it } from "vitest";
import { balances, isBalanced } from "./balances.js";
import { formatCents, groupThousands, toCents } from "./money.js";
import { parse } from "./parse/parse.js";
import type { Book } from "./types.js";

const today = new Date(2026, 5, 1);

const book: Book = {
  settings: { standard: "us-gaap", currency: "USD", decimals: 0 },
  chart: [
    { id: "cash", name: "Cash", type: "asset", normal: "debit" },
    { id: "equipment", name: "Equipment", type: "asset", normal: "debit" },
    { id: "notes-payable", name: "Notes Payable", type: "liability", normal: "credit" },
    { id: "common-stock", name: "Common Stock", type: "equity", normal: "credit" },
  ],
  entries: [
    {
      id: "e1",
      memo: "Owner invests cash",
      lines: [
        { account: "cash", side: "dr", amount: toCents(10_000) },
        { account: "common-stock", side: "cr", amount: toCents(10_000) },
      ],
    },
    {
      id: "e2",
      memo: "Buy oven, half cash, half note",
      lines: [
        { account: "equipment", side: "dr", amount: toCents(8_000) },
        { account: "cash", side: "cr", amount: toCents(4_000) },
        { account: "notes-payable", side: "cr", amount: toCents(4_000) },
      ],
    },
  ],
};

describe("balances", () => {
  it("totals each account on its normal side", () => {
    const b = balances(book);
    expect(b.get("cash")).toMatchObject({ debits: 1_000_000, credits: 400_000, balance: 600_000 });
    expect(b.get("equipment")?.balance).toBe(800_000);
    expect(b.get("notes-payable")?.balance).toBe(400_000);
    expect(b.get("common-stock")?.balance).toBe(1_000_000);
  });

  it("lists postings in journal order", () => {
    const cash = balances(book).get("cash");
    expect(cash?.postings.map((p) => [p.entryId, p.side])).toEqual([
      ["e1", "dr"],
      ["e2", "cr"],
    ]);
  });

  it("reports an abnormal balance as negative", () => {
    const overdrawn: Book = {
      ...book,
      entries: [
        ...book.entries,
        {
          id: "e3",
          lines: [
            { account: "equipment", side: "dr", amount: toCents(7_000) },
            { account: "cash", side: "cr", amount: toCents(7_000) },
          ],
        },
      ],
    };
    expect(balances(overdrawn).get("cash")?.balance).toBe(-100_000);
  });

  it("nets a credit-normal account's debits against its credits", () => {
    const { book } = parse("Jan 3 Stock on account: Inventory 6,000 / Accounts Payable 6,000\nJan 9 Pay part: Accounts Payable 4,000 / Cash 4,000\n", undefined, { today });
    expect(balances(book).get("accounts-payable")).toMatchObject({ debits: 400_000, credits: 600_000, balance: 200_000 });
  });

  it("totals a contra revenue account on its debit side", () => {
    const { book } = parse('account "Sales Returns" revenue contra "Sales Revenue"\nJan 3 Refund: Sales Returns 200 / Cash 200\n', undefined, { today });
    expect(book.chart.find((a) => a.name === "Sales Returns")).toMatchObject({ contraOf: "sales-revenue", normal: "debit" });
    expect(balances(book).get("sales-returns")).toMatchObject({ debits: 20_000, credits: 0, balance: 20_000 });
  });

  it("checks that the journal balances", () => {
    expect(isBalanced(book)).toBe(true);
    expect(isBalanced(parse("Jan 1 x\n  Cash 500\n    Common Stock 400\n", undefined, { today }).book)).toBe(false);
  });
});

describe("money", () => {
  it("avoids floating-point drift", () => {
    expect(toCents(0.1) + toCents(0.2)).toBe(toCents(0.3));
  });

  it("rounds amounts that floating point holds just under the cent to the nearest cent, both signs", () => {
    // 0.29 * 100 is 28.999999999999996 in floating point, and 4.35 * 100 is 434.99999999999994.
    expect([toCents(0.29), toCents(4.35), toCents(1.13), toCents(-4.35)]).toEqual([29, 435, 113, -435]);
  });

  it("formats for statements", () => {
    expect(formatCents(120_000)).toBe("1,200");
    expect(formatCents(120_050, 2)).toBe("1,200.50");
    expect(formatCents(-45_000)).toBe("(450)");
  });

  it("groups thousands the way en-US does, at every length", () => {
    for (const n of [0, 7, 99, 999, 1_000, 12_345, 999_999, 1_000_000, 123_456_789, 9_007_199_254_740]) {
      expect(groupThousands(n)).toBe(n.toLocaleString("en-US"));
    }
    expect(formatCents(99_999_950)).toBe("1,000,000");
    expect(formatCents(-123_456_789, 2)).toBe("(1,234,567.89)");
  });
});
