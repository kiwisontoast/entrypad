import { defaultSettings, parse, registerPack, unregisterPack } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "./index.js";

/**
 * The pack's keywords start a block or directive only before a quoted name,
 * so a posting whose account starts with one (`Loan Payable 500` as a debit
 * at the first column) stays a posting.
 */
const read = (text: string) => parse(text, defaultSettings(), { today: new Date(2026, 0, 1) });
const summary = (text: string) => read(text).book.entries.map((e) => e.lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`));
const crlf = (text: string) => text.replace(/\n/g, "\r\n");

const CHART = 'account "Loan Payable" liability\naccount "Loan Interest Payable" liability\naccount "Project Costs" asset\naccount "Model Homes" asset\n';
const accounts: [name: string, id: string][] = [
  ["Loan Payable", "loan-payable"],
  ["Loan Interest Payable", "loan-interest-payable"],
  ["Project Costs", "project-costs"],
  ["Model Homes", "model-homes"],
];

describe.each([
  ["registered", true],
  ["not registered", false],
])("postings whose account starts with a finance keyword, with the pack %s", (_, registered) => {
  beforeAll(() => (registered ? registerPack(financePack) : unregisterPack(financePack.id)));
  afterAll(() => unregisterPack(financePack.id));

  for (const [name, id] of accounts) {
    const forms: Record<string, string> = {
      "at the first column": `${CHART}\nJan 2 Spend\n${name} 500\n    Cash 500\n`,
      "at the first column with its amount left blank": `${CHART}\nJan 2 Spend\n${name}\n    Cash 500\n`,
      "at the first column in lower case": `${CHART}\nJan 2 Spend\n${name.toLowerCase()} 500\n    Cash 500\n`,
      "below an indented line": `${CHART}\nJan 2 Spend\n  Cash 100\n${name} 400\n      Cash 500\n`,
      indented: `${CHART}\nJan 2 Spend\n  ${name} 500\n      Cash 500\n`,
      "in a one-line entry": `${CHART}\nJan 2 Spend: ${name} 500 / Cash 500\n`,
    };
    for (const [form, text] of Object.entries(forms)) {
      for (const [ending, t] of [["LF", text], ["CRLF", crlf(text)]] as const) {
        it(`reads ${name} ${form} as a posting (${ending})`, () => {
          const result = read(t);
          expect(result.diagnostics).toEqual([]);
          expect(result.models).toEqual([]);
          const lines = form === "below an indented line" ? ["dr cash 100", `dr ${id} 400`, "cr cash 500"] : [`dr ${id} 500`, "cr cash 500"];
          expect(summary(t)).toEqual([lines]);
        });
      }
    }
  }
});

describe("finance blocks and loans with the pack registered", () => {
  beforeAll(() => registerPack(financePack));
  afterAll(() => unregisterPack(financePack.id));

  it("still reads a model or project whose name is quoted", () => {
    const result = read('project "Second oven" rate 9%\n  2026  -48,000\n  2027   14,000\n  2028   40,000\n');
    expect(result.diagnostics).toEqual([]);
    expect(result.models.map((m) => [m.kind, m.name])).toEqual([["project", "Second oven"]]);
  });

  it("gives a model or project line missing its quotes the block's help when it uses the block's own words", () => {
    const messages = (text: string) => read(text).diagnostics.map((d) => d.message);
    expect(messages("project Second oven rate 9%\n  2026 -48,000\n  2027 50,000\n")).toEqual(['Write the project line as: project "Name" rate 9%']);
    expect(messages("model Plan years 2027..2031\n  revenue growth 8%\n")).toEqual(['Write the model line as: model "Name" years 2027..2031']);
  });

  it("still reads a loan whose name is quoted, and gives one missing its quotes the loan's help, inside an entry or not", () => {
    const loan = 'loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-15\n';
    const result = read(loan);
    expect(result.diagnostics).toEqual([]);
    expect(result.book.directives?.loan).toHaveLength(1);
    const unquoted = loan.replace('"Bank loan"', "Bank loan");
    for (const text of [unquoted, `Jan 2 Borrow\n  Cash 6,000\n${unquoted}`]) {
      const r = read(text);
      expect(r.diagnostics.map((d) => d.message)).toEqual([expect.stringMatching(/^Write it as: loan "Bank loan"/)]);
      expect(r.book.directives).toBeUndefined();
    }
  });

  it("reads a loan payment's debit to Loan Payable at the first column as a posting, beside the loan line", () => {
    const text = `${CHART}loan "Bank loan" account Loan Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-15\n\nJan 15 Borrow\n  Cash 6,000\n      Loan Payable\n\nFeb 15 Pay the bank\nLoan Payable 152.53\nInterest Expense 30.00\n    Cash 182.53\n`;
    for (const t of [text, crlf(text)]) {
      const result = read(t);
      expect(result.diagnostics).toEqual([]);
      expect(result.book.directives?.loan).toHaveLength(1);
      expect(summary(t)[1]).toEqual(["dr loan-payable 152.53", "dr interest-expense 30", "cr cash 182.53"]);
    }
  });

  it("tells a model line missing its quotes and its words, outside any entry, how to start the block", () => {
    expect(read("model Plan\n").diagnostics.map((d) => d.message)).toEqual([
      'This line isn\'t part of an entry. Start an entry with a date or "-", or put the name in double quotes to start a model line: model "Name".',
    ]);
  });
});
