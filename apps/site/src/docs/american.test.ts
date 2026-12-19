import { describe, expect, it } from "vitest";
import { britishLeft, toAmerican } from "./american.js";

const words = (text: string) => toAmerican(text).split(" ");

describe("toAmerican", () => {
  it("changes -ise verbs to -ize, in every form", () => {
    expect(words("journalise recognised summarise categorised minimise amortisation capitalising theorise visualisations")).toEqual([
      "journalize", "recognized", "summarize", "categorized", "minimize", "amortization", "capitalizing", "theorize", "visualizations",
    ]);
  });

  it("leaves names and words that aren't -ise verbs alone", () => {
    const same = "Sunrise sunrises crises uprising arising rising otherwise enterprise surprising advertising exercise expertise franchise merchandise premises promised disguised liaise raised appraisal";
    expect(toAmerican(same)).toBe(same);
    expect(toAmerican("Sunrise Bakery")).toBe("Sunrise Bakery");
  });

  it("spells the verb practise as practice", () => {
    expect(words("practise practised practises practising Practise")).toEqual(["practice", "practiced", "practices", "practicing", "Practice"]);
  });

  it("drops the u from -our words, with their prefixes and suffixes", () => {
    expect(words("neighbouring favourable unfavourable colourful honoured behavioural labourers favourite Colours")).toEqual([
      "neighboring", "favorable", "unfavorable", "colorful", "honored", "behavioral", "laborers", "favorite", "Colors",
    ]);
  });

  it("leaves -our words that are the same in American English alone", () => {
    const same = "hour hours four your yourself tour tourist pouring downpour contour detour journal flourish glamour";
    expect(toAmerican(same)).toBe(same);
  });

  it("changes the catalogue family", () => {
    expect(words("catalogue catalogued catalogues cataloguing")).toEqual(["catalog", "cataloged", "catalogs", "cataloging"]);
  });

  it("writes dates month first", () => {
    expect(toAmerican("On 9 November 2026, and again on 3 January.")).toBe("On November 9, 2026, and again on January 3.");
  });

  it("writes a table's short dates month first, and leaves a short month without a year alone", () => {
    expect(toAmerican("| 1 | 3 Feb 2026 | 6,000.00 |\n| 9 | 1 Jul 2030 | 3 Sept 2031 |")).toBe("| 1 | Feb 3, 2026 | 6,000.00 |\n| 9 | Jul 1, 2030 | Sept 3, 2031 |");
    expect(toAmerican("Step 2 Mar")).toBe("Step 2 Mar");
  });

  it("leaves code, inline code and link targets as written", () => {
    const md = "The colour of `colour` [behaviour](#behaviour)\n```\ncolour\n```";
    expect(toAmerican(md)).toBe("The color of `colour` [behavior](#behaviour)\n```\ncolour\n```");
  });
});

describe("britishLeft", () => {
  it("finds the British spellings the converter changes, in any form", () => {
    expect(britishLeft("neighbouring favourable unfavourable colourful honoured catalogued practise summarised").sort()).toEqual(
      ["catalogued", "colourful", "favourable", "honoured", "neighbouring", "practise", "summarised", "unfavourable"].sort(),
    );
  });

  it("finds -our words the converter doesn't know", () => {
    expect(britishLeft("a clangour of bells")).toEqual(["clangour"]);
  });

  it("passes American text and words that are the same in both", () => {
    expect(britishLeft("Sunrise crises uprising practice hours tourist downpour enterprise otherwise color neighboring")).toEqual([]);
  });

  it("finds dates still written day first, long or short", () => {
    expect(britishLeft("Paid on 3 Feb 2026 and 9 November, due 1 July 2026.")).toEqual(["3 Feb 2026", "9 November", "1 July"]);
    expect(britishLeft("Paid on Feb 3, 2026 and November 9, due July 1, 2026; step 2 Mar.")).toEqual([]);
  });

  it("passes anything toAmerican has converted", () => {
    const text = "The bakery's colourful, neighbouring ledgers were catalogued and recognised. Practise journalising; it's favourable behaviour.";
    expect(britishLeft(toAmerican(text))).toEqual([]);
  });
});
