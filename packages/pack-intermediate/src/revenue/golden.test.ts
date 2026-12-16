import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contractSamples } from "../../../../examples/contracts.ts";
import type { ContractSample, ExpectedPosition } from "../../../../examples/contracts.ts";
import { intermediatePack } from "../index.js";
import { contractFigures } from "./balances.js";
import type { ContractPosition } from "./balances.js";
import type { ContractInputs } from "./read.js";
import { revenueSettings } from "./settings.js";

/**
 * The pack against `examples/contracts.ts`, which works every figure out
 * by its own route (integer cross-multiplication with its own footing, its
 * own day and month counting) and writes `contracts.expected.json`.
 */
const golden = JSON.parse(readFileSync(new URL("../../../../examples/contracts.expected.json", import.meta.url), "utf8")) as ContractSample["expected"];
const text = readFileSync(new URL("../../../../examples/contracts.entrypad", import.meta.url), "utf8");

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const dollars = (cents: number) => {
  const a = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(a % 100).padStart(2, "0")}`;
};

const shown = (p: ContractPosition): ExpectedPosition => ({
  date: p.date,
  byObligation: p.byObligation.map(dollars),
  revenue: dollars(p.revenue),
  billed: dollars(p.billed),
  collected: dollars(p.collected),
  receivable: dollars(p.receivable),
  contractAsset: dollars(p.contractAsset),
  contractLiability: dollars(p.contractLiability),
});

describe("examples/contracts.ts", () => {
  it("wrote the files the generator makes now", () => {
    const [sample] = contractSamples();
    expect(text.replace(/\r\n/g, "\n")).toBe(sample!.text);
    expect(golden).toEqual(sample!.expected);
  });

  it("reads every contract with no findings, each with its show line", () => {
    const r = parse(text);
    expect(r.diagnostics).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    expect(r.models.map((m) => m.name)).toEqual(golden.contracts.map((c) => c.name));
    expect(r.shows.map((s) => s.visual)).toEqual(golden.contracts.map(() => "contract"));
  });

  for (const [basis, key] of [
    ["days", "positions"],
    ["months", "positionsByMonths"],
  ] as const) {
    describe(`with revenue.overTimeBasis ${basis}`, () => {
      for (const expected of golden.contracts) {
        it(`agrees with ${expected.name} to the cent at every month end and every date it names`, () => {
          const r = parse(text);
          const model = r.models.find((m) => m.name === expected.name) as Model<ContractInputs>;
          const settings = resolveSettings({ revenue: { overTimeBasis: basis } }).settings;
          expect(revenueSettings(settings).overTimeBasis).toBe(basis);
          const f = contractFigures(model.data, revenueSettings(settings));
          expect(dollars(f.tp.price)).toBe(expected.price);
          expect(dollars(f.tp.total)).toBe(expected.transactionPrice);
          expect(f.tp.variables.map((v) => ({ name: v.name, method: v.method, estimate: dollars(v.estimate), included: dollars(v.included) }))).toEqual(expected.variables);
          expect(f.allocation.map((a) => ({ name: a.name, ssp: dollars(a.ssp), residual: a.residual, allocated: dollars(a.allocated) }))).toEqual(
            expected.obligations.map(({ footing: _footing, ...o }) => o),
          );
          expect(f.allocation.reduce((t, a) => t + a.allocated, 0)).toBe(f.tp.total);
          for (const p of expected[key]) expect(shown(f.at(p.date)), p.date).toEqual(p);
        });
      }
    });
  }

  it("matches the hand-worked figures (PwC Viewpoint RR 5-1 and RR 4-1)", () => {
    const by = (name: string) => golden.contracts.find((c) => c.name === name)!;
    const at = (name: string, date: string) => by(name).positions.find((p) => p.date === date)!;
    expect(by("Boat and mooring").obligations.map((o) => o.allocated)).toEqual(["27,857.14", "4,642.86"]);
    expect(at("Boat and mooring", "2026-12-31")).toMatchObject({ byObligation: ["27,857.14", "3,892.37"], revenue: "31,749.51", billed: "32,500.00", contractLiability: "750.49" });
    expect(by("Riverside canopy").variables[0]).toMatchObject({ method: "expected-value", estimate: "47,500.00" });
    expect(by("Riverside canopy").transactionPrice).toBe("147,500.00");
    expect(
      ["2026-12-31", "2027-06-30", "2027-09-30", "2027-10-01"].map((d) => {
        const p = at("Riverside canopy", d);
        return [p.revenue, p.billed, p.contractAsset, p.contractLiability];
      }),
    ).toEqual([
      ["44,250.00", "50,000.00", "0.00", "5,750.00"],
      ["118,000.00", "100,000.00", "18,000.00", "0.00"],
      ["147,500.00", "100,000.00", "47,500.00", "0.00"],
      ["147,500.00", "147,500.00", "0.00", "0.00"],
    ]);
    expect(by("Workshop series").obligations.map((o) => [o.allocated, o.footing])).toEqual([
      ["3,333.34", "0.01"],
      ["3,333.33", "0.00"],
      ["3,333.33", "0.00"],
    ]);
    expect(["2026-09-01", "2026-09-15", "2026-10-15", "2026-11-15"].map((d) => at("Workshop series", d).contractLiability)).toEqual([
      "10,000.00",
      "6,666.66",
      "3,333.33",
      "0.00",
    ]);
    expect(by("Shop software").variables[0]).toMatchObject({ method: "most-likely", estimate: "6,000.00" });
    expect(by("Shop software").obligations.map((o) => [o.ssp, o.allocated])).toEqual([
      ["70,000.00", "70,000.00"],
      ["10,000.00", "16,000.00"],
      ["20,000.00", "20,000.00"],
    ]);
    expect(at("Shop software", "2026-12-31")).toMatchObject({ revenue: "96,082.19", billed: "106,000.00", contractLiability: "9,917.81" });
  });

  it("matches the deposit contract: cash before any bill is a contract liability (ASC 606-10-45-2)", () => {
    const deposit = golden.contracts.find((c) => c.name === "Deposit")!;
    expect(deposit.positions.find((p) => p.date === "2026-01-31")).toMatchObject({
      revenue: "1,019.18",
      collected: "12,000.00",
      receivable: "0.00",
      contractAsset: "0.00",
      contractLiability: "10,980.82",
    });
  });
});
