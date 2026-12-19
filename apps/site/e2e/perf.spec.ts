import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { center, grabPoint, openSpike } from "./helpers.js";
import type { Point } from "./helpers.js";

/** What the editor perf test keeps on the page to time keystrokes. */
interface Timing {
  __t0: number;
  __longEnds: number[];
  __events: { start: number; duration: number }[];
}

interface Stats {
  n: number;
  p50: number;
  p95: number;
  max: number;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

function stats(values: number[]): Stats {
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
  return { n: s.length, p50: r1(at(0.5)), p95: r1(at(0.95)), max: r1(s.at(-1) ?? 0) };
}

type Mode = "drag" | "baseline";
interface Case {
  mode: Mode;
  accounts: number;
  cpu: number;
  frames: "opaque" | "plain";
}

// CI runs the cases at 30 accounts and 1x CPU; PERF_FULL=1 runs all.
const full = process.env.PERF_FULL === "1";
const cases: Case[] = [
  { mode: "baseline", accounts: 30, cpu: 1, frames: "opaque" },
  { mode: "drag", accounts: 30, cpu: 1, frames: "opaque" },
  { mode: "drag", accounts: 30, cpu: 1, frames: "plain" },
  ...(full
    ? ([
        { mode: "baseline", accounts: 30, cpu: 4, frames: "opaque" },
        { mode: "drag", accounts: 30, cpu: 4, frames: "opaque" },
        { mode: "drag", accounts: 30, cpu: 4, frames: "plain" },
        { mode: "drag", accounts: 30, cpu: 6, frames: "opaque" },
        { mode: "drag", accounts: 60, cpu: 1, frames: "opaque" },
        { mode: "drag", accounts: 60, cpu: 4, frames: "opaque" },
      ] satisfies Case[])
    : []),
];

const results: Record<string, unknown>[] = [];

/** The pointer path: into each account on the board in turn, then away. */
async function sweepPath(page: Page): Promise<Point[]> {
  const ids = await page.locator('[id^="t-"]').evaluateAll((els) => els.map((e) => e.id));
  const points: Point[] = [];
  for (const id of ids) points.push(await center(page.locator(`#${id}`)));
  return points;
}

test.describe("drag performance", () => {
  test.use({ viewport: { width: 1280, height: 1900 } });

  for (const c of cases) {
    const name = `${c.mode} ${c.accounts} accounts, ${c.frames} frames, ${c.cpu}x CPU slowdown`;
    test(name, async ({ page }, testInfo) => {
      test.setTimeout(240_000);
      await openSpike(page, `?accounts=${c.accounts}&frames=${c.frames}`);
      const path = await sweepPath(page);
      expect(path.length).toBe(c.accounts);
      const box = (await page.locator("#board svg").boundingBox())!;
      const cardGrab = await grabPoint(page.locator("#card-rent"));
      // Baseline presses on empty canvas instead, so nothing is dragged.
      const from = c.mode === "drag" ? cardGrab : { x: box.x + box.width - 30, y: cardGrab.y };

      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: c.cpu });
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 8, from.y + 8, { steps: 2 });
      for (const p of path) await page.mouse.move(p.x, p.y, { steps: 4 });
      await page.mouse.move(box.x + box.width - 30, from.y, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(800);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

      const log = await page.evaluate(() => window.__spike.perf);
      const moves = log.events.filter((e) => e.type === "pointermove");
      const longFrames = log.longFrames;
      const row = {
        ...c,
        moveHandler: stats(moves.map((e) => e.ms)),
        reactCommit: stats(log.commits),
        frameInterval: stats(log.frames),
        framesOver33ms: log.frames.filter((f) => f > 33.4).length,
        longFrames: {
          n: longFrames.length,
          totalMs: Math.round(longFrames.reduce((s, f) => s + f.duration, 0)),
          scriptMs: Math.round(longFrames.reduce((s, f) => s + f.script, 0)),
          styleLayoutMs: Math.round(longFrames.reduce((s, f) => s + f.styleLayout, 0)),
        },
        dragged: log.statuses.includes("dragging"),
        idleAfter: (await page.evaluate(() => window.__spike.status())) === "idle",
        entriesAfter: await page.evaluate(() => window.__spike.value().book.entries.length),
      };
      results.push(row);
      console.log(`[perf] ${JSON.stringify(row)}`);
      await testInfo.attach("perf.json", { body: JSON.stringify(row, null, 2), contentType: "application/json" });

      expect(row.dragged).toBe(c.mode === "drag");
      expect(row.idleAfter).toBe(true);
      expect(row.entriesAfter).toBe(2);
      // A loose ceiling so CI catches large regressions without flaking.
      if (c.mode === "drag" && c.cpu === 1 && c.accounts === 30 && c.frames === "opaque") {
        expect(row.reactCommit.p50).toBeLessThan(16);
      }
    });
  }

  // The TAccount component on the same 30 accounts, dragging a
  // posted amount across every T-account and away again.
  for (const cpu of full ? [1, 4] : [1]) {
    test(`TAccount drag, 30 accounts, ${cpu}x CPU slowdown`, async ({ page }, testInfo) => {
      test.setTimeout(240_000);
      await page.goto("/visuals/?accounts=30");
      await page.locator("#t-accounts svg").waitFor();
      await page.waitForFunction(() => window.__visuals !== undefined);
      const ids = await page
        .locator('#t-accounts svg [id^="t-"]')
        .evaluateAll((els) => els.map((e) => e.id).filter((id) => id !== "t--diagnostics"));
      expect(ids.length).toBe(30);
      const path: Point[] = [];
      for (const id of ids) path.push(await center(page.locator(`#${id}`)));
      const box = (await page.locator("#t-accounts svg").boundingBox())!;
      const from = await center(page.locator("#p-e2-0"));

      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 8, from.y + 8, { steps: 2 });
      for (const p of path) await page.mouse.move(p.x, p.y, { steps: 4 });
      // Well below the grid, far from every account, so the drop changes nothing.
      await page.mouse.move(box.x + box.width / 2, box.y + box.height + 160, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(800);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

      const log = await page.evaluate(() => window.__visuals.perf);
      const row = {
        component: "TAccount",
        accounts: 30,
        cpu,
        moveHandler: stats(log.events.filter((e) => e.type === "pointermove").map((e) => e.ms)),
        reactCommit: stats(log.commits),
        frameInterval: stats(log.frames),
        framesOver33ms: log.frames.filter((f) => f > 33.4).length,
        longFrames: {
          n: log.longFrames.length,
          totalMs: Math.round(log.longFrames.reduce((s, f) => s + f.duration, 0)),
          // Usually the frame that picks the posting up.
          longestMs: Math.round(Math.max(0, ...log.longFrames.map((f) => f.duration))),
        },
        dragged: log.statuses.includes("dragging"),
        idleAfter: (await page.evaluate(() => window.__visuals.status())) === "idle",
        rentStill: await page.evaluate(() => window.__visuals.book().entries[1]!.lines[0]!.account),
      };
      results.push(row);
      console.log(`[perf] ${JSON.stringify(row)}`);
      await testInfo.attach("perf.json", { body: JSON.stringify(row, null, 2), contentType: "application/json" });

      expect(row.dragged).toBe(true);
      expect(row.idleAfter).toBe(true);
      expect(row.rentStill).toBe("rent-expense");
      if (cpu === 1) expect(row.reactCommit.p50).toBeLessThan(16);
      // The 500 ms target for the pick-up hitch at 4x (a mid-range tablet).
      if (cpu === 4) expect(row.longFrames.longestMs).toBeLessThan(500);
    });
  }

  // The editor on the full-year bakery book (224 entries): how many elements
  // the entry cards draw, how long the page takes to load and to answer a
  // keystroke, with the cards shown one month at a time and all at once
  // (`display.cardsByMonth` off, as before the setting existed).
  for (const byMonth of [true, false]) {
    for (const cpu of full ? [1, 4] : [1]) {
      test(`editor, full-year book, cards ${byMonth ? "by month" : "all at once"}, ${cpu}x CPU slowdown`, async ({ page }, testInfo) => {
        test.setTimeout(480_000);
        await page.goto("/");
        await page.evaluate((on) => localStorage.setItem("entrypad.editor.settings", JSON.stringify({ display: { cardsByMonth: on } })), byMonth);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
        await page.goto("/editor/?example=bakery-2026", { timeout: 240_000 });
        await page.locator("#cards svg [id^='frame-']").first().waitFor({ timeout: 240_000 });
        // Once the main thread is free again after the first draw, measured from navigation start.
        const loadMs = await page.evaluate(() => new Promise<number>((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now())))));

        const cards = await page.locator("#cards svg").evaluate((svg) => ({
          elements: svg.querySelectorAll("*").length,
          cards: svg.querySelectorAll("[id^='frame-']").length,
          height: Math.round(svg.getBoundingClientRect().height),
        }));
        const pageElements = await page.evaluate(() => document.querySelectorAll("*").length);

        // Each keystroke is timed from the key going down: until the browser
        // paints the next frame (the Event Timing API's duration, what the reader
        // feels while typing; at least 16 ms), until the main thread is free after
        // the next frame, and until the page is idle again with every visual
        // redrawn (settled). Visuals out of sight redraw in the background, so
        // the second can include some of that work.
        await page.evaluate(() => {
          const w = window as unknown as Timing;
          w.__longEnds = [];
          w.__events = [];
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) w.__longEnds.push(e.startTime + e.duration);
          }).observe({ type: "longtask" });
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) w.__events.push({ start: e.startTime, duration: e.duration });
          }).observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
          document.addEventListener("keydown", () => (w.__t0 = performance.now()), true);
        });
        const timeKey = async (key: string) => {
          await page.keyboard.press(key);
          return page.evaluate(
            () =>
              new Promise<{ paint: number; frame: number; settled: number }>((resolve) =>
                requestAnimationFrame(() =>
                  setTimeout(() => {
                    const w = window as unknown as Timing;
                    const frame = performance.now() - w.__t0;
                    // Idle once no long task has ended for half a second.
                    const check = () => {
                      const last = Math.max(w.__t0 + frame, ...w.__longEnds);
                      if (performance.now() - last < 500) return void setTimeout(check, 100);
                      // The key's own events (keydown, beforeinput, input, keyup): the page was idle for half a
                      // second before it, and an event's time can be a little before its handler runs.
                      const own = w.__events.filter((e) => e.start >= w.__t0 - 300 && e.start <= w.__t0 + 100);
                      resolve({ paint: Math.max(16, ...own.map((e) => e.duration)), frame, settled: last - w.__t0 });
                    };
                    check();
                  }),
                ),
              ),
          );
        };
        const keys = async (list: string[]) => {
          const out: { paint: number; frame: number; settled: number }[] = [];
          for (const key of list) out.push(await timeKey(key));
          return { paint: out.map((t) => Math.round(t.paint)), frame: out.map((t) => Math.round(t.frame)), settled: out.map((t) => Math.round(t.settled)) };
        };

        // A space at the end of the text and back: the book itself doesn't change.
        await page.locator(".cm-content").click({ timeout: 120_000 });
        await page.keyboard.press("Control+End");
        await page.waitForTimeout(300);
        const atEnd = await keys([" ", "Backspace"]);
        // A digit typed into an amount in January (the month the cards show) and
        // taken out again: every figure from there on changes, twice.
        await page.evaluate(() => {
          const text = window.__editor.text();
          const at = text.indexOf("2,350", text.indexOf("Jan 4  Flour"));
          window.__editor.select(at);
        });
        await page.waitForTimeout(300);
        const inAmount = await keys(["1", "Backspace"]);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

        const row = { component: "editor, full-year book", byMonth, cpu, loadMs: Math.round(loadMs), ...cards, pageElements, paintMs: atEnd.paint, keystrokeMs: atEnd.frame, settledMs: atEnd.settled, editPaintMs: inAmount.paint, editMs: inAmount.frame, editSettledMs: inAmount.settled };
        results.push(row);
        console.log(`[perf] ${JSON.stringify(row)}`);
        await testInfo.attach("perf.json", { body: JSON.stringify(row, null, 2), contentType: "application/json" });

        // A loose ceiling: one month of this book is about 20 cards, a year 224.
        if (byMonth) expect(cards.cards).toBeLessThan(40);
        else expect(cards.cards).toBeGreaterThan(200);
      });
    }
  }

  // The editor on a phone: a finger picks a posting up and
  // carries it across the T-accounts, with the CPU slowed to a mid-range
  // phone's (4x) and a slow one's (6x). The pick-up hitch is the longest
  // task the page runs. The January book always; the full year, and 6x,
  // with PERF_FULL=1. The posting is the first one the T-accounts draw: on
  // the full year they draw only each account's latest postings, so the
  // January book's first one isn't there.
  const editorCases: [string, number][] = [["bakery", 4], ...(full ? ([["bakery", 6], ["bakery-2026", 4], ["bakery-2026", 6]] as [string, number][]) : [])];
  for (const [book, cpu] of editorCases) {
    test(`editor on a phone, ${book}, finger drag at ${cpu}x CPU slowdown`, async ({ browser }, testInfo) => {
      test.setTimeout(240_000);
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      await page.goto(`/editor/?example=${book}`);
      await page.waitForFunction(() => window.__editor !== undefined);
      await page.locator("#tab-visuals").tap();
      const posting = page.locator("#t-accounts [id^='p-e']").first();
      await posting.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.evaluate(() => {
        const w = window as unknown as { __long: number[] };
        w.__long = [];
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) w.__long.push(e.duration);
        }).observe({ type: "longtask" });
      });
      const before = await page.evaluate(() => window.__editor.text());
      const from = await center(posting);
      const targets: Point[] = [];
      for (const id of await page.locator('#t-accounts svg [id^="t-"]').evaluateAll((els) => els.map((e) => e.id).filter((i) => i !== "t-diagnostics"))) {
        const box = await page.locator(`#${id}`).boundingBox();
        if (box && box.y > 0 && box.y + box.height < 780) targets.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      }
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", p?: Point) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: Math.round(p.x), y: Math.round(p.y), radiusX: 8, radiusY: 8, force: 1 }] : [] });
      await touch("touchStart", from);
      let at = from;
      for (const p of targets) {
        for (let i = 1; i <= 4; i++) await touch("touchMove", { x: at.x + ((p.x - at.x) * i) / 4, y: at.y + ((p.y - at.y) * i) / 4 });
        at = p;
      }
      // Back to where it started, so the drop changes nothing.
      for (let i = 1; i <= 4; i++) await touch("touchMove", { x: at.x + ((from.x - at.x) * i) / 4, y: at.y + ((from.y - at.y) * i) / 4 });
      await touch("touchEnd");
      await page.waitForTimeout(800);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long);
      const row = { component: "editor, phone", book, cpu, targets: targets.length, longTasks: long.length, longestMs: Math.round(Math.max(0, ...long)), unchanged: (await page.evaluate(() => window.__editor.text())) === before };
      results.push(row);
      console.log(`[perf] ${JSON.stringify(row)}`);
      await testInfo.attach("perf.json", { body: JSON.stringify(row, null, 2), contentType: "application/json" });
      await context.close();
      expect(row.targets).toBeGreaterThan(1);
      expect(row.unchanged).toBe(true);
      // The 500 ms at 4x the visuals are held to was set on /visuals/, where one visual is drawn; the
      // editor draws every visual and the text. The full year is held to it at 4x (it took 585 to 935 ms
      // before its T-accounts were made lighter to draw and a drag that ends where it started stopped
      // animating its drop; about 100 to 300 ms after). PERF_STRICT=1 holds every book to it.
      if (cpu === 4 && (book === "bakery-2026" || process.env.PERF_STRICT === "1")) expect(row.longestMs).toBeLessThan(500);
    });
  }

  // Typing into an amount on the full-year book (245 entries), with the
  // window short enough that the entry cards and everything below them are
  // out of sight. Counts rather than times, so a loaded machine can't make
  // it fail: the text is read once a keystroke; React commits at most twice
  // a keystroke, since a typed change redraws without animating (an
  // animation took about eight commits a keystroke); and the visuals out of
  // sight draw nothing until typing pauses, then once (a draw and the
  // engine's measuring draw), rather than after every keystroke.
  test.describe("typing on the full-year book", () => {
    test.use({ viewport: { width: 1280, height: 1000 } });

    test("redraws the visuals in view once a keystroke, without animating, and the others once typing pauses", async ({ page }) => {
      await page.addInitScript(() => {
        const w = window as unknown as { __commits: number };
        w.__commits = 0;
        (window as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
          supportsFiber: true,
          renderers: new Map(),
          inject: () => 1,
          checkDCE: () => {},
          onScheduleFiberRoot: () => {},
          onCommitFiberRoot: () => void w.__commits++,
          onCommitFiberUnmount: () => {},
          onPostCommitFiberRoot: () => {},
        };
      });
      await page.goto("/editor/?example=bakery-2026");
      await page.waitForFunction(() => window.__editor !== undefined);
      await page.locator("#cards svg [id^='frame-']").first().waitFor();
      const settled = () => expect.poll(() => page.evaluate(() => window.__editor.settled())).toBe(true);
      await settled();
      const offScreen = ["cards", "statement-flow", "schedule"];
      for (const id of offScreen) expect(await page.locator(`#${id}`).evaluate((el) => el.getBoundingClientRect().top), id).toBeGreaterThan(1200);
      await page.locator(".cm-content").click();
      // The Supplies amount of January's flour entry, selected to type over.
      await page.evaluate(() => {
        const text = window.__editor.text();
        const at = text.indexOf("2,350", text.indexOf("Jan 4  Flour"));
        window.__editor.select(at, at + 5);
      });
      await settled();
      const counts = () =>
        page.evaluate(() => ({ renders: window.__editor.renders(), reads: window.__editor.reads(), commits: (window as unknown as { __commits: number }).__commits }));
      const drew = (from: { renders: Record<string, number> }, to: { renders: Record<string, number> }, name: string) => (to.renders[name] ?? 0) - (from.renders[name] ?? 0);

      const before = await counts();
      await page.keyboard.type("2400", { delay: 50 });
      const typed = await counts();
      await settled();
      const after = await counts();

      expect(typed.reads - before.reads).toBe(4);
      expect(typed.commits - before.commits).toBeLessThanOrEqual(8);
      expect(drew(before, typed, "t-accounts")).toBeGreaterThan(0);
      expect(drew(before, typed, "t-accounts")).toBeLessThanOrEqual(8);
      for (const name of offScreen) {
        expect(drew(before, after, name), name).toBeGreaterThan(0);
        expect(drew(before, after, name), name).toBeLessThanOrEqual(2);
      }
      await expect(page.locator("#cards")).toContainText("2,400");
    });
  });

  // The pick-up on a phone (from the touch editing review, 8 December 2026): a finger
  // presses a posting and moves a little, with the CPU at 4x. Measured: the longest task
  // before the second frame after the move, and how many React commits it took and how
  // long they ran. PERF_STRICT=1 holds the longest task to the 500 ms target.
  test("pick-up on a phone at 4x CPU: longest task and React commits", async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const runs: { longestMs: number; commits: number; commitMs: number; wallMs: number }[] = [];
    for (let run = 0; run < 3; run++) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      await page.addInitScript(() => {
        const w = window as unknown as { __commits: { t: number; d: number }[] };
        w.__commits = [];
        (window as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
          supportsFiber: true,
          renderers: new Map(),
          inject: () => 1,
          checkDCE: () => {},
          onScheduleFiberRoot: () => {},
          onCommitFiberRoot: (_id: number, root: { current: { actualDuration?: number } }) => w.__commits.push({ t: performance.now(), d: root.current.actualDuration ?? -1 }),
          onCommitFiberUnmount: () => {},
          onPostCommitFiberRoot: () => {},
        };
      });
      await page.goto("/editor/");
      await page.waitForFunction(() => window.__editor !== undefined);
      await page.locator("#tab-visuals").tap();
      await page.locator("#p-e4-0").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(1500);
      await page.evaluate(() => {
        const w = window as unknown as { __long: { start: number; d: number }[] };
        w.__long = [];
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) w.__long.push({ start: e.startTime, d: e.duration });
        }).observe({ type: "longtask" });
      });
      const from = await center(page.locator("#p-e4-0"));
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      const t0 = await page.evaluate(() => {
        (window as unknown as { __commits: unknown[] }).__commits.length = 0;
        return performance.now();
      });
      const tp = (p: Point) => [{ x: Math.round(p.x), y: Math.round(p.y), radiusX: 8, radiusY: 8, force: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp(from) });
      for (let i = 1; i <= 3; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp({ x: from.x + 8 * i, y: from.y + 6 * i }) });
      const t1 = await page.evaluate(() => new Promise<number>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now())))));
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp(from) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(1000);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const data = await page.evaluate((start) => {
        const w = window as unknown as { __long: { start: number; d: number }[]; __commits: { t: number; d: number }[] };
        return { long: w.__long.filter((l) => l.start >= start), commits: w.__commits };
      }, t0);
      const pickup = data.commits.filter((c) => c.t < t1);
      runs.push({
        longestMs: Math.round(Math.max(0, ...data.long.filter((l) => l.start < t1).map((l) => l.d))),
        commits: pickup.length,
        commitMs: Math.round(pickup.reduce((sum, c) => sum + c.d, 0)),
        wallMs: Math.round(t1 - t0),
      });
      await context.close();
    }
    const row = { component: "editor pick-up, phone", cpu: 4, runs, medianLongestMs: [...runs.map((r) => r.longestMs)].sort((a, b) => a - b)[1] };
    results.push(row);
    console.log(`[perf] ${JSON.stringify(row)}`);
    await testInfo.attach("perf.json", { body: JSON.stringify(row, null, 2), contentType: "application/json" });
    expect(runs.every((r) => r.commits > 0)).toBe(true);
    if (process.env.PERF_STRICT === "1") expect(row.medianLongestMs).toBeLessThan(500);
  });

  test.afterAll(() => {
    if (!results.length) return;
    mkdirSync("test-results", { recursive: true });
    writeFileSync("test-results/perf-summary.json", JSON.stringify(results, null, 2));
  });
});
