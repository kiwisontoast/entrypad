import { redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import type { EntrypadSettings } from "@entrypad/core";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

/**
 * The editor's layouts for phones and tablets (decision 107). The desktop
 * layout is the editor as it always was; these restyle the same page:
 *
 * - `phone` (narrower than 600px): one pane at a time, chosen by tabs in a
 *   bar at the bottom.
 * - `landscape` (a phone on its side, shorter than 500px): the tabs in a
 *   rail on the left, the entries or the text beside the visuals.
 * - `tablet`: two panes as on the desktop, the left one switching between
 *   the entries and the text.
 *
 * Which one applies is worked out from the screen and the `touch.layout`
 * setting; everything else is CSS keyed on `data-layout` (touch.css).
 */

export type TouchLayout = "phone" | "landscape" | "tablet";
export type Tab = "entries" | "visuals" | "text";

const COARSE = "(pointer: coarse)";

/** The touch layout for a screen of this size, or undefined for the desktop one. O(1). */
export function touchLayoutFor(setting: EntrypadSettings["touch"]["layout"], coarse: boolean, width: number, height: number): TouchLayout | undefined {
  if (setting === "desktop" || (setting === "auto" && !coarse)) return undefined;
  if (width < 600) return "phone";
  if (height < 500) return "landscape";
  return "tablet";
}

/**
 * Follows the screen: the touch layout in use, or undefined for the
 * desktop one. It reads the layout viewport (`innerWidth`, `innerHeight`),
 * which an on-screen keyboard leaves alone, so the layout doesn't change
 * when the keyboard comes up.
 */
export function useTouchLayout(setting: EntrypadSettings["touch"]["layout"]): TouchLayout | undefined {
  const read = () => touchLayoutFor(setting, matchMedia(COARSE).matches, window.innerWidth, window.innerHeight);
  const [layout, setLayout] = useState(read);
  useEffect(() => {
    const update = () => setLayout(read());
    update();
    const query = matchMedia(COARSE);
    query.addEventListener("change", update);
    window.addEventListener("resize", update);
    return () => {
      query.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
    // `read` only depends on the setting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setting]);
  return layout;
}

/** The tabs a layout offers: a phone shows one pane at a time; wider layouts always show the visuals. */
export const tabsFor = (layout: TouchLayout): Tab[] => (layout === "phone" ? ["entries", "visuals", "text"] : ["entries", "text"]);

/** The tab to show, given the one asked for: wider layouts show the visuals beside the left pane anyway. */
export const shownTab = (layout: TouchLayout, tab: Tab): Tab => (layout !== "phone" && tab === "visuals" ? "entries" : tab);

const TAB_LABELS: Record<Tab, string> = { entries: "Entries", visuals: "Visuals", text: "Text" };

/**
 * Keeps a click on a bar button from taking focus away from the text, so
 * the on-screen keyboard stays up while Undo or Redo is pressed.
 */
const keepFocus = { onPointerDown: (e: { preventDefault: () => void }) => e.preventDefault(), onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() };

interface BarProps {
  layout: TouchLayout;
  tab: Tab;
  onTab: (tab: Tab) => void;
  view: EditorView | null;
  /** Extra buttons before Undo and Redo, such as New entry. */
  children?: ReactNode;
}

/**
 * The bottom bar on a phone, or the rail on the left of a phone on its side:
 * the tabs, then the actions. Undo and Redo run CodeMirror's own history,
 * so they undo typing, drags, fixes, imports and form saves alike
 * (decision 100).
 */
export function TouchBar({ layout, tab, onTab, view, children }: BarProps) {
  const shown = shownTab(layout, tab);
  const canUndo = view ? undoDepth(view.state) > 0 : false;
  const canRedo = view ? redoDepth(view.state) > 0 : false;
  return (
    <nav className="touch-bar" aria-label="Editor">
      <div className="touch-tabs" role="tablist" aria-label="Show">
        {tabsFor(layout).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`tab-${t}`}
            aria-selected={shown === t}
            aria-controls={`pane-${t}`}
            className="touch-tab"
            onClick={() => onTab(t)}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>
      <div className="touch-actions">
        {children}
        <button type="button" id="undo" className="icon" aria-label="Undo" title="Undo" disabled={!canUndo} {...keepFocus} onClick={() => view && undo(view)}>
          <ArrowIcon />
        </button>
        <button type="button" id="redo" className="icon" aria-label="Redo" title="Redo" disabled={!canRedo} {...keepFocus} onClick={() => view && redo(view)}>
          <ArrowIcon redo />
        </button>
      </div>
    </nav>
  );
}

/** A curved arrow back (Undo), or forward (Redo), drawn in the text colour. */
function ArrowIcon({ redo = false }: { redo?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" style={redo ? { transform: "scaleX(-1)" } : undefined}>
      <path d="M7 4 3 8l4 4M3.5 8H12a5 5 0 0 1 0 10H8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The "More" menu on touch layouts: the header's controls (example, open,
 * save, share links, settings) in a sheet. Escape or a tap outside closes it.
 */
export function useMoreMenu(enabled: boolean) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        document.getElementById("more")?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const button = enabled ? (
    <button type="button" id="more" aria-expanded={open} aria-controls="controls" onClick={() => setOpen((o) => !o)}>
      More
    </button>
  ) : null;
  const backdrop = enabled && open ? <div className="more-backdrop" aria-hidden="true" onClick={() => setOpen(false)} /> : null;
  return { open: enabled && open, setOpen, button, backdrop };
}
