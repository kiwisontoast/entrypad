import { describe, expect, it } from "vitest";
import { accountSuggester, editDistance, matchAccount, suggestAccounts } from "./accounts.js";
import { usGaapIntroChart as chart } from "./charts/usGaapIntro.js";
import { defaultSettings, setSetting } from "./settings.js";
import type { Account } from "./types.js";

const id = (name: string, settings = defaultSettings()) => matchAccount(name, chart, settings)?.id;
const with_ = (key: string, value: boolean) => setSetting(defaultSettings(), key, value);

describe("matchAccount", () => {
  it("matches a full name", () => {
    expect(id("Accounts Receivable")).toBe("accounts-receivable");
    expect(id("Accumulated Depreciation, Equipment")).toBe("accumulated-depreciation-equipment");
  });

  it("ignores case, extra spaces and surrounding spaces by default", () => {
    expect(id("accounts receivable")).toBe("accounts-receivable");
    expect(id("  ACCOUNTS   Receivable ")).toBe("accounts-receivable");
    expect(id("Accounts Receivable")).toBe("accounts-receivable");
  });

  it("matches aliases and ids", () => {
    expect(id("A/R")).toBe("accounts-receivable");
    expect(id("ar")).toBe("accounts-receivable");
    expect(id("Deferred Revenue")).toBe("unearned-revenue");
    expect(id("accounts-receivable")).toBe("accounts-receivable");
  });

  it("returns undefined for an unknown or empty name", () => {
    expect(id("Delivery Vans")).toBeUndefined();
    expect(id("   ")).toBeUndefined();
  });

  it("honours accounts.ignoreCase", () => {
    const s = with_("accounts.ignoreCase", false);
    expect(id("accounts receivable", s)).toBeUndefined();
    expect(id("Accounts Receivable", s)).toBe("accounts-receivable");
    expect(id("A/R", s)).toBe("accounts-receivable");
  });

  it("honours accounts.collapseSpaces", () => {
    const s = with_("accounts.collapseSpaces", false);
    expect(id("Accounts  Receivable", s)).toBeUndefined();
    expect(id("Accounts Receivable", s)).toBe("accounts-receivable");
  });

  it("honours accounts.matchAliases", () => {
    const s = with_("accounts.matchAliases", false);
    expect(id("A/R", s)).toBeUndefined();
    expect(id("Accounts Receivable", s)).toBe("accounts-receivable");
  });

  it("honours accounts.matchIds", () => {
    const s = with_("accounts.matchIds", false);
    expect(id("accounts-receivable", s)).toBeUndefined();
  });

  it("prefers a full name over an alias, and an alias over an id", () => {
    const custom: Account[] = [
      { id: "sales", name: "Sales Revenue", type: "revenue", normal: "credit" },
      { id: "other", name: "Sales", type: "revenue", normal: "credit", aliases: ["sales-revenue"] },
      { id: "sales-revenue", name: "Product Sales", type: "revenue", normal: "credit", aliases: ["Sales"] },
    ];
    expect(matchAccount("Sales", custom)?.id).toBe("other");
    expect(matchAccount("sales-revenue", custom)?.id).toBe("other");
  });

  it("works with a chart it has not seen before", () => {
    const custom: Account[] = [{ id: "vans", name: "Delivery Vans", type: "asset", normal: "debit" }];
    expect(matchAccount("delivery vans", custom)?.id).toBe("vans");
    expect(matchAccount("Cash", custom)).toBeUndefined();
  });
});

describe("editDistance", () => {
  it("counts insertions, deletions, substitutions and neighbouring swaps as one edit each", () => {
    expect(editDistance("cash", "cash")).toBe(0);
    expect(editDistance("cash", "cashe")).toBe(1);
    expect(editDistance("cash", "csh")).toBe(1);
    expect(editDistance("cash", "kash")).toBe(1);
    expect(editDistance("receivable", "recievable")).toBe(1);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("kitten", "sitting")).toBe(3);
  });

  it("with a cap, is exact up to the cap and one more than the cap beyond it", () => {
    const r = random(7);
    const word = () => Array.from({ length: Math.floor(r() * 14) }, () => "abcd"[Math.floor(r() * 4)]).join("");
    for (let n = 0; n < 3000; n++) {
      const a = word();
      const b = r() < 0.5 ? word() : mutate(a, r);
      const full = editDistance(a, b);
      for (const max of [0, 1, 2, 3, 5, 8, 20]) expect(editDistance(a, b, max), `${a} ${b} ${max}`).toBe(Math.min(full, max + 1));
    }
  });

  it("with a cap, compares very long strings quickly", () => {
    const long = "b".repeat(20_000);
    const start = performance.now();
    expect(editDistance("a".repeat(20_000), long, 3)).toBe(4);
    expect(editDistance(`${long}x`, `x${long}`, 3)).toBe(2);
    expect(editDistance("a".repeat(5), long, 3)).toBe(4);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

/** A small seeded generator (mulberry32), so the property tests repeat exactly. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One to three typing slips: a dropped, doubled, changed or swapped character. */
function mutate(text: string, r: () => number): string {
  let t = text;
  for (let n = 1 + Math.floor(r() * 3); n > 0; n--) {
    const at = Math.floor(r() * (t.length + 1));
    const kind = Math.floor(r() * 4);
    if (kind === 0) t = t.slice(0, at) + t.slice(at + 1);
    else if (kind === 1) t = t.slice(0, at) + (t[at] ?? "e") + t.slice(at);
    else if (kind === 2) t = t.slice(0, at) + "xeaio"[Math.floor(r() * 5)] + t.slice(at + 1);
    else if (at + 1 < t.length) t = t.slice(0, at) + t[at + 1] + t[at] + t.slice(at + 2);
  }
  return t;
}

/** Suggestions as they were worked out before the cap, kept to show the cap changes none of them. */
function uncappedSuggestions(name: string, accounts: readonly Account[], limit = 3): Account[] {
  const loose = (text: string) => text.trim().replace(/[\s ]+/g, " ").toLowerCase();
  const score = (query: string, candidate: string) => {
    const distance = editDistance(query, candidate);
    if (query.length >= 3) {
      const at = candidate.indexOf(query);
      const before = candidate[at - 1];
      const after = candidate[at + query.length];
      const wholeWords = at >= 0 && (at === 0 || !/[a-z0-9]/.test(before!)) && (after === undefined || !/[a-z0-9]/.test(after));
      if (wholeWords) return Math.min(distance, 1.5);
    }
    return distance;
  };
  const query = loose(name);
  if (!query) return [];
  const max = Math.max(2, Math.ceil(query.length * 0.4));
  const ranked: { account: Account; score: number; order: number }[] = [];
  accounts.forEach((account, order) => {
    let best = Infinity;
    for (const text of [account.name, ...(account.aliases ?? [])]) best = Math.min(best, score(query, loose(text)));
    if (best <= max) ranked.push({ account, score: best, order });
  });
  ranked.sort((a, b) => a.score - b.score || a.order - b.order);
  return ranked.slice(0, limit).map((r) => r.account);
}

describe("suggestAccounts", () => {
  const names = (q: string) => suggestAccounts(q, chart).map((a) => a.name);

  it("puts the closest typo match first", () => {
    expect(names("Acounts Recievable")[0]).toBe("Accounts Receivable");
    expect(names("Rent Expence")[0]).toBe("Rent Expense");
    expect(names("Depreciation Expenses")[0]).toBe("Depreciation Expense");
    expect(names("cahs")[0]).toBe("Cash");
  });

  it("matches aliases as well as names", () => {
    expect(names("A/RR")[0]).toBe("Accounts Receivable");
  });

  it("suggests the longer names that contain what was typed", () => {
    expect(names("Accumulated Depreciation")).toEqual([
      "Accumulated Depreciation, Buildings",
      "Accumulated Depreciation, Equipment",
    ]);
  });

  it("returns at most three, each account once", () => {
    const hits = suggestAccounts("Payable", chart);
    expect(hits.length).toBeLessThanOrEqual(3);
    expect(new Set(hits.map((a) => a.id)).size).toBe(hits.length);
    expect(suggestAccounts("Payable", chart, 5).length).toBe(5);
  });

  it("suggests nothing for a name far from every account", () => {
    expect(names("Delivery Vans")).toEqual([]);
    expect(names("")).toEqual([]);
  });

  it("suggests what a full comparison with every name and alias would, for typos, parts and odd names", () => {
    const r = random(11);
    const texts = chart.flatMap((a) => [a.name, ...(a.aliases ?? [])]);
    const queries = [
      ...texts.flatMap((t) => Array.from({ length: 6 }, () => mutate(t, r))),
      ...texts.flatMap((t) => t.split(/[ ,]+/)),
      ...texts.map((t) => `${t} ${mutate(t, r)}`),
      "Delivery Vans",
      "Cash at Bank",
      "Payable",
      "Accumulated Depreciation",
    ];
    for (const query of queries) {
      const ids = (accounts: Account[]) => accounts.map((a) => a.id);
      expect(ids(suggestAccounts(query, chart)), query).toEqual(ids(uncappedSuggestions(query, chart)));
      expect(ids(suggestAccounts(query, chart, 6)), query).toEqual(ids(uncappedSuggestions(query, chart, 6)));
    }
  });

  it("suggests nothing for a name over 100 characters", () => {
    const named = (length: number): Account => ({
      id: `long-${length}`,
      name: `Accounts Receivable, ${"a".repeat(length - 21)}`,
      type: "asset",
      normal: "debit",
    });
    const longChart = [...chart, named(100), named(101)];
    const typo = (account: Account) => account.name.replace("Receivable", "Recievable");
    expect(suggestAccounts(typo(named(100)), longChart).map((a) => a.id)).toEqual(["long-100", "long-101"]);
    expect(suggestAccounts(typo(named(101)), longChart)).toEqual([]);
    // Spaces around the name don't count towards the limit.
    expect(names(`Accounts Recievable${" ".repeat(200)}`)[0]).toBe("Accounts Receivable");
  });

  it("stays quick when the chart has a very long name or alias", () => {
    const huge: Account[] = [
      ...chart,
      { id: "x", name: "X", type: "asset", normal: "debit", aliases: ["b".repeat(20_000)] },
      { id: "y", name: `Cash ${"c".repeat(20_000)}`, type: "asset", normal: "debit" },
    ];
    const start = performance.now();
    for (let n = 0; n < 200; n++) suggestAccounts(`${"a".repeat(90)}${n}`, huge);
    expect(suggestAccounts("Csah", huge).map((a) => a.id)).toEqual(["cash"]);
    expect(suggestAccounts("cash", huge).map((a) => a.id)).toContain("y");
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

/**
 * Milliseconds the work takes: the quickest of up to three runs, stopping at
 * the first under `limit`. One run slowed by whatever else a busy machine is
 * doing says little; the work these tests guard against is slower on every
 * run, by far more than the bound allows.
 */
function quickest(limit: number, work: () => void): number {
  let best = Infinity;
  for (let run = 0; run < 3 && best >= limit; run++) {
    const start = performance.now();
    work();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe("accountSuggester", () => {
  it("suggests what suggestAccounts does, working out each name once", () => {
    const suggest = accountSuggester(chart);
    for (const name of ["Acounts Recievable", "cahs", "Accumulated Depreciation", "Delivery Vans"]) {
      expect(suggest(name)).toEqual(suggestAccounts(name, chart));
      expect(suggest(name)).toBe(suggest(name));
    }
  });

  it("stops suggesting once its work runs out, and stays quick however many names it is given", () => {
    const sparing = accountSuggester(chart, 3, 10_000);
    expect(sparing("Rent Expence").map((a) => a.name)).toEqual(["Rent Expense"]);
    for (let n = 0; n < 100; n++) sparing(`Rent Expence ${n}`);
    expect(sparing("cahs")).toEqual([]);

    const similar: Account[] = Array.from({ length: 2_000 }, (_, n) => ({
      id: `a${n}`,
      name: `${"a".repeat(94)}${String(n).padStart(6, "0")}`,
      type: "asset",
      normal: "debit",
    }));
    // A suggester of its own each run, since a suggester keeps what it has worked out.
    const took = quickest(3000, () => {
      const suggest = accountSuggester(similar);
      for (let n = 0; n < 2_000; n++) suggest(`b${"a".repeat(93)}${String(500_000 + n).padStart(6, "0")}`);
    });
    expect(took).toBeLessThan(3000);
  });
});
