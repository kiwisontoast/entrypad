import { describe, expect, it } from "vitest";
import { usGaapIntroChart } from "./charts/usGaapIntro.js";
import { diagnose } from "./diagnose.js";
import { exportHledger, hledgerAccountName, importHledger, matchHledgerAccount } from "./hledger.js";
import { parse } from "./parse/parse.js";
import { BYTE_ORDER_MARK } from "./parse/text.js";
import { defaultSettings, setSetting } from "./settings.js";
import type { SettingValue } from "./settings.js";
import type { Book, Line } from "./types.js";

const today = new Date(2026, 5, 1);
const s = (key?: string, value?: SettingValue) =>
  key === undefined ? defaultSettings() : setSetting(defaultSettings(), key, value!);
const summary = (lines: Line[]) => lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`);
const slice = (text: string, r?: { from: number; to: number }) => (r ? text.slice(r.from, r.to) : undefined);

describe("matchHledgerAccount", () => {
  const id = (name: string, settings = s()) => matchHledgerAccount(name, usGaapIntroChart, settings)?.id;

  it("matches by the last part of the name", () => {
    expect(id("assets:cash")).toBe("cash");
    expect(id("assets:current:accounts receivable")).toBe("accounts-receivable");
    expect(id("Assets:A/R")).toBe("accounts-receivable");
  });

  it("falls back to the one account of the right type that contains the last part", () => {
    expect(id("liabilities:notes")).toBe("notes-payable");
    expect(id("expenses:rent")).toBe("rent-expense");
    expect(id("revenues:service")).toBe("service-revenue");
    expect(id("income:interest")).toBe("interest-revenue");
  });

  it("matches nothing when that part fits several accounts or none", () => {
    expect(id("assets:prepaid")).toBeUndefined();
    expect(id("assets:delivery vans")).toBeUndefined();
  });

  it("reads a first part such as constructor as no account type at all", () => {
    expect(id("other:unearned")).toBe("unearned-revenue");
    expect(id("assets:unearned")).toBeUndefined();
    expect(id("constructor:unearned")).toBe("unearned-revenue");
    expect(id("__proto__:unearned")).toBe("unearned-revenue");
  });

  it("can match by the full name instead", () => {
    expect(id("assets:cash", s("hledger.importMatch", "full-name"))).toBeUndefined();
    expect(id("Cash", s("hledger.importMatch", "full-name"))).toBe("cash");
  });
});

describe("importHledger", () => {
  it("reads the spec's example", () => {
    const journal = "2026-01-03 Buy oven\n    assets:equipment     $8,000\n    assets:cash         $-4,000\n    liabilities:notes   $-4,000\n";
    const r = importHledger(journal, s(), { today });
    expect(r.diagnostics).toEqual([]);
    expect(r.text).toBe("Jan 3, 2026 Buy oven\n  Equipment          8,000\n      Cash                  4,000\n      Notes Payable         4,000\n");
    expect(summary(r.book.entries[0]!.lines)).toEqual(["dr equipment 8000", "cr cash 4000", "cr notes-payable 4000"]);
  });

  it("drops status marks and codes, and reads every date form and amount form", () => {
    const journal = [
      "2026/01/05 * (1042) Pay rent  ; paid by cheque",
      "    expenses:rent       1,200.50 USD",
      "    assets:cash        -$1,200.50",
      "",
      "2026.01.06 ! Sell services",
      "    assets:cash         $ 300",
      "    revenues:service   -300",
    ].join("\n");
    const r = importHledger(journal, s(), { today });
    expect(r.diagnostics).toEqual([]);
    expect(r.book.entries.map((e) => [e.date, e.memo])).toEqual([
      ["2026-01-05", "Pay rent"],
      ["2026-01-06", "Sell services"],
    ]);
    expect(summary(r.book.entries[0]!.lines)).toEqual(["dr rent-expense 1200.5", "cr cash 1200.5"]);
    expect(summary(r.book.entries[1]!.lines)).toEqual(["dr cash 300", "cr service-revenue 300"]);
  });

  it("reads a status mark and a code as hledger does: a code only after a space, and an empty one as none", () => {
    const memos = (journal: string) => importHledger(journal, s(), { today }).book.entries.map((e) => e.memo);
    const txn = (header: string) => `${header}\n    assets:cash  $1\n    equity:common stock\n`;
    expect(
      memos(
        [
          txn("2026-01-07 (A-12) Invoice"),
          txn("2026-01-08 ! (A-13) Invoice ; note"),
          txn("2026-01-09 *(77) Paid"),
          txn("2026-01-10 () (To record wages)"),
          txn("2026-01-11 () * Starred"),
          txn("2026-01-12 (unclosed"),
        ].join("\n"),
      ),
    ).toEqual(["Invoice", "Invoice", "(77) Paid", "(To record wages)", "* Starred", "(unclosed"]);
  });

  it("fills a posting with no amount from what balances the transaction, on whichever side that is", () => {
    const r = importHledger("2026-01-15 Bill\n    assets:receivable   $3,000\n    revenues:service\n", s(), { today });
    expect(r.book.entries[0]!.lines[1]).toMatchObject({ account: "service-revenue", side: "cr", amount: 300_000, inferred: true });
    const debit = importHledger("2026-01-15 Pay\n    expenses:rent\n    assets:cash   $-500\n", s(), { today });
    expect(debit.book.entries[0]!.lines[0]).toMatchObject({ side: "dr", amount: 50_000, inferred: true });
  });

  it("turns ; comments into # comments", () => {
    const r = importHledger("; Bakery journal\n# set up in 2026\n\n2026-01-01 Start\n    ; posting note\n    assets:cash   $10\n    equity:common stock   $-10\n", s(), { today });
    expect(r.text.startsWith("# Bakery journal\n# set up in 2026\n\n# posting note\nJan 1, 2026 Start\n")).toBe(true);
    expect(r.diagnostics).toEqual([]);
  });

  it("keeps unused directives as comments and hints at them", () => {
    const journal = "commodity $1,000.00\n    format $1,000.00\ninclude other.journal\nP 2026-01-01 AAPL $150\n~ monthly\n    expenses:rent  $1,200\n    assets:cash\n\n2026-01-02 x\n    assets:cash  $1\n    equity:common stock  $-1\n";
    const r = importHledger(journal, s(), { today });
    expect(r.diagnostics.map((d) => [d.code, d.severity, slice(journal, d.target.source)])).toEqual([
      ["unsupported-directive", "hint", "commodity $1,000.00"],
      ["unsupported-directive", "hint", "include other.journal"],
      ["unsupported-directive", "hint", "P 2026-01-01 AAPL $150"],
      ["unsupported-directive", "hint", "~ monthly"],
    ]);
    expect(r.text).toContain("# commodity $1,000.00\n#     format".replace("#     format", "# format"));
    expect(r.text).toContain("# ~ monthly\n# expenses:rent  $1,200\n# assets:cash");
    expect(r.book.entries).toHaveLength(1);
  });

  it("drops unused directives when told to, still hinting", () => {
    const r = importHledger("include other.journal\n\n2026-01-02 x\n    assets:cash  $1\n    equity:common stock  $-1\n", s("hledger.keepUnsupportedAsComments", false), { today });
    expect(r.text).not.toContain("include");
    expect(r.diagnostics[0]!.message).toContain("left out");
  });

  it("drops balance assertions, prices and virtual postings with a hint", () => {
    const journal = "2026-01-02 x\n    assets:cash  $5 = $105\n    (budget:food)  $5\n    equity:common stock  $-5 @ $1\n";
    const r = importHledger(journal, s(), { today });
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      "A balance assertion isn't used by Entrypad, so it was kept as a comment",
      "A virtual posting isn't used by Entrypad, so it was kept as a comment",
      "A price isn't used by Entrypad, so it was kept as a comment",
    ]);
    expect(summary(r.book.entries[0]!.lines)).toEqual(["dr cash 5", "cr common-stock 5"]);
  });

  it("reads a plus sign before or after the $, with spaces after it, as hledger does", () => {
    const journal = "2026-01-03 x\n    assets:cash  + $5\n    equity:capital  -$5\n\n2026-01-04 y\n    assets:cash  +$7.50\n    equity:capital  -$+7.50\n\n2026-01-05 z\n    assets:cash  $+ 2\n    equity:capital  $- 2\n";
    const r = importHledger(journal, s(), { today });
    expect(r.diagnostics.map((d) => [d.code, d.message])).toEqual([["invalid-amount", '"-$+7.50" has two signs']]);
    expect(r.book.entries.map((e) => summary(e.lines))).toEqual([
      ["dr cash 5", "cr additional-paid-in-capital 5"],
      ["dr cash 7.5", "cr additional-paid-in-capital 7.5"],
      ["dr cash 2", "cr additional-paid-in-capital 2"],
    ]);
  });

  it("takes a date's missing year from a Y or year directive above it, as hledger does", () => {
    const journal = "Y 2024\n\n1/3 x\n    assets:cash  $5\n    equity:capital\n\n2025-06-01 full\n    assets:cash  $5\n    equity:capital\n\n2/1 y\n    assets:cash  $5\n    equity:capital\n\nyear 2023\n\n3/1 z\n    assets:cash  $5\n    equity:capital\n\napply year 2021\n4/1 a\n    assets:cash  $5\n    equity:capital\nend apply year\n\n5/1 b\n    assets:cash  $5\n    equity:capital\n";
    const r = importHledger(journal, s(), { today });
    expect(r.diagnostics).toEqual([]);
    // A date with its year doesn't change the default year.
    expect(r.book.entries.map((e) => [e.memo, e.date])).toEqual([
      ["x", "2024-01-03"],
      ["full", "2025-06-01"],
      ["y", "2024-02-01"],
      ["z", "2023-03-01"],
      ["a", "2021-04-01"],
      ["b", "2023-05-01"],
    ]);
    expect(importHledger("Y2019\n1/3 x\n    assets:cash  $5\n    equity:capital\n", s(), { today }).book.entries[0]!.date).toBe("2019-01-03");
  });

  it("reads tags on an indented comment line in a transaction as the transaction's tags", () => {
    const journal = "2026-01-31 Depreciation\n    ; adjusting:\n    expenses:depreciation  $200\n    assets:accumulated depreciation, equipment  $-200\n    ; operating:, note: kept\n";
    const r = importHledger(journal, s(), { today });
    expect(r.diagnostics).toEqual([]);
    expect(r.book.entries[0]).toMatchObject({ memo: "Depreciation", tags: ["adjusting", "operating"] });
    // The comment lines are kept too.
    expect(r.text).toContain("# adjusting:");
  });

  it("reads hledger tags that name Entrypad tags", () => {
    const r = importHledger("2026-01-31 Depreciation  ; adjusting:, project:oven\n    expenses:depreciation  $200\n    assets:accumulated depreciation, equipment  $-200\n", s(), { today });
    expect(r.book.entries[0]).toMatchObject({ memo: "Depreciation", tags: ["adjusting"] });
    expect(r.book.entries[0]!.lines.map((l) => l.account)).toEqual(["depreciation-expense", "accumulated-depreciation-equipment"]);
  });

  it("keeps an unmatched name, for diagnose to flag with suggestions", () => {
    const r = importHledger("2026-01-02 x\n    assets:delivery vans  $100\n    assets:cash  $-100\n", s(), { today });
    expect(r.book.entries[0]!.lines[0]!.account).toBe("delivery vans");
    expect(diagnose(r.book).map((d) => d.code)).toEqual(["inferred-cash-section", "unknown-account", "abnormal-balance"]);
  });

  it("flags amounts in other commodities and dates that don't exist", () => {
    const journal = "2026-02-30 x\n    assets:cash  10 AAPL\n    equity:common stock  $-10\n";
    const r = importHledger(journal, s(), { today });
    expect(r.diagnostics.map((d) => [d.code, slice(journal, d.target.source)])).toEqual([
      ["invalid-date", "2026-02-30"],
      ["invalid-amount", "10 AAPL"],
    ]);
  });

  it("places findings in the shorthand: on kept comments, postings and entry headers", () => {
    const journal = "include other.journal\n\n2026-02-30 x\n    assets:cash  10 AAPL\n    assets:cash  $5 = $105\n    equity:common stock  $-15\n";
    const r = importHledger(journal, s(), { today });
    expect(r.textDiagnostics.map((d) => [d.code, slice(r.text, d.target.source)])).toEqual([
      ["unsupported-directive", "# include other.journal"],
      ["unsupported-directive", "# assets:cash  $5 = $105"],
      ["invalid-date", "-      x"],
      ["invalid-amount", "Cash"],
    ]);
    const dropped = importHledger(journal, s("hledger.keepUnsupportedAsComments", false), { today });
    expect(dropped.textDiagnostics.map((d) => [d.code, slice(dropped.text, d.target.source)!.replace(/ +/g, " ")])).toEqual([
      ["invalid-date", "- x"],
      ["invalid-amount", "Cash"],
      ["unsupported-directive", "Cash 5"],
    ]);
  });

  it("writes dates without a year when they fall in the period of the book they go into", () => {
    const journal = "2026-01-03 Buy oven\n    assets:equipment  $8,000\n    assets:cash\n\n2025-12-31 Accrue\n    expenses:rent  $5\n    liabilities:accounts payable\n";
    const r = importHledger(journal, s(), { today, period: { start: "2026-01-01", end: "2026-01-31" } });
    expect(r.text.split("\n").filter((l) => /^[A-Z][a-z]{2} /.test(l))).toEqual(["Jan 3  Buy oven", "Dec 31, 2025 Accrue"]);
    expect(r.book.entries.map((e) => e.date)).toEqual(["2026-01-03", "2025-12-31"]);
    expect(r.book.name).toBeUndefined();
  });

  it("reads comment blocks", () => {
    const r = importHledger("comment\nanything here\n\nend comment\n2026-01-02 x\n    assets:cash  $1\n    equity:common stock  $-1\n", s(), { today });
    expect(r.text.startsWith("# anything here\n#\n")).toBe(true);
    expect(r.book.entries).toHaveLength(1);
  });

  it("reads the first transaction of a journal that starts with a byte order mark", () => {
    const h = importHledger(`${BYTE_ORDER_MARK}2026-01-05 Rent\n    expenses:rent expense  $500\n    assets:cash\n`, s(), { today });
    expect(h.book.entries).toHaveLength(1);
    expect(h.diagnostics).toEqual([]);
  });

  it("never throws on random input", () => {
    const pieces = ["2026-01-02", " ", "    ", "\t", "\n", "assets:cash", "$", "-", "100", "=", "@", ";", "(", "[", "~", "commodity", "comment", "end comment", "*", "!"];
    let seed = 3;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    for (let n = 0; n < 300; n++) {
      let text = "";
      for (let i = next() % 30; i > 0; i--) text += pieces[next() % pieces.length];
      expect(() => importHledger(text), JSON.stringify(text)).not.toThrow();
    }
  });
});

describe("exportHledger", () => {
  const bakery = parse(
    `book "Sunrise Bakery" period 2026-01-01..2026-01-31
open Cash 1,000
open Common Stock 1,000

Jan 3  Buy oven   [investing]
  Equipment                8,000.50
      Cash                          4,000
      Notes Payable                 4,000.50

- Undated note
  Supplies  100
      Cash

Jan 15 Bill a catering client
  Accounts Receivable      3,000
      Service Revenue
`,
    defaultSettings(),
    { today },
  ).book;

  it("writes a dated hledger transaction per entry, debits positive and credits negative", () => {
    expect(exportHledger(bakery, s(), { today })).toBe(`; Sunrise Bakery
; Period 2026-01-01 to 2026-01-31

2026-01-01 Opening balances
    assets:cash          $1,000.00
    equity:common stock  $-1,000.00

2026-01-03 Buy oven  ; investing:
    assets:equipment           $8,000.50
    assets:cash                $-4,000.00
    liabilities:notes payable  $-4,000.50

2026-01-03 Undated note  ; undated in Entrypad
    assets:supplies  $100.00
    assets:cash      $-100.00

2026-01-15 Bill a catering client
    assets:accounts receivable  $3,000.00
    revenues:service revenue    $-3,000.00
`);
  });

  it("follows the export settings", () => {
    const plain = setSetting(setSetting(s(), "hledger.exportAccountNames", "plain"), "hledger.exportCurrencySymbol", false);
    const text = exportHledger(bakery, plain, { today });
    expect(text).toContain("    Equipment      8,000.50\n    Cash           -4,000.00\n    Notes Payable  -4,000.50");
  });

  it("dates undated entries from the period, then today, when nothing above has a date", () => {
    const undated = parse("- a\n  Cash 1\n    Common Stock 1\n").book;
    const header = (journal: string) => journal.split("\n").find((l) => /^\d/.test(l));
    expect(header(exportHledger({ ...undated, period: { start: "2026-03-01", end: "2026-03-31" } }))).toBe("2026-03-01 a  ; undated in Entrypad");
    expect(header(exportHledger(undated, s(), { today }))).toBe("2026-06-01 a  ; undated in Entrypad");
  });

  it("dates the opening balances, and undated entries before the first dated one, at its date in a book without a period", () => {
    const book = parse("open Cash 5,000\nopen Common Stock 5,000\n\n- Undated first\n  Supplies 100\n      Cash 100\n\nJan 3, 2025 Dated\n  Cash 100\n      Service Revenue 100\n").book;
    const headers = exportHledger(book, s(), { today: new Date(2026, 11, 17) }).split("\n").filter((l) => /^\d/.test(l));
    expect(headers).toEqual(["2025-01-03 Opening balances  ; undated in Entrypad", "2025-01-03 Undated first  ; undated in Entrypad", "2025-01-03 Dated"]);
  });

  it("writes a semicolon in a memo as a comma, so hledger doesn't read the rest as a comment and tags", () => {
    const book = parse("Jan 5 Rent; March, note: paid late [adjusting]\n  Rent Expense 500\n      Cash 500\n", s(), { today }).book;
    const journal = exportHledger(book, s(), { today });
    expect(journal).toContain("2026-01-05 Rent, March, note: paid late  ; adjusting:\n");
    const back = importHledger(journal, s(), { today }).book.entries[0]!;
    expect(back.memo).toBe("Rent, March, note: paid late");
    expect(back.tags).toEqual(["adjusting"]);
  });

  describe("a memo that starts with ( or a status mark", () => {
    const book = parse(
      [
        "Jan 31 (To record depreciation for January)   [adjusting]",
        "  Depreciation Expense 200",
        "      Accumulated Depreciation, Equipment 200",
        "",
        "Feb 1 * Year-end check",
        "  Cash 1",
        "      Common Stock 1",
        "",
        "Feb 2 !Pending",
        "  Cash 1",
        "      Common Stock 1",
        "",
        "Feb 3 Paid (late)",
        "  Cash 1",
        "      Common Stock 1",
        "",
      ].join("\n"),
      s(),
      { today },
    ).book;

    it("is written after an empty code, which hledger reads as no code, and an ordinary memo as it is", () => {
      const headers = exportHledger(book, s(), { today })
        .split("\n")
        .filter((l) => /^\d/.test(l));
      expect(headers).toEqual([
        "2026-01-31 () (To record depreciation for January)  ; adjusting:",
        "2026-02-01 () * Year-end check",
        "2026-02-02 () !Pending",
        "2026-02-03 Paid (late)",
      ]);
    });

    it("reads back as the same memo", () => {
      const back = importHledger(exportHledger(book, s(), { today }), s(), { today });
      expect(back.diagnostics).toEqual([]);
      expect(back.book.entries.map((e) => [e.memo, e.tags])).toEqual([
        ["(To record depreciation for January)", ["adjusting"]],
        ["* Year-end check", undefined],
        ["!Pending", undefined],
        ["Paid (late)", undefined],
      ]);
    });
  });

  it("reads back as the same book", () => {
    const back = importHledger(exportHledger(bakery, s(), { today }), s(), { today });
    expect(back.diagnostics).toEqual([]);
    const meaning = (b: Book) => b.entries.map((e) => ({ memo: e.memo, tags: e.tags, lines: summary(e.lines) }));
    expect(meaning(back.book)).toEqual(meaning(bakery));
  });
});

describe("exportHledger: account names hledger must read as written", () => {
  it("closes up spaces and tabs, writes a semicolon as a comma, drops a leading bracket and closes up empty parts", () => {
    expect(hledgerAccountName("Cash  $9,999,999.00")).toBe("Cash $9,999,999.00");
    expect(hledgerAccountName("Tab\tName  Two ")).toBe("Tab Name Two");
    expect(hledgerAccountName("Fees; old")).toBe("Fees, old");
    expect(hledgerAccountName("(Suspense)")).toBe("Suspense");
    expect(hledgerAccountName("[Clearing] account")).toBe("Clearing account");
    expect(hledgerAccountName("((Odd")).toBe("Odd");
    expect(hledgerAccountName("Odd::Name:")).toBe("Odd:Name");
    expect(hledgerAccountName(":(x)")).toBe("x");
    expect(hledgerAccountName("Loan: First Bank")).toBe("Loan: First Bank");
    expect(hledgerAccountName("Accumulated Depreciation, Equipment")).toBe("Accumulated Depreciation, Equipment");
  });

  const book = parse(
    [
      'account "Cash  $9,999,999.00" asset',
      'account "(Suspense)" asset',
      'account "[Clearing]" liability',
      'account "Fees; old" expense',
      'account "Tab\tName" asset',
      'account "Loan: First Bank" liability',
      'account "Odd::Name:" asset',
      "",
      "Jan 5 Names",
      '  "Cash  $9,999,999.00" 10',
      '  "(Suspense)" 20',
      '  "Fees; old" 30',
      '  "Tab\tName" 40',
      '  "Odd::Name:" 50',
      '      "[Clearing]" 70',
      '      "Loan: First Bank" 80',
      "",
    ].join("\n"),
    s(),
    { today },
  ).book;
  const postings = (journal: string) => journal.split("\n").filter((l) => l.startsWith("    "));

  it("writes each posting so its name ends two spaces before its amount, and no name is a virtual posting", () => {
    expect(postings(exportHledger(book, s(), { today }))).toEqual([
      "    assets:cash $9,999,999.00     $10.00",
      "    assets:suspense               $20.00",
      "    expenses:fees, old            $30.00",
      "    assets:tab name               $40.00",
      "    assets:odd:name               $50.00",
      "    liabilities:clearing          $-70.00",
      "    liabilities:loan: first bank  $-80.00",
    ]);
    expect(postings(exportHledger(book, s("hledger.exportAccountNames", "plain"), { today }))).toEqual([
      "    Cash $9,999,999.00  $10.00",
      "    Suspense            $20.00",
      "    Fees, old           $30.00",
      "    Tab Name            $40.00",
      "    Odd:Name            $50.00",
      "    Clearing            $-70.00",
      "    Loan: First Bank    $-80.00",
    ]);
  });

  it("reads back to the same accounts and amounts, with either kind of name", () => {
    for (const settings of [s(), s("hledger.exportAccountNames", "plain")]) {
      const back = importHledger(exportHledger(book, settings, { today }), settings, { chart: book.chart, today });
      expect(back.diagnostics).toEqual([]);
      expect(summary(back.book.entries[0]!.lines)).toEqual(summary(book.entries[0]!.lines));
    }
  });
});

describe("importHledger: descriptions the shorthand must hold exactly", () => {
  it("keeps a description with a colon and a slash, without inventing postings", () => {
    const e = importHledger("2026-03-05 Transfer: checking / savings\n    assets:cash  $500\n    assets:petty cash\n", s(), { today }).book.entries[0]!;
    expect(e.memo).toBe("Transfer: checking / savings");
    expect(e.lines).toHaveLength(2);
  });
});
