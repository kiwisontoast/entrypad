import type { EntrypadSettings } from "@entrypad/core";
import { copyPng, encodeGif, gifBlob, serializeSvgWithFonts, svgBlob, svgSize, svgToCanvas, svgToPng } from "@entrypad/export";
import type { Fetcher, GifFrame } from "@entrypad/export";
import { theme } from "@entrypad/react";
import { Fragment, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement, RefObject } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { track } from "../metrics.js";
import type { ExportKind } from "../metrics.js";

/**
 * The export menu under each visual in the editor: SVG, PNG, PNG to the
 * clipboard, and a GIF that steps through the book one entry at a time (at
 * most export.gifMaxEntries entries, with progress and a cancel button).
 * Squiggles stay out unless export.includeDiagnostics is on.
 */

export interface ExportMenuProps {
  /** The section holding the visual; its first <svg> is what gets exported. */
  section: RefObject<HTMLElement | null>;
  /** File names start with this, e.g. "sunrise-bakery-t-accounts". */
  fileName: string;
  settings: EntrypadSettings;
  /** Number of entries, for the step-through. */
  count: number;
  /** Whether every dated entry falls in one month, so the GIF is the month's. */
  oneMonth?: boolean;
  /** The visual as it stood after `at` entries, read-only and without squiggles, for GIF frames. */
  renderAt: (at: number) => ReactElement;
  /** A share link to the live book, for "GIF + link". */
  shareLink: () => string;
  /** What the menu exports, as it reads after "Export": "T-accounts". Tells the menus apart for screen readers. */
  name?: string;
  /** Offer the step-through GIFs. Off for visuals that don't follow the entries, such as a project's NPV. */
  stepThrough?: boolean;
}

/** "Sunrise Bakery" and "T-accounts" -> "sunrise-bakery-t-accounts". */
export const slug = (...parts: string[]) =>
  parts
    .join(" ")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "entrypad";

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Font files fetched once per export, however many frames embed them. */
function cachedFetcher(): Fetcher {
  const cache = new Map<string, Promise<ArrayBuffer>>();
  return async (url) => {
    let bytes = cache.get(url);
    if (!bytes) {
      bytes = fetch(url).then((r) => {
        if (!r.ok) throw new Error(`Could not load font ${url}`);
        return r.arrayBuffer();
      });
      cache.set(url, bytes);
    }
    const data = await bytes;
    return { ok: true, arrayBuffer: async () => data };
  };
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/**
 * Renders the visual after 0, 1, ... `count` entries in a hidden container
 * and returns one standalone SVG per step. The live visual on the page is
 * left alone. Each step is drawn afresh rather than as a change from the
 * one before, since the drag engine animates a change (new cards fade in
 * over about 200 ms) and a frame taken mid-animation wouldn't match the
 * screen.
 */
async function stepThroughSvgs(renderAt: (at: number) => ReactElement, count: number, settings: EntrypadSettings, options: GifOptions): Promise<string[]> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, { position: "fixed", left: "-100000px", top: "0", pointerEvents: "none" });
  document.body.append(host);
  const root = createRoot(host);
  const fetcher = cachedFetcher();
  const svgs: string[] = [];
  try {
    for (let at = 0; at <= count; at++) {
      options.signal?.throwIfAborted();
      flushSync(() => root.render(<Fragment key={at}>{renderAt(at)}</Fragment>));
      await nextFrame();
      const svg = host.querySelector("svg");
      if (!svg) throw new Error("The visual didn't draw");
      svgs.push(
        await serializeSvgWithFonts(svg, { includeDiagnostics: settings.export.includeDiagnostics, embedFonts: settings.export.embedFonts, fetcher }),
      );
      options.onProgress?.(at + 1, 2 * (count + 1));
    }
  } finally {
    root.unmount();
    host.remove();
  }
  return svgs;
}

/** Progress and cancelling, for a step-through GIF. */
export interface GifOptions {
  /** Aborting it stops the GIF at the next frame, with an AbortError. */
  signal?: AbortSignal;
  /** Called as the frames are drawn, then again as each goes onto the GIF's canvas. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * A GIF of the step-through after 0, 1, ... `count` entries. Frames that
 * come out smaller (fewer cards, say) sit top left on the canvas colour.
 */
export async function stepThroughGif(renderAt: (at: number) => ReactElement, count: number, settings: EntrypadSettings, options: GifOptions = {}): Promise<Blob> {
  const svgs = await stepThroughSvgs(renderAt, count, settings, options);
  // GIFs can't be sharp at 3x without getting large; 2x is plenty for a slide.
  const scale = Math.min(2, settings.export.pngScale);
  const sizes = svgs.map(svgSize);
  const width = Math.round(Math.max(...sizes.map((s) => s.width)) * scale);
  const height = Math.round(Math.max(...sizes.map((s) => s.height)) * scale);
  const delay = settings.export.gifSecondsPerEntry * 1000;
  const frames: GifFrame[] = [];
  for (const [i, svg] of svgs.entries()) {
    options.signal?.throwIfAborted();
    const drawn = await svgToCanvas(svg, { scale });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = theme.canvas;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(drawn, 0, 0);
    const { data } = ctx.getImageData(0, 0, width, height);
    // The last frame holds twice as long before the loop starts again.
    frames.push({ data, width, height, delayMs: i === svgs.length - 1 ? delay * 2 : delay });
    options.onProgress?.(svgs.length + i + 1, 2 * svgs.length);
  }
  options.signal?.throwIfAborted();
  return gifBlob(encodeGif(frames));
}

export function ExportMenu({ section, fileName, settings, count, oneMonth = false, renderAt, shareLink, name, stepThrough = true }: ExportMenuProps) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  // Read by the click handlers, so a second click in the same moment can't start another export.
  const busyRef = useRef(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const gifRun = useRef<AbortController | null>(null);
  const startedBy = useRef<HTMLButtonElement | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  // A longer book's GIF stops after the first `limit` entries, and says so.
  const limit = settings.export.gifMaxEntries;
  const capped = count > limit;
  const gifEntries = Math.min(count, limit);
  const gifLabel = capped ? `Download GIF of the first ${limit} entries` : oneMonth ? "Download GIF of the month" : `Download GIF of all ${count} entries`;
  const gifSaved = capped ? `GIF saved with the first ${limit} of ${count} entries` : "GIF saved";
  const moreEntries = capped ? ` To include more, raise "Most entries in a GIF" in Settings.` : "";

  const makeGif = () => {
    const controller = new AbortController();
    gifRun.current = controller;
    setProgress({ done: 0, total: 2 * (gifEntries + 1) });
    return stepThroughGif(renderAt, gifEntries, settings, { signal: controller.signal, onProgress: (done, total) => setProgress({ done, total }) });
  };
  const cancelGif = () => gifRun.current?.abort();
  /** Escape cancels a GIF that is being made. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || !gifRun.current) return;
    e.preventDefault();
    cancelGif();
  };

  const currentSvg = () => {
    const svg = section.current?.querySelector("svg");
    if (!svg) throw new Error("Nothing to export yet");
    return serializeSvgWithFonts(svg, { includeDiagnostics: settings.export.includeDiagnostics, embedFonts: settings.export.embedFonts });
  };

  const run = (label: string, kind: ExportKind, task: () => Promise<string>) => async (e: MouseEvent<HTMLButtonElement>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    startedBy.current = e.currentTarget;
    setBusy(true);
    setStatus(label);
    try {
      setStatus(await task());
      track(`export:${kind}`);
    } catch (err) {
      const canceled = err instanceof DOMException && err.name === "AbortError";
      setStatus(canceled ? "GIF canceled." : err instanceof Error ? err.message : "Export failed");
    } finally {
      // The cancel button is about to go, so the focus goes back to the button that started the GIF.
      if (document.activeElement === cancelButton.current) startedBy.current?.focus();
      gifRun.current = null;
      busyRef.current = false;
      setProgress(null);
      setBusy(false);
    }
  };

  const all: [string, string, ExportKind, () => Promise<string>][] = [
    [
      "export-svg",
      "Download SVG",
      "svg",
      async () => {
        download(svgBlob(await currentSvg()), `${fileName}.svg`);
        return "SVG saved";
      },
    ],
    [
      "export-png",
      "Download PNG",
      "png",
      async () => {
        download(await svgToPng(await currentSvg(), { scale: settings.export.pngScale }), `${fileName}.png`);
        return "PNG saved";
      },
    ],
    [
      "export-copy",
      "Copy as PNG",
      "clipboard",
      async () => {
        // Started before any await, so the clipboard write still counts as part of the click.
        await copyPng(currentSvg().then((svg) => svgToPng(svg, { scale: settings.export.pngScale })));
        return "Copied. Paste it into a slide.";
      },
    ],
    [
      "export-gif",
      gifLabel,
      "gif",
      async () => {
        download(await makeGif(), `${fileName}.gif`);
        return `${gifSaved}.${moreEntries}`;
      },
    ],
    [
      "export-gif-link",
      "GIF + link",
      "gif",
      async () => {
        // For Google Slides and Keynote, which can't show live pages: the GIF
        // goes on the slide and links to the live book. The link is copied
        // first, while the click still allows clipboard writes.
        await navigator.clipboard.writeText(shareLink());
        download(await makeGif(), `${fileName}.gif`);
        return `${gifSaved} and link copied. Put the GIF on your slide and add the link to it.${moreEntries}`;
      },
    ],
  ];
  const items = stepThrough ? all : all.filter(([id]) => !id.startsWith("export-gif"));

  return (
    <details className="export" onKeyDown={onKeyDown}>
      <summary {...(name && { "aria-label": `Export ${name}` })}>Export</summary>
      <div className="export-items">
        {/* aria-disabled rather than disabled while busy: a disabled button would drop the focus to the page. */}
        {items.map(([id, label, kind, task]) => (
          <button
            key={id}
            type="button"
            className={id}
            aria-disabled={busy || undefined}
            onClick={run(id.startsWith("export-gif") ? "Making the GIF…" : "Exporting…", kind, task)}
          >
            {label}
          </button>
        ))}
        {progress && (
          <>
            <progress className="export-progress" max={progress.total} value={progress.done} aria-label="GIF progress" />
            <button ref={cancelButton} type="button" className="export-cancel" onClick={cancelGif}>
              Cancel
            </button>
          </>
        )}
        <span className="export-status" role="status">
          {status}
        </span>
      </div>
    </details>
  );
}
