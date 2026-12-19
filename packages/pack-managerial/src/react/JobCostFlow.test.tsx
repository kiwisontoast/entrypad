import { readFileSync } from "node:fs";
import { parse, registerPack, unregisterPack } from "@entrypad/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it } from "vitest";
import { managerialPack } from "../index.js";
import { JobCostFlow } from "./index.js";

registerPack(managerialPack);
afterAll(() => unregisterPack(managerialPack.id));

const example = (name: string) => readFileSync(new URL(`../../../../examples/${name}.entrypad`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("JobCostFlow", () => {
  it("renders as plain SVG on a server, with the jobs' and the book's figures and no handles", () => {
    const r = parse(example("cedar-and-pine-cabinetry"));
    const html = renderToStaticMarkup(<JobCostFlow book={r.book} models={r.models} settings={r.resolved} staticRender />);
    expect(html).toContain('aria-label="Job costs, Cedar &amp; Pine Cabinetry"');
    expect(html).toContain("Cedar &amp; Pine Cabinetry: job costs");
    expect(html).toContain("At Mar 31, 2027 · Overhead $30.00 per labor hour");
    for (const figure of ["6,400", "14,880", "23,700", "15,000", "14,280"]) expect(html).toContain(`>${figure}<`);
    expect(html).toContain("Underapplied 720");
    expect(html).toContain("Closed to Cost of Goods Sold: 720");
    expect(html).toContain("In the book: Manufacturing Overhead is closed");
    expect(html).toContain("Agrees with the book");
    expect(html).toContain(">J-303<");
    expect(html).not.toContain("data-entrypad-handle");
    expect(html).not.toMatch(/dragology/i);
  });

  it("shows cents when a figure has them, and a prorated disposal's shares", () => {
    const r = parse(example("millrace-machine-works"));
    const html = renderToStaticMarkup(<JobCostFlow book={r.book} models={r.models} settings={r.resolved} staticRender />);
    expect(html).toContain("$33.33 per machine hour");
    expect(html).toContain(">3,433.33<");
    expect(html).toContain("Overapplied 33.33");
    expect(html).toContain("Prorated on applied overhead: WIP (6.74), FG (9.93), COGS (16.66)");
  });

  it("draws the difference where a book doesn't follow its jobs", () => {
    const text = example("cedar-and-pine-cabinetry");
    const at = text.indexOf("\nMar 28 J-302 finished");
    const r = parse(text.slice(0, at) + text.slice(text.indexOf("\n\n", at + 1)));
    const html = renderToStaticMarkup(<JobCostFlow book={r.book} models={r.models} settings={r.resolved} showDiagnostics staticRender />);
    expect(html).toContain("Differs by 14,880");
    // In a darker shade of the warning colour than squiggles use, so the words read at 4.5:1 on the canvas (5.1:1).
    expect(html).toMatch(/fill="#9a5b00"[^>]*>Differs by 14,880</);
    expect(html).toContain('data-code="job-wip-mismatch"');
    expect(html).toContain('data-code="job-finished-goods-mismatch"');
  });

  it("fits a phone, with short column names", () => {
    const r = parse(example("brightwater-signs"));
    const html = renderToStaticMarkup(<JobCostFlow book={r.book} models={r.models} settings={r.resolved} maxWidth={360} staticRender />);
    expect(html).toContain('width="360"');
    expect(html).toContain(">WIP<");
    expect(html).toContain(">COGS<");
    expect(html).toContain("150% of labor cost");
  });

  it("says why when there is nothing to draw", () => {
    const none = parse('book "Shop"');
    expect(renderToStaticMarkup(<JobCostFlow book={none.book} models={none.models} staticRender />)).toContain("No job costs to draw");
    const rateOnly = parse('book "Shop"\n\noverhead-rate "P" 30 per labor-hour');
    expect(renderToStaticMarkup(<JobCostFlow book={rateOnly.book} models={rateOnly.models} staticRender />)).toContain("No jobs to draw");
    const broken = parse('book "Shop"\n\noverhead-rate "P" 30 per labor-hour\n\njob "A"\n  Mar 2  materials lots');
    expect(renderToStaticMarkup(<JobCostFlow book={broken.book} models={broken.models} staticRender />)).toContain("until the lines flagged in the text are fixed");
  });

  it("draws thirty jobs quickly enough to drag", () => {
    const jobs = Array.from({ length: 30 }, (_, i) => `job "J-${i + 1}"\n  Mar ${(i % 28) + 1}  materials 1,000\n  Mar 28  labor 500 hours 20${i % 3 ? "\n  Mar 29  finished" : ""}${i % 3 === 2 ? "\n  Mar 30  sold" : ""}`);
    const r = parse(['book "Big Shop" period 2027-03-01..2027-03-31', "", 'overhead-rate "Plant" 30 per labor-hour', "", ...jobs.flatMap((j) => [j, ""])].join("\n"));
    expect(r.diagnostics).toEqual([]);
    const started = performance.now();
    const html = renderToStaticMarkup(<JobCostFlow book={r.book} models={r.models} settings={r.resolved} staticRender />);
    // A loose bound for a loaded machine; the browser test counts renders while dragging.
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(html).toContain(">J-30<");
  });
});
