import { readFileSync } from "node:fs";
import { diagnose, diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import {
  bondSchedule,
  bondsOf,
  contractFigures,
  deferredTax,
  effectiveRate,
  formatRatio,
  formatShare,
  intermediatePack,
  leaseSchedule,
  leaseSettings,
  leasesOf,
  revenueSettings,
} from "./index.js";
import type { ContractInputs, DeferredTaxInputs } from "./index.js";
import { intermediateVisuals } from "./react/index.js";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
const examples = [...readme.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);

/** En dash and em dash, built from char codes so this file contains neither. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

registerPack(intermediatePack);
afterAll(() => unregisterPack(intermediatePack.id));

/** The package README's example, checked against what the pack makes of it, figure by figure. */
describe("README.md", () => {
  it("has the one example these tests expect", () => {
    expect(examples).toHaveLength(1);
  });

  it("reads the example with no findings at all", () => {
    const r = parse(examples[0]!);
    expect(r.diagnostics).toEqual([]);
    expect(diagnose(r.book, r.resolved)).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
    expect(r.shows.map((s) => s.visual)).toEqual(["lease", "bond", "deferred-tax", "contract"]);
    expect(readme).toContain("diagnostics; // []");
  });

  it("gives the lease figures the README quotes", () => {
    const { book, resolved } = parse(examples[0]!);
    const lease = leaseSchedule(leasesOf(book)[0]!, leaseSettings(resolved));
    expect(lease.type).toBe("finance");
    expect(lease.classification.stated).toBeUndefined();
    expect(formatShare(lease.classification.term!)).toBe("83.33%");
    expect(formatShare(lease.classification.presentValue!)).toBe("96.52%");
    expect(lease.liability).toBe(372593);
    expect(lease.rightOfUse).toBe(482593);
    expect(lease.rows[0]!.interest).toBe(26082);
    expect(readme).toContain('lease.type; // "finance"');
    expect(readme).toContain('formatShare(lease.classification.term!); // "83.33%" of the van\'s life');
    expect(readme).toContain('formatShare(lease.classification.presentValue!); // "96.52%" of its fair value');
    expect(readme).toContain("lease.liability; // 372593, in cents: $3,725.93");
    expect(readme).toContain("lease.rightOfUse; // 482593");
    expect(readme).toContain("lease.rows[0]!.interest; // 26082, the first year's interest");
  });

  it("gives the bond figures the README quotes", () => {
    const { book } = parse(examples[0]!);
    const bonds = bondSchedule(bondsOf(book)[0]!)!;
    expect(bonds.price).toBe(9227827);
    expect(bonds.bond.face - bonds.price).toBe(772173);
    expect(bonds.rows[0]!.interest).toBe(461391);
    expect(bonds.rows[0]!.date).toBe("2026-07-01");
    expect(readme).toContain("bonds.price; // 9227827: $92,278.27, a discount of $7,721.73");
    expect(readme).toContain("bonds.rows[0]!.interest; // 461391, interest expense to the first coupon");
  });

  it("gives the deferred tax figures the README quotes", () => {
    const { book, models, resolved } = parse(examples[0]!);
    const tax = models.find((m) => m.kind === "deferred-tax") as Model<DeferredTaxInputs>;
    const year = deferredTax(tax.data, book, resolved).years[0]!;
    expect(year.year).toBe(2026);
    expect(year.current).toBe(2310000);
    expect(year.liability).toBe(2130000);
    expect(formatRatio(effectiveRate(year))).toBe("22.20%");
    expect(readme).toContain("year.current; // 2310000, 2026's current tax");
    expect(readme).toContain("year.liability; // 2130000, the deferred tax liability at the end of 2026");
    expect(readme).toContain('formatRatio(effectiveRate(year)); // "22.20%"');
  });

  it("gives the contract figures the README quotes", () => {
    const { models, resolved } = parse(examples[0]!);
    const contract = models.find((m) => m.kind === "contract") as Model<ContractInputs>;
    const figures = contractFigures(contract.data, revenueSettings(resolved));
    expect(figures.tp.variables.map((v) => [v.method, v.included])).toEqual([["expected-value", 4750000]]);
    expect(figures.tp.total).toBe(14750000);
    const end = figures.at("2026-12-31");
    expect([end.revenue, end.billed, end.contractLiability]).toEqual([4425000, 5000000, 575000]);
    expect(readme).toContain("figures.tp.total; // 14750000: the price and the bonus's expected value");
    expect(readme).toContain('figures.at("2026-12-31").contractLiability; // 575000: $44,250.00 earned, $50,000.00 billed');
  });

  it("lists every setting a file can carry and every check, and only those", () => {
    const table = readme.slice(readme.indexOf("## Settings and checks"), readme.indexOf("## Visuals"));
    const rows = [...table.matchAll(/^\| (?:Leases|Bonds|Deferred tax|Contracts) \| (.*) \| (.*) \|$/gm)];
    expect(rows).toHaveLength(4);
    const codes = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort();
    const fileKeys = (intermediatePack.settings ?? []).filter((s) => s.scope === "file").map((s) => s.key);
    expect(rows.flatMap((r) => codes(r[1]!)).sort()).toEqual([...fileKeys].sort());
    expect(rows.flatMap((r) => codes(r[2]!)).sort()).toEqual((intermediatePack.checks ?? []).map((c) => c.code).sort());
    expect(table).toContain("`display.leaseGrain` is an app setting");
  });

  it("names every visual by the show name intermediateVisuals uses", () => {
    for (const name of Object.keys(intermediateVisuals)) expect(readme).toContain(`\`show ${name}\``);
    expect(Object.keys(intermediateVisuals)).toEqual(["lease", "bond", "deferred-tax", "contract"]);
  });

  it("uses no dashes the project style rules out, in the README or the changelog", () => {
    expect(readme).not.toMatch(DASHES);
    expect(changelog).not.toMatch(DASHES);
  });
});
