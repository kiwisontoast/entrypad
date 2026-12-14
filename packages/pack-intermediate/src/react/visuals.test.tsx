import { applyChanges, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { CashFlow, EntryCards, Equation, Schedule, shownPackVisuals, StatementFlow, TAccount, TrialBalance } from "@entrypad/react";
import type { PackFile, PackVisual } from "@entrypad/react";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intermediatePack } from "../index.js";
import type { ContractInputs } from "../revenue/read.js";
import type { DeferredTaxInputs } from "../tax/read.js";
import { BondSchedule } from "./BondSchedule.js";
import { ContractRevenue } from "./ContractRevenue.js";
import { DeferredTax } from "./DeferredTax.js";
import { LeaseSchedule } from "./LeaseSchedule.js";
import { intermediateVisuals } from "./visuals.js";

beforeAll(() => {
  registerPack(financePack);
  registerPack(intermediatePack);
});
afterAll(() => {
  unregisterPack(intermediatePack.id);
  unregisterPack(financePack.id);
});

const examples = new URL("../../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, examples), "utf8").replace(/\r\n/g, "\n");
const YEAR = read("copperline-fabrication-2027.entrypad");

const fileOf = (text: string): PackFile => {
  const p = parse(text);
  return { book: p.book, models: p.models, settings: p.resolved };
};
const EMPTY = 'book "Empty"\n';
const visuals: Record<string, PackVisual> = intermediateVisuals;

describe("intermediateVisuals, the intermediate pack's show names", () => {
  it("names each visual a show line can ask for, and every one is a visual the pack registers", () => {
    expect(Object.keys(intermediateVisuals)).toEqual(["lease", "bond", "deferred-tax", "contract"]);
    for (const name of Object.keys(intermediateVisuals)) expect(intermediatePack.visuals).toContain(name);
    // None clashes with a finance visual, so a page can offer both packs' visuals together.
    expect(Object.keys(intermediateVisuals).filter((n) => Object.hasOwn(financeVisuals, n))).toEqual([]);
  });

  it("lists what the year book has for each, in text order", () => {
    const file = fileOf(YEAR);
    expect(intermediateVisuals.lease.subjects(file)).toEqual([
      { key: "workshop-on-foundry-road", label: "Workshop on Foundry Road" },
      { key: "flatbed-truck", label: "Flatbed truck" },
    ]);
    expect(intermediateVisuals.bond.subjects(file)).toEqual([{ key: "series-a-notes", label: "Series A notes" }]);
    expect(file.models.map((m) => m.kind)).toEqual(["deferred-tax", "contract", "contract"]);
    expect(intermediateVisuals["deferred-tax"].subjects(file)).toEqual([{ key: "0", label: "Copperline Fabrication" }]);
    expect(intermediateVisuals.contract.subjects(file)).toEqual([
      { key: "1", label: "Dockside gantry" },
      { key: "2", label: "Mill stairs and railings" },
    ]);
    for (const visual of Object.values(visuals)) expect(visual.subjects(fileOf(EMPTY))).toEqual([]);
  });

  it("picks what a show line names, else the nearest block above it, else the first", () => {
    const parsed = parse(YEAR);
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const show = (visual: string, option?: string) => parsed.shows.find((s) => s.visual === visual && (option === undefined || s.options[0] === option));
    expect(intermediateVisuals.lease.pick(file, show("lease", "Flatbed truck"))).toBe("flatbed-truck");
    expect(intermediateVisuals.lease.pick(file, { ...show("lease")!, options: ["FLATBED TRUCK"] })).toBe("flatbed-truck");
    expect(intermediateVisuals.lease.pick(file)).toBe("workshop-on-foundry-road");
    expect(intermediateVisuals.bond.pick(file, show("bond"))).toBe("series-a-notes");
    expect(intermediateVisuals["deferred-tax"].pick(file, show("deferred-tax"))).toBe("0");
    expect(intermediateVisuals.contract.pick(file, show("contract", "Mill stairs and railings"))).toBe("2");
    // A name that matches nothing falls back to the nearest contract above the line.
    expect(intermediateVisuals.contract.pick(file, { ...show("contract", "Mill stairs and railings")!, options: ["Nothing like it"] })).toBe("2");
    expect(intermediateVisuals.contract.pick(file)).toBe("1");
    for (const visual of Object.values(visuals)) expect(visual.pick(fileOf(EMPTY))).toBeUndefined();
  });

  it("draws each subject statically, as the visual itself does", () => {
    const parsed = parse(YEAR);
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const { book, resolved: settings } = parsed;
    const drawn = (name: string, subject: string) => renderToStaticMarkup(visuals[name]!.render({ file, subject, staticRender: true, maxWidth: 720 }));
    expect(drawn("lease", "flatbed-truck")).toBe(renderToStaticMarkup(<LeaseSchedule book={book} settings={settings} lease="flatbed-truck" staticRender maxWidth={720} />));
    expect(drawn("bond", "series-a-notes")).toBe(renderToStaticMarkup(<BondSchedule book={book} settings={settings} bond="series-a-notes" staticRender maxWidth={720} />));
    expect(drawn("deferred-tax", "0")).toBe(
      renderToStaticMarkup(<DeferredTax model={parsed.models[0] as Model<DeferredTaxInputs>} book={book} settings={settings} staticRender maxWidth={720} />),
    );
    expect(drawn("contract", "2")).toBe(
      renderToStaticMarkup(<ContractRevenue model={parsed.models[2] as Model<ContractInputs>} settings={settings} asOf="2027-12-31" staticRender maxWidth={720} />),
    );
    // The year book's goldens: the truck's liability at commencement and the bond's price.
    expect(drawn("lease", "flatbed-truck")).toContain("60,552.29");
    expect(drawn("bond", "series-a-notes")).toContain("191,683.39");
    // With nothing to draw, each draws nothing.
    for (const visual of Object.values(visuals)) expect(renderToStaticMarkup(visual.render({ file: fileOf(EMPTY), staticRender: true }))).toBe("");
  });

  it("writes a block's new inputs back into the text, changing only that value", () => {
    const parsed = parse(YEAR);
    const tax = parsed.models[0] as Model<DeferredTaxInputs>;
    const rate = tax.data.rates[0]!;
    const taxChanges = intermediateVisuals["deferred-tax"].modelChanges!(YEAR, tax, { ...tax.data, rates: [{ ...rate, bp: 2200 }] });
    expect(applyChanges(YEAR, taxChanges)).toBe(YEAR.replace("rate 21%\n", "rate 22%\n"));
    const gantry = parsed.models[1] as Model<ContractInputs>;
    const next: ContractInputs = { ...gantry.data, price: 9_700_000 };
    expect(applyChanges(YEAR, intermediateVisuals.contract.modelChanges!(YEAR, gantry, next))).toBe(YEAR.replace('contract "Dockside gantry" price 96,000', 'contract "Dockside gantry" price 97,000'));
  });

  it("finds the intermediate visuals a file's show lines name, once each, in the order first named", () => {
    expect(shownPackVisuals(parse(YEAR).shows, visuals)).toEqual(["deferred-tax", "contract", "lease", "bond"]);
  });
});

describe("one page of visuals", () => {
  it("never gives two elements the same id, so the editor can draw every core, finance and intermediate visual together", () => {
    const parsed = parse(YEAR);
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const { book } = parsed;
    const page: ReactElement[] = [
      <Equation book={book} maxWidth={720} />,
      <TAccount book={book} maxWidth={720} staticRender />,
      <EntryCards book={book} maxWidth={720} staticRender />,
      <TrialBalance book={book} maxWidth={720} />,
      <StatementFlow book={book} maxWidth={720} staticRender />,
      <CashFlow book={book} settings={parsed.resolved} maxWidth={720} staticRender />,
      <Schedule book={book} settings={parsed.resolved} maxWidth={720} staticRender />,
      ...Object.values(financeVisuals as Record<string, PackVisual>).map((v) => v.render({ file, staticRender: true, maxWidth: 720 })),
      ...Object.values(visuals).map((v) => v.render({ file, staticRender: true, maxWidth: 720 })),
    ];
    const ids = page.flatMap((el) => [...renderToStaticMarkup(el).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
    const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(ids.length).toBeGreaterThan(100);
    expect([...new Set(twice)]).toEqual([]);
  });
});
