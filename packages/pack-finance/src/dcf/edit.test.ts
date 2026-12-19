import { applyChanges, parse, registerPack, unregisterPack } from "@entrypad/core";
import { toRate } from "@entrypad/core/exact";
import type { Model } from "@entrypad/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import { editModel, modelChanges, withYearRate } from "./edit.js";
import type { DcfInputs } from "./read.js";

/** A rate in basis points, as these tests write rates: bp(950) is 9.5%. */
const bp = (n: number) => toRate(n * 100);

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

const PLAN = `model "Sunrise Bakery DCF" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
d&a 4% of revenue
capex 5% of revenue
working-capital 10% of revenue
wacc 9%
terminal growth 2.5%
net-debt 300,000
shares 100,000

show dcf
`;

const read = (text: string) => {
  const r = parse(text);
  expect(r.diagnostics).toEqual([]);
  return r.models[0] as Model<DcfInputs>;
};

/** What a model says, without where it says it. */
const meaning = (m: Model<DcfInputs>) => {
  const { sources: _s, ...rest } = m.data;
  return rest;
};

/** Edits the model, reads the result back and checks it says `next`; returns the new text. */
function roundTrip(text: string, change: (d: DcfInputs) => DcfInputs): string {
  const model = read(text);
  const next = change(model.data);
  const out = editModel(text, model, next);
  const { sources: _s, ...want } = next;
  expect(meaning(read(out))).toEqual(want);
  return out;
}

describe("modelChanges", () => {
  it("rewrites only the WACC when the WACC changes", () => {
    const model = read(PLAN);
    const changes = modelChanges(PLAN, model, { ...model.data, wacc: bp(950) });
    expect(changes).toHaveLength(1);
    expect(applyChanges(PLAN, changes)).toBe(PLAN.replace("wacc 9%", "wacc 9.5%"));
  });

  it("changes nothing when nothing changed", () => {
    const model = read(PLAN);
    expect(modelChanges(PLAN, model, { ...model.data })).toEqual([]);
  });

  it("rewrites each single-value assumption in place", () => {
    let text = PLAN;
    text = roundTrip(text, (d) => ({ ...d, tax: bp(2100) }));
    text = roundTrip(text, (d) => ({ ...d, da: bp(425) }));
    text = roundTrip(text, (d) => ({ ...d, capex: bp(600) }));
    text = roundTrip(text, (d) => ({ ...d, workingCapital: bp(1200) }));
    text = roundTrip(text, (d) => ({ ...d, terminalGrowth: bp(275) }));
    text = roundTrip(text, (d) => ({ ...d, revenue: 125_000_050 }));
    text = roundTrip(text, (d) => ({ ...d, netDebt: -5_000_000 }));
    text = roundTrip(text, (d) => ({ ...d, shares: 120_000 }));
    expect(text).toBe(
      PLAN.replace("tax 25%", "tax 21%")
        .replace("d&a 4%", "d&a 4.25%")
        .replace("capex 5%", "capex 6%")
        .replace("working-capital 10%", "working-capital 12%")
        .replace("terminal growth 2.5%", "terminal growth 2.75%")
        .replace("revenue 1,200,000", "revenue 1,250,000.50")
        .replace("net-debt 300,000", "net-debt -50,000")
        .replace("shares 100,000", "shares 120,000"),
    );
  });

  it("rewrites an exit multiple as a multiple", () => {
    const text = PLAN.replace("terminal growth 2.5%", "terminal multiple 7.5x");
    expect(roundTrip(text, (d) => ({ ...d, multiple: 820 }))).toBe(text.replace("7.5x", "8.2x"));
  });

  it("keeps the spacing and wording of the rest of the line", () => {
    const text = PLAN.replace("wacc 9%", "wacc    9%   ");
    expect(roundTrip(text, (d) => ({ ...d, wacc: bp(1000) }))).toBe(text.replace("wacc    9%", "wacc    10%"));
  });

  it("writes CRLF text back with its line endings untouched", () => {
    const text = PLAN.replace(/\n/g, "\r\n");
    expect(roundTrip(text, (d) => ({ ...d, wacc: bp(1000) }))).toBe(text.replace("wacc 9%", "wacc 10%"));
  });

  it("rewrites one rate of a list of the same length", () => {
    const text = PLAN.replace("growth 8%", "growth 12% 10% 8% 6% 4%");
    expect(roundTrip(text, (d) => withYearRate(d, "growth", 2, bp(850)))).toBe(text.replace("8% 6%", "8.5% 6%"));
  });

  it("fills out a short list when a later year changes, so the years after it follow", () => {
    const out = roundTrip(PLAN, (d) => withYearRate(d, "growth", 2, bp(1000)));
    expect(out).toBe(PLAN.replace("growth 8%", "growth 8% 8% 10%"));
    const again = roundTrip(out, (d) => withYearRate(d, "growth", 2, bp(800)));
    // The list goes back to the one rate it was written with.
    expect(again).toBe(PLAN);
  });

  it("never shortens a list for a change to an earlier rate", () => {
    const text = PLAN.replace("operating-margin 15%", "operating-margin 15% 15% 15%");
    expect(roundTrip(text, (d) => withYearRate(d, "margin", 1, bp(1500)))).toBe(text);
    expect(roundTrip(text, (d) => withYearRate(d, "margin", 0, bp(1600)))).toBe(text.replace("15% 15% 15%", "16% 15% 15%"));
    // Setting the last rate to the one before it trims the repeats.
    expect(withYearRate(read(text).data, "margin", 2, bp(1500)).margin).toEqual([bp(1500)]);
  });

  it("lets growth go negative", () => {
    expect(roundTrip(PLAN, (d) => withYearRate(d, "growth", 0, bp(-200)))).toBe(PLAN.replace("growth 8%", "growth -2%"));
  });

  it("adds a line for an assumption the model leaves out, at the end of the block", () => {
    const text = PLAN.replace("d&a 4% of revenue\n", "");
    const out = roundTrip(text, (d) => ({ ...d, da: bp(300) }));
    expect(out).toBe(text.replace("shares 100,000\n", "shares 100,000\nd&a 3% of revenue\n"));
  });

  it("adds a terminal multiple beside terminal growth", () => {
    const out = roundTrip(PLAN, (d) => ({ ...d, multiple: 800 }));
    expect(out).toContain("shares 100,000\nterminal multiple 8x\n\nshow dcf");
  });

  it("rewrites a linked model's growth list without touching the book", () => {
    const book = 'book "Shop" period 2026-01-01..2026-12-31\n\nJan 2 Owner invests\n  Cash   1,000\n    Owner Capital\n\n';
    const text = book + 'model "Shop DCF" years 2027..2029\nbase-year from book\nrevenue growth 5%\noperating-margin 10%\ntax 20%\nwacc 10%\nterminal growth 2%\n';
    const out = roundTrip(text, (d) => withYearRate(d, "growth", 1, bp(600)));
    expect(out.startsWith(book)).toBe(true);
    expect(out).toContain("revenue growth 5% 6%\n");
  });
});
