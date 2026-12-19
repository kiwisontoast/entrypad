/**
 * Usage counts for the public pages, sent to GoatCounter, which sets no
 * cookies, keeps nothing in the browser and doesn't store IP addresses.
 * They run only on the live site, never on the dev site, a deploy preview
 * or localhost, and not at all when the browser asks not to be tracked
 * (Do Not Track or Global Privacy Control) or is driven by automation.
 *
 * What a count holds, and nothing more:
 * - the page's path (`location.pathname`), never its query string or its
 *   hash: a share link carries the reader's whole book after the `#`;
 * - the page a visit came from, as an origin only (`https://example.com`),
 *   and nothing for a visit from this site; on the embed, that is the page
 *   framing it;
 * - the screen's width, a flag count.js sets for a browser that looks
 *   automated, and what GoatCounter reads from the request itself: the
 *   browser and system from its headers, and the country from its IP
 *   address, which it doesn't keep;
 * - for an event, its name from the fixed list in `MetricEvent`, so a name
 *   can never hold anything a reader typed.
 *
 * An event counts every time it happens: each is sent with count.js's
 * `no_session`, so GoatCounter doesn't fold a visitor's repeats into one.
 * Repeats of one event less than two seconds apart count once, so a held
 * arrow key or a burst of changes isn't dozens of counts.
 *
 * GoatCounter's own count.js does the sending. It is served from this site
 * (public/vendor/goatcounter-count.js, unchanged and pinned by its SHA-256,
 * see metrics.test.ts) and loaded only when counting is on, with that hash
 * as its `integrity`, so a browser runs no other script in its place. Its query
 * string field and its own filter are replaced once it loads (see
 * `harden`), and it never counts on its own.
 */

/** The GoatCounter site the counts go to: https://<code>.goatcounter.com. The site uses no other copy of it; netlify.toml's connect-src names the same address, and the headers test checks the two agree. */
export const GOATCOUNTER_CODE = "kiwisontoast";
export const GOATCOUNTER_ORIGIN = `https://${GOATCOUNTER_CODE}.goatcounter.com`;
/** The only host that counts. */
export const LIVE_HOST = "entrypad.devshroff.com";
/** count.js as served by this site. */
export const COUNT_SCRIPT = "/vendor/goatcounter-count.js";
/** The SHA-256 of https://gc.zgo.at/count.js as downloaded on 15 December 2026 (ISC licence); the copy in public/vendor must match it byte for byte. */
export const COUNT_SCRIPT_SHA256 = "792b7abd26c1fb6ae62906833e09a301251e2641816e69e4f95aba518f3fe3f0";
/** The same hash as subresource integrity metadata: the script element's `integrity`. metrics.test.ts checks the two agree. */
export const COUNT_SCRIPT_INTEGRITY = "sha256-eSt6vSbB+2rmKQaDPgmjASUeJkGBbmnk+Vq6UY8/4/A=";

/** The editor's examples, by the keys its picker uses. */
export const EXAMPLE_IDS = ["bakery", "bakery-2026", "bikes", "advisory", "copperline-2027", "second-oven", "ridgeline", "blank"] as const;
/** Every visual, by its show name: the core ones, then the finance, intermediate and managerial packs'. The landing page's gallery cards use the same names. */
export const VISUAL_NAMES = [
  "t-accounts",
  "equation",
  "entry-cards",
  "trial-balance",
  "statement-flow",
  "cash-flow",
  "schedule",
  "dcf",
  "npv",
  "loan",
  "lease",
  "bond",
  "deferred-tax",
  "contract",
  "cvp",
  "budget",
  "flexible-budget",
  "job-costs",
  "variances",
] as const;
/** What the editor exports: images from its Export menus, and `hledger`, the book as an hledger journal from Save hledger journal. */
export const EXPORT_KINDS = ["png", "svg", "gif", "clipboard", "hledger"] as const;
/** What the editor's action bar does to a line it was opened on. */
export const ACTION_BAR_ACTIONS = ["flip", "move", "amount", "edit"] as const;
/** The editor's touch layouts, as counted: a phone on its side counts as a phone. */
export const TOUCH_LAYOUTS = ["phone", "tablet"] as const;
const PLAIN_EVENTS = [
  "share-link",
  "embed-link",
  "file-open",
  "file-save",
  "import-rows",
  "import-journal",
  "settings-change",
  "home-try-it",
  // The entry form: opened for a new entry, saved, or an entry deleted. Never what was entered.
  "entry-form:new",
  "entry-form:save",
  "entry-form:delete",
  // Any key on the key bar above a touch screen's keyboard; never which key, nor the text.
  "key-bar",
] as const;

export type ExampleId = (typeof EXAMPLE_IDS)[number];
export type VisualName = (typeof VISUAL_NAMES)[number];
export type ExportKind = (typeof EXPORT_KINDS)[number];
export type ActionBarAction = (typeof ACTION_BAR_ACTIONS)[number];
export type TouchLayoutName = (typeof TOUCH_LAYOUTS)[number];

/** Every event the site can send. Each is a fixed name, so nothing a reader typed can be sent. */
export type MetricEvent =
  | `example:${ExampleId}`
  | `drag:${VisualName}`
  | `export:${ExportKind}`
  | (typeof PLAIN_EVENTS)[number]
  | `embed:${VisualName}`
  | `home-open:${VisualName}`
  | `action-bar:${ActionBarAction}`
  | `touch-layout:${TouchLayoutName}`;

const EVENTS: ReadonlySet<string> = new Set<MetricEvent>([
  ...EXAMPLE_IDS.map((id) => `example:${id}` as const),
  ...VISUAL_NAMES.map((v) => `drag:${v}` as const),
  ...EXPORT_KINDS.map((k) => `export:${k}` as const),
  ...PLAIN_EVENTS,
  ...VISUAL_NAMES.map((v) => `embed:${v}` as const),
  ...VISUAL_NAMES.map((v) => `home-open:${v}` as const),
  ...ACTION_BAR_ACTIONS.map((a) => `action-bar:${a}` as const),
  ...TOUCH_LAYOUTS.map((l) => `touch-layout:${l}` as const),
]);

export const isMetricEvent = (name: unknown): name is MetricEvent => typeof name === "string" && EVENTS.has(name);
export const isExampleId = (key: string): key is ExampleId => (EXAMPLE_IDS as readonly string[]).includes(key);
export const isVisualName = (name: string): name is VisualName => (VISUAL_NAMES as readonly string[]).includes(name);

/** What decides whether a page counts at all. */
export interface CountingContext {
  hostname: string;
  doNotTrack: string | null | undefined;
  globalPrivacyControl: boolean | undefined;
  webdriver: boolean | undefined;
  /** Set only by the browser tests, in the test build. */
  testing: boolean;
}

/** Whether to count: never when the browser asks not to be tracked; otherwise only on the live site and in a browser a person is using, or in the browser tests. */
export function countsAllowed(c: CountingContext): boolean {
  if (c.doNotTrack === "1" || c.globalPrivacyControl === true) return false;
  if (c.testing) return true;
  return c.hostname === LIVE_HOST && c.webdriver !== true;
}

/** The path a page is counted under: its pathname alone, with a trailing `index.html` dropped. */
export const pagePath = (location: Pick<Location, "pathname">): string => location.pathname.replace(/\/index\.html$/, "/") || "/";

/**
 * The origin of the page a visit came from, such as `https://example.com`,
 * without its path, query or hash. Nothing for this site's own pages, for a
 * referrer that isn't an address, or for one that isn't http or https: the
 * host of an address such as `moz-extension://<id>` or `file://server` can
 * name one browser or one machine.
 */
export function referrerOrigin(referrer: string, own: string): string {
  let url: URL;
  try {
    url = new URL(referrer);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  return url.origin === own ? "" : url.origin;
}

/** What count.js is asked to send for one count. */
export interface CountVars {
  path: string;
  title: string;
  referrer: string;
  event: boolean;
  /** Count this event every time, rather than once per GoatCounter session; count.js sends it as `ns`. */
  no_session?: boolean;
}

/** The parts of count.js's `window.goatcounter` used here. */
export interface GoatCounter {
  no_onload?: boolean;
  no_events?: boolean;
  endpoint?: string;
  count?: (vars: CountVars) => void;
  get_data?: (vars: CountVars) => Record<string, unknown>;
  filter?: () => string | false;
}

declare global {
  interface Window {
    goatcounter?: GoatCounter;
    /** Set by the browser tests before a page loads, to count away from the live site. Only the test build reads it. */
    __entrypadMetricsHost?: boolean;
  }
}

/** True only in the e2e build (see vite.config.ts). */
declare const __ENTRYPAD_E2E__: boolean;

/** The parts of the window counting uses. */
export type MetricsWindow = Pick<Window, "location" | "navigator" | "document" | "goatcounter" | "__entrypadMetricsHost" | "localStorage">;

export interface Metrics {
  track: (name: MetricEvent) => void;
}

/** The fields count.js may send from `get_data`; `rnd`, which stops caching, is added after. */
const SENT_FIELDS = ["p", "r", "t", "e", "s", "b", "ns"] as const;

/** Repeats of one event closer together than this count once. */
export const REPEAT_MS = 2000;

/**
 * Fits count.js, once loaded, to the rules above. Its `get_data` adds the
 * page's query string (`q`, for campaign links), so only the listed fields
 * are kept, `ns` among them for events. Its `filter` reads localStorage
 * unguarded, which throws in an embed whose host blocks storage, and turns
 * away frames and localhost, which are decided here; the replacement keeps
 * the rest: no counting while the page is prerendered, or in a browser
 * where the owner has turned counting off with GoatCounter's
 * `#toggle-goatcounter`.
 */
export function harden(gc: GoatCounter, win: Pick<MetricsWindow, "document" | "localStorage">): boolean {
  const getData = gc.get_data;
  if (!gc.count || !getData) return false;
  gc.get_data = (vars) => {
    const data = getData(vars);
    const kept: Record<string, unknown> = {};
    for (const field of SENT_FIELDS) kept[field] = data[field];
    return kept;
  };
  gc.filter = () => {
    if ((win.document.visibilityState as string) === "prerender") return "visibilityState";
    try {
      if (win.localStorage.getItem("skipgc") === "t") return "disabled with #toggle-goatcounter";
    } catch {
      // Storage blocked: nothing was turned off here.
    }
    return false;
  };
  return true;
}

/**
 * Starts counting on one page: loads count.js, counts the page once it is
 * visible, then sends events as `track` is called. On the embed (`embed`),
 * only `embed:` events are sent; elsewhere, none of those are.
 */
export function createMetrics(win: MetricsWindow, options: { embed?: boolean } = {}): Metrics {
  const nav = win.navigator as Navigator & { globalPrivacyControl?: boolean };
  const allowed = countsAllowed({
    hostname: win.location.hostname,
    doNotTrack: nav.doNotTrack,
    globalPrivacyControl: nav.globalPrivacyControl,
    webdriver: nav.webdriver,
    testing: __ENTRYPAD_E2E__ && win.__entrypadMetricsHost === true,
  });
  if (!allowed) return { track: () => {} };

  const embed = options.embed === true;
  const doc = win.document;
  const referrer = referrerOrigin(doc.referrer, win.location.origin);
  /** When each event last happened, sent or not, so a run of repeats counts once however long it lasts. */
  const lastSeen = new Map<string, number>();
  const queue: CountVars[] = [];
  let ready = false;
  let failed = false;

  const send = (vars: CountVars) => {
    try {
      win.goatcounter?.count?.(vars);
    } catch (error) {
      // A count that fails must never break the page.
      console.warn("Entrypad couldn't send a usage count.", error);
    }
  };
  const begin = () => {
    send({ path: pagePath(win.location), title: "", referrer, event: false });
    ready = true;
    for (const vars of queue.splice(0)) send(vars);
  };

  win.goatcounter = { no_onload: true, no_events: true, endpoint: `${GOATCOUNTER_ORIGIN}/count` };
  const script = doc.createElement("script");
  script.src = COUNT_SCRIPT;
  script.integrity = COUNT_SCRIPT_INTEGRITY;
  script.async = true;
  script.addEventListener("load", () => {
    // A count.js without the parts `harden` replaces sends nothing.
    if (!win.goatcounter || !harden(win.goatcounter, win)) {
      failed = true;
      queue.length = 0;
      return;
    }
    // As count.js does: a page opened in a background tab counts once it is looked at.
    if (doc.visibilityState === "visible") return begin();
    const onVisible = () => {
      if (doc.visibilityState !== "visible") return;
      doc.removeEventListener("visibilitychange", onVisible);
      begin();
    };
    doc.addEventListener("visibilitychange", onVisible);
  });
  script.addEventListener("error", () => {
    failed = true;
    queue.length = 0;
  });
  doc.head.append(script);

  return {
    track(name) {
      if (failed || !isMetricEvent(name) || name.startsWith("embed:") !== embed) return;
      const now = Date.now();
      const last = lastSeen.get(name);
      lastSeen.set(name, now);
      if (last !== undefined && now - last < REPEAT_MS) return;
      const vars = { path: name, title: "", referrer: embed ? referrer : "", event: true, no_session: true };
      if (ready) send(vars);
      else queue.push(vars);
    },
  };
}

let current: Metrics | undefined;

/** Starts counting on this page; each public page calls it once. */
export function startMetrics(options: { embed?: boolean } = {}): void {
  current ??= createMetrics(window, options);
}

/** Counts one event, if counting is on and it didn't also happen in the two seconds before. */
export function track(name: MetricEvent): void {
  current?.track(name);
}
