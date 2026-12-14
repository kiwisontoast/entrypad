import { defaultChart, defaultSettings, parse, registerPack, unregisterPack, usGaapIntroChart } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediateAccounts } from "./accounts.js";
import { intermediatePack } from "./index.js";

/**
 * The pack's keywords (`lease`, `bond`, `deferred-tax`, `contract`) start a
 * directive or block only before a quoted name (decision 30), so a debit
 * whose account starts with one stays a posting; and the pack's accounts
 * join the default chart while it is registered (decision 31).
 */
const read = (text: string) => parse(text, defaultSettings(), { today: new Date(2026, 0, 1) });
const summary = (text: string) => read(text).book.entries.map((e) => e.lines.map((l) => `${l.side} ${l.account} ${l.amount / 100}`));
const crlf = (text: string) => text.replace(/\n/g, "\r\n");

/** Account names that start with one of the pack's keywords; the first two are declared, the third is the pack's own. */
const CHART = 'account "Lease Liability" liability\naccount "Bond Interest Payable" liability\n';
const accounts: [name: string, id: string][] = [
  ["Lease Liability", "lease-liability"],
  ["Bond Interest Payable", "bond-interest-payable"],
  ["Contract Asset", "contract-asset"],
];

describe("postings whose account starts with an intermediate keyword, with the pack registered", () => {
  beforeAll(() => registerPack(intermediatePack));
  afterAll(() => unregisterPack(intermediatePack.id));

  for (const [name, id] of accounts) {
    const forms: Record<string, string> = {
      "at the first column": `${CHART}\nJan 2 Record\n${name} 1,000\n    Cash 1,000\n`,
      "at the first column with its amount left blank": `${CHART}\nJan 2 Record\n${name}\n    Cash 1,000\n`,
      "at the first column in lower case": `${CHART}\nJan 2 Record\n${name.toLowerCase()} 1,000\n    Cash 1,000\n`,
      indented: `${CHART}\nJan 2 Record\n  ${name} 1,000\n      Cash 1,000\n`,
      "in a one-line entry": `${CHART}\nJan 2 Record: ${name} 1,000 / Cash 1,000\n`,
    };
    for (const [form, text] of Object.entries(forms)) {
      for (const [ending, t] of [["LF", text], ["CRLF", crlf(text)]] as const) {
        it(`reads ${name} ${form} as a posting (${ending})`, () => {
          const result = read(t);
          expect(result.diagnostics).toEqual([]);
          expect(result.models).toEqual([]);
          expect(result.book.directives ?? {}).toEqual({});
          expect(summary(t)).toEqual([[`dr ${id} 1000`, "cr cash 1000"]]);
        });
      }
    }
  }

  it("hands a line with a quoted name to the area's reader", () => {
    const lease = read('lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01\n');
    expect(lease.diagnostics).toEqual([]);
    expect((lease.book.directives?.lease ?? []).map((l) => (l as { name: string }).name)).toEqual(["Delivery van"]);
    const tax = read('deferred-tax "Copperline" years 2026..2029\npretax-income 200,000 200,000 200,000 200,000\nrate 21%\n');
    expect(tax.diagnostics).toEqual([]);
    expect(tax.models.map((m) => [m.kind, m.pack, m.name])).toEqual([["deferred-tax", "intermediate", "Copperline"]]);
  });

  it("hands a bond line with a quoted name to the bond reader", () => {
    const result = read('bond "Series A notes" face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01\n');
    expect(result.diagnostics).toEqual([]);
    expect(result.book.directives?.bond).toHaveLength(1);
    expect(result.book.entries).toEqual([]);
  });

  it("hands a bond line that leaves out the quotes to the bond reader, which says how to write it", () => {
    const findings = read("bond Series A notes face 100,000 coupon 8% yield 10% term 5 years payments semiannually from 2026-01-01\n").diagnostics;
    expect(findings.map((d) => d.code)).toEqual(["unreadable-line"]);
    expect(findings[0]!.message).toContain('bond "Series A notes"');
  });

  it("hands a contract block to the revenue reader", () => {
    const result = read('contract "Boat and mooring" price 32,500 from 2026-03-01\nobligation "Boat" ssp 30,000 at 2026-03-01\nbill 32,500 on 2026-03-01\n');
    expect(result.diagnostics).toEqual([]);
    expect(result.models.map((m) => [m.kind, m.pack, m.name])).toEqual([["contract", "intermediate", "Boat and mooring"]]);
    const unquoted = read("contract Boat and mooring price 32,500 from 2026-03-01\n").diagnostics;
    expect(unquoted.map((d) => d.code)).toEqual(["unreadable-line"]);
    expect(unquoted[0]!.message).toContain('contract "Boat and mooring" price 32,500');
  });

  it("hands a line that leaves out the quotes to the reader when one of its words follows, so it can say how to write it", () => {
    const findings = read("lease Delivery van payment 1,100 annually term 5 years rate 7% from 2026-01-01\n").diagnostics;
    expect(findings.map((d) => d.code)).toEqual(["unreadable-line"]);
    expect(findings[0]!.message).toContain("Put the lease's name in double quotes");
    const tax = read("deferred-tax Copperline years 2026..2029\npretax-income 1 1 1 1\nrate 21%\n").diagnostics;
    expect(tax.map((d) => [d.code, d.message])).toEqual([["unreadable-line", 'Write the block\'s first line as: deferred-tax "Name" years 2026..2029']]);
  });
});

describe("the pack's accounts in the default chart", () => {
  afterAll(() => unregisterPack(intermediatePack.id));

  it("join it while the pack is registered, and leave with it", () => {
    expect(defaultChart()).toBe(usGaapIntroChart);
    registerPack(intermediatePack);
    expect(defaultChart()).toEqual([...usGaapIntroChart, ...intermediateAccounts]);
    unregisterPack(intermediatePack.id);
    expect(defaultChart()).toBe(usGaapIntroChart);
  });

  it("are found by name and alias in a book, with no account lines", () => {
    registerPack(intermediatePack);
    const text = [
      "Jan 1 Lease commences",
      "Operating ROU Asset 16,517.69",
      "    Operating Lease Liability 16,017.69",
      "    Cash 500",
      "",
      "Jan 31 Lease cost",
      "Lease Expense 500",
      "    Cash 500",
      "",
      "Feb 1 Bonds issued at a discount",
      "  Cash 92,278.27",
      "  Discount on Bonds Payable 7,721.73",
      "      Bonds Payable 100,000",
      "",
    ].join("\n");
    const result = read(text);
    expect(result.diagnostics).toEqual([]);
    expect(summary(text)).toEqual([
      ["dr operating-lease-right-of-use-asset 16517.69", "cr operating-lease-liability 16017.69", "cr cash 500"],
      ["dr operating-lease-cost 500", "cr cash 500"],
      ["dr cash 92278.27", "dr discount-on-bonds-payable 7721.73", "cr bonds-payable 100000"],
    ]);
  });

  it("register beside the finance pack's", () => {
    registerPack(financePack);
    registerPack(intermediatePack);
    expect(defaultChart().length).toBe(usGaapIntroChart.length + intermediateAccounts.length + (financePack.accounts?.length ?? 0));
    unregisterPack(financePack.id);
  });
});
