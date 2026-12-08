import { parse, registerPack, resolveSettings, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import type { ProjectInputs } from "../project/read.js";
import { ProjectCashFlows } from "./ProjectCashFlows.js";

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

const project = (text: string) => parse(text).models.find((m): m is Model<ProjectInputs> => m.kind === "project")!;
const OVEN = 'project "Second oven" rate 9%\n  2026  -48,000\n  2027   14,000\n  2028   16,000\n  2029   18,000\n  2030   12,000\n';

describe("ProjectCashFlows, drawn statically", () => {
  it("draws the figures, bars, profile and table as plain SVG", () => {
    const html = renderToStaticMarkup(<ProjectCashFlows model={project(OVEN)} staticRender />);
    expect(html).toContain('aria-label="Net present value, Second oven"');
    for (const text of ["711.32", "9.68%", "3.0 years", "3.9 years", "IRR 9.68%", "(48,000)", "8,501.10"]) expect(html).toContain(text);
    expect(html).not.toMatch(/dragology|data-entrypad-handle|role="slider"/);
  });

  it("follows the payback places setting", () => {
    const settings = resolveSettings({ project: { paybackDecimals: 3 } }).settings;
    const html = renderToStaticMarkup(<ProjectCashFlows model={project(OVEN)} settings={settings} staticRender />);
    expect(html).toContain("3.000 years");
    expect(html).toContain("3.916 years");
  });

  it("says when there is no IRR or payback, and draws no IRR marker", () => {
    const html = renderToStaticMarkup(<ProjectCashFlows model={project('project "Cafe" rate 10%\n  2026 -60,000\n  2027 1,000\n  2028 1,000\n')} staticRender />);
    expect(html).toContain("Never");
    const none = renderToStaticMarkup(<ProjectCashFlows model={project('project "License" rate 12%\n  2026 -1,000\n  2027 20,000\n')} staticRender />);
    expect(none).toContain(">None<");
    expect(none).not.toContain('id="npv-irr-0"');
  });

  it("says when NPV and the present values are too large to show, rather than failing", () => {
    const flows = Array.from({ length: 30 }, (_, i) => `  ${2026 + i}  ${i ? "4,000" : "-50,000"}`).join("\n");
    const html = renderToStaticMarkup(<ProjectCashFlows model={project(`project "Long lease" rate -90%\n${flows}\n`)} showDiagnostics staticRender />);
    expect(html).toContain("Too large to show");
    expect(html).toContain("At -90%, NPV comes to more than $90,071,992,547,409.91, the most Entrypad can show");
    expect(html).not.toMatch(/NaN|Infinity/);
  });

  it("draws a squiggle for the project's findings only when asked", () => {
    const quarry = project('project "Quarry" rate 8%\n  2026 -50,000\n  2027 40,000\n  2028 40,000\n  2029 -20,000\n');
    expect(renderToStaticMarkup(<ProjectCashFlows model={quarry} staticRender />)).not.toContain("dx-project");
    const html = renderToStaticMarkup(<ProjectCashFlows model={quarry} showDiagnostics staticRender />);
    expect(html).toContain('id="dx-project"');
    expect(html).toContain("NPV is zero at 2 rates (-58.32%, 18.98%)");
    expect(html).toContain('id="npv-irr-1"');
  });
});
