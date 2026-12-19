import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { financeVisuals } from "@entrypad/pack-finance/react";
import type { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import type { managerialVisuals } from "@entrypad/pack-managerial/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COUNT_SCRIPT,
  COUNT_SCRIPT_INTEGRITY,
  COUNT_SCRIPT_SHA256,
  countsAllowed,
  createMetrics,
  GOATCOUNTER_ORIGIN,
  isMetricEvent,
  LIVE_HOST,
  pagePath,
  referrerOrigin,
  REPEAT_MS,
  track,
  VISUAL_NAMES,
} from "./metrics.js";
import type { MetricEvent, MetricsWindow, VisualName } from "./metrics.js";

const countJs = readFileSync(new URL(`../public${COUNT_SCRIPT}`, import.meta.url));

/** A share link's hash, long like a real book's, with words a test can look for. */
const HASH = `#v2:0badc0de.${"QuillfeatherLedgerPrivate".repeat(200)}`;

interface FakeScript {
  src: string;
  integrity: string;
  async: boolean;
  listeners: Record<string, () => void>;
  addEventListener: (type: string, listener: () => void) => void;
}

interface FakePage {
  win: MetricsWindow;
  /** Every address count.js sent a beacon to. */
  beacons: string[];
  scripts: FakeScript[];
  /** Runs the vendored count.js in the page, as the browser would once it loads, and tells the page it loaded. */
  load: () => void;
  show: () => void;
}

/**
 * A page at `url` with just enough of a browser for metrics.ts and the real
 * count.js, run in a context of its own with the page as its global object.
 */
function fakePage(
  url: string,
  options: { referrer?: string; doNotTrack?: string; gpc?: boolean; webdriver?: boolean; visibility?: string; storage?: "blocked" | "off" } = {},
): FakePage {
  const at = new URL(url);
  const beacons: string[] = [];
  const scripts: FakeScript[] = [];
  const listeners: Record<string, (() => void)[]> = {};
  const document = {
    referrer: options.referrer ?? "",
    visibilityState: options.visibility ?? "visible",
    title: "T-accounts, Quillfeather Ledger | Entrypad",
    body: {},
    querySelector: () => null,
    createElement: (): FakeScript => ({
      src: "",
      integrity: "",
      async: false,
      listeners: {},
      addEventListener(type, listener) {
        this.listeners[type] = listener;
      },
    }),
    head: { append: (script: FakeScript) => scripts.push(script) },
    addEventListener: (type: string, f: () => void) => (listeners[type] ??= []).push(f),
    removeEventListener: (type: string, f: () => void) => (listeners[type] = (listeners[type] ?? []).filter((g) => g !== f)),
  };
  const storage = {
    getItem: (key: string) => {
      if (options.storage === "blocked") throw new Error("SecurityError: storage is blocked");
      return options.storage === "off" && key === "skipgc" ? "t" : null;
    },
  };
  const win: Record<string, unknown> = {
    location: { hostname: at.hostname, pathname: at.pathname, search: at.search, hash: at.hash, origin: at.origin, protocol: at.protocol, href: at.href },
    document,
    navigator: {
      doNotTrack: options.doNotTrack ?? null,
      globalPrivacyControl: options.gpc,
      webdriver: options.webdriver ?? false,
      sendBeacon: (address: string) => beacons.push(address) > 0,
    },
    screen: { width: 1440 },
    console,
  };
  Object.defineProperty(win, "localStorage", {
    get: () => {
      if (options.storage === "blocked") throw new Error("SecurityError: storage is blocked");
      return storage;
    },
  });
  win.window = win;
  win.parent = win;
  return {
    win: win as unknown as MetricsWindow,
    beacons,
    scripts,
    load: () => {
      runInNewContext(countJs.toString("utf8"), win);
      scripts[0]!.listeners.load!();
    },
    show: () => {
      document.visibilityState = "visible";
      for (const f of [...(listeners.visibilitychange ?? [])]) f();
    },
  };
}

/** A beacon's fields, by name. */
const fields = (beacon: string) => Object.fromEntries(new URL(beacon).searchParams);

describe("the vendored count.js", () => {
  it("is GoatCounter's count.js byte for byte, with its licence notice, as pinned", () => {
    expect(createHash("sha256").update(countJs).digest("hex")).toBe(COUNT_SCRIPT_SHA256);
    expect(countJs.toString("utf8")).toMatch(/^\/\/ GoatCounter: https:\/\/www\.goatcounter\.com\n\/\/ This file is released under the ISC license/);
  });

  it("is loaded with the pinned hash as its integrity, so a browser runs nothing else in its place", () => {
    expect(COUNT_SCRIPT_INTEGRITY).toBe(`sha256-${Buffer.from(COUNT_SCRIPT_SHA256, "hex").toString("base64")}`);
    expect(COUNT_SCRIPT_INTEGRITY).toBe(`sha256-${createHash("sha256").update(countJs).digest("base64")}`);
    const page = fakePage(`https://${LIVE_HOST}/editor/`);
    createMetrics(page.win);
    expect(page.scripts.map((s) => [s.src, s.integrity])).toEqual([[COUNT_SCRIPT, COUNT_SCRIPT_INTEGRITY]]);
  });
});

describe("what a count holds", () => {
  it("counts a page by its path alone, never its query string or its share link", () => {
    expect(pagePath(new URL(`https://${LIVE_HOST}/editor/?example=bikes&visual=npv${HASH}`))).toBe("/editor/");
    expect(pagePath(new URL(`https://${LIVE_HOST}/embed/?visual=t-accounts&at=3${HASH}`))).toBe("/embed/");
    expect(pagePath(new URL(`https://${LIVE_HOST}/docs/finance/index.html?x=1#loans`))).toBe("/docs/finance/");
    expect(pagePath(new URL(`https://${LIVE_HOST}/`))).toBe("/");
  });

  it("reduces a referrer to its origin, and drops this site's own", () => {
    const own = `https://${LIVE_HOST}`;
    expect(referrerOrigin("https://intranet.example.com/teams/audit/q3-close?client=acme#notes", own)).toBe("https://intranet.example.com");
    expect(referrerOrigin("http://user:secret@localhost:8080/deck.html", own)).toBe("http://localhost:8080");
    // An address that isn't http or https can name one browser or one machine, so nothing of it is kept.
    expect(referrerOrigin("app://obsidian.md/index.html", own)).toBe("");
    expect(referrerOrigin("file:///C:/Users/jane/Desktop/lecture-7.html", own)).toBe("");
    expect(referrerOrigin("file://fileserver/finance/lecture-7.html", own)).toBe("");
    expect(referrerOrigin("moz-extension://6f0e9c1a-2b3d-4e5f-8a9b-0c1d2e3f4a5b/popup.html", own)).toBe("");
    expect(referrerOrigin("chrome-extension://abcdefghijklmnopabcdefghijklmnop/page.html", own)).toBe("");
    expect(referrerOrigin(`${own}/editor/?example=bikes`, own)).toBe("");
    expect(referrerOrigin("", own)).toBe("");
    expect(referrerOrigin("not an address", own)).toBe("");
  });

  it("knows only the listed events", () => {
    for (const name of [
      "example:bakery",
      "drag:t-accounts",
      "drag:deferred-tax",
      "export:clipboard",
      "export:hledger",
      "share-link",
      "embed-link",
      "file-open",
      "file-save",
      "import-rows",
      "import-journal",
      "settings-change",
      "embed:npv",
      "home-open:contract",
      "home-try-it",
      "entry-form:new",
      "entry-form:save",
      "entry-form:delete",
      "action-bar:flip",
      "action-bar:move",
      "action-bar:amount",
      "action-bar:edit",
      "key-bar",
      "touch-layout:phone",
      "touch-layout:tablet",
    ]) {
      expect(isMetricEvent(name), name).toBe(true);
    }
    for (const name of ["", "export:pdf", "example:Quillfeather Ledger", "drag:", "drag:t-accounts ", "/editor/", "settings-change:roundTo", "home-open:try", "entry-form:", "action-bar:delete", "key-bar:Dr", "touch-layout:landscape", {}, 3, undefined]) {
      expect(isMetricEvent(name), String(name)).toBe(false);
    }
  });

  it("lets only listed event names through, as far as the types go", () => {
    // Never called: these lines are checked by the type checker only.
    const checks = (typed: string) => {
      track("export:svg");
      track("drag:npv");
      // @ts-expect-error A name off the list doesn't type check.
      track("export:pdf");
      // @ts-expect-error Neither does any string from elsewhere, such as text a reader typed.
      track(typed);
    };
    expect(typeof checks).toBe("function");
  });
});

/** True when A and B are the same type. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const packsListed: Same<Exclude<VisualName, (typeof VISUAL_NAMES)[0 | 1 | 2 | 3 | 4 | 5 | 6]>, keyof typeof financeVisuals | keyof typeof intermediateVisuals | keyof typeof managerialVisuals> = true;

describe("the lists", () => {
  it("name every pack visual, so a new one can't go uncounted (checked by the type checker)", () => {
    expect(packsListed).toBe(true);
    expect(VISUAL_NAMES.slice(0, 7)).toEqual(["t-accounts", "equation", "entry-cards", "trial-balance", "statement-flow", "cash-flow", "schedule"]);
  });
});

describe("when counting runs", () => {
  const base = { hostname: LIVE_HOST, doNotTrack: null, globalPrivacyControl: undefined, webdriver: false, testing: false };

  it("runs only on the live site", () => {
    expect(countsAllowed(base)).toBe(true);
    for (const hostname of ["localhost", "127.0.0.1", "dev--entrypad.netlify.app", "deploy-preview-12--entrypad.netlify.app", "entrypad.netlify.app", "www.entrypad.devshroff.com"]) {
      expect(countsAllowed({ ...base, hostname }), hostname).toBe(false);
    }
  });

  it("never runs with Do Not Track or Global Privacy Control, not even in the tests", () => {
    expect(countsAllowed({ ...base, doNotTrack: "1" })).toBe(false);
    expect(countsAllowed({ ...base, globalPrivacyControl: true })).toBe(false);
    expect(countsAllowed({ ...base, hostname: "localhost", testing: true, doNotTrack: "1" })).toBe(false);
    expect(countsAllowed({ ...base, hostname: "localhost", testing: true, globalPrivacyControl: true })).toBe(false);
    expect(countsAllowed({ ...base, doNotTrack: "0", globalPrivacyControl: false })).toBe(true);
  });

  it("doesn't run in an automated browser", () => {
    expect(countsAllowed({ ...base, webdriver: true })).toBe(false);
  });

  it("loads nothing on another host, or when the browser asks not to be tracked", () => {
    const pages = [
      fakePage(`https://dev--entrypad.netlify.app/editor/${HASH}`),
      fakePage(`http://localhost:4173/editor/${HASH}`),
      fakePage(`https://${LIVE_HOST}/editor/${HASH}`, { doNotTrack: "1" }),
      fakePage(`https://${LIVE_HOST}/editor/${HASH}`, { gpc: true }),
      fakePage(`https://${LIVE_HOST}/editor/${HASH}`, { webdriver: true }),
    ];
    for (const page of pages) {
      createMetrics(page.win).track("export:png");
      expect(page.scripts).toEqual([]);
      expect(page.win.goatcounter).toBeUndefined();
    }
  });
});

describe("counting with the real count.js", () => {
  it("sends the page's path and the referrer's origin, and nothing from the query string, the hash or the title", () => {
    const page = fakePage(`https://${LIVE_HOST}/editor/?example=bikes${HASH}`, { referrer: "https://forum.accountants.org/t/month-end-close/42?user=jane" });
    const metrics = createMetrics(page.win);
    expect(page.scripts.map((s) => [s.src, s.async])).toEqual([[COUNT_SCRIPT, true]]);
    page.load();
    expect(page.beacons).toHaveLength(1);
    const [beacon] = page.beacons;
    expect(beacon!.startsWith(`${GOATCOUNTER_ORIGIN}/count?`)).toBe(true);
    const sent = fields(beacon!);
    expect(Object.keys(sent).sort()).toEqual(["b", "p", "r", "rnd", "s"]);
    expect(sent).toMatchObject({ p: "/editor/", r: "https://forum.accountants.org", s: "1440", b: "0" });
    for (const secret of ["example", "bikes", "Quillfeather", "v2:", "jane", "month-end"]) expect(decodeURIComponent(beacon!), secret).not.toContain(secret);
    metrics.track("export:svg");
    expect(fields(page.beacons[1]!)).toMatchObject({ p: "export:svg", e: "true" });
    expect(Object.keys(fields(page.beacons[1]!)).sort()).toEqual(["b", "e", "ns", "p", "rnd", "s"]);
  });

  it("sends events with no_session, so GoatCounter counts each one rather than one a visitor, and the page view without it", () => {
    const page = fakePage(`https://${LIVE_HOST}/editor/`);
    const metrics = createMetrics(page.win);
    page.load();
    metrics.track("share-link");
    expect(page.beacons.map((b) => [fields(b).p, fields(b).ns])).toEqual([
      ["/editor/", undefined],
      ["share-link", "true"],
    ]);
  });

  it("holds early events until the page is counted, and drops names off the list", () => {
    const page = fakePage(`https://${LIVE_HOST}/editor/`);
    const metrics = createMetrics(page.win);
    metrics.track("example:bikes");
    expect(page.beacons).toEqual([]);
    page.load();
    metrics.track("drag:entry-cards");
    metrics.track("embed:t-accounts");
    metrics.track("Quillfeather Ledger" as MetricEvent);
    expect(page.beacons.map((b) => fields(b).p)).toEqual(["/editor/", "example:bikes", "drag:entry-cards"]);
  });

  describe("repeats", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("count an event every time it happens two seconds or more after the last", () => {
      vi.useFakeTimers();
      const page = fakePage(`https://${LIVE_HOST}/editor/`);
      const metrics = createMetrics(page.win);
      page.load();
      metrics.track("export:png");
      vi.advanceTimersByTime(REPEAT_MS);
      metrics.track("export:png");
      vi.advanceTimersByTime(REPEAT_MS + 500);
      metrics.track("export:png");
      expect(page.beacons.map((b) => fields(b).p)).toEqual(["/editor/", "export:png", "export:png", "export:png"]);
    });

    it("collapse a run of one event less than two seconds apart into one, however long the run lasts", () => {
      vi.useFakeTimers();
      const page = fakePage(`https://${LIVE_HOST}/editor/`);
      const metrics = createMetrics(page.win);
      page.load();
      // A held arrow key: a move every 30 ms for six seconds.
      for (let i = 0; i < 200; i++) {
        metrics.track("drag:t-accounts");
        vi.advanceTimersByTime(30);
      }
      // Another event in the middle of the run is counted on its own.
      metrics.track("drag:entry-cards");
      vi.advanceTimersByTime(REPEAT_MS);
      metrics.track("drag:t-accounts");
      expect(page.beacons.map((b) => fields(b).p)).toEqual(["/editor/", "drag:t-accounts", "drag:entry-cards", "drag:t-accounts"]);
    });

    it("collapse repeats that happen before count.js has loaded too", () => {
      vi.useFakeTimers();
      const page = fakePage(`https://${LIVE_HOST}/editor/`);
      const metrics = createMetrics(page.win);
      metrics.track("settings-change");
      vi.advanceTimersByTime(100);
      metrics.track("settings-change");
      page.load();
      expect(page.beacons.map((b) => fields(b).p)).toEqual(["/editor/", "settings-change"]);
    });
  });

  it("counts the embed with the framing page's origin, and sends only its embed event", () => {
    const page = fakePage(`https://${LIVE_HOST}/embed/?visual=npv${HASH}`, { referrer: "https://lms.example.edu/courses/acct-301/week-7?student=12345" });
    const metrics = createMetrics(page.win, { embed: true });
    page.load();
    metrics.track("embed:npv");
    metrics.track("drag:npv");
    metrics.track("export:png");
    expect(page.beacons.map(fields)).toEqual([
      expect.objectContaining({ p: "/embed/", r: "https://lms.example.edu" }),
      expect.objectContaining({ p: "embed:npv", r: "https://lms.example.edu", e: "true", ns: "true" }),
    ]);
    for (const b of page.beacons) for (const secret of ["courses", "student", "12345", "Quillfeather", "visual"]) expect(decodeURIComponent(b), secret).not.toContain(secret);
  });

  it("counts an embed whose host blocks storage", () => {
    const page = fakePage(`https://${LIVE_HOST}/embed/${HASH}`, { referrer: "https://example.com/", storage: "blocked" });
    createMetrics(page.win, { embed: true });
    page.load();
    expect(page.beacons.map((b) => fields(b).p)).toEqual(["/embed/"]);
  });

  it("waits for a page opened in the background to be looked at", () => {
    const page = fakePage(`https://${LIVE_HOST}/docs/`, { visibility: "hidden" });
    createMetrics(page.win).track("file-save");
    page.load();
    expect(page.beacons).toEqual([]);
    page.show();
    expect(page.beacons.map((b) => fields(b).p)).toEqual(["/docs/", "file-save"]);
  });

  it("sends nothing in a browser where the owner turned counting off with #toggle-goatcounter", () => {
    const page = fakePage(`https://${LIVE_HOST}/`, { storage: "off" });
    createMetrics(page.win).track("home-open:npv");
    page.load();
    expect(page.beacons).toEqual([]);
  });
});
