import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HILLTOP, RIDGELINE, SUMMIT } from "./samples.js";

const example = (name: string) => readFileSync(new URL(`../../../examples/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** A sample's blocks: everything after the book line that names it. */
const blocks = (sample: string) => sample.split("\n\n").slice(1).map((b) => b.trim());

describe("the managerial samples on the public pages", () => {
  it("are blocks the generators wrote, so the figures they show are the ones the goldens check", () => {
    for (const [sample, file, count] of [
      [RIDGELINE, "cvp.entrypad", 1],
      [HILLTOP, "budgets.entrypad", 2],
      [SUMMIT, "variances.entrypad", 1],
    ] as const) {
      expect(blocks(sample), file).toHaveLength(count);
      for (const b of blocks(sample)) expect(example(file), file).toContain(`\n${b}\n`);
    }
  });
});
