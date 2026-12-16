// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { errorLines, fitWidth, lineOf, MAX_WIDTH, MIN_WIDTH } from "../src/block.js";
import EntrypadPlugin from "../src/main.js";
import type { MarkdownPostProcessorContext } from "obsidian";
import { Plugin, Section } from "./obsidian.js";

const opening = `Jan 1  Owner invests cash
  Cash                    10,000
      Common Stock                 10,000

Jan 3  Buy equipment for cash
  Equipment                4,000
      Cash                          4,000
`;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const plugins: EntrypadPlugin[] = [];
afterEach(async () => {
  await act(async () => plugins.splice(0).forEach((p) => p.unload()));
  document.body.replaceChildren();
});

async function loadPlugin() {
  const plugin = new EntrypadPlugin({} as never, {} as never);
  plugins.push(plugin);
  await act(async () => plugin.load());
  return plugin;
}

/** Runs the plugin's processor the way Obsidian does for one fenced block. */
async function render(plugin: EntrypadPlugin, source: string, section = new Section()) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const processor = (plugin as unknown as Plugin).processors.get("entrypad")!;
  await act(async () => processor(source, el, section as unknown as MarkdownPostProcessorContext));
  return { el, section };
}

const visualsIn = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>(".entrypad-visual")).map((v) => v.dataset.visual);

describe("the code block processor", () => {
  it("registers for entrypad fences when the plugin loads", async () => {
    const plugin = await loadPlugin();
    expect([...(plugin as unknown as Plugin).processors.keys()]).toEqual(["entrypad"]);
  });

  it("draws T-accounts when a block names no visual", async () => {
    const { el } = await render(await loadPlugin(), opening);
    expect(el.classList.contains("entrypad-block")).toBe(true);
    expect(visualsIn(el)).toEqual(["t-accounts"]);
    expect(el.querySelector("svg")).not.toBeNull();
    expect(el.textContent).toContain("Equipment");
  });

  it("draws the visuals the show lines name, in their order", async () => {
    const { el } = await render(await loadPlugin(), `${opening}\nshow equation\nshow entry-cards\nshow trial-balance\n`);
    expect(visualsIn(el)).toEqual(["equation", "entry-cards", "trial-balance"]);
    expect(el.querySelectorAll("svg").length).toBeGreaterThanOrEqual(3);
  });

  it("reads the finance pack's blocks and draws its visuals by show name", async () => {
    const project = `project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv
`;
    const { el } = await render(await loadPlugin(), project);
    expect(visualsIn(el)).toEqual(["npv"]);
    expect(el.querySelector("svg")).not.toBeNull();
    expect(el.querySelector(".entrypad-errors")).toBeNull();
    // The reference's NPV for this project (docs/finance.md).
    expect(el.textContent).toContain("711.32");
  });

  it("reads the intermediate pack's lines and blocks and draws its visuals by show name", async () => {
    const block = `book "Harbor Marine" period 2026-01-01..2026-12-31
lease "Delivery van" payment 1,100 annually in advance term 5 years rate 7% from 2026-01-01 fair-value 5,000 life 6 years

contract "Boat and mooring" price 32,500 from 2026-03-01
obligation "Boat" ssp 30,000 at 2026-03-01
obligation "Mooring" ssp 5,000 over 2026-03-01..2027-02-28
bill 32,500 on 2026-03-01
show contract
show lease
`;
    const { el } = await render(await loadPlugin(), block);
    expect(visualsIn(el)).toEqual(["contract", "lease"]);
    expect(el.querySelector(".entrypad-errors")).toBeNull();
    // The reference's figures (docs/intermediate.md): the boat's allocation, and the van's lease liability at the end of 2026.
    expect(el.textContent).toContain("27,857.14");
    expect(el.textContent).toContain("2,886.75");
  });

  it("reads the managerial pack's blocks and draws its visuals by show name", async () => {
    const blocks = `cvp "Ridgeline Snowshoes"
  price 120
  variable-cost 78
  fixed-costs 210,000
  sales 7,000 units
show cvp

standard-cost "Summit Trail Packs, May 2027" output 9,500
  materials "Nylon" 2.5 yards at 6.40
  labor "Sewing" 1.2 hours at 22
  variable-overhead 5 per labor-hour
  fixed-overhead 60,000 over 12,000 labor-hours
  actual materials "Nylon" bought 25,000 for 158,750 used 24,100
  actual labor "Sewing" 11,600 hours for 257,520
  actual variable-overhead 59,740
  actual fixed-overhead 61,200
show variances
`;
    const { el } = await render(await loadPlugin(), blocks);
    expect(visualsIn(el)).toEqual(["cvp", "variances"]);
    expect(el.querySelectorAll("svg").length).toBeGreaterThanOrEqual(2);
    expect(el.querySelector(".entrypad-errors")).toBeNull();
    // The goldens' break-even sales (examples/cvp.ts) and labor efficiency variance (examples/variances.ts).
    expect(el.textContent).toContain("600,000.00");
    expect(el.textContent).toContain("4,400 U");
  });

  it("uses the palette colours that styles.css maps to Obsidian's theme", async () => {
    const { el } = await render(await loadPlugin(), opening);
    const fills = new Set(Array.from(el.querySelectorAll("[fill]")).map((n) => n.getAttribute("fill")));
    // #1f2328 is the theme's ink; if the palette changes, styles.css must follow.
    expect(fills.has("#1f2328")).toBe(true);
  });

  it("lists the block's errors with their line numbers", async () => {
    const { el } = await render(await loadPlugin(), "Jan 1  Unbalanced\n  Cash  100\n      Common Stock  90\n");
    const items = Array.from(el.querySelectorAll(".entrypad-errors li")).map((li) => li.textContent);
    expect(items.length).toBeGreaterThan(0);
    expect(items[0]).toMatch(/^Line \d+: /);
  });

  it("unmounts the visuals when Obsidian unloads the section", async () => {
    const { el, section } = await render(await loadPlugin(), opening);
    expect(el.querySelector("svg")).not.toBeNull();
    await act(async () => section.unload());
    expect(el.childElementCount).toBe(0);
  });

  it("leaves one drawing when a block is re-rendered into the same element", async () => {
    const plugin = await loadPlugin();
    const { el, section } = await render(plugin, opening);
    // Obsidian drops the old section and runs the processor again on edit.
    await act(async () => section.unload());
    const again = new Section();
    const processor = (plugin as unknown as Plugin).processors.get("entrypad")!;
    await act(async () => processor(`${opening}\nshow equation\n`, el, again as unknown as MarkdownPostProcessorContext));
    expect(el.childElementCount).toBe(1);
    expect(visualsIn(el)).toEqual(["equation"]);
  });

  it("unmounts every block still drawn when the plugin unloads", async () => {
    const plugin = await loadPlugin();
    const a = await render(plugin, opening);
    const b = await render(plugin, `${opening}\nshow equation\n`);
    await act(async () => plugin.unload());
    expect(a.el.childElementCount).toBe(0);
    expect(b.el.childElementCount).toBe(0);
    // Obsidian unloading the sections afterwards is harmless.
    await act(async () => {
      a.section.unload();
      b.section.unload();
    });
  });

  it("draws an empty block without throwing", async () => {
    const { el } = await render(await loadPlugin(), "");
    expect(el.querySelector(".entrypad-failed")).toBeNull();
    expect(visualsIn(el)).toEqual(["t-accounts"]);
  });
});

describe("layout helpers", () => {
  it("fits the note's column between the minimum and maximum widths", () => {
    expect(fitWidth(500)).toBe(500);
    expect(fitWidth(2000)).toBe(MAX_WIDTH);
    expect(fitWidth(100)).toBe(MIN_WIDTH);
    expect(fitWidth(0)).toBe(MAX_WIDTH);
    expect(fitWidth(Number.NaN)).toBe(MAX_WIDTH);
  });

  it("counts lines from one", () => {
    expect(lineOf("a\nb\nc", 0)).toBe(1);
    expect(lineOf("a\nb\nc", 2)).toBe(2);
    expect(lineOf("a\nb\nc", 4)).toBe(3);
  });

  it("keeps only errors, not warnings or hints", () => {
    const lines = errorLines("x\ny", [
      { severity: "warning", code: "w", message: "A warning", target: {} },
      { severity: "error", code: "e", message: "An error", target: { source: { from: 2, to: 3 } } },
      { severity: "error", code: "e", message: "Unplaced", target: {} },
    ]);
    expect(lines).toEqual(["Line 2: An error", "Unplaced"]);
  });
});
