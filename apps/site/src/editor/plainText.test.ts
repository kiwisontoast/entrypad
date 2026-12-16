import { describe, expect, it } from "vitest";
import { smallestChange } from "./plainText.js";

const apply = (s: string, c: { from: number; to: number; insert: string }) => s.slice(0, c.from) + c.insert + s.slice(c.to);

describe("smallestChange", () => {
  it("finds a typed character, a deletion and a replacement", () => {
    expect(smallestChange("Cash 10", "Cash 100")).toEqual({ from: 7, to: 7, insert: "0" });
    expect(smallestChange("Cash 100", "Cash 10")).toEqual({ from: 7, to: 8, insert: "" });
    expect(smallestChange("Cash 100", "Cash 250")).toEqual({ from: 5, to: 7, insert: "25" });
  });

  it("handles repeated characters and whole replacements", () => {
    for (const [a, b] of [
      ["aaa", "aaaa"],
      ["aaaa", "aa"],
      ["", "Jan 1"],
      ["Jan 1", ""],
      ["abc", "xyz"],
    ]) {
      expect(apply(a!, smallestChange(a!, b!))).toBe(b);
    }
  });
});
