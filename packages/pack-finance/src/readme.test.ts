import { readFileSync } from "node:fs";
import { diagnose, diagnoseModels, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { afterAll, describe, expect, it } from "vitest";
import { financePack, formatIrrs, formatYears, loansOf, loanSchedule, projectFigures } from "./index.js";
import type { ProjectInputs } from "./index.js";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const examples = [...readme.matchAll(/^```entrypad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);

registerPack(financePack);
afterAll(() => unregisterPack(financePack.id));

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
    expect(r.shows.map((s) => s.visual)).toEqual(["loan", "npv"]);
    expect(readme).toContain("diagnostics; // []");
  });

  it("gives the loan schedule the README quotes", () => {
    const { book } = parse(examples[0]!);
    const schedule = loanSchedule(loansOf(book)[0]!);
    expect(schedule.payment).toBe(18253);
    expect(schedule.rows[0]).toEqual({ number: 1, date: "2026-02-03", opening: 600000, payment: 18253, interest: 3000, principal: 15253, closing: 584747 });
    expect(readme).toContain("schedule.payment; // 18253, in cents: $182.53 a month");
    expect(readme).toContain('schedule.rows[0]; // { number: 1, date: "2026-02-03", opening: 600000, payment: 18253, interest: 3000, principal: 15253, closing: 584747 }');
  });

  it("gives the project figures the README quotes", () => {
    const { models } = parse(examples[0]!);
    const project = models.find((m) => m.kind === "project") as Model<ProjectInputs>;
    const figures = projectFigures(project.data);
    expect(figures.npv).toBe(71132);
    expect(formatIrrs(figures.irrs)).toBe("9.68%");
    expect(formatYears(figures.payback!, 1)).toBe("3.0");
    expect(formatYears(figures.discountedPayback!, 1)).toBe("3.9");
    expect(readme).toContain("figures.npv; // 71132, in cents");
    expect(readme).toContain('formatIrrs(figures.irrs); // "9.68%"');
    expect(readme).toContain('formatYears(figures.payback!, 1); // "3.0"');
    expect(readme).toContain('formatYears(figures.discountedPayback!, 1); // "3.9"');
  });
});
