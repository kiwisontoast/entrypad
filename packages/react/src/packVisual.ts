import type { Book, Diagnostic, EntrypadSettings, Model, Show, TextChange } from "@entrypad/core";
import type { ReactElement } from "react";
import type { Theme } from "./theme.js";
import type { InteractionProps, StaticProps } from "./visual.js";

/**
 * How a pack's visual plugs into the places that draw `show` lines (the
 * editor, the embed player, `@entrypad/markdown` and the Obsidian plugin)
 * without any of them knowing the pack. A pack exports a map from `show`
 * names to these, e.g. the finance pack's `financeVisuals`:
 *
 *     { npv: ..., dcf: ..., loan: ... }
 *
 * A visual draws one subject at a time: a model block (a project, a DCF
 * model) or something in the book (a loan). Its drags come back through
 * `onModelChange` (a model's new inputs) or `onBookChange` (a new book). A
 * viewer keeps them as they are; an editor writes them into the text with
 * `modelChanges` or core's `bookChanges`.
 */
export interface PackVisual {
  /** What the visual is called in menus and labels, e.g. "Net present value". */
  label: string;
  /** Whether it follows the book's entries, so stepping through them (and a GIF of the month) means something. */
  stepsThrough: boolean;
  /** Whether it has its own menu for choosing among several subjects, so a host adds none. */
  picksItself?: boolean;
  /** Everything in the file this visual can draw, in text order. Empty when there is nothing to draw. */
  subjects: (file: PackFile) => PackSubject[];
  /**
   * The subject a `show` line picks, as a key from `subjects`: the one its
   * option names, else (for a model) the nearest one above the line, else
   * the first. Undefined when the file has none.
   */
  pick: (file: PackFile, show?: Show) => string | undefined;
  /** For model visuals: the text changes that write a model's new inputs back into the file. */
  modelChanges?: (text: string, model: Model, next: unknown) => TextChange[];
  /** Draws one subject. Live when `onModelChange` or `onBookChange` is given and `staticRender` is off. */
  render: (props: PackVisualProps) => ReactElement;
}

/** What a pack visual reads: the file's book, its model blocks and the settings it was read with. */
export interface PackFile {
  book: Book;
  models: readonly Model[];
  /** The settings the file was read with (`ParseResult.resolved`). */
  settings: EntrypadSettings;
}

/** One thing a pack visual can draw, for a host's menu. */
export interface PackSubject {
  /** Stable while the file is edited: a model's place among the file's models, or a book item's id. */
  key: string;
  label: string;
}

export interface PackVisualProps extends InteractionProps, StaticProps {
  file: PackFile;
  /** The subject to draw, a key from `subjects`. Defaults to `pick(file)`. */
  subject?: string;
  /** Called with a model and its new inputs when a drag or key press changes them. */
  onModelChange?: (model: Model, next: unknown) => void;
  /** Called with the new book when a drag or key press changes something in it. */
  onBookChange?: (book: Book) => void;
  /** The books as they stood after this many entries, for visuals that step through. */
  at?: number;
  showDiagnostics?: boolean;
  /** The findings to draw; each visual keeps those about its subject. */
  diagnostics?: readonly Diagnostic[];
  /** Show the visual's own controls (switches, menus) above the drawing. Exports and static figures leave them out. */
  controls?: boolean;
  theme?: Theme;
  /** Width available, in pixels. */
  maxWidth?: number;
}

/** The pack visuals the file's `show` lines name, in the order first named, by name. */
export function shownPackVisuals(shows: readonly Show[], visuals: Readonly<Record<string, PackVisual>>): string[] {
  return [...new Set(shows.map((s) => s.visual).filter((v) => Object.hasOwn(visuals, v)))];
}
