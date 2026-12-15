import { describe, expect, it } from "vitest";
import { fixedLines, textWidth, wrapLines } from "@entrypad/react/pack-kit";

// The text helpers of @entrypad/react/pack-kit, tested here since that package has no test runner of its own.
describe("pack-kit text widths and wrapping", () => {
  it("errs on the wide side of the typeface's real widths", () => {
    // Widths Chrome gives in Source Sans 3 at 10.5 px.
    for (const [text, real] of [
      ["Tax 31,133", 45.7],
      ["31,133", 28.7],
      ["1,031,133", 41.8],
      ["(31,133)", 35.1],
      ["21.00%", 32.1],
      ["Operating lease: 60 monthly payments from 4,500.00, rising 3% a year, in advance from Jan 1, 2027, at 6%", 457.9],
    ] as const) {
      expect(textWidth(text, 10.5), text).toBeGreaterThanOrEqual(real);
      expect(textWidth(text, 10.5), text).toBeLessThan(real * 1.15);
    }
  });

  it("wraps at spaces to fit the room, keeping every word", () => {
    const text = "Operating lease: 60 monthly payments from 4,500.00, rising 3% a year, in advance from Jan 1, 2027, at 6%";
    const lines = wrapLines(text, 288, 10.5);
    expect(lines).toHaveLength(2);
    expect(lines.join(" ")).toBe(text);
    for (const line of lines) expect(textWidth(line, 10.5)).toBeLessThanOrEqual(288);
    expect(wrapLines(text, 1000, 12)).toEqual([text]);
    // A word wider than the room still gets a line of its own.
    expect(wrapLines("a 1,234,567,890 b", 20, 12)).toEqual(["a", "1,234,567,890", "b"]);
  });

  it("gives a fixed number of lines, running on in the last line it may use", () => {
    const text = "Operating lease: 60 monthly payments from 4,500.00, rising 3% a year, in advance from Jan 1, 2027, at 6%";
    const [first, second] = wrapLines(text, 288, 10.5);
    expect(fixedLines(text, 288, 10.5, 2, 3)).toEqual([first, second, ""]);
    expect(fixedLines(text, 288, 10.5, 1, 3)).toEqual([text, "", ""]);
    expect(fixedLines(text, 1000, 12, 2)).toEqual([text, ""]);
  });
});
