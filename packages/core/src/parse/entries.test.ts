import { describe, expect, it } from "vitest";
import { defaultSettings, setSetting } from "../settings.js";
import type { SettingValue } from "../settings.js";
import type { Line } from "../types.js";
import { applyChanges, bookChanges } from "../edit.js";
import { parse } from "./parse.js";

const s = (key?: string, value?: SettingValue) =>
  key === undefined ? defaultSettings() : setSetting(defaultSettings(), key, value!);
const today = new Date(2026, 5, 1);
const read = (text: string, settings = s()) => parse(text, settings, { today });
const codes = (text: string, settings = s()) => read(text, settings).diagnostics.map((d) => d.code);
const summary = (lines: Line[]) => lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`);
const slice = (text: string, r?: { from: number; to: number }) => (r ? text.slice(r.from, r.to) : undefined);

describe("posting lines", () => {
  it("reads flush-left lines as debits and lines indented further as credits", () => {
    const { book, diagnostics } = read("Jan 1 Owner invests\n  Cash   10,000\n      Common Stock   10,000\n");
    expect(diagnostics).toEqual([]);
    expect(summary(book.entries[0]!.lines)).toEqual(["dr cash 10000", "cr common-stock 10000"]);
  });

  it("measures indentation against the first posting line, which can start at the first column", () => {
    const { book } = read("Jan 1 x\nCash 100\n  Common Stock 100\n");
    expect(summary(book.entries[0]!.lines)).toEqual(["dr cash 100", "cr common-stock 100"]);
  });

  it("reads several debits and several credits", () => {
    const { book } = read("Jan 3 x\n  Equipment 8,000\n      Cash 4,000\n      Notes Payable 4,000\n");
    expect(summary(book.entries[0]!.lines)).toEqual(["dr equipment 8000", "cr cash 4000", "cr notes-payable 4000"]);
  });

  it("expands tabs before comparing indentation", () => {
    const { book } = read("Jan 1 x\n  Cash 100\n\tCommon Stock 100\n");
    expect(book.entries[0]!.lines[1]!.side).toBe("cr");
    const narrow = read("Jan 1 x\n  Cash 100\n\tCommon Stock 100\n", s("parsing.tabWidth", 2));
    expect(narrow.book.entries[0]!.lines[1]!.side).toBe("dr");
  });

  it("lets dr and cr override indentation, in any case", () => {
    const { book } = read("Jan 3 Buy oven\ndr Equipment 8,000\ncr Cash 4,000\nCR Notes Payable 4,000\n");
    expect(summary(book.entries[0]!.lines)).toEqual(["dr equipment 8000", "cr cash 4000", "cr notes-payable 4000"]);
  });

  it("keeps an unknown account as written", () => {
    const { book, diagnostics } = read("Jan 1 x\n  Delivery Vans 100\n    Cash 100\n");
    expect(diagnostics).toEqual([]);
    expect(book.entries[0]!.lines[0]!.account).toBe("Delivery Vans");
  });

  it("reads quoted names, so a name can end in a number", () => {
    const { book } = read('Jan 1 x\n  Cash 5,000\n    "Series 2027 Notes" 5,000\n');
    expect(book.entries[0]!.lines[1]).toMatchObject({ account: "Series 2027 Notes", amount: 500_000 });
  });

  it("records separate ranges for the account and the amount", () => {
    const text = "Jan 1 x\n  Cash   10,000\n    cr Common Stock 10k\n";
    const [cash, stock] = read(text).book.entries[0]!.lines;
    expect(slice(text, cash!.source!.line)).toBe("Cash   10,000");
    expect(slice(text, cash!.source!.account)).toBe("Cash");
    expect(slice(text, cash!.source!.amount)).toBe("10,000");
    expect(slice(text, stock!.source!.line)).toBe("cr Common Stock 10k");
    expect(slice(text, stock!.source!.account)).toBe("Common Stock");
  });

  it("gives the entry a range from its header to its last posting", () => {
    const text = "# c\nJan 1 x\n  Cash 100\n    Common Stock 100   \n\n";
    const e = read(text).book.entries[0]!;
    expect(slice(text, e.source)).toBe("Jan 1 x\n  Cash 100\n    Common Stock 100");
  });
});

describe("grouping lines into entries", () => {
  it("ends an entry at a blank line, a header or a directive, but not at a comment", () => {
    const { book } = read(
      "Jan 1 a\n  Cash 1\n  # note\n    Common Stock 1\nJan 2 b\n  Cash 2\n    Common Stock 2\nshow equation\n  Cash 3\n",
    );
    expect(book.entries.map((e) => e.lines.length)).toEqual([2, 2]);
  });

  it("flags lines after a blank line as outside any entry", () => {
    expect(codes("Jan 1 a\n  Cash 1\n\n    Common Stock 1\n")).toEqual(["unreadable-line"]);
  });

  it("lets an entry run past blank lines when parsing.blankLineEndsEntry is off", () => {
    const r = read("Jan 1 a\n  Cash 1\n\n    Common Stock 1\n", s("parsing.blankLineEndsEntry", false));
    expect(r.diagnostics).toEqual([]);
    expect(r.book.entries[0]!.lines).toHaveLength(2);
  });

  it("numbers entries e1, e2 and so on in file order", () => {
    expect(read("Jan 1 a\n\n- b\n\nJan 3 c\n").book.entries.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
  });
});

describe("tags", () => {
  it("reads one tag per bracket pair or several separated by commas", () => {
    expect(read("Jan 31 Record depreciation   [adjusting]\n").book.entries[0]).toMatchObject({
      memo: "Record depreciation",
      tags: ["adjusting"],
    });
    expect(read("Jan 31 x [adjusting] [Operating]\n").book.entries[0]!.tags).toEqual(["adjusting", "operating"]);
    expect(read("Jan 31 x [adjusting, operating]\n").book.entries[0]!.tags).toEqual(["adjusting", "operating"]);
  });

  it("flags an unknown tag and keeps the others", () => {
    const text = "Jan 31 x [adjusting, quarterly]\n";
    const r = read(text);
    expect(r.book.entries[0]!.tags).toEqual(["adjusting"]);
    expect(r.diagnostics.map((d) => [d.code, slice(text, d.target.source)])).toEqual([["unknown-tag", "quarterly"]]);
  });

  it("leaves brackets in the middle of a memo alone", () => {
    expect(read("Jan 31 Pay [vendor] invoice\n").book.entries[0]).toMatchObject({ memo: "Pay [vendor] invoice" });
  });
});

describe("the one-line form", () => {
  it("reads debits before the slash and credits after it", () => {
    const { book, diagnostics } = read("Jan 1 Owner invests: Cash 10000 / Common Stock 10000\n");
    expect(diagnostics).toEqual([]);
    expect(book.entries[0]!.memo).toBe("Owner invests");
    expect(summary(book.entries[0]!.lines)).toEqual(["dr cash 10000", "cr common-stock 10000"]);
  });

  it("reads tags before the colon and commas between postings", () => {
    const e = read("Jan 3 Buy oven [investing]: Equipment 8000 / Cash 4000, Notes Payable 4000\n").book.entries[0]!;
    expect(e.memo).toBe("Buy oven");
    expect(e.tags).toEqual(["investing"]);
    expect(summary(e.lines)).toEqual(["dr equipment 8000", "cr cash 4000", "cr notes-payable 4000"]);
  });

  it("keeps a comma inside an account name when the word before it isn't an amount", () => {
    const e = read("Jan 31 Depreciation: Depreciation Expense 200 / Accumulated Depreciation, Equipment 200\n").book.entries[0]!;
    expect(summary(e.lines)).toEqual(["dr depreciation-expense 200", "cr accumulated-depreciation-equipment 200"]);
  });

  it("splits at every comma when parsing.oneLineCommas is always", () => {
    const e = read("Jan 3 x: Equipment 8000 / Cash, Notes Payable 4000\n", s("parsing.oneLineCommas", "always")).book.entries[0]!;
    expect(e.lines.map((l) => l.account)).toEqual(["equipment", "cash", "notes-payable"]);
  });

  it("uses the last colon before the slash, so a memo can contain colons", () => {
    const e = read("Jan 9 Rent: January: Rent Expense 1,200 / Cash 1,200\n").book.entries[0]!;
    expect(e.memo).toBe("Rent: January");
    expect(e.lines).toHaveLength(2);
  });

  it("treats a colon without a slash as part of the memo", () => {
    expect(read("Jan 9 Note: call the bank\n").book.entries[0]!.memo).toBe("Note: call the bank");
  });

  it("infers a blank amount on the last posting of a side", () => {
    const e = read("Jan 15 Bill client: Accounts Receivable 3,000 / Service Revenue\n").book.entries[0]!;
    expect(e.lines[1]).toMatchObject({ amount: 300_000, blank: true, inferred: true });
  });

  it("flags an empty side", () => {
    expect(codes("Jan 1 x: Cash 100 / \n")).toContain("unreadable-line");
  });
});

describe("blank amounts", () => {
  it("fills in the one blank amount that balances the entry", () => {
    const text = "Jan 15 Bill a catering client\n  Accounts Receivable      3,000\n      Service Revenue\n";
    const [ar, revenue] = read(text).book.entries[0]!.lines;
    expect(ar).not.toHaveProperty("blank");
    expect(revenue).toMatchObject({ account: "service-revenue", side: "cr", amount: 300_000, blank: true, inferred: true });
    expect(revenue!.source!.amount).toBeUndefined();
  });

  it("fills in a blank debit too", () => {
    const e = read("Jan 3 x\n  Equipment\n      Cash 4,000\n      Notes Payable 4,000.50\n").book.entries[0]!;
    expect(e.lines[0]).toMatchObject({ amount: 800_050, inferred: true });
  });

  it("leaves two blanks unfilled", () => {
    const e = read("Jan 3 x\n  Equipment 8,000\n      Cash\n      Notes Payable\n").book.entries[0]!;
    expect(e.lines.filter((l) => l.inferred)).toEqual([]);
    expect(e.lines.slice(1).map((l) => [l.blank, l.amount])).toEqual([
      [true, 0],
      [true, 0],
    ]);
  });

  it("leaves the line at 0 when balancing would need zero or a negative amount", () => {
    const e = read("Jan 3 x\n  Cash 100\n  Supplies 50\n      Common Stock 200\n      Service Revenue\n").book.entries[0]!;
    expect(e.lines[3]).toMatchObject({ blank: true, amount: 0 });
    expect(e.lines[3]!.inferred).toBeUndefined();
  });

  it("leaves blanks alone when autofix.inferBlankAmount is off", () => {
    const e = read("Jan 15 x\n  Cash 3,000\n      Service Revenue\n", s("autofix.inferBlankAmount", false)).book.entries[0]!;
    expect(e.lines[1]).toMatchObject({ blank: true, amount: 0 });
  });

  it("treats an unreadable amount as blank, so it can still be filled in", () => {
    const text = "Jan 15 x\n  Cash 3,000\n      Service Revenue 3,00,0\n";
    const r = read(text);
    expect(r.book.entries[0]!.lines[1]).toMatchObject({ blank: true, inferred: true, amount: 300_000 });
    expect(r.diagnostics.map((d) => [d.code, slice(text, d.target.source)])).toEqual([["invalid-amount", "3,00,0"]]);
  });
});

describe("amounts written as in another country, or with a sign or currency code", () => {
  const entry = (posting: string) => `Jan 3 Sale\n  ${posting}\n      Service Revenue\n`;
  const found = (text: string, settings = s()) =>
    read(text, settings).diagnostics.map((d) => [d.code, slice(text, d.target.source), d.message, (d.fixes ?? []).map((f) => f.label)]);

  it("takes the amount out of the account name and says how to write it, with a fix", () => {
    for (const [posting, written, message, fix] of [
      ["Cash 1.234,56", "1.234,56", "uses periods to group thousands and a comma for cents. Amounts use commas for thousands and a period for cents, as in 1,234.56.", "Change to 1,234.56"],
      ["Cash +500", "+500", "has a plus sign. Amounts are always positive, and indentation or dr and cr set the side, so write 500.", "Change to 500"],
      ["Cash +$1,000.50", "+$1,000.50", "has a plus sign. Amounts are always positive, and indentation or dr and cr set the side, so write 1,000.50.", "Change to 1,000.50"],
      ["Cash 500 USD", "500 USD", "has a currency code. Amounts are in US dollars and written without one, as in 500.", "Change to 500"],
      ["Cash $1,200.50 usd", "$1,200.50 usd", "has a currency code. Amounts are in US dollars and written without one, as in 1,200.50.", "Change to 1,200.50"],
    ] as const) {
      const text = entry(posting);
      expect(found(text), posting).toEqual([["invalid-amount", written, `"${written}" ${message}`, [fix]]]);
      expect(read(text).book.entries[0]!.lines[0]).toMatchObject({ account: "cash", blank: true });
    }
  });

  it("says how to write an amount with a comma for cents that is shaped like one", () => {
    const text = entry("Cash 12,5");
    expect(found(text)).toEqual([["invalid-amount", "12,5", '"12,5" uses a comma for cents. Amounts use commas for thousands and a period for cents, as in 12.50.', ["Change to 12.50"]]]);
    // A misplaced comma that isn't a decimal comma keeps the plain message.
    expect(found(entry("Cash 1,00,0"))).toEqual([["invalid-amount", "1,00,0", '"1,00,0" has misplaced commas', []]]);
  });

  it("writes the amount as asked when the fix is applied", () => {
    const text = entry("Cash 1.234,56");
    const r = read(text);
    const fixed = r.diagnostics[0]!.fixes![0]!.apply(r.book);
    expect(applyChanges(text, bookChanges(text, r.book, fixed, undefined, { today }))).toBe(entry("Cash 1,234.56"));
  });

  it("reads an opening balance the same way", () => {
    const text = "open Cash 1.234,56\nopen Common Stock 1,234.56\n";
    const r = read(text);
    expect(r.book.entries[0]!.lines.map((l) => [l.account, l.side, l.blank ?? false])).toEqual([
      ["cash", "dr", true],
      ["common-stock", "cr", false],
    ]);
    expect(found(text).map((f) => f[1])).toEqual(["1.234,56"]);
    expect(read("open Cash cr +500\n").book.entries[0]!.lines.map((l) => [l.account, l.side])).toEqual([["cash", "cr"]]);
  });

  it("leaves a name that is an account in the chart, or that the amount alone would leave empty, as it is", () => {
    const chart = 'account "Reserve 500 USD" asset\naccount "Bonds +500" asset\n';
    expect(found(`${chart}${entry("Reserve 500 USD 100")}`)).toEqual([]);
    expect(found(`${chart}${entry("Bonds +500")}`).map((f) => f[0])).toEqual([]);
    expect(read(entry("+500")).book.entries[0]!.lines[0]!.account).toBe("+500");
  });

  it("offers no fix with autofix.suggestAmountFormat off", () => {
    expect(found(entry("Cash 1.234,56"), s("autofix.suggestAmountFormat", false))[0]![3]).toEqual([]);
  });
});

describe("negative amounts", () => {
  const text = "Jan 1 x\n  Cash -500\n    Common Stock 500\n";

  it("reads them on the line's own side by default, and flags them", () => {
    const r = read(text);
    expect(r.book.entries[0]!.lines[0]).toMatchObject({ side: "dr", amount: 50_000 });
    expect(r.diagnostics.map((d) => [d.code, d.severity, slice(text, d.target.source)])).toEqual([["negative-amount", "warning", "-500"]]);
  });

  it("can read them on the other side", () => {
    const r = read(text, s("parsing.negativeAmounts", "other-side"));
    expect(r.book.entries[0]!.lines[0]).toMatchObject({ side: "cr", amount: 50_000 });
    expect(r.diagnostics[0]!.message).toContain("credit side");
  });

  it("reads a negative credit as a debit when they go on the other side", () => {
    const r = read("Jan 1 x\n  Cash 500\n    Common Stock -500\n", s("parsing.negativeAmounts", "other-side"));
    expect(r.book.entries[0]!.lines[1]).toMatchObject({ side: "dr", amount: 50_000 });
    expect(r.diagnostics[0]!.message).toContain("debit side");
  });

  it("can treat them as unreadable", () => {
    const r = read(text, s("parsing.negativeAmounts", "invalid"));
    expect(r.diagnostics.map((d) => d.code)).toEqual(["invalid-amount"]);
    expect(r.book.entries[0]!.lines[0]).toMatchObject({ blank: true });
  });

  it("reads parentheses as negative", () => {
    expect(codes("Jan 1 x\n  Cash (500)\n    Common Stock 500\n")).toEqual(["negative-amount"]);
  });
});

describe("directives", () => {
  it("collects open lines into one opening entry dated the first day of the period", () => {
    const text = 'book "B" period 2026-01-01..2026-01-31\nopen Cash 5,000\nopen Accumulated Depreciation, Equipment 1,200\nopen Cash cr 300\nopen Common Stock 3,500\n';
    const { book, diagnostics } = read(text);
    expect(diagnostics).toEqual([]);
    const opening = book.entries[0]!;
    expect(opening).toMatchObject({ id: "opening", date: "2026-01-01", memo: "Opening balances" });
    expect(summary(opening.lines)).toEqual([
      "dr cash 5000",
      "cr accumulated-depreciation-equipment 1200",
      "cr cash 300",
      "cr common-stock 3500",
    ]);
  });

  it("puts the opening entry first even when open lines come later", () => {
    const { book } = read("Jan 2 x\n  Cash 1\n    Common Stock 1\n\nopen Cash 5\n");
    expect(book.entries.map((e) => e.id)).toEqual(["opening", "e1"]);
    expect(book.entries[0]!.date).toBeUndefined();
  });

  it("reads an open line without an amount as a blank balance, filled in when it is the only one", () => {
    const one = read("open Cash 5,000\nopen Common Stock\n");
    expect(one.diagnostics).toEqual([]);
    expect(one.book.entries[0]!.lines.map((l) => [l.account, l.side, l.amount, l.blank ?? false, l.inferred ?? false])).toEqual([
      ["cash", "dr", 500_000, false, false],
      ["common-stock", "cr", 500_000, true, true],
    ]);
    const two = read("open Cash 5,000\nopen Accounts Payable\nopen Retained Earnings dr\n");
    expect(two.book.entries[0]!.lines.map((l) => [l.account, l.side, l.blank ?? false, l.inferred ?? false])).toEqual([
      ["cash", "dr", false, false],
      ["accounts-payable", "cr", true, false],
      ["retained-earnings", "dr", true, false],
    ]);
    expect(codes("open\n")).toEqual(["unreadable-line"]);
  });

  it("adds accounts, with contra, alias and normal options", () => {
    const { book, diagnostics } = read(
      'account "Delivery Vans" asset\naccount "Accumulated Depreciation, Vans" asset contra "Delivery Vans"\naccount "Catering Revenue" revenue alias "Catering"\naccount "Drawings" equity normal debit\n',
    );
    expect(diagnostics).toEqual([]);
    const byName = (n: string) => book.chart.find((a) => a.name === n);
    expect(byName("Delivery Vans")).toEqual({ id: "delivery-vans", name: "Delivery Vans", type: "asset", normal: "debit" });
    expect(byName("Accumulated Depreciation, Vans")).toMatchObject({ contraOf: "delivery-vans", normal: "credit" });
    expect(byName("Catering Revenue")).toMatchObject({ normal: "credit", aliases: ["Catering"] });
    expect(byName("Drawings")).toMatchObject({ type: "equity", normal: "debit" });
  });

  it("lets postings above an account line use the account", () => {
    const { book } = read('Jan 1 x\n  Vans 100\n    Cash 100\n\naccount "Delivery Vans" asset alias "Vans"\n');
    expect(book.entries[0]!.lines[0]!.account).toBe("delivery-vans");
  });

  it("redefines an account already in the chart instead of adding a second one", () => {
    const { book } = read('account "Cash" asset alias "Bank"\nJan 1 x\n  Bank 1\n    Common Stock 1\n');
    expect(book.chart.filter((a) => a.id === "cash")).toEqual([
      { id: "cash", name: "Cash", type: "asset", normal: "debit", group: "cash", aliases: ["Bank"] },
    ]);
    expect(book.entries[0]!.lines[0]!.account).toBe("cash");
  });

  it("reads the group option, and keeps a redefined account's group while it suits the type", () => {
    const { book, diagnostics } = read(
      `account "Delivery Vans" asset group Property-Plant-Equipment
account "Notes Payable" liability group long-term-liabilities
account "Supplies" asset alias "Stores"
account "Petty Cash" expense
`,
    );
    expect(diagnostics).toEqual([]);
    const byId = (id: string) => book.chart.find((a) => a.id === id);
    expect(byId("delivery-vans")).toMatchObject({ group: "property-plant-equipment" });
    expect(byId("notes-payable")).toMatchObject({ group: "long-term-liabilities" });
    expect(byId("supplies")).toMatchObject({ group: "current-assets", aliases: ["Stores"] });
    expect(byId("petty-cash")!.group).toBeUndefined();
  });

  it("flags a group that doesn't exist or doesn't suit the type", () => {
    const text = `account "Vans" asset group vehicles
account "Loan" liability group current-assets
`;
    const r = read(text);
    expect(r.diagnostics.map((d) => [d.code, slice(text, d.target.source)])).toEqual([
      ["unreadable-line", 'account "Vans" asset group vehicles'],
      ["unreadable-line", 'account "Loan" liability group current-assets'],
    ]);
    expect(r.diagnostics[1]!.message).toBe(
      `"current-assets" isn't a group for liability accounts. The groups are current-liabilities, short-term-debt, long-term-liabilities.`,
    );
    expect(codes(`account "Vans" asset group
`)).toEqual(["unreadable-line"]);
  });

  it("gives a new account a unique id", () => {
    const { book } = read('account "Cash!" asset\n');
    expect(book.chart.at(-1)!.id).toBe("cash-2");
  });

  it("reads redefinitions and contras in any order, by name, alias or id, each contra seeing the ones before it", () => {
    const { book, diagnostics } = read(`account "Vans" asset alias "Trucks"
account "AD Vans" asset contra "trucks"
account "Reversal" asset contra "AD Vans"
account "Early" asset contra "Later"
account "Later" liability
account "Allowance" asset contra "accounts-receivable"
account "Kept" asset contra "Vans" normal debit
account "ad  VANS" asset group property-plant-equipment
account "cash" asset alias "Till"
account "Cash!" asset
account "Cash?" asset
account "Nowhere" asset contra "Missing"
`);
    expect(diagnostics.map((d) => d.code)).toEqual(["unknown-account"]);
    const byId = (id: string) => book.chart.find((a) => a.id === id);
    expect(book.chart.filter((a) => a.id === "cash")).toEqual([
      { id: "cash", name: "cash", type: "asset", normal: "debit", group: "cash", aliases: ["Till"] },
    ]);
    expect(byId("vans")).toEqual({ id: "vans", name: "Vans", type: "asset", normal: "debit", aliases: ["Trucks"] });
    // Redefined after its contra line, it keeps the contra.
    expect(byId("ad-vans")).toEqual({
      id: "ad-vans",
      name: "ad  VANS",
      type: "asset",
      normal: "credit",
      group: "property-plant-equipment",
      contraOf: "vans",
    });
    expect(byId("reversal")).toMatchObject({ normal: "debit", contraOf: "ad-vans" });
    expect(byId("early")).toMatchObject({ normal: "debit", contraOf: "later" });
    expect(byId("allowance")).toMatchObject({ normal: "credit", contraOf: "accounts-receivable" });
    expect(byId("kept")).toMatchObject({ normal: "debit", contraOf: "vans" });
    expect(book.chart.slice(-3).map((a) => a.id)).toEqual(["cash-2", "cash-3", "nowhere"]);
    expect(byId("nowhere")!.contraOf).toBeUndefined();
  });

  it("reads thousands of account lines in linear time", () => {
    // Each line used to copy the chart and rebuild its lookup index.
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `account "A${i}" asset contra "Cash"`).join("\n");
    const start = performance.now();
    const { book } = read(lines(20_000));
    expect(book.chart.at(-1)).toMatchObject({ id: "a19999", normal: "credit", contraOf: "cash" });
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it("flags a malformed account line and a contra account that isn't in the chart", () => {
    expect(codes("account Vans asset\n")).toEqual(["unreadable-line"]);
    expect(codes('account "Vans" vehicle\n')).toEqual(["unreadable-line"]);
    expect(codes('account "Vans" asset colour "red"\n')).toEqual(["unreadable-line"]);
    expect(codes('account "AD Vans" asset contra "Vans"\n')).toEqual(["unknown-account"]);
  });

  it("reads show lines with their options", () => {
    const { shows, diagnostics } = read(
      "show t-accounts: Cash, Accumulated Depreciation, Equipment, Notes Payable\nshow equation\nshow cash-flow: indirect\n",
    );
    expect(diagnostics).toEqual([]);
    expect(shows.map(({ visual, options }) => ({ visual, options }))).toEqual([
      { visual: "t-accounts", options: ["Cash", "Accumulated Depreciation, Equipment", "Notes Payable"] },
      { visual: "equation", options: [] },
      { visual: "cash-flow", options: ["indirect"] },
    ]);
  });

  it("flags an unknown visual and keeps it as written", () => {
    const text = "show pie-chart: Cash\n";
    const r = read(text);
    expect(r.shows[0]!.visual).toBe("pie-chart");
    expect(r.diagnostics.map((d) => [d.code, slice(text, d.target.source)])).toEqual([["unknown-visual", "pie-chart"]]);
  });
});

describe("recovery", () => {
  it("skips an unreadable line and still reads the rest of its entry", () => {
    const text = "Jan 1 x\n  Cash 100\n  250\n    Common Stock 100\n";
    const r = read(text);
    expect(r.book.entries[0]!.lines).toHaveLength(2);
    expect(r.diagnostics.map((d) => [d.code, slice(text, d.target.source)])).toEqual([["unreadable-line", "250"]]);
  });

  it("keeps the memo and postings of an entry with a bad date", () => {
    const r = read("Feb 30 Pay rent\n  Rent Expense 1,200\n    Cash 1,200\n");
    expect(r.book.entries[0]).toMatchObject({ memo: "Pay rent" });
    expect(r.book.entries[0]!.date).toBeUndefined();
    expect(r.book.entries[0]!.lines).toHaveLength(2);
  });

  it("flags an unclosed quote and says so", () => {
    const r = read('Jan 1 x\n  "Cash 100\n    Common Stock 100\n');
    expect(r.diagnostics.map((d) => [d.code, d.message])).toEqual([["unreadable-line", "This quoted account name has no closing quote."]]);
  });

  it("targets each diagnostic at its entry and line", () => {
    const r = read("Jan 1 x\n  Cash 100\n    Common Stock 1.234\n");
    expect(r.diagnostics[0]!.target).toMatchObject({ entry: "e1", line: 1 });
  });

  it("never throws on random input", () => {
    const pieces = ["Jan 1", " ", "  ", "\t", "\n", "Cash", "100", "-", "/", ":", ",", "[", "]", '"', "dr", "open", "show", "account", "set", "book", "k", "$", "(", ")", "1,0"];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    for (let n = 0; n < 500; n++) {
      let text = "";
      for (let i = next() % 40; i > 0; i--) text += pieces[next() % pieces.length];
      expect(() => parse(text), JSON.stringify(text)).not.toThrow();
    }
  });
});

describe("memos in double quotes", () => {
  const memo = (header: string, settings = s()) => read(`${header}\n  Cash 1\n      Common Stock 1\n`, settings).book.entries[0]!;

  it("reads a memo in double quotes without them, with two double quotes standing for one", () => {
    expect(memo('Jan 5 "Rent [March]"').memo).toBe("Rent [March]");
    expect(memo('Jan 5 "Transfer: checking / savings"')).toMatchObject({ memo: "Transfer: checking / savings" });
    expect(memo('Jan 5 "Transfer: checking / savings"').lines).toHaveLength(2);
    expect(memo('Jan 5 "He said ""hello"""').memo).toBe('He said "hello"');
    expect(memo('Jan 5 ", Payroll"').memo).toBe(", Payroll");
  });

  it("reads tags and the one-line form after a quoted memo", () => {
    expect(memo('Jan 5 "Rent [March]"   [operating]')).toMatchObject({ memo: "Rent [March]", tags: ["operating"] });
    const e = read('Jan 5 "a: b / c" [operating]: Cash 5 / Common Stock 5\n').book.entries[0]!;
    expect([e.memo, e.tags, summary(e.lines)]).toEqual(["a: b / c", ["operating"], ["dr cash 5", "cr common-stock 5"]]);
  });

  it("reads quotes as written when more than tags follow them, or when the setting is off", () => {
    expect(memo('Jan 5 "Big" order').memo).toBe('"Big" order');
    expect(memo('Jan 5 "Rent"', s("parsing.quotedMemos", false)).memo).toBe('"Rent"');
    expect(memo('Jan 5 "unclosed').memo).toBe('"unclosed');
  });
});

describe("double quotes inside quoted names", () => {
  it("reads two double quotes in a quoted name as one, in postings and directives", () => {
    const r = read('account "Bob\'s ""Best""" expense alias """B"""\n\nJan 5 x\n  """Big"" Co" 500\n      Cash 500\n');
    expect(r.book.chart.at(-1)).toMatchObject({ name: 'Bob\'s "Best"', aliases: ['"B"'] });
    expect(r.book.entries[0]!.lines[0]!.account).toBe('"Big" Co');
    expect(r.diagnostics.map((d) => d.code)).toEqual([]);
  });
});
