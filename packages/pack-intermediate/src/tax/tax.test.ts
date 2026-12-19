import { applyChanges, bookChanges, diagnoseModels, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model, ParseResult } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { deferredTax, deferredTaxForShow, effectiveRate, formatRatio, rateAt } from "./deferred.js";
import { differenceTracks, reversalSchedule, taxDepreciation } from "./differences.js";
import type { DifferenceTrack } from "./differences.js";
import { deferredTaxChanges } from "./edit.js";
import { MACRS_CLASSES, MACRS_TABLE_A1, macrsAmounts } from "./macrs.js";
import type { DeferredTaxInputs, TaxRate } from "./read.js";
import { taxSettings } from "./settings.js";

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const blocks = (r: ParseResult) => r.models.filter((m): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax");
const block = (text: string) => blocks(parse(text))[0]!;
const figures = (text: string) => {
  const r = parse(text);
  return deferredTax(blocks(r)[0]!.data, r.book, r.resolved);
};
/** Each finding's code, message and the text it underlines. */
const found = (text: string, r: ParseResult = parse(text)) => r.diagnostics.map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)]);
const $ = (d: number) => Math.round(d * 100);

const D1 = [
  'deferred-tax "Copperline Fabrication" years 2026..2029',
  "pretax-income 200,000 200,000 200,000 200,000",
  "rate 21%",
  "rate 25% from 2028 enacted 2026",
  'difference "Depreciation" 90,000 60,000 30,000 0',
  "",
].join("\n");

describe("reading a deferred-tax block", () => {
  it("reads every line", () => {
    const text = [
      'deferred-tax "Everything" years 2026..2027',
      "pretax-income 100,000 (5,000.50)",
      "rate 21%",
      "rate 25% from 2027 enacted 2026",
      'difference "Warranty reserve" -1,000 -2,000 opening -500',
      'nondeductible "Fines" 2,000 0',
      'tax-exempt "Municipal bond interest" 1,000 1,500',
      "valuation-allowance 0 200 opening 100",
      'accounts liability "Deferred Income Taxes" expense "Income Tax Expense" payable "Income Taxes Payable"',
      "",
    ].join("\n");
    const r = parse(`account "Deferred Income Taxes" liability\n\n${text}`);
    expect(r.diagnostics).toEqual([]);
    const d = blocks(r)[0]!.data;
    expect(blocks(r)[0]!.name).toBe("Everything");
    expect([d.firstYear, d.lastYear]).toEqual([2026, 2027]);
    expect(d.pretax.values).toEqual([10_000_000, -500_050]);
    expect(d.rates.map((x) => [x.bp, x.from, x.enacted])).toEqual([
      [2100, undefined, undefined],
      [2500, 2027, 2026],
    ]);
    expect(d.differences).toMatchObject([{ kind: "difference", name: "Warranty reserve", opening: -50_000, balances: { values: [-100_000, -200_000] } }]);
    expect(d.permanent.map((p) => [p.kind, p.name, p.amounts.values])).toEqual([
      ["nondeductible", "Fines", [200_000, 0]],
      ["tax-exempt", "Municipal bond interest", [100_000, 150_000]],
    ]);
    expect(d.allowance).toMatchObject({ amounts: { values: [0, 20_000] }, opening: 10_000 });
    expect(d.accounts).toEqual({
      liability: "deferred-income-taxes",
      asset: "deferred-tax-asset",
      allowance: "valuation-allowance-for-deferred-tax-assets",
      expense: "income-tax-expense",
      payable: "income-taxes-payable",
    });
  });

  it("reads the block's lines indented, in any case of keyword, and with Windows line endings", () => {
    const text = D1.replace(/\n(?=.)/g, "\n  ").replace("deferred-tax", "Deferred-Tax").replace(/\n/g, "\r\n");
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    expect(blocks(r)[0]!.data.differences[0]).toMatchObject({ name: "Depreciation", balances: { values: [9_000_000, 6_000_000, 3_000_000, 0] } });
  });

  it("flags a first line it can't read", () => {
    for (const head of ['deferred-tax "X" years 2026', 'deferred-tax "X" 2026..2027', 'deferred-tax X years 2026..2027', 'deferred-tax "X" years 2026..2027 extra']) {
      expect(found(`${head}\npretax-income 1 1\nrate 21%\n`).map(([c]) => c), head).toEqual(["unreadable-line"]);
    }
    expect(found('deferred-tax "X" years 2027..2026\npretax-income 1 1\nrate 21%\n')).toEqual([
      ["unreadable-line", "The years run from the first to the last, at most 50 of them, e.g. 2026..2029", "2027..2026"],
    ]);
    expect(found('deferred-tax "X" years 2026..2076\nrate 21%\n')[0]![0]).toBe("unreadable-line");
  });

  it("needs a pretax-income line and a rate without from", () => {
    expect(found('deferred-tax "X" years 2026..2027\nrate 21%\n')).toEqual([
      ["unreadable-line", "The block needs a pretax-income line, with an amount for each year (2026 to 2027)", 'deferred-tax "X" years 2026..2027'],
    ]);
    expect(found('deferred-tax "X" years 2026..2027\npretax-income 1 1\nrate 25% from 2027\n')).toEqual([
      ["unreadable-line", "The block needs a rate line without from, the rate for every year, e.g. rate 21%", 'deferred-tax "X" years 2026..2027'],
    ]);
  });

  it("wants one amount per year on each list", () => {
    const text = 'deferred-tax "X" years 2026..2028\npretax-income 1 2\nrate 21%\n';
    expect(found(text)).toEqual([["unreadable-line", "pretax-income gives 2 amounts for 3 years (2026 to 2028). Give one amount per year.", "1 2"]]);
    const one = 'deferred-tax "X" years 2026..2026\npretax-income 1\nrate 21%\ndifference "D" 1 2\n';
    expect(found(one)).toEqual([["unreadable-line", "difference gives 2 amounts for 1 year (2026). Give one amount per year.", "1 2"]]);
  });

  it("flags amounts it can't read, and negative amounts where they can't be", () => {
    const base = 'deferred-tax "X" years 2026..2027\npretax-income 1 1\nrate 21%\n';
    expect(found(`${base}difference "D" 1 1x\n`)).toEqual([["invalid-amount", '"1x" isn\'t a number', "1x"]]);
    expect(found(`${base}nondeductible "Fines" -5 0\n`)).toEqual([["invalid-amount", '"-5" is negative. nondeductible amounts are zero or more.', "-5"]]);
    expect(found(`${base}valuation-allowance (5) 0\n`)).toEqual([["invalid-amount", '"(5)" is negative. valuation-allowance amounts are zero or more.', "(5)"]]);
    expect(found(`${base}difference "D" 1 1 opening\n`)[0]![0]).toBe("invalid-amount");
  });

  it("reads the rate lines and flags what it can't use", () => {
    const base = 'deferred-tax "X" years 2026..2027\npretax-income 1 1\nrate 21%\n';
    expect(found(`${base}rate 25% enacted 2026\n`)).toEqual([
      ["unreadable-line", "A rate with enacted needs from, the first year it applies to, e.g. rate 25% from 2028 enacted 2026", "2026"],
    ]);
    expect(found(`${base}rate 25% from 2027 enacted 2028\n`)).toEqual([
      ["unreadable-line", "This rate is enacted in 2028, after 2027, the year it applies from. Retroactive rate changes aren't modeled.", "2028"],
    ]);
    expect(found(`${base}rate 125%\n`)).toEqual([["invalid-amount", "A tax rate runs from 0% to 100%", "125%"]]);
    expect(found(`${base}rate -1%\n`)).toEqual([["invalid-amount", "A tax rate runs from 0% to 100%", "-1%"]]);
    expect(found(`${base}rate 21\n`)[0]![1]).toContain("needs a % sign");
    expect(found(`${base}rate 25% from 27\n`)).toEqual([["unreadable-line", "Write a year in full after from, e.g. from 2028", "27"]]);
    expect(found(`${base}rate 25% from 2027 from 2028\n`)[0]![0]).toBe("unreadable-line");
    expect(found(`${base}rate 25% since 2027\n`)).toEqual([["unreadable-line", '"since" isn\'t part of a rate line. Write it as: rate 25% from 2028 enacted 2026', "since"]]);
  });

  it("flags names left out, names given twice, unknown lines and lines given twice", () => {
    const base = 'deferred-tax "X" years 2026..2027\npretax-income 1 1\nrate 21%\n';
    expect(found(`${base}difference Warranty 1 1\n`)[0]![1]).toContain('Write the difference\'s name in double quotes after difference, e.g. difference "Warranty reserve"');
    expect(found(`${base}difference "D" 1 1\ndifference "d" 2 2\n`)).toEqual([["unreadable-line", '"d" is listed more than once', '"d"']]);
    expect(found(`${base}deduction "D" 1 1\n`)[0]![1]).toBe(
      '"deduction" isn\'t a line of a deferred-tax block. The lines of a deferred-tax block are pretax-income, rate, difference, depreciation, nondeductible, tax-exempt, valuation-allowance and accounts.',
    );
    expect(found(`${base}pretax-income 2 2\n`)[0]![1]).toBe("The block gives pretax-income more than once");
    expect(found(`${base}valuation-allowance 0 0\nvaluation-allowance 1 1\n`)[0]![1]).toBe("The block gives valuation-allowance more than once");
  });

  it("ends at a blank line, so a posting after it is read as an entry", () => {
    const r = parse(`${D1}\nDec 31 Taxes\n  Income Tax Expense 44,400\n    Income Taxes Payable\n`);
    expect(r.diagnostics).toEqual([]);
    expect(r.book.entries).toHaveLength(1);
    expect(blocks(r)).toHaveLength(1);
  });

  it("reads the accounts line by its lower-case words, so account names hold them freely", () => {
    const base = 'deferred-tax "X" years 2026..2026\npretax-income 1\nrate 21%\n';
    const r = parse(`${base}accounts liability Deferred Tax Liability asset Deferred Tax Asset allowance Valuation Allowance\n`);
    expect(r.diagnostics).toEqual([]);
    expect(blocks(r)[0]!.data.accounts).toMatchObject({ liability: "deferred-tax-liability", asset: "deferred-tax-asset", allowance: "valuation-allowance-for-deferred-tax-assets" });
    expect(found(`${base}accounts liability Income Tax Expense\n`)).toEqual([
      ["unreadable-line", "Income Tax Expense is an expense account. The liability part needs a liability account, such as Deferred Tax Liability.", "Income Tax Expense"],
    ]);
    expect(found(`${base}accounts expense Tax Charge\n`)).toEqual([["unknown-account", '"Tax Charge" isn\'t in the chart', "Tax Charge"]]);
    expect(blocks(parse(`${base}accounts expense Tax Charge\n`))[0]!.data.accounts.expense).toBe("Tax Charge");
    expect(found(`${base}accounts liability\n`)[0]![1]).toContain("Write one account name after liability");
    expect(found(`${base}accounts expense "Income Tax Expense" expense "Income Tax Expense"\n`)[0]![1]).toBe("This accounts line gives expense more than once");
    expect(found(`${base}accounts debit Cash\n`)[0]![1]).toContain('"debit" isn\'t part of an accounts line');
  });

  it("takes book for the year the book's period ends in, and only then", () => {
    const base = 'deferred-tax "X" years 2026..2027\nrate 21%\n';
    expect(found(`${base}pretax-income book 1\n`)[0]![1]).toContain("The file has no book line with a period");
    const booked = 'book "B" period 2026-01-01..2026-12-31\n\n';
    expect(parse(`${booked}${base}pretax-income book 1\n`).diagnostics).toEqual([]);
    expect(found(`${booked}${base}pretax-income 1 book\n`)).toEqual([["unreadable-line", "book can stand only for 2026, the year the book's period ends in, not 2027", "book"]]);
  });
});

describe("linking a difference to a book asset", () => {
  const ASSET = 'asset "Press brake" account Equipment cost 50,000 life 5 years from 2026-01-01\n\n';
  const head = 'deferred-tax "P" years 2026..2031\npretax-income 0 0 0 0 0 0\nrate 21%\n';

  it("reads each tax method", () => {
    for (const [method, want] of [
      ["macrs 3-year", { kind: "macrs", recovery: 3 }],
      ["MACRS 7-Year", { kind: "macrs", recovery: 7 }],
      ["straight-line 7 years", { kind: "straight-line", years: 7 }],
      ["double-declining 1 year", { kind: "double-declining", years: 1 }],
      ["10,000 16,000 24,000", { kind: "listed", amounts: [1_000_000, 1_600_000, 2_400_000] }],
    ] as const) {
      const r = parse(`${ASSET}${head}depreciation "press brake" tax ${method}\n`);
      expect(r.diagnostics, method).toEqual([]);
      expect(blocks(r)[0]!.data.differences[0]).toMatchObject({ kind: "depreciation", name: "Press brake", asset: "press-brake", method: want });
    }
  });

  it("flags an asset it can't find, a method it doesn't cover, and amounts above the cost", () => {
    expect(found(`${head}depreciation "Kiln" tax macrs 5-year\n`)[0]![1]).toBe(
      '"Kiln" isn\'t an asset in this file. Add its asset line, e.g. asset "Kiln" account Equipment cost 50,000 life 5 years from 2026-01-01',
    );
    const at = (method: string) => found(`${ASSET}${head}depreciation "Press brake" tax ${method}\n`);
    expect(at("macrs 15-year")).toEqual([
      ["unreadable-line", "MACRS 15-year property isn't covered. List the tax depreciation by year instead, e.g. tax 5,000 9,500 8,550", "macrs 15-year"],
    ]);
    expect(at("macrs 4-year")[0]![1]).toBe("MACRS covers 3-year, 5-year, 7-year and 10-year property here, e.g. tax macrs 5-year");
    expect(at("straight-line 0 years")[0]![1]).toBe("Write the tax life in whole years, at most 50, e.g. tax straight-line 7 years");
    expect(at("straight-line 7")[0]![0]).toBe("unreadable-line");
    expect(at("30,000 30,000")).toEqual([["invalid-amount", "The tax depreciation listed adds up to more than the asset's cost", "30,000 30,000"]]);
    expect(at("sum-of-years")[0]![1]).toContain('"sum-of-years" isn\'t a tax method or an amount');
    expect(found(`${ASSET}${head}depreciation "Press brake" macrs 5-year\n`)[0]![1]).toBe('Write it as: depreciation "Press brake" tax macrs 5-year');
    expect(found(`${ASSET}${head}depreciation "Press brake" tax macrs 5-year\ndepreciation "Press brake" tax macrs 7-year\n`)[0]![1]).toBe('"Press brake" is listed more than once');
  });

  it("holds the MACRS table: each column adds up to 100%, and the amounts to the cost", () => {
    for (const c of MACRS_CLASSES) {
      expect(MACRS_TABLE_A1[c].reduce((a, b) => a + b, 0), `${c}-year`).toBe(10_000);
      expect(MACRS_TABLE_A1[c]).toHaveLength(c + 1);
      for (const cost of [5_000_000, 123_457, 1, 0]) expect(macrsAmounts(cost, c).reduce((a, b) => a + b, 0)).toBe(cost);
    }
    expect(macrsAmounts(5_000_000, 5)).toEqual([1_000_000, 1_600_000, 960_000, 576_000, 576_000, 288_000]);
    // 10,000.01 at 33.33% is 3,333.0033: each year rounds half up, and the last takes the rest.
    expect(macrsAmounts(1_000_001, 3)).toEqual([333_300, 444_500, 148_100, 74_101]);
  });

  it("works out each other tax method on calendar years, with no salvage", () => {
    expect(taxDepreciation(1_000_000, { kind: "straight-line", years: 3 })).toEqual([333_333, 333_333, 333_334]);
    // Twice the straight-line rate of what is left: 40% of 10,000, then of 6,000, and so on; the last year takes the rest.
    expect(taxDepreciation(1_000_000, { kind: "double-declining", years: 5 })).toEqual([400_000, 240_000, 144_000, 86_400, 129_600]);
    expect(taxDepreciation(1_000_000, { kind: "double-declining", years: 1 })).toEqual([1_000_000]);
    expect(taxDepreciation(1_000_000, { kind: "listed", amounts: [600_000] })).toEqual([600_000]);
  });

  it("measures the balance as tax depreciation less book depreciation, the book's from core's monthly schedule", () => {
    const r = parse(`${ASSET}${head}depreciation "Press brake" tax macrs 5-year\n`);
    const [track] = differenceTracks(blocks(r)[0]!.data, r.book, r.resolved);
    // The book takes 10,000 a year (833.33 a month, 833.37 in December); MACRS takes 20%, 32%, 19.2%, 11.52%, 11.52% and 5.76%.
    expect(track!.balances).toEqual([0, 0, 600_000, 560_000, 136_000, -288_000, 0]);
    expect(track!.depreciation!.map((d) => [d.year, d.book, d.tax])).toEqual([
      [2026, 1_000_000, 1_000_000],
      [2027, 1_000_000, 1_600_000],
      [2028, 1_000_000, 960_000],
      [2029, 1_000_000, 576_000],
      [2030, 1_000_000, 576_000],
      [2031, 0, 288_000],
    ]);
    // In service from April, the first fiscal year takes nine months' share of the cost and the last three months'.
    const april = parse(`${ASSET.replace("2026-01-01", "2026-04-01")}${head}depreciation "Press brake" tax straight-line 5 years\n`);
    const [part] = differenceTracks(blocks(april)[0]!.data, april.book, april.resolved);
    expect(part!.depreciation!.map((d) => d.book)).toEqual([750_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000, 250_000]);
    expect(part!.balances).toEqual([0, 250_000, 250_000, 250_000, 250_000, 250_000, 0]);
  });

  it("leaves a salvage value as a taxable balance that reverses the year after both schedules end", () => {
    const text = `asset "Van" account Equipment cost 30,000 salvage 6,000 life 2 years from 2026-01-01\n\ndeferred-tax "V" years 2026..2027\npretax-income 0 0\nrate 21%\ndepreciation "Van" tax 30,000\n`;
    const r = parse(text);
    const f = deferredTax(blocks(r)[0]!.data, r.book, r.resolved);
    // Tax takes all 30,000 in 2026; the book takes 12,000 a year: 18,000 then 6,000 left at the end of 2027.
    expect(f.years.map((y) => y.differenceYears[0]!.balance)).toEqual([1_800_000, 600_000]);
    expect(f.years[1]!.differenceYears[0]!.reversals).toEqual([{ year: 2028, amount: 600_000, rate: 2100 }]);
    expect(f.years[1]!.liability).toBe(126_000);
  });

  it("starts from the balance an asset already had before the first year", () => {
    const text = `${ASSET}deferred-tax "P" years 2028..2029\npretax-income 0 0\nrate 21%\ndepreciation "Press brake" tax macrs 5-year\n`;
    const r = parse(text);
    const f = deferredTax(blocks(r)[0]!.data, r.book, r.resolved);
    // At the end of 2027: tax 26,000 against book 20,000; at the end of 2028, 35,600 against 30,000.
    expect(f.opening.differences[0]!.balance).toBe(600_000);
    expect(f.opening.liability).toBe(126_000);
    expect(f.years[0]!.temporary).toBe(560_000 - 600_000);
  });

  it("follows schedules.firstMonth for the book side", () => {
    const text = `${ASSET}${head}depreciation "Press brake" tax straight-line 5 years\n`;
    const r = parse(text, resolveSettings({ schedules: { firstMonth: "next-month" } }).settings);
    const [track] = differenceTracks(blocks(r)[0]!.data, r.book, r.resolved);
    // Book depreciation starts in February, so 2026 takes eleven months' share of the cost, 50,000 x 11 / 60, and 2031 what is left.
    expect(track!.depreciation![0]).toEqual({ year: 2026, book: 916_667, tax: 1_000_000 });
    expect(track!.depreciation![5]).toEqual({ year: 2031, book: 83_333, tax: 0 });
  });
});

describe("rates as enacted", () => {
  const rates = (...lines: [number, number?, number?][]): TaxRate[] =>
    lines.map(([bp, from, enacted]) => ({ bp, ...(from !== undefined && { from }), ...(enacted !== undefined && { enacted }), sources: {} as TaxRate["sources"] }));

  it("uses the line with the latest from among those known by the year end", () => {
    const r = rates([2100], [2500, 2028, 2026], [3000, 2030, 2029]);
    expect(rateAt(r, 2027, 2026)).toBe(2100);
    expect(rateAt(r, 2028, 2025)).toBe(2100);
    expect(rateAt(r, 2028, 2026)).toBe(2500);
    expect(rateAt(r, 2031, 2028)).toBe(2500);
    expect(rateAt(r, 2031, 2029)).toBe(3000);
  });

  it("breaks a tie on from by the later enacted, then by the later line", () => {
    expect(rateAt(rates([2100], [2500, 2028, 2027], [2400, 2028, 2026]), 2028, 2027)).toBe(2500);
    expect(rateAt(rates([2100], [2400, 2028, 2026], [2500, 2028, 2027]), 2028, 2027)).toBe(2500);
    expect(rateAt(rates([2100], [2400, 2028, 2026], [2500, 2028, 2026]), 2028, 2027)).toBe(2500);
    expect(rateAt(rates([2100], [2000]), 2028, 2027)).toBe(2000);
    // A rate with from but no enacted is known from the start.
    expect(rateAt(rates([2100], [2500, 2028]), 2029, 2020)).toBe(2500);
  });
});

describe("scheduling reversals", () => {
  const track = (balances: number[], lastKnown = 2025 + balances.length - 1): DifferenceTrack => ({ name: "D", kind: "difference", start: 2025, balances, lastKnown });

  it("reverses a falling balance year by year, and what is left the year after the last", () => {
    expect(reversalSchedule(track([0, 900, 600, 300, 0]), 2026)).toEqual([
      { year: 2027, amount: 300 },
      { year: 2028, amount: 300 },
      { year: 2029, amount: 300 },
    ]);
    expect(reversalSchedule(track([0, 900, 600]), 2027)).toEqual([{ year: 2028, amount: 600 }]);
  });

  it("reverses the oldest layers first: a fall after a later origination reverses the existing balance", () => {
    // 100 at the end of 2026, then 150, 120 and 0: the fall of 30 in 2028 comes off the 100 first.
    expect(reversalSchedule(track([0, 100, 150, 120, 0]), 2026)).toEqual([
      { year: 2028, amount: 30 },
      { year: 2029, amount: 70 },
    ]);
    expect(reversalSchedule(track([0, 100, 150, 80, 0]), 2026)).toEqual([
      { year: 2028, amount: 70 },
      { year: 2029, amount: 30 },
    ]);
    // A later origination with no fall after it leaves the existing balance to the year after the last.
    expect(reversalSchedule(track([0, 100, 150, 150]), 2026)).toEqual([{ year: 2029, amount: 100 }]);
    // Falls bigger than what is left of the balance stop at nothing.
    expect(reversalSchedule(track([0, 100, 300, 50, 0]), 2026)).toEqual([{ year: 2028, amount: 100 }]);
  });

  it("measures a rise then a fall at the rates for the years the oldest layers reverse in", () => {
    const text = [
      'deferred-tax "X" years 2026..2029',
      "pretax-income 100,000 100,000 100,000 100,000",
      "rate 21%",
      "rate 30% from 2029 enacted 2026",
      'difference "Depreciation" 10,000 15,000 12,000 0',
      "",
    ].join("\n");
    const f = figures(text);
    // The 10,000 at the end of 2026: 3,000 reverses in 2028 at 21% and 7,000 in 2029 at 30%.
    expect(f.years[0]!.differenceYears[0]!.reversals.map((r) => [r.year, r.amount])).toEqual([
      [2028, $(3_000)],
      [2029, $(7_000)],
    ]);
    expect(f.years[0]!.liability).toBe($(2_730));
    expect(f.years.map((y) => [y.liability, y.deferred, y.current, y.total])).toEqual([
      [$(2_730), $(2_730), $(18_900), $(21_630)],
      [$(4_230), $(1_500), $(19_950), $(21_450)],
      [$(3_600), $(-630), $(21_630), $(21_000)],
      [0, $(-3_600), $(33_600), $(30_000)],
    ]);
  });

  it("reverses all of a balance in the year it changes sign, and schedules a deductible one the same way", () => {
    expect(reversalSchedule(track([0, 500, -200, 0]), 2026)).toEqual([{ year: 2027, amount: 500 }]);
    expect(reversalSchedule(track([0, -500, -300, 100]), 2026)).toEqual([
      { year: 2027, amount: 200 },
      { year: 2028, amount: 300 },
    ]);
    expect(reversalSchedule(track([0, 0, 0]), 2026)).toEqual([]);
  });

  it("measures each reversal at the rate for its year, and rounds the difference's deferred tax once", () => {
    const text = 'deferred-tax "R" years 2026..2027\npretax-income 0 0\nrate 21%\nrate 21.5% from 2027 enacted 2026\ndifference "D" 0.03 0.01\n';
    const f = figures(text);
    // 0.02 at 21.5% and 0.01 at 21.5% (after 2027): 0.0043 + 0.00215 = 0.00645, one cent once rounded.
    expect(f.years[0]!.differenceYears[0]!.reversals).toEqual([
      { year: 2027, amount: 2, rate: 2150 },
      { year: 2028, amount: 1, rate: 2150 },
    ]);
    expect(f.years[0]!.liability).toBe(1);
  });
});

describe("deferred tax expense", () => {
  it("shows a rate change enacted after a balance exists as its own part, at the opening balances", () => {
    const text = 'deferred-tax "C" years 2026..2027\npretax-income 100,000 100,000\nrate 21%\nrate 25% from 2028 enacted 2027\ndifference "D" 10,000 10,000\n';
    const f = figures(text);
    // At the end of 2026 the 10,000 reverses in 2028 at 21%; in 2027 the new rate remeasures it at 25%.
    expect(f.years.map((y) => [y.liability, y.deferred, y.rateChange, y.originationReversal])).toEqual([
      [$(2_100), $(2_100), 0, $(2_100)],
      [$(2_500), $(400), $(400), 0],
    ]);
  });

  it("measures the opening balances at the rates known before the first year", () => {
    const text = 'deferred-tax "O" years 2026..2026\npretax-income 100,000\nrate 21%\nrate 30% from 2026 enacted 2026\ndifference "D" 10,000 opening 10,000\n';
    const f = figures(text);
    expect(f.opening.liability).toBe($(2_100));
    expect(f.years[0]!).toMatchObject({ liability: $(3_000), deferred: $(900), rateChange: $(900), current: $(30_000) });
  });

  it("adds the change in the allowance, and warns when it is above the gross asset", () => {
    const text = 'deferred-tax "A" years 2026..2027\npretax-income 100,000 100,000\nrate 20%\ndifference "Warranty" -5,000 -5,000\nvaluation-allowance 1,000 1,500\n';
    const r = parse(text);
    const f = deferredTax(blocks(r)[0]!.data, r.book, r.resolved);
    expect(f.years.map((y) => [y.asset, y.allowance, y.net, y.deferred, y.allowanceChange, y.originationReversal])).toEqual([
      [$(1_000), $(1_000), 0, 0, $(1_000), $(-1_000)],
      [$(1_000), $(1_500), $(500), $(500), $(500), 0],
    ]);
    const d = diagnoseModels(r.models, r.book, r.resolved);
    expect(d.map((x) => [x.code, x.severity, x.message, text.slice(x.target.source!.from, x.target.source!.to)])).toEqual([
      ["deferred-tax-allowance", "warning", "The valuation allowance at the end of 2027 ($1,500.00) is more than the gross deferred tax asset it reduces ($1,000.00)", "1,500"],
    ]);
  });

  it("carries a tax loss forward with no refund, as a deferred tax asset, and flags nothing", () => {
    const text = 'deferred-tax "L" years 2026..2027\npretax-income 10,000 -40,000\nrate 21%\n';
    const r = parse(text);
    const f = deferredTax(blocks(r)[0]!.data, r.book, r.resolved);
    // The 40,000 is used in the year after the block, at 21%: an asset of 8,400.
    expect(f.years[1]).toMatchObject({ taxableIncome: $(-40_000), lossUsed: 0, lossCarryforward: $(40_000), current: 0, lossAsset: $(8_400), asset: $(8_400), deferred: $(-8_400), total: $(-8_400) });
    expect(formatRatio(effectiveRate(f.years[1]!))).toBe("21.00%");
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
  });

  it("uses the oldest loss first, up to 80% of taxable income from 2021 on and all of it before, as IRC section 172 has it", () => {
    const text = 'deferred-tax "L" years 2019..2022\npretax-income -100,000 60,000 30,000 50,000\nrate 21%\n';
    const f = figures(text);
    expect(f.years.map((y) => [y.year, y.lossUsed, y.lossCarryforward, y.current])).toEqual([
      [2019, 0, $(100_000), 0],
      // 2020 is before the limit: all 60,000 of taxable income is offset.
      [2020, $(60_000), $(40_000), 0],
      // From 2021, 80%: 24,000 of 30,000, leaving 6,000 taxed.
      [2021, $(24_000), $(16_000), $(1_260)],
      [2022, $(16_000), 0, $(7_140)],
    ]);
    // The asset is the loss left, at the rate for the years it is used in.
    expect(f.years.map((y) => y.lossAsset)).toEqual([$(21_000), $(8_400), $(3_360), 0]);
    expect(f.years.map((y) => y.total)).toEqual([$(-21_000), $(12_600), $(6_300), $(10_500)]);
  });

  it("uses losses arising before 2018 in full in any year, and the later ones up to 80% of what is left (IRC section 172(a)(2))", () => {
    const text = 'deferred-tax "L" years 2016..2022\npretax-income -100,000 0 -200,000 0 0 150,000 150,000\nrate 21%\nrate 25% from 2022 enacted 2016\n';
    const f = figures(text);
    // 2021: the 100,000 lost in 2016 offsets income in full, and the 2018 loss 80% of the 50,000 left,
    // 40,000, so 10,000 is taxed at 21%. 2022: 80% of 150,000 of the 160,000 left, 30,000 taxed at 25%.
    expect(f.years.map((y) => [y.year, y.lossUsed, y.lossCarryforward, y.current])).toEqual([
      [2016, 0, $(100_000), 0],
      [2017, 0, $(100_000), 0],
      [2018, 0, $(300_000), 0],
      [2019, 0, $(300_000), 0],
      [2020, 0, $(300_000), 0],
      [2021, $(140_000), $(160_000), $(2_100)],
      [2022, $(120_000), $(40_000), $(7_500)],
    ]);
    // At the end of 2018: 140,000 used in 2021 at 21% and 120,000 in 2022 at 25%, and the last 40,000
    // in 2023 at 25%: 29,400 + 30,000 + 10,000 = 69,400.
    expect(f.years.map((y) => y.lossAsset)).toEqual([$(21_000), $(21_000), $(69_400), $(69_400), $(69_400), $(40_000), $(10_000)]);
  });

  it("takes the limit from deferredTax.lossLimit", () => {
    const text = 'set deferredTax.lossLimit 100%\ndeferred-tax "L" years 2026..2027\npretax-income -30,000 50,000\nrate 21%\n';
    expect(figures(text).years.map((y) => [y.lossUsed, y.lossCarryforward, y.current])).toEqual([
      [0, $(30_000), 0],
      [$(30_000), 0, $(4_200)],
    ]);
    expect(taxSettings(resolveSettings({}).settings).lossLimit).toBe(8_000);
  });

  it("measures the loss left at the rates for the years it is used in, and remeasures it when a rate is enacted", () => {
    const text = 'deferred-tax "L" years 2026..2028\npretax-income -10,000 5,000 100,000\nrate 20%\nrate 30% from 2028 enacted 2027\n';
    const f = figures(text);
    // End of 2026: 4,000 used in 2027 (80% of 5,000) and 6,000 in 2028, at 20% as known then: 2,000.
    // End of 2027: the 6,000 left, now at 30%: 1,800, of which 600 is the rate change on the 6,000 still unused.
    expect(f.years.map((y) => [y.lossAsset, y.rateChange])).toEqual([
      [$(2_000), 0],
      [$(1_800), $(-600)],
      [0, 0],
    ]);
  });

  it("has no effective rate with no pretax income", () => {
    const f = figures('deferred-tax "Z" years 2026..2026\npretax-income 0\nrate 21%\n');
    expect(formatRatio(effectiveRate(f.years[0]!))).toBe("n/a");
  });

  it("takes pretax income from the book for the year its period ends in", () => {
    const text = [
      'book "Copperline Fabrication" period 2026-01-01..2026-12-31',
      "",
      "Mar 1 Jobs billed",
      "  Accounts Receivable 250,000",
      "    Sales Revenue",
      "",
      "Jun 30 Wages",
      "  Wages Expense 50,000",
      "    Cash",
      "",
      "Dec 31 Income taxes   [adjusting]",
      "  Income Tax Expense 40,000",
      "    Income Taxes Payable",
      "",
      'deferred-tax "Copperline" years 2026..2027',
      "pretax-income book 210,000",
      "rate 21%",
      "",
    ].join("\n");
    const f = figures(text);
    expect(f.years.map((y) => [y.pretax, y.fromBook, y.current])).toEqual([
      [$(200_000), true, $(42_000)],
      [$(210_000), false, $(44_100)],
    ]);
  });
});

describe("deferred-tax-mismatch", () => {
  const book = (taxEntries: string) =>
    [
      'book "Copperline Fabrication" period 2026-01-01..2026-12-31',
      "",
      "Dec 31 Jobs billed",
      "  Cash 200,000",
      "    Sales Revenue",
      "",
      taxEntries,
      D1.replace("pretax-income 200,000", "pretax-income book"),
    ].join("\n");

  it("is quiet when the book's year end agrees with the block", () => {
    const text = book(
      ["Dec 31 Income taxes   [adjusting]", "  Income Tax Expense 44,400", "    Income Taxes Payable 23,100", "    Deferred Tax Liability 21,300", ""].join("\n"),
    );
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
  });

  it("says what differs, and its fix adds the year-end entry for the difference", () => {
    const text = book(["Dec 31 Current tax   [adjusting]", "  Income Tax Expense 23,100", "    Income Taxes Payable", ""].join("\n"));
    const r = parse(text);
    const [d, ...rest] = diagnoseModels(r.models, r.book, r.resolved);
    expect(rest).toEqual([]);
    expect([d!.code, d!.severity]).toEqual(["deferred-tax-mismatch", "hint"]);
    expect(d!.message).toBe(
      "At December 31, 2026, the deferred tax liability is $21,300.00, and the book's Deferred Tax Liability shows $0.00; income tax expense for 2026 is $44,400.00, and the book's Income Tax Expense shows $23,100.00",
    );
    expect(text.slice(d!.target.source!.from, d!.target.source!.to)).toBe('deferred-tax "Copperline Fabrication" years 2026..2029');
    expect(d!.fixes!.map((f) => f.label)).toEqual(["Add an entry on December 31, 2026 for the difference"]);
    const fixed = d!.fixes![0]!.apply(r.book);
    const added = fixed.entries[fixed.entries.length - 1]!;
    expect(added).toMatchObject({ date: "2026-12-31", memo: "Record income taxes for 2026", tags: ["adjusting"] });
    expect(added.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["income-tax-expense", "dr", $(21_300)],
      ["deferred-tax-liability", "cr", $(21_300)],
    ]);
    expect(diagnoseModels(r.models, fixed, r.resolved)).toEqual([]);
    // The fix writes back into the text as an entry the parser reads the same way.
    const next = applyChanges(text, bookChanges(text, r.book, fixed, r.resolved));
    const again = parse(next);
    expect(again.diagnostics).toEqual([]);
    expect(diagnoseModels(again.models, again.book, again.resolved)).toEqual([]);
  });

  it("puts current tax not yet recorded in the payable account", () => {
    const text = book("");
    const r = parse(text);
    const [d] = diagnoseModels(r.models, r.book, r.resolved);
    const added = d!.fixes![0]!.apply(r.book).entries.at(-1)!;
    expect(added.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["income-tax-expense", "dr", $(44_400)],
      ["deferred-tax-liability", "cr", $(21_300)],
      ["income-taxes-payable", "cr", $(23_100)],
    ]);
  });

  it("compares a deferred tax asset and an allowance too", () => {
    const text = [
      'book "B" period 2026-01-01..2026-12-31',
      "",
      "Dec 31 Sales",
      "  Cash 100,000",
      "    Sales Revenue",
      "",
      "Dec 31 Income taxes   [adjusting]",
      "  Income Tax Expense 20,000",
      "  Deferred Tax Asset 2,000",
      "    Income Taxes Payable 22,000",
      "",
      'deferred-tax "B" years 2026..2026',
      "pretax-income book",
      "rate 20%",
      'difference "Warranty" -10,000',
      "valuation-allowance 500",
      "",
    ].join("\n");
    const r = parse(text);
    const [d] = diagnoseModels(r.models, r.book, r.resolved);
    expect(d!.message).toBe(
      "At December 31, 2026, the valuation allowance is $500.00, and the book's Valuation Allowance for Deferred Tax Assets shows $0.00; income tax expense for 2026 is $20,500.00, and the book's Income Tax Expense shows $20,000.00",
    );
    expect(d!.fixes![0]!.apply(r.book).entries.at(-1)!.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
      ["income-tax-expense", "dr", $(500)],
      ["valuation-allowance-for-deferred-tax-assets", "cr", $(500)],
    ]);
  });

  describe("with one net deferred tax account, as the balance sheet presents it (ASU 2015-17)", () => {
    /** D2's first year: taxable income 91,000, a 4,200.00 liability and a 2,100.00 asset, so 2,100.00 net; current tax 19,110.00, total 21,210.00. */
    const netBook = (taxLines: string[], rates = ["rate 21%"]) =>
      [
        'book "B" period 2026-01-01..2026-12-31',
        "",
        "Dec 31 Sales",
        "  Cash 100,000",
        "    Sales Revenue",
        "",
        "Dec 31 Income taxes   [adjusting]",
        ...taxLines,
        "",
        'deferred-tax "B" years 2026..2026',
        "pretax-income 102,000",
        ...rates,
        'difference "Warranty reserve" -10,000',
        'difference "Depreciation" 20,000',
        'tax-exempt "Municipal bond interest" 1,000',
        "",
      ].join("\n");

    it("is quiet when the one account holds the net figure", () => {
      const r = parse(netBook(["  Income Tax Expense 21,210", "    Income Taxes Payable 19,110", "    Deferred Tax Liability 2,100"]));
      expect(r.diagnostics).toEqual([]);
      expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    });

    it("is quiet when the one account is the asset account and the net is an asset", () => {
      // A 30,000 warranty reserve: taxable income 111,000, current tax 23,310.00, a 6,300.00 asset against a 4,200.00 liability, 2,100.00 net asset.
      const text = netBook(["  Income Tax Expense 21,210", "  Deferred Tax Asset 2,100", "    Income Taxes Payable 23,310"]).replace(
        'difference "Warranty reserve" -10,000',
        'difference "Warranty reserve" -30,000',
      );
      const r = parse(text);
      expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    });

    it("compares the net figure when the one account is wrong, and its fix moves that account", () => {
      const r = parse(netBook(["  Income Tax Expense 20,610", "    Income Taxes Payable 19,110", "    Deferred Tax Liability 1,500"]));
      const [d, ...rest] = diagnoseModels(r.models, r.book, r.resolved);
      expect(rest).toEqual([]);
      expect(d!.message).toBe(
        "At December 31, 2026, the net deferred tax liability is $2,100.00, and the book's Deferred Tax Liability shows $1,500.00; income tax expense for 2026 is $21,210.00, and the book's Income Tax Expense shows $20,610.00",
      );
      const fixed = d!.fixes![0]!.apply(r.book);
      expect(fixed.entries.at(-1)!.lines.map((l) => [l.account, l.side, l.amount])).toEqual([
        ["income-tax-expense", "dr", $(600)],
        ["deferred-tax-liability", "cr", $(600)],
      ]);
      expect(diagnoseModels(r.models, fixed, r.resolved)).toEqual([]);
    });

    it("still compares each account of a book that keeps both, even when their net agrees", () => {
      const r = parse(netBook(["  Income Tax Expense 21,210", "  Deferred Tax Asset 1,000", "    Income Taxes Payable 19,110", "    Deferred Tax Liability 3,100"]));
      const [d] = diagnoseModels(r.models, r.book, r.resolved);
      expect(d!.message).toBe(
        "At December 31, 2026, the deferred tax liability is $4,200.00, and the book's Deferred Tax Liability shows $3,100.00; the deferred tax asset is $2,100.00, and the book's Deferred Tax Asset shows $1,000.00",
      );
    });
  });

  it("leaves a book with no entries, or whose year the block doesn't cover, alone", () => {
    expect(diagnoseModels(parse(`book "B" period 2026-01-01..2026-12-31\n\n${D1}`).models, parse(`book "B" period 2026-01-01..2026-12-31\n\n${D1}`).book)).toEqual([]);
    const later = parse(book("").replace("period 2026-01-01..2026-12-31", "period 2030-01-01..2030-12-31").replace("Dec 31 Jobs", "Dec 31, 2030 Jobs").replace("pretax-income book", "pretax-income 200,000"));
    expect(diagnoseModels(later.models, later.book, later.resolved)).toEqual([]);
  });

  it("can be turned off", () => {
    const text = `set diagnostics.deferred-tax-mismatch off\n${book("")}`;
    const r = parse(text);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
  });
});

describe("deferredTaxChanges", () => {
  const text = [
    "set parsing.endOfLineComments on",
    "# Taxes",
    'deferred-tax "Copperline Fabrication" years 2026..2029',
    "pretax-income  200,000  200,000  200,000  200,000",
    "rate 21%",
    "rate 25% from 2028 enacted 2026",
    'difference "Depreciation" 90,000 60,000 30,000 0   # MACRS against straight-line',
    "show deferred-tax",
    "",
  ].join("\n");
  const model = () => block(text);
  const withData = (change: (d: DeferredTaxInputs) => DeferredTaxInputs, t = text) => {
    const m = block(t);
    return applyChanges(t, deferredTaxChanges(t, m, change(m.data)));
  };

  it("rewrites only a changed rate or from year", () => {
    expect(withData((d) => ({ ...d, rates: d.rates.map((r, i) => (i === 0 ? { ...r, bp: 2200 } : r)) }))).toBe(text.replace("rate 21%", "rate 22%"));
    expect(withData((d) => ({ ...d, rates: d.rates.map((r, i) => (i === 1 ? { ...r, bp: 2650, from: 2029 } : r)) }))).toBe(
      text.replace("rate 25% from 2028", "rate 26.5% from 2029"),
    );
  });

  it("rewrites a year's pretax income, keeping the amounts' right edges", () => {
    const next = withData((d) => ({ ...d, pretax: { ...d.pretax, values: d.pretax.values.map((v, i) => (i === 1 ? 95_000_00 : v)) } }));
    expect(next).toBe(text.replace("200,000  200,000  200,000  200,000", "200,000   95,000  200,000  200,000"));
    const longer = withData((d) => ({ ...d, pretax: { ...d.pretax, values: d.pretax.values.map((v, i) => (i === 3 ? -1_234_567 : v)) } }));
    expect(longer).toContain("200,000 -12,345.67\n");
  });

  it("adds a valuation-allowance line after the block's last line, comment and all, when there was none", () => {
    const next = withData((d) => ({ ...d, allowance: { amounts: { values: [0, 100_000, 0, 0], sources: [] }, opening: 0, sources: { line: d.sources.last } } }));
    expect(next).toBe(text.replace("# MACRS against straight-line\n", "# MACRS against straight-line\nvaluation-allowance 0 1,000 0 0\n"));
    expect(withData((d) => ({ ...d, allowance: { amounts: { values: [0, 0, 0, 0], sources: [] }, opening: 0, sources: { line: d.sources.last } } }))).toBe(text);
  });

  it("rewrites an allowance already written", () => {
    const t = text.replace("show deferred-tax", "valuation-allowance 0 1,000 0 0\nshow deferred-tax");
    expect(withData((d) => ({ ...d, allowance: { ...d.allowance!, amounts: { ...d.allowance!.amounts, values: [0, 250_000, 0, 0] } } }), t)).toBe(
      t.replace("valuation-allowance 0 1,000", "valuation-allowance 0 2,500"),
    );
  });

  it("round-trips through the parser, with Windows line endings kept", () => {
    const crlf = text.replace(/\n/g, "\r\n");
    const next = withData(
      (d) => ({
        ...d,
        rates: d.rates.map((r) => ({ ...r, bp: r.bp + 100 })),
        pretax: { ...d.pretax, values: [1, 2, 3, 4] },
        allowance: { amounts: { values: [5, 0, 0, 0], sources: [] }, opening: 0, sources: { line: d.sources.last } },
      }),
      crlf,
    );
    expect(next).toContain("straight-line\r\nvaluation-allowance 0.05 0 0 0\r\nshow");
    const again = block(next).data;
    expect([again.rates.map((r) => r.bp), again.pretax.values, again.allowance!.amounts.values]).toEqual([[2200, 2600], [1, 2, 3, 4], [5, 0, 0, 0]]);
    expect(model().data.rates[0]!.bp).toBe(2100);
  });
});

describe("show deferred-tax and the settings", () => {
  it("draws the block above, or the one named", () => {
    const text = `${D1}show deferred-tax\n\n${D1.replace("Copperline Fabrication", "Second")}show deferred-tax: copperline fabrication\n`;
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    expect(r.shows.map((s) => deferredTaxForShow(r.models, s)?.name)).toEqual(["Copperline Fabrication", "Copperline Fabrication"]);
  });

  it("reads the rate step", () => {
    expect(taxSettings(resolveSettings({}).settings).rateStep).toBe(100);
    expect(taxSettings(resolveSettings({ deferredTax: { rateStep: "0.25%" } } as never).settings).rateStep).toBe(25);
    const r = parse(`set deferredTax.rateStep 2%\n${D1}`);
    expect(r.diagnostics).toEqual([]);
    expect(taxSettings(r.resolved).rateStep).toBe(200);
  });
});
