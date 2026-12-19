import { diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import { deferredTaxIfSafe } from "./deferred.js";
import type { DeferredTaxInputs } from "./read.js";

beforeAll(() => registerPack(intermediatePack));
afterAll(() => unregisterPack(intermediatePack.id));

const HUGE = ['deferred-tax "Huge" years 2026..2027', "pretax-income 90,000,000,000,000 90,000,000,000,000", "rate 21%", 'difference "Depreciation" 90,000,000,000,000 0', ""].join("\n");

describe("figures too large to show", () => {
  it("flag a deferred-tax block, and give no figures, never throwing", () => {
    const r = parse(HUGE);
    const model = r.models.find((m): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax")!;
    expect(deferredTaxIfSafe(model.data, r.book, r.resolved)).toBeUndefined();
    const found = diagnoseModels(r.models, r.book, r.resolved);
    expect(found.map((d) => [d.code, d.severity, d.message, HUGE.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
      ["deferred-tax-too-large", "error", "This block's figures come to more than $90,071,992,547,409.91, the most Entrypad can show, so they aren't worked out", 'deferred-tax "Huge" years 2026..2027'],
    ]);
    // A block a little smaller works out as usual.
    const fine = parse(HUGE.replaceAll("90,000,000,000,000", "9,000,000"));
    expect(deferredTaxIfSafe(fine.models[0]!.data as DeferredTaxInputs, fine.book, fine.resolved)).toBeDefined();
  });

  it("flag a contract and read it as no contract, never throwing", () => {
    const text = 'contract "Huge" price 90,000,000,000,000 from 2026-03-01\nobligation "Boat" ssp 30,000 at 2026-03-01\nvariable "Bonus" 90,000,000,000,000 60% 0 40%\n';
    const r = parse(text);
    expect(r.models).toEqual([]);
    expect(r.diagnostics.map((d) => [d.code, d.message, text.slice(d.target.source!.from, d.target.source!.to)])).toEqual([
      ["contract-too-large", "This contract's figures come to more than $90,071,992,547,409.91, the most Entrypad can show, so they aren't worked out", 'contract "Huge" price 90,000,000,000,000 from 2026-03-01'],
    ]);
  });
});
