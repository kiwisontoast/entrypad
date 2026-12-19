import { describe, expect, it } from "vitest";
import { diagnose } from "./diagnose.js";
import { format, formatAsset } from "./format.js";
import { parse } from "./parse/parse.js";
import { contraAccount, depreciationMismatch, depreciationSchedule, depreciationSchedules } from "./schedules.js";
import { defaultSettings, setSetting } from "./settings.js";
import type { Book } from "./types.js";

const today = new Date(2026, 5, 1);
const read = (text: string) => parse(text, undefined, { today });
const one = (line: string, head = "") => {
  const r = read(`${head}${line}\n`);
  return { asset: r.book.assets?.[0], codes: r.diagnostics.map((d) => d.code), result: r };
};
const amounts = (book: Book, id: string, grain: "month" | "year" = "month") =>
  depreciationSchedule(book, id, { grain })!.rows.map((r) => r.depreciation);

describe("reading asset lines", () => {
  it("reads every part, in any order", () => {
    const { asset, codes } = one('asset "Ovens" from Jan 3, 2026 life 5 years salvage 500 cost 12k account equipment method Straight-Line');
    expect(codes).toEqual([]);
    expect(asset).toMatchObject({ id: "ovens", account: "equipment", cost: 1_200_000, salvage: 50_000, life: 60, method: "straight-line", from: "2026-01-03" });
  });

  it("defaults salvage to zero and the method to straight-line, or units when units are given", () => {
    expect(one('asset "A" account Equipment cost 100 life 18 months from 2026-01-01').asset).toMatchObject({ salvage: 0, life: 18, method: "straight-line" });
    expect(one('asset "A" account Equipment cost 100 units 1,000 from 2026-01-01').asset).toMatchObject({ method: "units", units: 1_000, usage: [] });
    expect(one('asset "A" account Equipment cost 100 method units units 10 from 2026-01-01').asset).toMatchObject({ method: "units", units: 10 });
  });

  it("reads a life in years with a fraction when it comes to whole months", () => {
    expect(one('asset "A" account Equipment cost 100 life 2.5 years from 2026-01-01').asset?.life).toBe(30);
    expect(one('asset "A" account Equipment cost 100 life 1 year from 2026-01-01').asset?.life).toBe(12);
    expect(one('asset "A" account Equipment cost 100 life 2.55 years from 2026-01-01').codes).toEqual(["unreadable-line"]);
  });

  it("reads account names with spaces, and quoted names that contain a keyword", () => {
    const head = 'account "Delivery Vans" asset\naccount "Used Cost Machines" asset\n';
    expect(one('asset "V" account Delivery  Vans cost 100 life 1 year from 2026-01-01', head).asset?.account).toBe("delivery-vans");
    expect(one('asset "M" account "Used Cost Machines" cost 100 life 1 year from 2026-01-01', head).asset?.account).toBe("used-cost-machines");
  });

  it("sums units used by month, and puts units without a month in the last month of the period", () => {
    const head = 'book "B" period 2026-01-01..2026-03-31\n';
    const { asset, codes } = one('asset "L" account Equipment cost 100 units 1,000 from 2026-01-01 used 10 in 2026-02 used 5 used 2 in February 2026 used 1 in Jan 2026', head);
    expect(codes).toEqual([]);
    expect(asset?.usage).toEqual([
      { month: "2026-01", units: 1 },
      { month: "2026-02", units: 12 },
      { month: "2026-03", units: 5 },
    ]);
  });

  it("flags what it can't read and leaves the asset out", () => {
    const bad = [
      ['asset "A" account Equipment cost 100 life 5 years', "unreadable-line"],
      ['asset "A" account Equipment cost 100 life 5 years method sum-of-years from 2026-01-01', "unreadable-line"],
      ['asset "A" account Equipment cost 100 salvage 200 life 5 years from 2026-01-01', "invalid-amount"],
      ['asset "A" account Equipment cost -100 life 5 years from 2026-01-01', "invalid-amount"],
      ['asset "A" account Equipment cost 100 life 5 years from 2026-02-30', "invalid-date"],
      ['asset "A" account Equipment cost 100 life 5 years from 2026-01-01 cost 200', "unreadable-line"],
      ['asset "A" account Equipment cost 100 units 10 life 5 years from 2026-01-01', "unreadable-line"],
      ['asset "A" account Equipment cost 100 life 5 years used 3 in Jan 2026 from 2026-01-01', "unreadable-line"],
      ['asset "A" account Equipment cost 100 method units from 2026-01-01', "unreadable-line"],
      ['asset "A" account Equipment cost 100 units 10 from 2026-02-01 used 3 in Jan 2026', "invalid-date"],
      ['asset "A" account Equipment cost 100 units 10 from 2026-01-01 used 3', "invalid-date"],
      ['asset "A" account Equipment cost 100 units 10 from 2026-01-01 used 3 in Smarch 2026', "invalid-date"],
      ['asset "A" account Rent Expense cost 100 life 5 years from 2026-01-01', "unreadable-line"],
      ['asset "A" account Accumulated Depreciation, Equipment cost 100 life 5 years from 2026-01-01', "unreadable-line"],
      ['asset A account Equipment cost 100 life 5 years from 2026-01-01', "unreadable-line"],
      ['asset "A" Equipment cost 100 life 5 years from 2026-01-01', "unreadable-line"],
    ] as const;
    for (const [line, code] of bad) {
      const { asset, codes } = one(line);
      expect(asset, line).toBeUndefined();
      expect(codes, line).toEqual([code]);
    }
  });

  it("takes a life of up to 100 years, and units used up to 100 years after the asset is placed in service", () => {
    expect(one('asset "Hall" account Buildings cost 1,000,000 life 100 years from 2026-01-01').asset?.life).toBe(1_200);
    expect(one('asset "Hall" account Buildings cost 1,000,000 life 1200 months from 2026-01-01').asset?.life).toBe(1_200);
    expect(one('asset "Hall" account Buildings cost 1,000,000 life 1201 months from 2026-01-01').codes).toEqual(["unreadable-line"]);
    const long = one('asset "Hall" account Buildings cost 1,000,000 life 100.5 years from 2026-01-01');
    expect(long.asset).toBeUndefined();
    expect(long.result.diagnostics).toMatchObject([{ code: "unreadable-line", message: "An asset's life can be 100 years at most" }]);
    expect(one('asset "Hall" account Buildings cost 1,000,000 life 10000 years method double-declining from 2026-01-01').codes).toEqual(["unreadable-line"]);
    expect(one('asset "L" account Equipment cost 100 units 10 from 2026-01-01 used 3 in Dec 2125').asset?.usage).toEqual([{ month: "2125-12", units: 3 }]);
    const late = one('asset "L" account Equipment cost 100 units 10 from 2026-01-01 used 3 in Jan 2126');
    expect(late.asset).toBeUndefined();
    expect(late.result.diagnostics).toMatchObject([{ code: "invalid-date", message: "Units can be used up to 100 years after the asset is placed in service" }]);
  });

  it("draws a 100-year schedule quickly, monthly or yearly, by every method", () => {
    const book = read('asset "S" account Buildings cost 1,000,000 salvage 1,000 life 100 years from 2026-04-01\nasset "D" account Buildings cost 1,000,000 life 100 years method double-declining from 2026-04-01\n').book;
    const started = performance.now();
    for (const id of ["s", "d"]) {
      expect(depreciationSchedule(book, id)!.rows).toHaveLength(1_200);
      expect(depreciationSchedule(book, id, { grain: "year" })!.rows).toHaveLength(101);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("keeps an asset whose account isn't in the chart, and flags the account", () => {
    const { asset, result } = one('asset "A" account Spaceships cost 100 life 5 years from 2026-01-01');
    expect(asset?.account).toBe("Spaceships");
    expect(result.diagnostics).toMatchObject([{ code: "unknown-account", target: { account: "Spaceships" } }]);
  });

  it("gives assets with the same name distinct ids", () => {
    const r = read('asset "Oven" account Equipment cost 1 life 1 year from 2026-01-01\nasset "Oven" account Equipment cost 2 life 1 year from 2026-01-01\n');
    expect(r.book.assets?.map((a) => a.id)).toEqual(["oven", "oven-2"]);
  });

  it("ends the entry above it", () => {
    const r = read('Jan 1 x\n  Cash 1\n    Common Stock 1\nasset "A" account Equipment cost 1 life 1 year from 2026-01-01\n');
    expect(r.diagnostics).toEqual([]);
    expect(r.book.entries[0]!.lines).toHaveLength(2);
  });
});

describe("writing asset lines", () => {
  it("spells out every part in a fixed order", () => {
    const r = read(
      [
        'book "B" period 2026-01-01..2026-01-31',
        'account "Used Cost Machines" asset',
        'asset "Ovens" from 2026-01-03 account equipment cost 12000 life 60 months',
        'asset "Van" account Equipment cost 30,000.50 salvage 3k life 30 months method double-declining from 2026-01-01',
        'asset "Line" account "Used Cost Machines" cost 50,000 units 400,000 used 9000 from 2026-01-01',
      ].join("\n"),
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.book.assets!.map((a) => formatAsset(a, r.book.chart))).toEqual([
      'asset "Ovens" account Equipment cost 12,000 salvage 0 life 5 years method straight-line from 2026-01-03',
      'asset "Van" account Equipment cost 30,000.50 salvage 3,000 life 30 months method double-declining from 2026-01-01',
      'asset "Line" account "Used Cost Machines" cost 50,000 salvage 0 units 400,000 from 2026-01-01 used 9,000 in Jan 2026',
    ]);
    const text = format(r.book);
    expect(read(text).book.assets).toEqual(r.book.assets!.map((a) => ({ ...a, source: expect.anything() })));
    expect(format(read(text).book)).toBe(text);
  });
});

describe("depreciationSchedule", () => {
  const book = read(
    [
      'asset "Laptops" account Equipment cost 4,800 life 3 years method straight-line from 2026-04-02',
      'asset "Van" account Equipment cost 30,000 salvage 3,000 life 5 years method double-declining from 2026-01-01',
      'asset "Printer" account Equipment cost 1,000 life 3 years method double-declining from 2026-01-01',
      'asset "Press" account Equipment cost 10,000 salvage 4,000 life 5 years method double-declining from 2026-01-01',
      'asset "Line" account Equipment cost 50,000 salvage 2,000 units 400,000 from 2026-01-01 used 9,000 in Jan 2026 used 1,000 in Mar 2026',
      'asset "Drill" account Equipment cost 1,000 units 3 from 2026-01-01 used 1 in Jan 2026 used 1 in Feb 2026 used 1 in Mar 2026 used 5 in Apr 2026',
    ].join("\n"),
  ).book;

  it("gives each fiscal year its share of straight-line depreciation, part years included, with the cents in the year's last month", () => {
    // 4,800 over 36 months from April 2026: 9 months of 2026 are 1,200.00, then 1,600.00 a year, and 400.00 for January to March 2029.
    const s = depreciationSchedule(book, "laptops")!;
    expect(s.depreciable).toBe(480_000);
    expect(s.rows).toHaveLength(36);
    expect(s.rows[0]).toEqual({ number: 1, start: "2026-04-01", end: "2026-04-30", opening: 480_000, depreciation: 13_333, accumulated: 13_333, closing: 466_667 });
    // 1,200.00 over nine months: 133.33 for eight and 133.36 in December. A full year: 133.33 for eleven and 133.37 in December.
    const months = amounts(book, "laptops");
    expect(months.slice(0, 9)).toEqual([...Array(8).fill(13_333), 13_336]);
    expect(months.slice(9, 21)).toEqual([...Array(11).fill(13_333), 13_337]);
    expect(months.slice(33)).toEqual([13_333, 13_333, 13_334]);
    expect(s.rows[35]).toEqual({ number: 36, start: "2029-03-01", end: "2029-03-31", opening: 13_334, depreciation: 13_334, accumulated: 480_000, closing: 0 });
    const years = depreciationSchedule(book, "laptops", { grain: "year" })!.rows;
    expect(years.map((r) => [r.start, r.end, r.depreciation, r.closing])).toEqual([
      ["2026-04-01", "2026-12-31", 120_000, 360_000],
      ["2027-01-01", "2027-12-31", 160_000, 200_000],
      ["2028-01-01", "2028-12-31", 160_000, 40_000],
      ["2029-01-01", "2029-03-31", 40_000, 0],
    ]);
  });

  it("foots a year of 833.33 a month to the year's 10,000.00", () => {
    const kiln = read('asset "Kiln" account Equipment cost 120,000 life 12 years method straight-line from 2026-01-15\n').book;
    const months = amounts(kiln, "kiln");
    expect(months.slice(0, 12)).toEqual([...Array(11).fill(83_333), 83_337]);
    expect(amounts(kiln, "kiln", "year")).toEqual(Array(12).fill(1_000_000));
  });

  it("takes the fiscal year from a book whose period is a whole year, or from schedules.fiscalYearStart", () => {
    const text = 'book "B" period 2025-07-01..2026-06-30\nasset "Kiln" account Equipment cost 120,000 life 12 years method straight-line from 2025-10-01\n';
    const fiscal = read(text).book;
    // October 2025 to June 2026 is nine months of the year to June: 7,500.00, with 833.36 in June.
    expect(amounts(fiscal, "kiln", "year").slice(0, 2)).toEqual([750_000, 1_000_000]);
    expect(depreciationSchedule(fiscal, "kiln", { grain: "year" })!.rows[0]).toMatchObject({ start: "2025-10-01", end: "2026-06-30" });
    expect(amounts(fiscal, "kiln")[8]).toBe(83_336);
    const calendar = { settings: setSetting(defaultSettings(), "schedules.fiscalYearStart", "january") };
    expect(depreciationSchedule(fiscal, "kiln", { grain: "year", ...calendar })!.rows.slice(0, 2).map((r) => [r.start, r.end, r.depreciation])).toEqual([
      ["2025-10-01", "2025-12-31", 250_000],
      ["2026-01-01", "2026-12-31", 1_000_000],
    ]);
    // A period that isn't a whole year says nothing about the fiscal year, so it is the calendar year.
    const month = read(text.replace("2025-07-01..2026-06-30", "2025-10-01..2025-10-31")).book;
    expect(amounts(month, "kiln", "year")[0]).toBe(250_000);
    const july = { settings: setSetting(defaultSettings(), "schedules.fiscalYearStart", "july") };
    expect(depreciationSchedule(month, "kiln", { grain: "year", ...july })!.rows[0]).toMatchObject({ end: "2026-06-30", depreciation: 750_000 });
  });

  it("gives a final part year what is left, so the life adds up to cost less salvage", () => {
    // 10,000 over 2.5 years: 4,000.00 for each of 2026 and 2027, and 2,000.00 for the first half of 2028.
    const kiln = read('asset "Kiln" account Equipment cost 10,000 life 2.5 years method straight-line from 2026-01-01\n').book;
    expect(amounts(kiln, "kiln", "year")).toEqual([400_000, 400_000, 200_000]);
    expect(amounts(kiln, "kiln").slice(24)).toEqual([...Array(5).fill(33_333), 33_335]);
    // 1,000 over three years from April: 250.00, 333.33, 333.33, and 83.34 left for 2029.
    const odd = read('asset "Tablet" account Equipment cost 1,000 life 3 years method straight-line from 2026-04-01\n').book;
    expect(amounts(odd, "tablet", "year")).toEqual([25_000, 33_333, 33_333, 8_334]);
  });

  it("splits each double-declining year between the fiscal years it spans, so a part year takes its share", () => {
    // 1,000 over three years from April 2026. Year 1 of its life is 666.67, nine twelfths of it (500.00) in 2026 and 166.67 in 2027;
    // year 2 is 222.22, 166.67 of it in 2027 (nine twelfths is 166.665, rounded half up) and 55.55 in 2028;
    // year 3 is 111.11, 83.33 of it in 2028 and 27.78 in 2029.
    const printer = read('asset "Printer" account Equipment cost 1,000 life 3 years method double-declining from 2026-04-01\n').book;
    expect(amounts(printer, "printer", "year")).toEqual([50_000, 33_334, 13_888, 2_778]);
    // Year 1's months: 500.00 over April to December (55.55 for eight and 55.60 in December), then 166.67 over January to March.
    const months = amounts(printer, "printer");
    expect(months.slice(0, 12)).toEqual([...Array(8).fill(5_555), 5_560, 5_555, 5_555, 5_557]);
  });

  it("starts the month after with schedules.firstMonth set to next-month", () => {
    const settings = setSetting(defaultSettings(), "schedules.firstMonth", "next-month");
    const s = depreciationSchedule(book, "Laptops", { settings })!;
    expect(s.rows[0]!.start).toBe("2026-05-01");
    expect(s.rows[35]!.end).toBe("2029-04-30");
  });

  it("works double-declining balance by year, as in the spec's table", () => {
    const years = depreciationSchedule(book, "van", { grain: "year" })!.rows;
    expect(years.map((r) => [r.opening, r.depreciation, r.accumulated, r.closing])).toEqual([
      [3_000_000, 1_200_000, 1_200_000, 1_800_000],
      [1_800_000, 720_000, 1_920_000, 1_080_000],
      [1_080_000, 432_000, 2_352_000, 648_000],
      [648_000, 259_200, 2_611_200, 388_800],
      [388_800, 88_800, 2_700_000, 300_000],
    ]);
    expect(years[0]).toMatchObject({ start: "2026-01-01", end: "2026-12-31" });
    expect(amounts(book, "van").slice(0, 2)).toEqual([100_000, 100_000]);
  });

  it("rounds each double-declining year to the cent, and the final year takes the rest", () => {
    // 1,000 over three years: 666.67, then two thirds of 333.33, then what is left.
    expect(amounts(book, "printer", "year")).toEqual([66_667, 22_222, 11_111]);
    // 6,666.67 spread over twelve months: 555.55 for eleven, 555.62 in the twelfth.
    const months = amounts(book, "printer");
    expect([months[0], months[11]]).toEqual([5_555, 5_562]);
  });

  it("works double-declining balance over a life that isn't a whole number of years, the last half year taking what is left", () => {
    // Twice the straight-line rate is 2 / 2.5 = 80%: 8,000 of 10,000, then 1,600 of the 2,000 left, then the last 400 over six months.
    const kiln = read('book "B" period 2026-01-01..2026-12-31\nasset "Kiln" account Equipment cost 10,000 life 2.5 years method double-declining from 2026-01-01\n');
    expect(kiln.diagnostics).toEqual([]);
    const years = depreciationSchedule(kiln.book, "Kiln", { grain: "year" })!.rows;
    expect(years.map((r) => [r.start, r.end, r.depreciation, r.closing])).toEqual([
      ["2026-01-01", "2026-12-31", 800_000, 200_000],
      ["2027-01-01", "2027-12-31", 160_000, 40_000],
      ["2028-01-01", "2028-06-30", 40_000, 0],
    ]);
    expect(depreciationSchedule(kiln.book, "Kiln")!.rows).toHaveLength(30);
  });

  it("never takes double-declining balance below salvage", () => {
    expect(amounts(book, "press", "year")).toEqual([400_000, 200_000, 0, 0, 0]);
  });

  it("depreciates units of production by the units used", () => {
    const s = depreciationSchedule(book, "line")!;
    expect(s.rows.map((r) => [r.units, r.depreciation])).toEqual([
      [9_000, 108_000],
      [0, 0],
      [1_000, 12_000],
    ]);
    expect(amounts(book, "drill")).toEqual([33_333, 33_333, 33_334, 0]);
    expect(depreciationSchedule(book, "drill", { grain: "year" })!.rows).toEqual([
      { number: 1, start: "2026-01-01", end: "2026-04-30", opening: 100_000, depreciation: 100_000, accumulated: 100_000, closing: 0, units: 8 },
    ]);
  });

  it("adds up to cost less salvage for every time-based method", () => {
    for (const s of depreciationSchedules(book).filter((s) => s.asset.method !== "units")) {
      expect(s.rows.reduce((t, r) => t + r.depreciation, 0), s.asset.name).toBe(s.depreciable);
      expect(s.rows.every((r) => r.depreciation >= 0 && r.closing >= s.asset.salvage), s.asset.name).toBe(true);
    }
  });

  it("finds the accumulated depreciation account through the chart", () => {
    expect(contraAccount(book, book.assets![0]!)?.id).toBe("accumulated-depreciation-equipment");
    expect(depreciationSchedule(book, "nothing")).toBeUndefined();
  });
});

describe("depreciation-mismatch", () => {
  const head = 'book "B" period 2026-01-01..2026-01-31\nasset "Ovens" account Equipment cost 12,000 life 5 years method straight-line from 2026-01-03\n\n';
  const sale = "Jan 7 Counter sales\n  Cash 500\n    Sales Revenue 500\n\n";
  const depreciation = (amount: string, date = "Jan 31", tags = "[adjusting]") =>
    `${date} Depreciate the ovens ${tags}\n  Depreciation Expense ${amount}\n    Accumulated Depreciation, Equipment ${amount}\n\n`;
  const findings = (text: string, settings = defaultSettings()) => {
    const book = read(text).book;
    return { book, found: diagnose(book, settings).filter((d) => d.code === "depreciation-mismatch") };
  };

  it("is quiet when the entry matches the schedule", () => {
    expect(findings(head + sale + depreciation("200")).found).toEqual([]);
  });

  it("works through a book of 300,000 dated entries without running out of stack", () => {
    const book = read('asset "Ovens" account Equipment cost 12,000 life 5 years method straight-line from 2026-01-03\n').book;
    const entries = Array.from({ length: 300_000 }, (_, i) => ({ id: `e${i}`, date: `20${26 + (i % 3)}-0${1 + (i % 9)}-15`, lines: [] }));
    const found = depreciationMismatch.check({ ...book, entries }, { settings: defaultSettings() } as Parameters<typeof depreciationMismatch.check>[1]);
    expect(found.length).toBeGreaterThan(0);
  });

  it("flags an entry that differs, and offers to change it", () => {
    const { book, found } = findings(head + sale + depreciation("250"));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      severity: "hint",
      message: "The schedule for Ovens has $200 of depreciation for January 2026, and this entry credits Accumulated Depreciation, Equipment with $250",
      target: { entry: "e2", line: 1, account: "accumulated-depreciation-equipment" },
    });
    const fixed = found[0]!.fixes![0]!.apply(book);
    expect(found[0]!.fixes![0]!.label).toBe("Change the entry to $200");
    expect(fixed.entries[1]!.lines.map((l) => l.amount)).toEqual([20_000, 20_000]);
    expect(diagnose(fixed).filter((d) => d.code === "depreciation-mismatch")).toEqual([]);
  });

  it("flags scheduled depreciation that isn't recorded, and offers to add the entry", () => {
    const { book, found } = findings(head + sale.replace("Jan 7", "Jan 31"));
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toBe("The schedule for Ovens has $200 of depreciation for January 2026, and none of it is recorded");
    expect(found[0]!.target.source).toEqual(book.assets![0]!.source);
    const fixed = found[0]!.fixes![0]!.apply(book);
    expect(fixed.entries.at(-1)).toMatchObject({ date: "2026-01-31", tags: ["adjusting"], lines: [{ account: "depreciation-expense", side: "dr", amount: 20_000 }, { account: "accumulated-depreciation-equipment", side: "cr", amount: 20_000 }] });
    expect(diagnose(fixed).filter((d) => d.code === "depreciation-mismatch")).toEqual([]);
  });

  it("compares a yearly or quarterly entry with the months since the previous one", () => {
    const year = head.replace("2026-01-31", "2026-12-31");
    expect(findings(year + sale + depreciation("2,400", "Dec 31")).found).toEqual([]);
    expect(findings(year + sale + depreciation("600", "Mar 31")).found).toEqual([]);
    const gap = findings(year + depreciation("200", "Jan 31") + depreciation("200", "Mar 31")).found;
    expect(gap.map((d) => d.message)).toEqual([
      "The schedule for Ovens has $400 of depreciation for February to March 2026, and this entry credits Accumulated Depreciation, Equipment with $200",
    ]);
  });

  it("compares a year-end entry for a part year with that year's share, to the cent", () => {
    // 120,000 over 12 years from April: nine months of 2026 are 7,500.00.
    const kiln = 'book "B" period 2026-01-01..2026-12-31\nasset "Kiln" account Equipment cost 120,000 life 12 years method straight-line from 2026-04-01\n\n';
    expect(findings(kiln + depreciation("7,500", "Dec 31")).found).toEqual([]);
    expect(findings(kiln + depreciation("7,499.97", "Dec 31")).found.map((d) => d.message)).toEqual([
      "The schedule for Kiln has $7,500 of depreciation for April to December 2026, and this entry credits Accumulated Depreciation, Equipment with $7,499.97",
    ]);
  });

  it("doesn't count the month of a mid-month last entry as due yet", () => {
    const year = head.replace("2026-01-31", "2026-12-31");
    // The book stops on 7 January, before January's depreciation falls due.
    expect(findings(head + sale).found).toEqual([]);
    // January's depreciation is recorded and the book stops on 14 February, so February's isn't due yet.
    expect(findings(year + depreciation("200") + sale.replace("Jan 7", "Feb 14")).found).toEqual([]);
    // Only January is reported when nothing is recorded by 14 February, and the fix dates its entry at the end of January.
    const { book, found } = findings(year + sale + sale.replace("Jan 7", "Feb 14"));
    expect(found.map((d) => d.message)).toEqual(["The schedule for Ovens has $200 of depreciation for January 2026, and none of it is recorded"]);
    expect(found[0]!.fixes![0]!.apply(book).entries.at(-1)).toMatchObject({ id: "depreciation-2026-01", date: "2026-01-31" });
    // On the last day of February, February is due.
    expect(findings(year + depreciation("200") + sale.replace("Jan 7", "Feb 28")).found.map((d) => d.message)).toEqual([
      "The schedule for Ovens has $200 of depreciation for February 2026, and none of it is recorded",
    ]);
    // An entry crediting the account in the unfinished month is still compared with the months up to it.
    expect(findings(year + depreciation("200") + depreciation("150", "Feb 14")).found.map((d) => d.message)).toEqual([
      "The schedule for Ovens has $200 of depreciation for February 2026, and this entry credits Accumulated Depreciation, Equipment with $150",
    ]);
  });

  it("checks only up to the latest entry, and leaves out closing entries and opening balances", () => {
    const year = head.replace("2026-01-31", "2026-12-31");
    expect(findings(year + depreciation("200") + sale.replace("Jan 7", "Jan 8")).found).toEqual([]);
    const closing = findings(head + depreciation("200") + depreciation("50", "Jan 31", "[closing]")).found;
    expect(closing).toEqual([]);
    expect(findings(head + "open Accumulated Depreciation, Equipment 999\nopen Equipment 999\n\n" + depreciation("200")).found).toEqual([]);
  });

  it("adds up the assets that share an accumulated depreciation account", () => {
    const two = head + 'asset "Mixers" account Equipment cost 2,400 life 2 years method straight-line from 2026-01-01\n\n';
    expect(findings(two + depreciation("300")).found).toEqual([]);
    expect(findings(two + depreciation("200")).found[0]!.message).toMatch(/^The schedules for Ovens and Mixers have \$300 /);
  });

  it("follows its severity setting", () => {
    const off = setSetting(defaultSettings(), "diagnostics.depreciation-mismatch", "off");
    expect(findings(head + depreciation("250"), off).found).toEqual([]);
  });
});
