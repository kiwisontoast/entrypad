import type { Book, EntrypadSettings, Model } from "@entrypad/core";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import { managerialVisuals } from "@entrypad/pack-managerial/react";
import type { InteractionProps, PackFile, PackVisual } from "@entrypad/react";
import { useRef, useState } from "react";
import { forVisuals } from "./analyse.js";
import type { Analysis } from "./analyse.js";
import { ExportMenu, slug } from "./exportMenu.js";
import { useLagging } from "./offscreen.js";
import type { Versioned } from "./offscreen.js";
import { isVisualName, track } from "../metrics.js";

/**
 * The packs' visuals in the editor, by the names `show` lines use. Adding a
 * pack visual to `financeVisuals`, `intermediateVisuals` or
 * `managerialVisuals` (or another pack's map here) is all it takes for the
 * editor, the embed player and its links to draw it.
 */
export const PACK_VISUALS: Readonly<Record<string, PackVisual>> = { ...financeVisuals, ...intermediateVisuals, ...managerialVisuals };

/**
 * What a file gives the pack visuals: its book, its model blocks and the
 * settings it was read with, as `forVisuals` keeps them: the same objects
 * while unchanged, so a keystroke that changes nothing a pack visual draws
 * doesn't redraw it.
 */
export function packFile(analysis: Analysis): PackFile {
  const kept = forVisuals(analysis);
  return { book: kept.book, models: kept.models, settings: kept.resolved };
}

/** How many times each visual has drawn a state, by section name, for the browser tests. */
const renders: Record<string, number> = {};
const counters = new Map<string, () => void>();

/** The function a visual calls each time it draws, the same one on every render. */
export function countRenders(name: string): () => void {
  let count = counters.get(name);
  if (!count) counters.set(name, (count = () => void (renders[name] = (renders[name] ?? 0) + 1)));
  return count;
}

/** The draws so far, by section name. */
export const packRenders = (): Record<string, number> => ({ ...renders });

/**
 * The pack visuals the editor draws for a file, like the asset schedule:
 * every one with something to draw, those the `show` lines name first, in
 * the order named. One section each, drawing one subject at a time, so no
 * visual appears twice on the page and no element id is used twice.
 */
export function packSections(analysis: Analysis): string[] {
  const file = packFile(analysis);
  const drawable = Object.keys(PACK_VISUALS).filter((name) => PACK_VISUALS[name]!.subjects(file).length > 0);
  const named = analysis.shows.map((s) => s.visual).filter((v) => drawable.includes(v));
  return [...new Set([...named, ...drawable])];
}

/** What a pack section draws from, numbered so the newer of two can be told apart (see useLagging). */
export interface PackInputs extends Versioned {
  analysis: Analysis;
  settings: EntrypadSettings;
  at: number | undefined;
  width: number;
}

export interface PackSectionProps {
  name: string;
  /** The latest inputs, drawn while the section is in view. */
  inputs: PackInputs;
  /** The inputs once typing has paused, drawn while it is out of sight (see useSettled). */
  settled: PackInputs;
  /** Out of sight wherever it is: on a phone, while another tab is shown. */
  hidden: boolean;
  interaction: InteractionProps;
  shareLink: () => string;
  /** A drag's new book, with the book the visual drew it from, so a change to an older book is refused. */
  onBookChange: (base: Book, book: Book) => void;
  onModelChange: (visual: PackVisual, model: Model, next: unknown) => void;
}

/**
 * One pack visual with its export menu. When the file has several things
 * it can draw (two projects, say) and the visual has no menu of its own, a
 * menu above it picks one; it starts on the one the first `show` line
 * names.
 */
export function PackSection({ name, inputs: latest, settled, hidden, interaction, shareLink, onBookChange, onModelChange }: PackSectionProps) {
  const visual = PACK_VISUALS[name]!;
  const ref = useRef<HTMLElement>(null);
  // Out of sight, the section waits for typing to pause and then redraws without animating, as the book's visuals do.
  const { inputs, animate } = useLagging(ref, latest, settled, hidden);
  const { analysis, settings, at, width } = inputs;
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const file = packFile(analysis);
  const subjects = visual.subjects(file);
  const subject = chosen !== undefined && subjects.some((s) => s.key === chosen) ? chosen : visual.pick(file, analysis.shows.find((s) => s.visual === name));
  const label = subjects.find((s) => s.key === subject)?.label;
  const display = settings.display;
  const stepAt = visual.stepsThrough && at !== undefined ? { at } : {};
  // A GIF is "of the month" only when every dated entry falls in one month.
  const oneMonth = new Set(analysis.book.entries.flatMap((e) => (e.date ? [e.date.slice(0, 7)] : []))).size <= 1;
  /** A drag in the visual, counted by its name. */
  const dragged = () => {
    if (isVisualName(name)) track(`drag:${name}`);
  };

  return (
    <section id={name} ref={ref} aria-label={visual.label}>
      {subjects.length > 1 && !visual.picksItself && (
        <div className="pack-pick">
          <label>
            {visual.label}{" "}
            <select id={`${name}-pick`} value={subject} onChange={(e) => setChosen(e.target.value)}>
              {subjects.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {visual.render({
        file,
        ...(subject !== undefined && { subject }),
        onModelChange: (model, next) => {
          dragged();
          onModelChange(visual, model, next);
        },
        onBookChange: (book) => {
          dragged();
          onBookChange(file.book, book);
        },
        ...stepAt,
        showDiagnostics: display.showDiagnostics,
        diagnostics: forVisuals(analysis).findings,
        maxWidth: width,
        ...interaction,
        animateChanges: animate && interaction.animateChanges !== false,
        onRenderState: countRenders(name),
      })}
      <ExportMenu
        section={ref}
        name={visual.label.toLowerCase()}
        fileName={slug(label ?? analysis.book.name ?? "book", visual.label)}
        settings={settings}
        count={analysis.book.entries.length}
        oneMonth={oneMonth}
        stepThrough={visual.stepsThrough}
        shareLink={shareLink}
        renderAt={(n) => visual.render({ file, ...(subject !== undefined && { subject }), at: n, controls: false, maxWidth: width })}
      />
    </section>
  );
}
