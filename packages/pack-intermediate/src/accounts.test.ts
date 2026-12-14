import { isGroupFor, matchAccount, usGaapIntroChart } from "@entrypad/core";
import { describe, expect, it } from "vitest";
import { intermediateAccounts } from "./accounts.js";
import { intermediatePack } from "./index.js";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const namesOf = (a: { name: string; aliases?: string[] }) => [a.name, ...(a.aliases ?? [])].map(norm);

/** The pack's accounts as an accountant would set them up: name, type and statement group. */
const EXPECTED: [string, string, string][] = [
  ["Operating Lease Right-of-Use Asset", "asset", "other-assets"],
  ["Finance Lease Right-of-Use Asset", "asset", "property-plant-equipment"],
  ["Operating Lease Liability", "liability", "long-term-liabilities"],
  ["Finance Lease Liability", "liability", "long-term-liabilities"],
  ["Operating Lease Cost", "expense", "operating-expenses"],
  ["Amortization Expense", "expense", "operating-expenses"],
  ["Discount on Bonds Payable", "liability", "long-term-liabilities"],
  ["Premium on Bonds Payable", "liability", "long-term-liabilities"],
  ["Gain on Extinguishment of Debt", "revenue", "other-revenue"],
  ["Loss on Extinguishment of Debt", "expense", "other-expenses"],
  ["Deferred Tax Asset", "asset", "other-assets"],
  ["Valuation Allowance for Deferred Tax Assets", "asset", "other-assets"],
  ["Deferred Tax Liability", "liability", "long-term-liabilities"],
  ["Contract Asset", "asset", "current-assets"],
  ["Contract Liability", "liability", "current-liabilities"],
];

describe("the intermediate pack's accounts", () => {
  it("are the accounts above, with their types and groups", () => {
    expect(intermediateAccounts.map((a) => [a.name, a.type, a.group])).toEqual(EXPECTED);
  });

  it("reach the pack through its parts, all of them once", () => {
    expect(intermediatePack.accounts).toEqual(intermediateAccounts);
  });

  it("each have a group that suits their type", () => {
    for (const a of intermediateAccounts) expect(isGroupFor(a.type, a.group), a.name).toBe(true);
  });

  it("take no id, name or alias that core's chart or another of them uses", () => {
    const ids = [...usGaapIntroChart, ...intermediateAccounts].map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    const names = [...usGaapIntroChart, ...intermediateAccounts].flatMap(namesOf);
    expect(new Set(names).size).toBe(names.length);
    for (const a of intermediateAccounts) expect(a.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it("have the normal side of their type, or the opposite one when they are contra accounts of an account of the same type", () => {
    const chart = [...usGaapIntroChart, ...intermediateAccounts];
    for (const a of intermediateAccounts) {
      const usual = a.type === "asset" || a.type === "expense" ? "debit" : "credit";
      if (a.contraOf === undefined) {
        expect(a.normal, a.name).toBe(usual);
        continue;
      }
      const parent = chart.find((p) => p.id === a.contraOf);
      expect(parent, a.name).toBeDefined();
      expect(parent!.type, a.name).toBe(a.type);
      expect(a.normal, a.name).not.toBe(parent!.normal);
    }
    expect(intermediateAccounts.find((a) => a.name === "Discount on Bonds Payable")?.contraOf).toBe("bonds-payable");
    expect(intermediateAccounts.find((a) => a.name === "Valuation Allowance for Deferred Tax Assets")?.contraOf).toBe("deferred-tax-asset");
  });

  it("are found by name and alias once they join the chart", () => {
    const chart = [...usGaapIntroChart, ...intermediateAccounts];
    for (const a of intermediateAccounts) {
      for (const name of [a.name, ...(a.aliases ?? [])]) expect(matchAccount(name, chart)?.id, name).toBe(a.id);
    }
    expect(matchAccount("lease expense", chart)?.id).toBe("operating-lease-cost");
    expect(matchAccount("Valuation Allowance", chart)?.id).toBe("valuation-allowance-for-deferred-tax-assets");
  });
});
