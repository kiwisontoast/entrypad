import { describe, expect, it } from "vitest";
import { defaultSettings } from "../settings.js";
import type { Line } from "../types.js";
import { classifyLine } from "./classify.js";
import { parse } from "./parse.js";

/**
 * Lines at the first column whose first word is one of core's directive
 * keywords. A directive whose syntax starts with a quoted name (`book`,
 * `account`, `asset`) needs the quotes; `show` and `set` lines that can't be
 * the directive are postings; `open` has a posting's shape, so it stays a
 * directive.
 */
const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, defaultSettings(), { today });
const kind = (text: string) => classifyLine({ index: 0, text, from: 0, to: text.length }, defaultSettings()).kind;
const summary = (lines: Line[]) => lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`);
const crlf = (text: string) => text.replace(/\n/g, "\r\n");

/** Accounts whose names start with a keyword, declared so that every posting below matches the chart. */
const CHART = `account "Book Overdraft" liability
account "Asset Retirement Obligation" liability
account "Asset Retirement Cost" asset
account "Account Service Fees" expense
account "Show Expenses" expense
account "Set Up Costs" expense
`;

/** Names starting with a keyword whose directive needs a quoted name; these read as postings with or without an amount. */
const named: [name: string, id: string][] = [
  ["Book Overdraft", "book-overdraft"],
  ["Asset Retirement Obligation", "asset-retirement-obligation"],
  ["Account Service Fees", "account-service-fees"],
];
/** Names starting with show or set, which read as postings when they end in an amount. */
const others: [name: string, id: string][] = [
  ["Show Expenses", "show-expenses"],
  ["Set Up Costs", "set-up-costs"],
];

describe("postings whose account starts with a core keyword", () => {
  for (const [name, id] of [...named, ...others]) {
    const forms: Record<string, string> = {
      "at the first column": `${CHART}\nJan 2 Pay\n${name} 500\n    Cash 500\n`,
      indented: `${CHART}\nJan 2 Pay\n  ${name} 500\n      Cash 500\n`,
      "in a one-line entry": `${CHART}\nJan 2 Pay: ${name} 500 / Cash 500\n`,
      "in lower case at the first column": `${CHART}\nJan 2 Pay\n${name.toLowerCase()} 500\n    Cash 500\n`,
    };
    if (named.some(([n]) => n === name)) forms["at the first column with its amount left blank"] = `${CHART}\nJan 2 Pay\n${name}\n    Cash 500\n`;
    for (const [form, text] of Object.entries(forms)) {
      for (const [ending, t] of [["LF", text], ["CRLF", crlf(text)]] as const) {
        it(`reads ${name} ${form} as a posting (${ending})`, () => {
          const { book, diagnostics } = read(t);
          expect(diagnostics).toEqual([]);
          expect(book.entries).toHaveLength(1);
          expect(summary(book.entries[0]!.lines)).toEqual([`dr ${id} 500`, "cr cash 500"]);
        });
      }
    }
  }

  it("reads a posting with no amount as a posting, even when it holds one of the directive's own words", () => {
    // "Cost" is one of the asset line's words, but written with a capital, as account names are.
    const { book, diagnostics } = read(`${CHART}\nJan 2 Record the retirement cost\nAsset Retirement Cost\n    Asset Retirement Obligation 1,200\n`);
    expect(diagnostics).toEqual([]);
    expect(summary(book.entries[0]!.lines)).toEqual(["dr asset-retirement-cost 1200", "cr asset-retirement-obligation 1200"]);
  });

  it("reads a posting that ends in an amount as a posting, even in lower case with one of the directive's own words", () => {
    const { book } = read(`${CHART}\nJan 2 x\nasset retirement cost 1,200\n    Asset Retirement Obligation\n`);
    expect(summary(book.entries[0]!.lines)).toEqual(["dr asset-retirement-cost 1200", "cr asset-retirement-obligation 1200"]);
  });

  it("keeps the entry going past such a posting, where a directive would end it", () => {
    const { book } = read(`${CHART}\nJan 2 x\n  Cash 900\nBook Overdraft 100\n      Common Stock 1,000\n`);
    expect(book.entries).toHaveLength(1);
    expect(summary(book.entries[0]!.lines)).toEqual(["dr cash 900", "dr book-overdraft 100", "cr common-stock 1000"]);
  });
});

describe("directive lines that start with a core keyword", () => {
  it("still reads every directive written as the spec shows it, in any case", () => {
    const { book, diagnostics, shows, settings } = read(
      'Book "Sunrise Bakery" period 2026-01-01..2026-01-31\nACCOUNT "Delivery Vans" asset\nasset "Ovens" account Equipment cost 12,000 life 5 years from 2026-01-03\nopen Cash 5,000\nshow t-accounts: Cash, Equipment\nshow equation\nset book.decimals 2\n',
    );
    expect(diagnostics).toEqual([]);
    expect(book.name).toBe("Sunrise Bakery");
    expect(book.chart.some((a) => a.name === "Delivery Vans")).toBe(true);
    expect(book.assets).toHaveLength(1);
    expect(summary(book.entries[0]!.lines)).toEqual(["dr cash 5000"]);
    expect(shows.map((s) => s.visual)).toEqual(["t-accounts", "equation"]);
    expect(settings).toEqual({ "book.decimals": 2 });
  });

  it("gives a book, account or asset line without its quotes the directive's help when it uses the directive's own words", () => {
    const messages = (text: string) => read(text).diagnostics.map((d) => d.message);
    expect(messages("book Sunrise Bakery period 2026-01-01..2026-01-31\n")).toEqual([expect.stringMatching(/^Write the book line as: book "Name"/)]);
    expect(messages("account Delivery Vans asset\n")).toEqual([expect.stringMatching(/^Write it as: account "Name" asset/)]);
    expect(messages("asset Ovens account Equipment cost 12,000 life 5 years from 2026-01-03\n")).toEqual([expect.stringMatching(/^Write it as: asset "Name"/)]);
  });

  it("tells a keyword line with neither quotes nor the directive's words, outside any entry, how to start the directive", () => {
    const { diagnostics } = read("book Sunrise Bakery\n");
    expect(diagnostics.map((d) => [d.code, d.message])).toEqual([
      ["unreadable-line", 'This line isn\'t part of an entry. Start an entry with a date or "-", or put the name in double quotes to start a book line: book "Name".'],
    ]);
    expect(read("Cash 500\n").diagnostics[0]!.message).toBe('This line isn\'t part of an entry. Start an entry with a date or "-".');
  });

  it("reads a show line as a posting only when it ends in an amount, has no colon and has more than a visual's name", () => {
    expect(kind("Show Expenses 500")).toBe("posting");
    expect(kind("show equation")).toBe("directive");
    expect(kind("show equations")).toBe("directive");
    expect(kind("show t-accounts: Cash, Equipment")).toBe("directive");
    expect(kind("show trial-balance: Cash 500")).toBe("directive");
    expect(kind("show 500")).toBe("directive");
    expect(read("show equations\n").diagnostics.map((d) => d.code)).toEqual(["unknown-visual"]);
  });

  it("reads a set line as a posting only when it ends in an amount and has more than a setting and its value", () => {
    expect(kind("Set Up Costs 500")).toBe("posting");
    expect(kind("set book.decimals 2")).toBe("directive");
    expect(kind("set tabWidth 4")).toBe("directive");
    expect(kind("set parsing.dateOrder day-first")).toBe("directive");
    expect(kind("set autofix.inferBlankAmount off extra")).toBe("directive");
    expect(read("set tabWidth 4\n").diagnostics.map((d) => d.message)).toEqual(['"tabWidth" isn\'t a setting']);
  });

  it("reads a first-column line starting with open as an opening balance, since it has a posting's shape; quotes or an indent make it a posting", () => {
    const chart = 'account "Open Orders" liability\n';
    const flush = read(`${chart}\nJan 2 x\n  Cash 500\nOpen Orders 500\n`);
    expect(flush.book.entries.map((e) => e.id)).toEqual(["opening", "e1"]);
    expect(summary(flush.book.entries[0]!.lines)).toEqual(["dr Orders 500"]);
    for (const line of ['"Open Orders" 500', "      Open Orders 500"]) {
      const { book } = read(`${chart}\nJan 2 x\n  Cash 500\n${line}\n`);
      expect(summary(book.entries[0]!.lines)).toEqual(["dr cash 500", `${line.startsWith(" ") ? "cr" : "dr"} open-orders 500`]);
    }
  });
});
