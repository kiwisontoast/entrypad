import { Compartment, Prec } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView, highlightActiveLineGutter, lineNumbers } from "@codemirror/view";
import type { EntrypadSettings } from "@entrypad/core";

/**
 * The parts of the text editor that depend on the layout (decision 101).
 * On the desktop: line numbers, at the editor's usual size. On touch
 * layouts: text of `touch.textSize` pixels (iOS zooms into focused text
 * under 16px), and line numbers only with `touch.lineNumbers`, since they
 * take width a phone can't spare. The lint gutter stays in every layout.
 */
export const layoutText = new Compartment();

const sizes = new Map<number, Extension>();
/** A theme for one text size, made once per size. */
const textSize = (px: number) => {
  let theme = sizes.get(px);
  if (!theme) sizes.set(px, (theme = Prec.highest(EditorView.theme({ "&": { fontSize: `${px}px` } }))));
  return theme;
};

const numbers = [lineNumbers(), highlightActiveLineGutter()];

/** The layout's text extensions: everything `layoutText` holds. */
export function layoutTextExtensions(touch: boolean, settings: EntrypadSettings): Extension {
  if (!touch) return numbers;
  return [textSize(settings.touch.textSize), settings.touch.lineNumbers ? numbers : []];
}

/**
 * Tells the key bar when to look again at the text: the cursor moved, the
 * text changed, focus came or went, or the linter's findings changed.
 */
export const textEvents = new EventTarget();

export const textWatcher = EditorView.updateListener.of((update) => {
  if (update.selectionSet || update.docChanged || update.focusChanged || update.transactions.some((tr) => tr.effects.length)) {
    textEvents.dispatchEvent(new Event("change"));
  }
});
