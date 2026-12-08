import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { usGaapIntroChart } from "./charts/usGaapIntro.js";
import { diagnose } from "./diagnose.js";
import { format } from "./format.js";
import { effectiveGroup } from "./groups.js";
import { importHledger } from "./hledger.js";
import { defaultChart, registeredPacks, unregisterPack } from "./packs.js";
import type { Pack } from "./packs.js";
import { parse } from "./parse/parse.js";
import { registerPack } from "./register.js";
import { importRows } from "./rows.js";
import { defaultSettings } from "./settings.js";
import type { Account, Book } from "./types.js";

/** A made-up pack that adds accounts: a liability with an alias, a contra liability, and two variances, one of which can fall on either side. */
const accountsPack: Pack = {
  id: "accounts-test",
  accounts: [
    { id: "lease-liability", name: "Lease Liability", type: "liability", normal: "credit", group: "long-term-liabilities", aliases: ["Lease Obligation"] },
    { id: "discount-on-bonds-payable", name: "Discount on Bonds Payable", type: "liability", normal: "debit", group: "long-term-liabilities", contraOf: "bonds-payable" },
    { id: "materials-price-variance", name: "Materials Price Variance", type: "expense", normal: "debit", group: "cost-of-sales", eitherSide: true },
    { id: "freight-variance", name: "Freight Variance", type: "expense", normal: "debit", group: "cost-of-sales" },
  ],
};

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, defaultSettings(), { today });
const accountOf = (book: Book, id: string) => book.chart.find((a) => a.id === id);
const summary = (book: Book) => book.entries.map((e) => e.lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`));

describe("accounts a pack adds to the default chart", () => {
  beforeEach(() => registerPack(accountsPack));
  afterEach(() => unregisterPack("accounts-test"));

  it("adds them after core's while the pack is registered, as one array until the registry changes", () => {
    const chart = defaultChart();
    expect(chart).toBe(defaultChart());
    expect(chart.slice(0, usGaapIntroChart.length)).toEqual(usGaapIntroChart);
    expect(chart.slice(usGaapIntroChart.length)).toEqual(accountsPack.accounts);
    unregisterPack("accounts-test");
    expect(defaultChart()).toBe(usGaapIntroChart);
  });

  it("matches them by name and alias in a book, with their groups, normal sides and contra accounts", () => {
    const { book } = read("Jan 2 Lease a van\n  Equipment 1,000\n      Lease Obligation 1,000\n\nJan 3 Issue bonds [financing]\n  Cash 9,500\n  Discount on Bonds Payable 500\n      Bonds Payable 10,000\n");
    expect(summary(book)).toEqual([
      ["dr equipment 1000", "cr lease-liability 1000"],
      ["dr cash 9500", "dr discount-on-bonds-payable 500", "cr bonds-payable 10000"],
    ]);
    expect(diagnose(book)).toEqual([]);
    const lease = accountOf(book, "lease-liability")!;
    expect(effectiveGroup(lease, book.chart)).toBe("long-term-liabilities");
    expect(accountOf(book, "discount-on-bonds-payable")).toMatchObject({ contraOf: "bonds-payable", normal: "debit" });
  });

  it("leaves an account that can fall on either side out of odd-side and abnormal-balance, and still checks the others", () => {
    const { book } = read("Jan 31 Favourable price variance\n  Cash 300\n      Materials Price Variance 300\n\nJan 31 Freight refund\n  Cash 200\n      Freight Variance 200\n");
    const found = diagnose(book).map((d) => [d.code, d.message]);
    expect(found.filter(([code]) => code === "odd-side" || code === "abnormal-balance")).toEqual([
      ["abnormal-balance", "Freight Variance has a credit balance of $200, but its normal balance is a debit"],
      ["odd-side", "Freight Variance is credited here. Expense accounts are usually only credited when closing the books."],
    ]);
    expect(found.some(([, message]) => message!.includes("Materials Price Variance"))).toBe(false);
  });

  it("lets an account line redefine one, as it can core's", () => {
    const { book } = read('account "Lease Liability" liability group current-liabilities\n\nJan 2 x\n  Equipment 1,000\n      Lease Liability 1,000\n');
    expect(accountOf(book, "lease-liability")).toEqual({ id: "lease-liability", name: "Lease Liability", type: "liability", normal: "credit", group: "current-liabilities" });
    expect(book.chart.filter((a) => a.name === "Lease Liability")).toHaveLength(1);
  });

  it("formats a book without account lines for them, and reads the result back the same", () => {
    const text = "Jan 2 Lease a van\n  Equipment 1,000\n      Lease Liability 1,000\n";
    const { book } = read(text);
    const written = format(book);
    expect(written).not.toMatch(/^account /m);
    expect(summary(read(written).book)).toEqual(summary(book));
    const redefined = read(`account "Lease Liability" liability group current-liabilities\n\n${text}`).book;
    expect(format(redefined)).toMatch(/^account "Lease Liability" liability group current-liabilities$/m);
  });

  it("matches them when importing spreadsheet rows and hledger journals", () => {
    const rows = importRows("Date,Account,Debit,Credit\n1/2/2026,Equipment,1000,\n1/2/2026,Lease Liability,,1000\n", defaultSettings(), { today });
    expect(summary(rows.book)).toEqual([["dr equipment 1000", "cr lease-liability 1000"]]);
    const journal = importHledger("2026-01-02 Lease a van\n    assets:equipment   $1,000\n    liabilities:lease liability\n", defaultSettings(), { today });
    expect(summary(journal.book)).toEqual([["dr equipment 1000", "cr lease-liability 1000"]]);
  });

  it("no longer matches them once the pack is gone", () => {
    unregisterPack("accounts-test");
    const { book } = read("Jan 2 x\n  Equipment 1,000\n      Lease Liability 1,000\n");
    expect(summary(book)).toEqual([["dr equipment 1000", "cr Lease Liability 1000"]]);
    expect(diagnose(book).map((d) => d.code)).toContain("unknown-account");
  });

  it("refuses accounts that clash with core's chart, another pack's or each other, or that are malformed", () => {
    const lease = accountsPack.accounts![0]!;
    const add = (...accounts: Account[]) => () => registerPack({ id: "other", accounts });
    expect(add({ ...lease, id: "cash-2", name: "Cash", aliases: [] })).toThrow(/account name "Cash": core already does/);
    expect(add({ ...lease, id: "receivables-2", name: "Receivables 2", aliases: ["a/r"] })).toThrow(/account name "a\/r": core already does/);
    expect(add({ ...lease, id: "cash", name: "Till" })).toThrow(/account id "cash": core already does/);
    expect(add({ ...lease, id: "lease-2", name: "LEASE   liability", aliases: [] })).toThrow(/"LEASE {3}liability": pack "accounts-test" already does/);
    expect(add({ ...lease, id: "a", name: "A", aliases: [] }, { ...lease, id: "b", name: "a", aliases: [] })).toThrow(/"a": it lists it twice/);
    expect(add({ ...lease, id: "Big Lease", name: "Big Lease", aliases: [] })).toThrow(/lowercase words joined by hyphens/);
    expect(add({ ...lease, id: "big-lease", name: " Big Lease", aliases: [] })).toThrow(/spaces around it/);
    expect(add({ ...lease, id: "big-lease", name: "Big Lease", aliases: [], type: "income" as Account["type"] })).toThrow(/type core doesn't know/);
    expect(add({ ...lease, id: "big-lease", name: "Big Lease", aliases: [], normal: "either" as Account["normal"] })).toThrow(/normal side isn't debit or credit/);
    expect(add({ ...lease, id: "big-lease", name: "Big Lease", aliases: [], group: "cash" })).toThrow(/"cash", which isn't a group for liability accounts/);
    expect(add({ ...lease, id: "big-lease", name: "Big Lease", aliases: [], contraOf: "nowhere" })).toThrow(/"nowhere", which isn't an account/);
    expect(add({ ...lease, id: "big-lease", name: "Big Lease", aliases: [], contraOf: "cash" })).toThrow(/Cash, which isn't another liability account/);
    expect(registeredPacks().map((p) => p.id)).toEqual(["accounts-test"]);
  });

  it("lets a contra account name an account another registered pack adds, and a pack registered again replace its own", () => {
    registerPack({ id: "other", accounts: [{ id: "lease-discount", name: "Lease Discount", type: "liability", normal: "debit", contraOf: "lease-liability" }] });
    try {
      expect(defaultChart().map((a) => a.id).slice(-1)).toEqual(["lease-discount"]);
      registerPack({ ...accountsPack, accounts: accountsPack.accounts!.slice(0, 1) });
      expect(defaultChart().map((a) => a.id).slice(usGaapIntroChart.length)).toEqual(["lease-discount", "lease-liability"]);
    } finally {
      unregisterPack("other");
    }
  });
});

/** A made-up costing pack: an asset and an expense that can each fall on either side. */
const costingPack: Pack = {
  id: "costing-test",
  accounts: [
    { id: "manufacturing-overhead", name: "Manufacturing Overhead", type: "asset", normal: "debit", group: "current-assets", eitherSide: true },
    { id: "materials-price-variance", name: "Materials Price Variance", type: "expense", normal: "debit", group: "cost-of-sales", eitherSide: true },
  ],
};

describe("odd-side on entries that clear an either-side account into the income statement", () => {
  beforeEach(() => registerPack(costingPack));
  afterEach(() => unregisterPack("costing-test"));

  const chart = 'account "Work in Process" asset\naccount "Finished Goods" asset\n\n';
  const oddSides = (entry: string) =>
    diagnose(read(chart + entry).book)
      .filter((d) => d.code === "odd-side")
      .map((d) => d.message);

  it("accepts closing overapplied overhead to Cost of Goods Sold", () => {
    expect(oddSides("Jan 31 Close overapplied overhead [adjusting]: Manufacturing Overhead 550 / Cost of Goods Sold 550\n")).toEqual([]);
  });

  it("accepts prorating overapplied overhead across Work in Process, Finished Goods and Cost of Goods Sold", () => {
    expect(oddSides("Jan 31 Prorate overapplied overhead [adjusting]\n  Manufacturing Overhead 550\n      Work in Process 100\n      Finished Goods 150\n      Cost of Goods Sold 300\n")).toEqual([]);
  });

  it("accepts closing a favourable price variance to Cost of Goods Sold", () => {
    expect(oddSides("Jan 31 Close the price variance [adjusting]: Materials Price Variance 1,250 / Cost of Goods Sold 1,250\n")).toEqual([]);
  });

  it("still flags an expense credited against cash, or beside an either-side account on its own side", () => {
    const flagged = ["Rent Expense is credited here. Expense accounts are usually only credited when closing the books."];
    expect(oddSides("Jan 31 Rent refund: Cash 300 / Rent Expense 300\n")).toEqual(flagged);
    expect(oddSides("Jan 31 Refunds: Cash 300 / Rent Expense 200, Materials Price Variance 100\n")).toEqual(flagged);
  });
});
