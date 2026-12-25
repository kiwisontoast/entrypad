import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { HILLTOP, RIDGELINE, SECOND_OVEN, SUMMIT } from "../src/samples.js";

/**
 * Every pack visual's text fits its drawing at every width from a small
 * phone to a wide desktop: no two pieces of text on the same row run into
 * each other, and none runs past the drawing's edges. Each sample file is
 * opened in the editor, and each visual in it is checked for every subject
 * it can show (each lease, each bond, each block of standard costs), at
 * phone widths in the touch layout and at the rest in the desktop one.
 */

const example = (name: string) => readFileSync(new URL(`../../../examples/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const FILES: [string, string][] = [
  ...[
    "leases.entrypad",
    "bonds.entrypad",
    "deferred-tax.entrypad",
    "contracts.entrypad",
    "copperline-fabrication-2027.entrypad",
    "cvp.entrypad",
    "cvp-sales-mix.entrypad",
    "budgets.entrypad",
    "variances.entrypad",
    "variances-signed.entrypad",
    "brightwater-signs.entrypad",
    "cedar-and-pine-cabinetry.entrypad",
    "cedar-and-pine-month-end.entrypad",
    "millrace-machine-works.entrypad",
    "projects.entrypad",
    "sunrise-bakery-2026.entrypad",
  ].map((name): [string, string] => [name, example(name)]),
  ["Ridgeline Snowshoes", RIDGELINE],
  ["Hilltop Trainers", HILLTOP],
  ["Summit Trail Packs", SUMMIT],
  ["Second oven", SECOND_OVEN],
];

const PHONE_WIDTHS = [320, 360, 390];
const WIDTHS = [600, 768, 900, 1000, 1280, 1920];
/** The editor's own visuals; every other section is a pack's. */
const CORE = ["equation", "t-accounts", "cards", "trial-balance", "statement-flow", "cash-flow", "schedule"];
/** Visuals that choose their subject with a menu of their own rather than the editor's. */
const OWN_MENU = ["lease", "bond", "loan"];

/**
 * The text in a section's drawings that runs past a drawing's edges, or into
 * another piece of text on the same row (their boxes share at least half the
 * shorter one's height). Text that isn't shown is left out, and so is a
 * second copy drawn exactly over the first.
 */
function textProblems(id: string): string[] {
  const out: string[] = [];
  const section = document.getElementById(id);
  if (!section) return out;
  const shown = (el: Element, svg: Element) => {
    for (let e: Element | null = el; e && e !== svg; e = e.parentElement) {
      const style = getComputedStyle(e);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05) return false;
    }
    return true;
  };
  for (const svg of section.querySelectorAll("svg")) {
    const edge = svg.getBoundingClientRect();
    if (edge.width < 100 || edge.height < 40) continue;
    const boxes: { text: string; r: DOMRect }[] = [];
    for (const t of svg.querySelectorAll("text")) {
      const text = (t.textContent ?? "").trim();
      if (!text || !shown(t, svg)) continue;
      const r = t.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.left < edge.left - 0.5 || r.right > edge.right + 0.5) out.push(`"${text}" runs past the edge (${Math.round(r.left - edge.left)} to ${Math.round(r.right - edge.left)} of ${Math.round(edge.width)})`);
      boxes.push({ text, r });
    }
    // In order down the drawing, so each box is only compared with those that start before it ends.
    boxes.sort((a, b) => a.r.top - b.r.top);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length && boxes[j]!.r.top < boxes[i]!.r.bottom; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const same = a.text === b.text && Math.abs(a.r.left - b.r.left) < 0.5 && Math.abs(a.r.top - b.r.top) < 0.5;
        if (same) continue;
        const down = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        const across = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        if (down >= 0.5 * Math.min(a.r.height, b.r.height) && across > 0.5) out.push(`"${a.text}" runs into "${b.text}"`);
      }
    }
  }
  return out;
}

/** Waits until the section's drawings stop changing size, as they settle after the window does. */
async function settled(page: Page, id: string): Promise<void> {
  const size = () => page.evaluate((s) => [...document.querySelectorAll(`#${s} svg`)].map((svg) => Math.round(svg.getBoundingClientRect().width)).join(","), id);
  let was = await size();
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(75);
    const now = await size();
    if (now === was) return;
    was = now;
  }
}

/** Each subject a section can show, picked in turn, with the problems found at this width. */
async function check(page: Page, width: number): Promise<string[]> {
  const problems: string[] = [];
  // A visual that fails to draw is replaced by a message, and would have no text to check.
  if (await page.locator(".visuals .visual-failed").count()) problems.push(`${width} px: a visual failed to draw`);
  const ids = await page.evaluate((core) => [...document.querySelectorAll(".visuals > section[id]")].map((s) => s.id).filter((id) => !core.includes(id)), CORE);
  if (!ids.length) problems.push(`${width} px: no pack visual drawn`);
  for (const id of ids) {
    const editorMenu = page.locator(`#${id}-pick`);
    const menu = (await editorMenu.count()) ? editorMenu : OWN_MENU.includes(id) ? page.locator(`#${id} select`).first() : undefined;
    const count = menu && (await menu.count()) ? await menu.locator("option").count() : 1;
    for (let i = 0; i < count; i++) {
      let subject = "";
      if (menu && count > 1) {
        await menu.selectOption({ index: i });
        subject = ` (${await menu.locator("option").nth(i).textContent()})`;
      }
      await settled(page, id);
      // A visual that failed to draw would have no text to check.
      if (!(await page.locator(`#${id} svg text`).count()) || (await page.locator(`#${id} .visual-failed`).count())) problems.push(`${width} px, ${id}${subject}: nothing drawn`);
      for (const p of await page.evaluate(textProblems, id)) problems.push(`${width} px, ${id}${subject}: ${p}`);
    }
  }
  return problems;
}

test.describe("pack visuals' text", () => {
  for (const [name, text] of FILES) {
    test(`fits its drawing at every width, with nothing running into anything else, in ${name}`, async ({ browser }, testInfo) => {
      test.setTimeout(480_000);
      const baseURL = testInfo.project.use.baseURL;
      const problems: string[] = [];
      for (const touch of [true, false]) {
        const context = await browser.newContext({ baseURL, viewport: { width: touch ? 390 : 1280, height: 900 }, ...(touch && { hasTouch: true, isMobile: true }) });
        const page = await context.newPage();
        await page.goto("/editor/?example=blank&year=2026");
        await page.waitForFunction(() => window.__editor !== undefined);
        await page.evaluate((t) => window.__editor.setText(t), text);
        if (touch) await page.locator("#tab-visuals").click();
        await expect(page.locator(".visuals > section[id]").first()).toBeAttached();
        for (const width of touch ? PHONE_WIDTHS : WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          problems.push(...(await check(page, width)));
        }
        await context.close();
      }
      expect([...new Set(problems)]).toEqual([]);
    });
  }
});
