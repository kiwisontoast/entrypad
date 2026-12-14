import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { contractFigures } from "./balances.js";
import type { ContractInputs } from "./read.js";
import { revenueSettings } from "./settings.js";

const doc = readFileSync(new URL("../../../../docs/intermediate.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = doc.indexOf("## Revenue from contracts");
const section = doc.slice(start, doc.indexOf("\n## ", start + 3));
const blocks = [...section.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const money = (cents: number) =>
  `${Math.floor(Math.abs(cents) / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

/** The block's contract, read with no findings at all, and its figures under the default settings or the ones given. */
function figures(text: string, settings = resolveSettings({}).settings) {
  const r = parse(text);
  expect(r.diagnostics).toEqual([]);
  const model = r.models.find((m): m is Model<ContractInputs> => m.kind === "contract")!;
  return { r, model, f: contractFigures(model.data, revenueSettings(settings)) };
}

/** Every example in the Revenue section of docs/intermediate.md, checked against what the pack makes of it. */
describe("docs/intermediate.md: revenue from contracts", () => {
  it("has the examples these tests expect", () => {
    expect(blocks).toHaveLength(7);
  });

  it("allocates and recognises the boat and mooring as the text says", () => {
    const { r, f } = figures(blocks[0]!);
    expect(r.shows.map((s) => s.visual)).toEqual(["contract"]);
    expect(f.allocation.map((a) => money(a.allocated))).toEqual(["27,857.14", "4,642.86"]);
    const p = f.at("2026-12-31");
    expect([p.byObligation.map(money), money(p.revenue), money(p.billed), money(p.contractLiability)]).toEqual([["27,857.14", "3,892.37"], "31,749.51", "32,500.00", "750.49"]);
    for (const figure of ["27,857.142857", "4,642.857143", "3,892.3735", "31,749.51", "750.49"]) expect(section).toContain(figure);
    const months = figures(blocks[0]!, resolveSettings({ revenue: { overTimeBasis: "months" } }).settings).f.at("2026-12-31");
    expect(money(months.byObligation[1]!)).toBe("3,869.05");
    expect(section).toContain("3,869.05");
  });

  it("estimates the canopy's bonus by expected value and moves between a liability and an asset", () => {
    const { f } = figures(blocks[1]!);
    expect(f.tp.variables.map((v) => [v.method, money(v.estimate)])).toEqual([["expected-value", "47,500.00"]]);
    expect(money(f.tp.total)).toBe("147,500.00");
    const rows = ["2026-12-31", "2027-06-30", "2027-09-30", "2027-10-01"].map((d) => f.at(d)).map((p) => [money(p.revenue), money(p.billed), p.net]);
    expect(rows).toEqual([
      ["44,250.00", "50,000.00", -575_000],
      ["118,000.00", "100,000.00", 1_800_000],
      ["147,500.00", "100,000.00", 4_750_000],
      ["147,500.00", "147,500.00", 0],
    ]);
    for (const figure of ["contract liability 5,750.00", "contract asset 18,000.00", "contract asset 47,500.00"]) expect(section).toContain(figure);
  });

  it("includes no more of the uptime bonus than its constraint", () => {
    const { f } = figures(blocks[2]!);
    expect(f.tp.variables.map((v) => [money(v.estimate), money(v.included)])).toEqual([["1,950.00", "1,000.00"]]);
    expect(money(f.tp.total)).toBe("25,000.00");
    expect(section).toContain("expected value is 1,950.00, of which 1,000.00 is included, so the transaction price is 25,000.00");
  });

  it("gives the workshops' spare cent to the earliest and steps the liability down", () => {
    const { f } = figures(blocks[3]!);
    expect(f.allocation.map((a) => money(a.allocated))).toEqual(["3,333.34", "3,333.33", "3,333.33"]);
    expect(["2026-09-01", "2026-09-15", "2026-10-15", "2026-11-15"].map((d) => money(f.at(d).contractLiability))).toEqual(["10,000.00", "6,666.66", "3,333.33", "0.00"]);
    expect(section).toContain("3,333.34, 3,333.33 and 3,333.33");
  });

  it("takes the licence's residual and directs the go-live bonus to the installation", () => {
    const { f } = figures(blocks[4]!);
    expect(f.tp.variables.map((v) => [v.method, money(v.included)])).toEqual([["most-likely", "6,000.00"]]);
    expect(f.allocation.map((a) => [money(a.ssp), money(a.allocated)])).toEqual([
      ["70,000.00", "70,000.00"],
      ["10,000.00", "16,000.00"],
      ["20,000.00", "20,000.00"],
    ]);
    const p = f.at("2026-12-31");
    expect([money(p.byObligation[2]!), money(p.revenue), money(p.billed), money(p.contractLiability)]).toEqual(["10,082.19", "96,082.19", "106,000.00", "9,917.81"]);
    expect(section).toContain("70,000.00 + 16,000.00 + 10,082.19 = 96,082.19");
  });

  it("flags the harbour book's contract liability with the message the text quotes, and fixes it", () => {
    const r = parse(blocks[6]!);
    expect(r.diagnostics).toEqual([]);
    const found = diagnoseModels(r.models, r.book, r.resolved);
    expect(found.map((d) => d.code)).toEqual(["contract-mismatch"]);
    expect(section).toContain(`"${found[0]!.message}"`);
    expect(diagnoseModels(r.models, found[0]!.fixes![0]!.apply(r.book), r.resolved)).toEqual([]);
  });

  it("makes the deposit paid before any bill a contract liability, with no receivable", () => {
    const { f } = figures(blocks[5]!);
    const p = f.at("2026-01-31");
    expect([money(p.revenue), money(p.receivable), money(p.contractAsset), money(p.contractLiability)]).toEqual(["1,019.18", "0.00", "0.00", "10,980.82"]);
    expect(section).toContain("1,019.18 has been recognised, and the contract liability is 10,980.82");
  });

  it("builds a month's share up over its days on the months basis, as the text describes", () => {
    const year = 'contract "Year from 15 March" price 12,000\nobligation "Service" ssp 12,000 over 2026-03-15..2027-03-14\n';
    const months = resolveSettings({ revenue: { overTimeBasis: "months" } }).settings;
    // 17 of the first month's 31 days: 17/31 of 1,000.
    expect(money(figures(year, months).f.at("2026-03-31").revenue)).toBe("548.39");
    expect(section).toContain("17 of its first month's 31 days");
  });

  it("quotes the variable-method hint's reason correctly", () => {
    const r = parse('contract "C" price 100\nobligation "A" ssp 1 at 2026-01-01\nvariable "Bonus" 5,000 80% method expected-value\n');
    expect(diagnoseModels(r.models, r.book, r.resolved).map((d) => d.code)).toEqual(["contract-variable-method"]);
    expect(section).toContain("`contract-variable-method` hint");
  });
});
