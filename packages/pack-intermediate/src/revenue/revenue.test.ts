import { applyChanges, diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Book, Diagnostic, Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { footCents, fraction } from "../rates.js";
import { largestRemainder } from "./allocate.js";
import { contractFigures } from "./balances.js";
import { latestMonthEnd } from "./check.js";
import { contractChanges } from "./edit.js";
import { autoMethod, expectedValue, mostLikely, transactionPrice } from "./price.js";
import type { ContractInputs } from "./read.js";
import { monthsStarted, recognizedBy } from "./recognize.js";
import type { RevenueOptions } from "./settings.js";
import { contractForShow } from "./show.js";

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const DAYS: RevenueOptions = { variableMethod: "auto", overTimeBasis: "days" };
const read = (text: string) => parse(text);
const contract = (text: string) => {
  const r = read(text);
  expect(r.diagnostics).toEqual([]);
  return r.models.find((m): m is Model<ContractInputs> => m.kind === "contract")!;
};
/** The findings of a text, each as its code, message and the text it underlines. */
const findings = (text: string) =>
  read(text).diagnostics.map((d) => [d.code, d.message, d.target.source ? text.slice(d.target.source.from, d.target.source.to) : undefined]);

const BOAT = [
  'contract "Boat and mooring" price 32,500 from 2026-03-01',
  'obligation "Boat" ssp 30,000 at 2026-03-01',
  'obligation "Mooring" ssp 5,000 over 2026-03-01..2027-02-28',
  "bill 32,500 on 2026-03-01",
  "",
].join("\n");

describe("the contract block reader", () => {
  it("reads every kind of line, in any date form, with LF or CRLF", () => {
    const text = [
      'contract "Fit-out" price 12,000.50 from Mar 1, 2026',
      '  obligation "Design" ssp 2,000 at 3/15/2026 account Service Revenue',
      '  obligation "Build" ssp 9,000 progress 25% at 2026-04-30, 60% at May 31, 2026, 100% at 2026-06-30',
      '  obligation "Care" ssp 1,000 over 2026-07-01..2026-12-31',
      '  variable "Early finish" 1,500 40% 1,000 35% 0 25% method most-likely constrain 900 to "Build", "Care"',
      "  bill 6,000 on 2026-03-01",
      "  collect 6,000 on 2026-03-20",
      "  contract-asset Contract Assets",
      '  contract-liability "Unearned Revenue"',
      "  receivable A/R",
      "",
    ].join("\n");
    for (const t of [text, text.replace(/\n/g, "\r\n")]) {
      const m = contract(t);
      expect(m.name).toBe("Fit-out");
      const d = m.data;
      expect(d.price).toBe(1_200_050);
      expect(d.inception).toBe("2026-03-01");
      expect(d.obligations.map((o) => [o.name, o.ssp, o.satisfied, o.account, o.ownAccount])).toEqual([
        ["Design", 200_000, { kind: "at", date: "2026-03-15" }, "service-revenue", true],
        [
          "Build",
          900_000,
          {
            kind: "progress",
            points: [
              { bp: 2500, date: "2026-04-30", sources: expect.anything() },
              { bp: 6000, date: "2026-05-31", sources: expect.anything() },
              { bp: 10_000, date: "2026-06-30", sources: expect.anything() },
            ],
          },
          "sales-revenue",
          false,
        ],
        ["Care", 100_000, { kind: "over", start: "2026-07-01", end: "2026-12-31" }, "sales-revenue", false],
      ]);
      expect(d.variables).toEqual([
        {
          name: "Early finish",
          outcomes: [
            { amount: 150_000, bp: 4000, sources: expect.anything() },
            { amount: 100_000, bp: 3500, sources: expect.anything() },
            { amount: 0, bp: 2500, sources: expect.anything() },
          ],
          method: "most-likely",
          constrain: 90_000,
          to: ["Build", "Care"],
          sources: expect.anything(),
        },
      ]);
      expect(d.bills.map((b) => [b.amount, b.date])).toEqual([[600_000, "2026-03-01"]]);
      expect(d.collections.map((b) => [b.amount, b.date])).toEqual([[600_000, "2026-03-20"]]);
      expect(d.accounts).toEqual({ contractAsset: "contract-asset", contractLiability: "unearned-revenue", receivable: "accounts-receivable" });
    }
  });

  it("points each source at the value it reads, for write-back", () => {
    const text = 'contract "C" price 1,000 from 2026-01-05\nobligation "A" ssp 600 progress 30% at 2026-02-28, 100% at 2026-03-31\nobligation "B" ssp 400 over 2026-01-05..2026-06-30\nbill 1,000 on 2026-01-05\n';
    const d = contract(text).data;
    const at = (r: { from: number; to: number } | undefined) => (r ? text.slice(r.from, r.to) : undefined);
    expect([at(d.sources.price), at(d.sources.from)]).toEqual(["1,000", "2026-01-05"]);
    const [a, b] = d.obligations;
    expect([at(a!.sources.ssp), at(b!.sources.start), at(b!.sources.end)]).toEqual(["600", "2026-01-05", "2026-06-30"]);
    const points = a!.satisfied.kind === "progress" ? a!.satisfied.points : [];
    expect(points.map((p) => [at(p.sources.bp), at(p.sources.date)])).toEqual([
      ["30%", "2026-02-28"],
      ["100%", "2026-03-31"],
    ]);
    expect([at(d.bills[0]!.sources.amount), at(d.bills[0]!.sources.date)]).toEqual(["1,000", "2026-01-05"]);
  });

  it("takes the earliest date in the block as the inception when there is no from", () => {
    const d = contract('contract "C" price 100\nobligation "A" ssp 100 at 2026-05-01\nbill 100 on 2026-04-15\n').data;
    expect(d.inception).toBe("2026-04-15");
  });

  it("says what is wrong with each line it can't read, and draws nothing from it", () => {
    const cases: [string, string, string][] = [
      ['contract "C" from 2026-01-01\nobligation "A" ssp 1 at 2026-01-01\n', "has no price", 'contract "C" from 2026-01-01'],
      ['contract "C" extra price 1,000\nobligation "A" ssp 1 at 2026-01-01\n', "isn't part of a contract line", "extra"],
      ['contract "C" price 1,000 extra\nobligation "A" ssp 1 at 2026-01-01\n', "isn't a single amount", "1,000 extra"],
      ['contract "C" price -5\nobligation "A" ssp 1 at 2026-01-01\n', "is negative", "-5"],
      ['contract "C" price 100 from 2026-02-30\nobligation "A" ssp 1 at 2026-01-01\n', "isn't a real date", "2026-02-30"],
      ['contract "C" price 100\n', "at least one obligation", 'contract "C" price 100'],
      ['contract "C" price 100\nobligation A ssp 1 at 2026-01-01\n', 'obligation "Mooring"', "obligation A ssp 1 at 2026-01-01"],
      ['contract "C" price 100\nobligation "A" ssp 1\n', "doesn't say when it is satisfied", 'obligation "A" ssp 1'],
      ['contract "C" price 100\nobligation "A" at 2026-01-01\n', "no standalone selling price", 'obligation "A" at 2026-01-01'],
      ['contract "C" price 100\nobligation "A" ssp 0 at 2026-01-01\n', "is zero", "0"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01 over 2026-01-01..2026-02-01\n', "just one of at, over and progress", "over 2026-01-01..2026-02-01"],
      ['contract "C" price 100\nobligation "A" ssp 1 over 2026-03-01..2026-02-01\n', "ends before it starts", "2026-03-01..2026-02-01"],
      ['contract "C" price 100\nobligation "A" ssp 1 over 2026-03-01\n', "Write the range as", "2026-03-01"],
      ['contract "C" price 100\nobligation "A" ssp 1 progress 50% at 2026-02-01, 40% at 2026-03-01\n', "Progress falls from 50% to 40%", "40%"],
      ['contract "C" price 100\nobligation "A" ssp 1 progress 50% at 2026-02-01, 120% at 2026-03-01\n', "outside 0% to 100%", "120%"],
      ['contract "C" price 100\nobligation "A" ssp 1 progress 50% at 2026-03-01, 60% at 2026-02-01\n', "in date order", "2026-02-01"],
      ['contract "C" price 100\nobligation "A" ssp 1 progress 50% 2026-03-01\n', "Write progress as", "50%"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nobligation "a" ssp 1 at 2026-01-01\n', "listed more than once", '"a"'],
      ['contract "C" price 100\nobligation "A" ssp residual at 2026-01-01\nobligation "B" ssp residual at 2026-01-01\n', "Only one obligation can take the residual", "residual"],
      ['contract "C" price 100\nobligation "A" ssp residual at 2026-01-01\nobligation "B" ssp 100 at 2026-01-01\n', "residual standalone selling price would be zero", "residual"],
      ['contract "C" price 100\nobligation "A" ssp residual at 2026-01-01\nobligation "B" ssp 150 at 2026-01-01\n', "would be negative", "residual"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "V" 50 60% 20 30%\n', "add up to 90%, not 100%", "50 60% 20 30%"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "V" 50 100%\n', "A single outcome at 100% isn't variable", "50 100%"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "V" 50\n', "an amount and its likelihood", "50"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "V" -50 60%\n', "is negative", "-50"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "V" 50 60% method median\n', "method expected-value or method most-likely", "method median"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "V" 50 60% to "B"\n', '"B" isn\'t an obligation of this contract', '"B"'],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "V" 50 60% to A\n', "in double quotes", "A"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nbill 100 2026-01-01\n', "bill 32,500 on 2026-03-01", "bill 100 2026-01-01"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\ncollect 0 on 2026-01-01\n', "is zero", "0"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\ninvoice 100 on 2026-01-01\n', "doesn't start a line of a contract block", "invoice"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01 account Cash\n', "Cash is an asset account. An obligation's account needs a revenue account", "Cash"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\ncontract-liability Cash\n', "The contract-liability line needs a liability account", "Cash"],
      ['contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nreceivable A/R\nreceivable A/R\n', "more than once", "receivable A/R"],
    ];
    for (const [text, message, underlined] of cases) {
      const r = read(text);
      expect(r.models, text).toEqual([]);
      const found = r.diagnostics.find((d) => d.message.includes(message));
      expect(found, `${text}\n${JSON.stringify(r.diagnostics.map((d) => d.message))}`).toBeDefined();
      expect(text.slice(found!.target.source!.from, found!.target.source!.to), text).toBe(underlined);
    }
  });

  it("keeps an account it can't find as written, flagged unknown, and still reads the block", () => {
    const r = read('contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01 account Widget Revenue\n');
    expect(r.diagnostics.map((d) => [d.code, d.message])).toEqual([["unknown-account", '"Widget Revenue" isn\'t in the chart']]);
    expect((r.models[0]!.data as ContractInputs).obligations[0]!.account).toBe("Widget Revenue");
  });

  it("leaves a posting to Contract Asset or Contract Liability at the first column as a posting", () => {
    const r = read("Jan 2 Recognize revenue\nContract Asset 1,000\n    Sales Revenue 1,000\n\nJan 3 Bill\nContract Liability 500\n    Accounts Receivable 500\n");
    expect(r.diagnostics).toEqual([]);
    expect(r.models).toEqual([]);
    expect(r.book.entries.map((e) => e.lines[0]!.account)).toEqual(["contract-asset", "contract-liability"]);
  });
});

describe("variable consideration", () => {
  const v = (outcomes: [number, number][]) => ({ outcomes: outcomes.map(([amount, bp]) => ({ amount, bp, sources: undefined as never })) });

  it("takes the expected value as one fraction rounded once, half up", () => {
    expect(expectedValue(v([[5_000_000, 6000], [4_500_000, 3000], [4_000_000, 1000]]))).toBe(4_750_000);
    // A single outcome implies nothing at the rest: 1,000.01 x 50% = 500.005, so 500.01.
    expect(expectedValue(v([[100_001, 5000]]))).toBe(50_001);
  });

  it("takes the most likely amount, the larger on a tie, with nothing as an outcome of a single listed one", () => {
    expect(mostLikely(v([[600_000, 8500]]))).toBe(600_000);
    expect(mostLikely(v([[500_000, 4000]]))).toBe(0);
    expect(mostLikely(v([[90_000, 5000], [10_000, 5000]]))).toBe(90_000);
    expect(mostLikely(v([[10_000, 5000]]))).toBe(10_000);
  });

  it("picks the most likely amount for two outcomes and the expected value for more (auto)", () => {
    expect(autoMethod(v([[1, 8000]]))).toBe("most-likely");
    expect(autoMethod(v([[1, 8000], [2, 2000]]))).toBe("most-likely");
    expect(autoMethod(v([[1, 6000], [2, 3000], [3, 1000]]))).toBe("expected-value");
  });

  it("follows revenue.variableMethod, and a line's own method over it", () => {
    const text = (method = "") => `contract "C" price 100,000\nobligation "A" ssp 1 at 2026-01-01\nvariable "Bonus" 10,000 70%${method}\n`;
    const tp = (t: string, setting: RevenueOptions["variableMethod"]) => transactionPrice(contract(t).data, { variableMethod: setting }).variables[0]!;
    expect(tp(text(), "auto")).toMatchObject({ method: "most-likely", estimate: 1_000_000, included: 1_000_000 });
    expect(tp(text(), "expected-value")).toMatchObject({ method: "expected-value", estimate: 700_000 });
    expect(tp(text(" method expected-value"), "most-likely")).toMatchObject({ method: "expected-value", estimate: 700_000 });
    const settings = parse(`set revenue.variableMethod expected-value\n${text()}`);
    expect(diagnoseModels(settings.models, settings.book, settings.resolved)).toEqual([]);
    expect(contractFigures(settings.models[0]!.data as ContractInputs, { variableMethod: "expected-value", overTimeBasis: "days" }).tp.total).toBe(10_700_000);
  });

  it("includes no more than the constraint, and shows the estimate beside it", () => {
    const t = 'contract "C" price 100,000\nobligation "A" ssp 1 at 2026-01-01\nvariable "Bonus" 10,000 70% constrain 0\nvariable "Rebate" 2,000 50% 1,000 50% constrain 5,000\n';
    const tp = transactionPrice(contract(t).data, DAYS);
    expect(tp.variables.map((x) => [x.estimate, x.included])).toEqual([
      [1_000_000, 0],
      [200_000, 200_000],
    ]);
    expect(tp.total).toBe(10_200_000);
  });
});

describe("allocation", () => {
  it("splits by relative standalone selling price, footed by largest remainder", () => {
    expect(largestRemainder(3_250_000, [3_000_000, 500_000])).toEqual([2_785_714, 464_286]);
    expect(largestRemainder(1_000_000, [400_000, 400_000, 400_000])).toEqual([333_334, 333_333, 333_333]);
    // A tie on remainder goes to the larger share, then to the earlier line.
    expect(largestRemainder(3, [1, 3, 2])).toEqual([0, 2, 1]);
    expect(largestRemainder(1, [1, 1])).toEqual([1, 0]);
  });

  it("agrees with footCents except where shares tie at exactly half a cent (proposed decision 242)", () => {
    const shares = (total: number, weights: number[]) => weights.map((w) => fraction(BigInt(total) * BigInt(w), BigInt(weights.reduce((a, b) => a + b, 0))));
    for (const [total, weights] of [
      [3_250_000, [3_000_000, 500_000]],
      [1_000_000, [400_000, 400_000, 400_000]],
      [1_000_001, [3, 7, 11, 13]],
      [99_999, [5, 5, 3]],
    ] as [number, number[]][]) {
      expect(largestRemainder(total, weights)).toEqual(footCents(shares(total, weights), total).parts);
    }
    // 100.01 over two equal shares is 50.005 each: the earlier line keeps the cent, where footCents would take it back from that line.
    expect(largestRemainder(10_001, [1, 1])).toEqual([5_001, 5_000]);
    expect(footCents(shares(10_001, [1, 1]), 10_001).parts).toEqual([5_000, 5_001]);
  });

  it("works out the residual selling price after variable consideration directed elsewhere", () => {
    const d = contract(
      'contract "C" price 100,000\nobligation "License" ssp residual at 2026-07-01\nobligation "Installation" ssp 10,000 at 2026-07-15\nvariable "Bonus" 6,000 85% to "Installation"\n',
    ).data;
    const f = contractFigures(d, DAYS);
    expect(f.allocation.map((a) => [a.name, a.ssp, a.residual, a.shared, a.directed, a.allocated])).toEqual([
      ["License", 9_000_000, true, 9_000_000, 0, 9_000_000],
      ["Installation", 1_000_000, false, 1_000_000, 600_000, 1_600_000],
    ]);
  });

  it("directs variable consideration to several obligations by their relative selling prices", () => {
    const d = contract(
      'contract "C" price 10,000\nobligation "A" ssp 6,000 at 2026-01-01\nobligation "B" ssp 3,000 at 2026-02-01\nobligation "C" ssp 1,000 at 2026-03-01\nvariable "Bonus" 900 50% to "A", "b"\n',
    ).data;
    expect(d.variables[0]!.to).toEqual(["A", "B"]);
    const f = contractFigures(d, DAYS);
    // Two outcomes at 50% each: the most likely amount is the larger, 900.
    expect(f.tp.total).toBe(1_090_000);
    expect(f.allocation.map((a) => a.allocated)).toEqual([660_000, 330_000, 100_000]);
  });
});

describe("recognition", () => {
  const over = (start: string, end: string) => ({ satisfied: { kind: "over" as const, start, end } });

  it("recognises evenly by days, both ends included, and rounds the cumulative amount once", () => {
    expect(recognizedBy(over("2026-03-01", "2027-02-28"), 464_286, "2026-03-31", "days")).toBe(39_433);
    expect(recognizedBy(over("2026-03-01", "2027-02-28"), 464_286, "2026-12-31", "days")).toBe(389_237);
    expect(recognizedBy(over("2028-02-01", "2028-02-29"), 290_000, "2028-02-15", "days")).toBe(150_000);
    expect(recognizedBy(over("2026-03-01", "2027-02-28"), 464_286, "2026-02-28", "days")).toBe(0);
    expect(recognizedBy(over("2026-03-01", "2027-02-28"), 464_286, "2027-03-01", "days")).toBe(464_286);
  });

  it("recognises by months counted from the range's start, an equal share each, the month in progress by its days", () => {
    expect(monthsStarted("2026-01-31", "2026-04-29")).toBe(3);
    expect(monthsStarted("2026-01-31", "2026-04-29", "2026-02-27")).toBe(1);
    expect(monthsStarted("2026-01-31", "2026-04-29", "2026-02-28")).toBe(2);
    expect(monthsStarted("2026-07-15", "2027-07-14")).toBe(12);
    // Five months done and 17 of the sixth's 31 days: 12,000 x (5 x 31 + 17) / (12 x 31) = 5,548.387.
    expect(recognizedBy(over("2026-07-15", "2027-07-14"), 1_200_000, "2026-12-31", "months")).toBe(554_839);
    expect(recognizedBy(over("2026-07-15", "2027-07-14"), 1_200_000, "2026-07-14", "months")).toBe(0);
    // From the 1st, each calendar month end has exactly its twelfths, whatever the month's length.
    expect(["2026-01-31", "2026-02-28", "2026-03-31"].map((d) => recognizedBy(over("2026-01-01", "2026-12-31"), 1_200_000, d, "months"))).toEqual([100_000, 200_000, 300_000]);
    // A short last month (1 to 15 February) still carries half, accrued over its 15 days.
    expect(recognizedBy(over("2026-01-01", "2026-02-15"), 1_200_000, "2026-02-08", "months")).toBe(920_000);
  });

  it("recognises by the latest progress measured on or before the date", () => {
    const o = {
      satisfied: {
        kind: "progress" as const,
        points: [
          { bp: 3000, date: "2026-12-31", sources: undefined as never },
          { bp: 8000, date: "2027-06-30", sources: undefined as never },
        ],
      },
    };
    expect(["2026-12-30", "2026-12-31", "2027-06-29", "2027-06-30", "2030-01-01"].map((d) => recognizedBy(o, 14_750_000, d, "days"))).toEqual([
      0, 4_425_000, 4_425_000, 11_800_000, 11_800_000,
    ]);
  });

  it("accrues a month on the months basis by its days elapsed, not all on its first day (ASC 606-10-25-31, audit L4)", () => {
    // 12,000 over 15 March to 14 March: twelve months of 1,000, the first running 15 March to 14 April (31 days).
    const o = over("2026-03-15", "2027-03-14");
    expect(recognizedBy(o, 1_200_000, "2026-03-14", "months")).toBe(0);
    expect(recognizedBy(o, 1_200_000, "2026-03-15", "months")).toBe(3_226);
    expect(recognizedBy(o, 1_200_000, "2026-03-31", "months")).toBe(54_839);
    expect(recognizedBy(o, 1_200_000, "2026-04-14", "months")).toBe(100_000);
    expect(recognizedBy(o, 1_200_000, "2027-03-14", "months")).toBe(1_200_000);
  });

  it("recognises a point in time on its date", () => {
    const o = { satisfied: { kind: "at" as const, date: "2026-03-01" } };
    expect([recognizedBy(o, 100, "2026-02-28", "days"), recognizedBy(o, 100, "2026-03-01", "days")]).toEqual([0, 100]);
  });

  it("always reaches the allocation in the end, whatever the rounding on the way", () => {
    for (const [start, end] of [
      ["2026-01-01", "2026-01-03"],
      ["2026-01-31", "2029-02-28"],
      ["2026-02-28", "2026-03-01"],
    ]) {
      for (const basis of ["days", "months"] as const) expect(recognizedBy(over(start!, end!), 100_001, end!, basis)).toBe(100_001);
    }
  });
});

describe("contract balances", () => {
  it("flip between a contract liability and a contract asset, with the receivable beside them", () => {
    const d = contract(
      'contract "Canopy" price 100\nobligation "Work" ssp 100 progress 50% at 2026-02-28, 100% at 2026-04-30\nbill 40 on 2026-01-15\nbill 60 on 2026-04-30\ncollect 40 on 2026-02-14\n',
    ).data;
    const f = contractFigures(d, DAYS);
    expect(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"].map((x) => f.at(x)).map((p) => [p.net, p.contractAsset, p.contractLiability, p.receivable])).toEqual([
      [-4_000, 0, 4_000, 4_000],
      [1_000, 1_000, 0, 0],
      [1_000, 1_000, 0, 0],
      [0, 0, 0, 6_000],
    ]);
    expect([f.first, f.last]).toEqual(["2026-01-15", "2026-04-30"]);
  });

  it("treats cash collected before billing as consideration received: a contract liability, never a negative receivable (ASC 606-10-45-2, audit C1)", () => {
    const deposit = 'contract "Deposit" price 12,000 from 2026-01-01\nobligation "Service" ssp 12,000 over 2026-01-01..2026-12-31\ncollect 12,000 on 2026-01-01\n';
    const p = contractFigures(contract(deposit).data, DAYS).at("2026-01-31");
    // 12,000 x 31 / 365 = 1,019.178, so 1,019.18 recognised against 12,000 received.
    expect([p.revenue, p.receivable, p.contractAsset, p.contractLiability]).toEqual([101_918, 0, 0, 1_098_082]);
    // A bill after part payment in advance: the larger of billed and collected is what has been paid or is due.
    const later = contractFigures(contract(deposit.replace("collect 12,000", "collect 5,000") + "bill 12,000 on 2026-01-15\n").data, DAYS).at("2026-01-31");
    expect([later.receivable, later.contractAsset, later.contractLiability]).toEqual([700_000, 0, 1_098_082]);
  });
});

/** A book for the Boat and mooring contract: billed in full, the boat delivered, the mooring's revenue to the year end. */
const harbor = (yearEnd = "Dec 31 Mooring revenue to date   [adjusting]\n  Contract Liability  3,892.37\n    Sales Revenue\n") =>
  [
    'book "Harbor Marine" period 2026-01-01..2026-12-31',
    "",
    "Mar 1 Sell a boat with a year's mooring",
    "  Accounts Receivable  32,500",
    "    Contract Liability",
    "",
    "Mar 1 Deliver the boat",
    "  Contract Liability  27,857.14",
    "    Sales Revenue",
    "",
    yearEnd,
    "Dec 31 Pay the boatyard",
    "  Rent Expense  1,000",
    "    Cash",
    "",
    BOAT,
  ].join("\n");

const hints = (text: string): Diagnostic[] => {
  const r = parse(text);
  expect(r.diagnostics).toEqual([]);
  return diagnoseModels(r.models, r.book, r.resolved);
};
const fixed = (text: string, d: Diagnostic, n = 0): Diagnostic[] => {
  const r = parse(text);
  const book = d.fixes![n]!.apply(r.book);
  return diagnoseModels(r.models, book, r.resolved);
};

describe("contract-mismatch", () => {
  it("finds the book's latest month end", () => {
    const book = (dates: string[]) => ({ entries: dates.map((date, i) => ({ id: String(i), date, lines: [] })) }) as unknown as Book;
    expect(latestMonthEnd(book(["2026-03-01", "2026-12-31"]))).toBe("2026-12-31");
    expect(latestMonthEnd(book(["2026-03-01", "2026-12-30"]))).toBe("2026-11-30");
    expect(latestMonthEnd(book(["2026-03-15"]))).toBe("2026-02-28");
    expect(latestMonthEnd(book([]))).toBeUndefined();
  });

  it("compares at the period end when the latest entry falls in its month (audit L3)", () => {
    const book = (dates: string[], end: string) =>
      ({ period: { start: "2026-01-01", end }, entries: dates.map((date, i) => ({ id: String(i), date, lines: [] })) }) as unknown as Book;
    expect(latestMonthEnd(book(["2026-03-01", "2026-12-28"], "2026-12-31"))).toBe("2026-12-31");
    expect(latestMonthEnd(book(["2026-03-01", "2026-11-15"], "2026-12-31"))).toBe("2026-10-31");
    const text = harbor("Dec 28 Mooring revenue to date   [adjusting]\n  Contract Liability  3,800\n    Sales Revenue\n").replace("Dec 31 Pay the boatyard", "Dec 28 Pay the boatyard");
    expect(hints(text).map((d) => d.message)).toEqual([
      "At December 31, 2026 the Boat and mooring contract is a contract liability of $750.49, and the book shows $842.86 in Contract Liability",
    ]);
  });

  it("stays quiet when the book carries the contract's position", () => {
    expect(hints(harbor())).toEqual([]);
  });

  it("flags a contract liability that differs, and changes the month-end entry to fix it", () => {
    const text = harbor("Dec 31 Mooring revenue to date   [adjusting]\n  Contract Liability  3,800\n    Sales Revenue\n");
    const found = hints(text);
    expect(found.map((d) => [d.code, d.severity, d.message])).toEqual([
      ["contract-mismatch", "hint", "At December 31, 2026 the Boat and mooring contract is a contract liability of $750.49, and the book shows $842.86 in Contract Liability"],
    ]);
    expect(text.slice(found[0]!.target.source!.from, found[0]!.target.source!.to)).toBe('contract "Boat and mooring" price 32,500 from 2026-03-01');
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Change the December 31, 2026 entry so Contract Liability is $750.49"]);
    expect(fixed(text, found[0]!)).toEqual([]);
  });

  it("adds an adjusting entry when no month-end entry can take the difference", () => {
    const text = harbor("");
    const found = hints(text);
    expect(found.map((d) => d.message)).toEqual(["At December 31, 2026 the Boat and mooring contract is a contract liability of $750.49, and the book shows $4,642.86 in Contract Liability"]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Add an adjusting entry on December 31, 2026 that brings Contract Liability to $750.49"]);
    const book = found[0]!.fixes![0]!.apply(parse(text).book);
    expect(book.entries.at(-1)).toMatchObject({
      date: "2026-12-31",
      tags: ["adjusting"],
      lines: [
        { account: "contract-liability", side: "dr", amount: 389_237 },
        { account: "sales-revenue", side: "cr", amount: 389_237 },
      ],
    });
    expect(fixed(text, found[0]!)).toEqual([]);
  });

  it("flags both accounts when the book shows a contract asset the contract doesn't have", () => {
    const text = harbor("Dec 31 Mooring revenue to date   [adjusting]\n  Contract Asset  100\n    Sales Revenue\n").replace(
      "  Contract Liability  27,857.14",
      "  Contract Liability  27,857.14",
    );
    const found = hints(text);
    expect(found.map((d) => d.target.account)).toEqual(["contract-asset", "contract-liability"]);
    expect(found[0]!.fixes!.map((f) => f.label)).toEqual(["Add an adjusting entry on December 31, 2026 that brings Contract Asset to $0.00 and Contract Liability to $750.49"]);
    expect(fixed(text, found[0]!)).toEqual([]);
  });

  it("compares nothing before the contract starts, and nothing in an account another contract uses", () => {
    expect(hints(`Feb 27 Open the yard\n  Cash 10\n    Common Stock\n\n${BOAT}`)).toEqual([]);
    const two = `${harbor("")}\ncontract "Second boat" price 1,000 from 2026-03-01\nobligation "Boat" ssp 1,000 at 2026-03-01\nbill 1,000 on 2026-03-01\n`;
    expect(hints(two)).toEqual([]);
  });

  const SUPPORT = (february = "900") =>
    [
      'book "Northwind Support" period 2026-01-01..2026-03-31',
      "set revenue.overTimeBasis months",
      'account "Support Revenue" revenue',
      "",
      "Jan 1 Bill the quarter's support",
      "  Accounts Receivable  3,000",
      "    Contract Liability",
      "",
      "Jan 31 Support for January   [adjusting]",
      "  Contract Liability  1,000",
      "    Support Revenue",
      "",
      "Feb 28 Support for February   [adjusting]",
      `  Contract Liability  ${february}`,
      "    Support Revenue",
      "",
      "Mar 31 Support for March   [adjusting]",
      "  Contract Liability  1,000",
      "    Support Revenue",
      "",
      'contract "Quarterly support" price 3,000 from 2026-01-01',
      'obligation "Support" ssp 3,000 over 2026-01-01..2026-03-31 account Support Revenue',
      "bill 3,000 on 2026-01-01",
      "",
    ].join("\n");

  it("compares each month's revenue for an obligation with its own account, and fixes the entry", () => {
    expect(hints(SUPPORT("1,000"))).toEqual([]);
    const text = SUPPORT();
    const found = hints(text);
    expect(found.map((d) => d.message).sort()).toEqual([
      "At March 31, 2026 the Quarterly support contract has no contract asset or liability, and the book shows $100.00 in Contract Liability",
      "The Quarterly support contract recognizes $1,000.00 of Support revenue in February 2026, and the book records $900.00 in Support Revenue for it",
    ]);
    const month = found.find((d) => d.message.includes("February"))!;
    expect(text.slice(month.target.source!.from, month.target.source!.to)).toBe("Support Revenue");
    expect(month.fixes!.map((f) => f.label)).toEqual(["Change the revenue to $1,000.00"]);
    expect(fixed(text, month)).toEqual([]);
  });

  it("adds a month's revenue the book leaves out", () => {
    const text = SUPPORT().replace("Feb 28 Support for February   [adjusting]\n  Contract Liability  900\n    Support Revenue\n\n", "");
    const month = hints(text).find((d) => d.message.includes("February"))!;
    expect(month.message).toBe("The Quarterly support contract recognizes $1,000.00 of Support revenue in February 2026, and the book records none of it");
    expect(month.fixes!.map((f) => f.label)).toEqual(["Add an entry recognizing $1,000.00 of Support revenue on February 28, 2026"]);
    expect(fixed(text, month)).toEqual([]);
  });

  it("can be turned off", () => {
    expect(hints(`set diagnostics.contract-mismatch off\n${harbor("")}`)).toEqual([]);
  });
});

describe("contract-variable-method", () => {
  it("points out a method other than the one the outcomes suggest", () => {
    const text = 'contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "Bonus" 5,000 80% method expected-value\nvariable "Fee" 1 60% 2 30% 3 10% method expected-value\n';
    const found = hints(text);
    expect(found.map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
      [
        "contract-variable-method",
        '"Bonus" has two outcomes, the amount or nothing, where the most likely amount usually predicts the amount better than the expected value. Use the method that better predicts the consideration (ASC 606-10-32-8); it isn\'t a policy choice.',
        "expected-value",
      ],
    ]);
  });
});

describe("contractChanges", () => {
  it("rewrites only the values that changed, each where it stands", () => {
    const m = contract(BOAT);
    const d = m.data;
    const next: ContractInputs = {
      ...d,
      price: 3_300_000,
      obligations: [
        { ...d.obligations[0]!, ssp: 3_100_000, satisfied: { kind: "at", date: "2026-03-15" } },
        { ...d.obligations[1]!, satisfied: { kind: "over", start: "2026-03-01", end: "2027-03-31" } },
      ],
      bills: [{ ...d.bills[0]!, amount: 1_650_050 }],
    };
    expect(applyChanges(BOAT, contractChanges(BOAT, m, next))).toBe(
      [
        'contract "Boat and mooring" price 33,000 from 2026-03-01',
        'obligation "Boat" ssp 31,000 at 2026-03-15',
        'obligation "Mooring" ssp 5,000 over 2026-03-01..2027-03-31',
        "bill 16,500.50 on 2026-03-01",
        "",
      ].join("\n"),
    );
    expect(contractChanges(BOAT, m, d)).toEqual([]);
  });

  it("rewrites progress, outcomes and the constraint", () => {
    const text = 'contract "C" price 100\n  obligation "A" ssp 1 progress 30% at 2026-12-31, 80% at 2027-06-30\n  variable "V" 5,000 80% constrain 1,000\n  collect 50 on 2026-02-01\n';
    const m = contract(text);
    const d = m.data;
    const o = d.obligations[0]!;
    const points = o.satisfied.kind === "progress" ? o.satisfied.points : [];
    const next: ContractInputs = {
      ...d,
      obligations: [{ ...o, satisfied: { kind: "progress", points: [points[0]!, { ...points[1]!, bp: 8550 }] } }],
      variables: [{ ...d.variables[0]!, outcomes: [{ ...d.variables[0]!.outcomes[0]!, amount: 600_000 }], constrain: 0 }],
      collections: [{ ...d.collections[0]!, date: "2026-02-15" }],
    };
    expect(applyChanges(text, contractChanges(text, m, next))).toBe(
      'contract "C" price 100\n  obligation "A" ssp 1 progress 30% at 2026-12-31, 85.5% at 2027-06-30\n  variable "V" 6,000 80% constrain 0\n  collect 50 on 2026-02-15\n',
    );
  });

  it("changes nothing when the lines themselves differ", () => {
    const m = contract(BOAT);
    expect(contractChanges(BOAT, m, { ...m.data, bills: [] })).toEqual([]);
  });
});

describe("show contract", () => {
  it("draws the contract its option names, or the nearest one above", () => {
    const text = `${BOAT}show contract\n\ncontract "Second" price 10\nobligation "A" ssp 1 at 2026-01-01\n\nshow contract: boat AND mooring\nshow contract\n`;
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    expect(r.shows.map((s) => contractForShow(r.models, s)?.name)).toEqual(["Boat and mooring", "Boat and mooring", "Second"]);
  });
});
