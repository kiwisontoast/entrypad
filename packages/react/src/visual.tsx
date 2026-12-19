import { diagnose, formatCents, footTree } from "@entrypad/core";
import type { Account, Book, Diagnostic, FootNode } from "@entrypad/core";
import { renderStateReadOnly } from "dragology";
import type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx } from "dragology";
import { Children, createElement, isValidElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HTMLAttributes, ReactElement, ReactNode, RefObject } from "react";
import type { Highlight, HighlightStore } from "./highlight.js";
import { usePointerGuard } from "./pointerGuard.js";
import { SR_ONLY } from "./statementParts.js";
import { theme as defaultTheme } from "./theme.js";
import type { Theme } from "./theme.js";
import { DRAG_HANDLE_ATTR, TOUCH_SCROLL_CSS, useTouchScroll } from "./touchScroll.js";

/** The props every Entrypad visual shares. */
export interface VisualProps {
  book: Book;
  /** Called with the new book when a drag or key press changes it. Without it the visual is read-only. */
  onBookChange?: (book: Book) => void;
  /** Draw findings as squiggles. The editor turns this on; exports and embeds leave it off. */
  showDiagnostics?: boolean;
  /** The findings to draw. Defaults to `diagnose(book)`. */
  diagnostics?: readonly Diagnostic[];
  /** Ids of the accounts to show, in order. */
  accounts?: readonly string[];
  /** Show the books as they stood after this many entries, for step-through. */
  at?: number;
  theme?: Theme;
  /** Width available, in pixels; the layout fits itself inside it. */
  maxWidth?: number;
}

/**
 * Draws a visual as plain SVG, without the drag engine: for rendering on a
 * server (Markdown, static pages) or anywhere nothing should move. Nothing
 * can be dragged, and no browser APIs are touched, so it works with
 * `renderToStaticMarkup`.
 */
export interface StaticProps {
  staticRender?: boolean;
}

/** Roles that make an element a control, and the states that only a control has. */
const CONTROL_ROLES = new Set(["button", "slider", "spinbutton", "checkbox", "switch", "tab", "link"]);
const CONTROL_STATES = new Set(["aria-expanded", "aria-pressed", "aria-checked", "aria-selected", "aria-disabled", "aria-valuenow", "aria-valuemin", "aria-valuemax", "aria-valuetext"]);

/**
 * Strips the drag engine's own props from a drawn tree, so React renders it
 * as plain SVG. A static drawing is one image (`role="img"`), so nothing in
 * it takes the focus or acts as a control (WCAG 4.1.2): a class row's or a
 * schedule heading's button role, its Tab stop and its states go too.
 */
function plain(node: ReactNode): ReactNode {
  if (!isValidElement<Record<string, unknown>>(node)) return node;
  // Components (memoised static parts) draw themselves.
  if (typeof node.type !== "string") return node;
  const props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node.props)) {
    if (k.startsWith("dragology") || k === "children" || typeof v === "function") continue;
    if (k === "tabIndex" || CONTROL_STATES.has(k) || (k === "role" && CONTROL_ROLES.has(String(v)))) continue;
    props[k] = v;
  }
  return createElement(node.type, props, ...Children.toArray(node.props.children as ReactNode).map(plain));
}

/**
 * A draggable's drawing of one state, as plain SVG: what the drag engine
 * would show before anything moves. `draw` is the draggable itself; it is
 * given no drag builder, so it must only use one inside drag callbacks.
 */
export function staticSvg<T extends object>(draw: Draggable<T>, state: T, width: number, height: number, theme: Theme, label: string): ReactElement {
  // No drag builder: in static mode the draw function never starts a drag.
  const props = { state, d: undefined, draggedId: null, setState: () => {}, isTracking: false };
  const tree = draw(props as unknown as Parameters<Draggable<T>>[0]);
  return (
    <div role="img" aria-label={label} style={{ display: "inline-block", maxWidth: "100%", fontFamily: theme.font }}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: "100%", height: "auto", display: "block" }}>
        {plain(tree)}
      </svg>
    </div>
  );
}

/** Performance and touch options, from the display settings. */
export interface InteractionProps {
  /** Draw unchanging parts as memoised components (`display.staticPartsAsComponents`). */
  staticPartsAsComponents?: boolean;
  /** One finger per drag (`display.singlePointerDrags`). */
  singlePointerDrags?: boolean;
  /** A finger on an empty part scrolls the page (`display.touchScroll`). */
  touchScroll?: boolean;
  /**
   * Animate the drawing from one state to the next when the props change it
   * (default true). Off, a change redraws the visual afresh: the editor turns
   * it off for visuals scrolled out of sight, where nobody would see the
   * animation and drawing it would take several frames.
   */
  animateChanges?: boolean;
  /**
   * Finger drags (`touch.dragging`). When off, a finger on something that
   * could be dragged scrolls the page instead; taps and the mouse still
   * work. On by default.
   */
  fingerDrags?: boolean;
  /**
   * Called when a line, posting or amount is tapped or clicked, in place of
   * the visual's own click behaviour (such as picking a posting up to move
   * it), so a host page can offer the same changes as the drags by tap
   * (WCAG 2.5.7). Keys work as before.
   */
  onSelect?: (target: TapTarget) => void;
  /**
   * The size, in CSS pixels, of the area that catches a finger on each line
   * that can be dragged (`touch.handleSize`): rows of postings and card
   * lines are spaced this far apart, at least 24 (WCAG 2.5.8), so each
   * area is the full row and neighbours never overlap. Without it, visuals
   * keep their desktop spacing.
   */
  targetSize?: number;
  /** Instrumentation: called whenever a drag starts or ends. */
  onDragStatus?: (status: "idle" | "dragging") => void;
  /** Instrumentation: called each time the visual draws a state, including the previews drawn mid-drag. */
  onRenderState?: () => void;
}

/** What was tapped: an entry, and the line within it when there is one. */
export interface TapTarget {
  entry: string;
  line?: number;
}

/** The smallest spacing of rows with drag handles: WCAG 2.5.8's 24 pixels. */
export const MIN_TARGET = 24;

/** The spacing of touch-sized rows: the target size asked for, and never under 24 or the desktop spacing. */
export const touchRow = (desktop: number, targetSize: number | undefined) => (targetSize ? Math.max(desktop, MIN_TARGET, targetSize) : desktop);

/** The touch area of a handle, in pixels, across and down: 24 (WCAG 2.5.8), or the larger target asked for (`touch.handleSize`). */
export const handleArea = (targetSize: number | undefined) => Math.max(MIN_TARGET, targetSize ?? MIN_TARGET);

/** The book as it stood after the first `at` entries. */
export function viewBook(book: Book, at?: number): Book {
  return at === undefined || at >= book.entries.length ? book : { ...book, entries: book.entries.slice(0, Math.max(0, at)) };
}

/** Whether two findings draw the same squiggle: visuals use only these fields. */
const drawnAlike = (a: Diagnostic, b: Diagnostic) =>
  a.code === b.code &&
  a.severity === b.severity &&
  a.message === b.message &&
  a.target.entry === b.target.entry &&
  a.target.line === b.target.line &&
  a.target.account === b.target.account;

/**
 * `next`, or the array the last render returned when the two hold the same
 * items in the same order. A visual rebuilds its drawing whenever such an
 * array is new, so one with the same items must not be.
 */
function useSameItems<T>(next: readonly T[], alike: (a: T, b: T) => boolean = Object.is): readonly T[] {
  const kept = useRef(next);
  const was = kept.current;
  if (was !== next && (was.length !== next.length || was.some((item, i) => !alike(item, next[i]!)))) kept.current = next;
  return kept.current;
}

/**
 * The findings to draw: the ones given, or the book's own, and of those only
 * the ones `relevant` picks (a module-level function, so it keeps its
 * identity). The same array as last time while they would draw the same.
 */
export function useFindings(book: Book, given: readonly Diagnostic[] | undefined, show: boolean, relevant?: (f: Diagnostic) => boolean): readonly Diagnostic[] {
  const findings = useMemo(() => {
    if (!show) return [];
    const all = given ?? diagnose(book);
    return relevant ? all.filter(relevant) : all;
  }, [book, given, show, relevant]);
  return useSameItems(findings, drawnAlike);
}

/** The accounts a visual draws: those asked for, or else every account the book uses, in chart order. */
export function useVisibleAccounts(book: Book, ids: readonly string[] | undefined): readonly Account[] {
  const accounts = useMemo(() => {
    const byId = new Map(book.chart.map((a) => [a.id, a]));
    if (ids) return ids.map((id) => byId.get(id)).filter((a): a is Account => a !== undefined);
    const used = new Set(book.entries.flatMap((e) => e.lines.map((l) => l.account)));
    return book.chart.filter((a) => used.has(a.id));
  }, [book.chart, book.entries, ids]);
  return useSameItems(accounts);
}

export const money = (cents: number, book: Book) => formatCents(cents, book.settings.decimals);

/**
 * A figure as a screen reader should say it. A negative figure is drawn in
 * parentheses, which screen readers skip or read as punctuation, so it
 * becomes "negative 1,200".
 */
export const spokenMoney = (cents: number, book: Book) => (cents < 0 ? `negative ${money(-cents, book)}` : money(cents, book));

/** An amount with its currency, for a slider's or spin button's value text: "$12,000", or "negative $500". */
export function amountText(cents: number, book: Book): string {
  const figure = money(Math.abs(cents), book);
  const text = book.settings.currency === "USD" ? `$${figure}` : `${figure} ${book.settings.currency}`;
  return cents < 0 ? `negative ${text}` : text;
}

/**
 * ARIA attributes whose value is a string that changes with the state, such
 * as a slider's `aria-valuetext`, a toggle's `aria-expanded`, or the name of
 * an amount that moves to another account. Dragology blends every attribute
 * between two renders and throws on two different strings, but it never
 * blends `data-` attributes, so a visual sets `data-entrypad-aria-<name>`
 * instead and its shell copies the value across (see useAriaMirror). Input
 * roles such as a spin button need a real `aria-label`: checkers don't take
 * their name from an SVG <title>.
 */
const MIRRORED = ["valuetext", "expanded", "label"] as const;
export const mirroredAria = (name: (typeof MIRRORED)[number], value: string) => ({ [`data-entrypad-aria-${name}`]: value });

function useAriaMirror(container: RefObject<Element | null>): void {
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const sync = () => {
      for (const name of MIRRORED) {
        for (const el of root.querySelectorAll(`[data-entrypad-aria-${name}]`)) {
          const value = el.getAttribute(`data-entrypad-aria-${name}`)!;
          if (el.getAttribute(`aria-${name}`) !== value) el.setAttribute(`aria-${name}`, value);
        }
      }
    };
    sync();
    // Dragology replaces elements while it animates, so new ones are caught as they arrive.
    const observer = new MutationObserver(sync);
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: MIRRORED.map((n) => `data-entrypad-aria-${n}`) });
    return () => observer.disconnect();
  }, [container]);
}

/**
 * Dragology draws a component (a memoised static part, which it neither
 * walks nor blends)
 * through a React portal into a bare <g> it creates. React listens for focus
 * events on every portal container, and Chrome makes an SVG element with
 * focus listeners focusable, so each static part became an empty Tab stop.
 * Given as the ref of a static part's outer <g>, this takes the container
 * out of the Tab order. Only a bare <g> is touched, so a part drawn as plain
 * SVG inside one of the visual's own groups is left alone.
 */
export function outOfTabOrder(el: Element | null): void {
  const container = el?.parentElement;
  if (container?.tagName === "g" && container.attributes.length === 0) container.setAttribute("tabindex", "-1");
}

/**
 * Moves the focus to an element of a visual once a change has drawn, and
 * keeps it there while the change animates: Dragology may replace the
 * element mid-animation, which drops the focus to the page. For a second
 * afterwards a lost focus is put back on the element; a deliberate move
 * elsewhere (Tab, a click on another control) is left alone.
 */
export function useFocusKeeper(container: RefObject<Element | null>): (selector: string) => void {
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return useCallback(
    (selector: string) => {
      cancelAnimationFrame(frame.current);
      const until = performance.now() + 1000;
      let placed = false;
      const tick = () => {
        const el = container.current?.querySelector<HTMLElement | SVGElement>(selector);
        const active = document.activeElement;
        const lost = active === null || active === document.body || !active.isConnected;
        if (el && el !== active && (!placed || lost)) el.focus();
        if (el && document.activeElement === el) placed = true;
        if (performance.now() < until) frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    },
    [container],
  );
}

/**
 * The figure to show for every node of a statement, by id. With footing on
 * (`display.footColumns`) the columns add up as shown (see `footTree`);
 * with it off, each figure is shown exactly and rounded on its own.
 */
export function shownFigures(root: FootNode, book: Book, foot: boolean): Map<string, number> {
  if (foot) return footTree(root, book.settings.decimals);
  const out = new Map<string, number>();
  const walk = (node: FootNode) => {
    out.set(node.id, node.value);
    node.parts?.forEach(walk);
  };
  walk(root);
  return out;
}

/** A spell-check style wavy underline of the given width, starting at the origin. */
export function squiggle(width: number): string {
  let d = "M0 0";
  for (let x = 0; x < Math.max(4, width); x += 4) d += " q 1 -2.5 2 0 q 1 2.5 2 0";
  return d;
}

/** A rectangle in the visual's own (canvas) coordinates. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A drop target that renders its preview only once the pointer enters it.
 * Dragology's own `d.dropTarget` renders its state as soon as a drag starts,
 * so a drag with 30 possible targets renders the whole visual 30 times on
 * its first frame. Here the target's box comes from the visual's layout
 * instead, and the preview is rendered (once) on first entry.
 */
export function lazyDropTarget<T extends object>(d: DragSpecBuilder<T>, box: Box, state: T): DragSpec<T> {
  return d.custom((ctx) => {
    let preview: LayeredSvgx | undefined;
    const render = () => (preview ??= renderStateReadOnly(ctx, state));
    return (frame) => {
      const { x, y } = frame.pointer;
      const inside = x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
      return { preview: render, dropState: state, gap: inside ? 0 : Infinity };
    };
  });
}

/**
 * How much one step of an amount drag (a pixel, or an arrow key press) adds:
 * the largest power of ten that is at most 1% of the amount, and never less
 * than the book's smallest unit (a dollar, or a cent with two decimals).
 */
export function amountStep(cents: number, decimals: 0 | 2): number {
  let step = decimals === 2 ? 1 : 100;
  while (step * 10 * 100 <= Math.abs(cents)) step *= 10;
  return step;
}

/**
 * A copy of the book with one line's amount changed. When the other side of
 * the entry has a single line, that line changes by the same difference, so
 * a balanced entry stays balanced; otherwise the entry is left unbalanced
 * and its squiggle says so. A line that was left blank keeps its blank, since
 * the parser will fill it in again. The book itself when the amount is
 * already that, so a drag that ends where it started changes nothing.
 */
export function withAmount(book: Book, entryId: string, lineIndex: number, cents: number): Book {
  const line = book.entries.find((e) => e.id === entryId)?.lines[lineIndex];
  if (!line || line.amount === cents) return book;
  return {
    ...book,
    entries: book.entries.map((e) => {
      if (e.id !== entryId) return e;
      const line = e.lines[lineIndex];
      if (!line || line.amount === cents) return e;
      const delta = cents - line.amount;
      const others = e.lines.flatMap((l, i) => (l.side !== line.side ? [i] : []));
      const partner = others.length === 1 ? others[0] : undefined;
      return {
        ...e,
        lines: e.lines.map((l, i) => {
          if (i === lineIndex) {
            // Written out from now on, even if it was inferred before.
            const { blank: _b, inferred: _i, ...rest } = l;
            return { ...rest, amount: cents };
          }
          return i === partner ? { ...l, amount: l.amount + delta } : l;
        }),
      };
    }),
  };
}

/**
 * Dragging an amount up or down to change it, while the pointer stays inside
 * `box`. Each pixel up adds one `step`, each pixel down takes one away, and
 * the amount never goes below one step. Outside the box the spec gives way
 * (an infinite gap), so a `closest` around it can switch to another drag.
 * The amount stays where it is on screen; only its value changes.
 */
export function scrubAmount<T extends object>(
  d: DragSpecBuilder<T>,
  box: Box,
  start: number,
  step: number,
  stateFor: (cents: number) => T,
): DragSpec<T> {
  return d.custom((ctx) => {
    const previews = new Map<number, LayeredSvgx>();
    // Measured from where the pointer was on the drag's first frame.
    let originY: number | undefined;
    return (frame) => {
      const { x, y } = frame.pointer;
      originY ??= y;
      const inside = x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
      const steps = Math.round(originY - y);
      const cents = Math.max(step, start + steps * step);
      const state = stateFor(cents);
      const preview = () => {
        let p = previews.get(cents);
        if (!p) previews.set(cents, (p = renderStateReadOnly(ctx, state)));
        return p;
      };
      // The preview is the state dropped, so a drop transition would move nothing, and on a large drawing costs a long frame.
      return { preview, dropState: state, gap: inside ? 0 : Infinity, dropTransition: false };
    };
  });
}

/**
 * An invisible target that makes a small control at least 24 px tall to
 * point at (WCAG 2.5.8), in the control's own coordinates. A <path> rather
 * than a <rect>, so the control's own rect (its highlight) stays its only one.
 */
export const hitArea = (x: number, y: number, width: number, height: number) => <path d={`M${x} ${y}h${width}v${height}h${-width}z`} fill="transparent" />;

/** Marks drag handles so a finger on them drags instead of scrolling (see useTouchScroll). */
export const DRAG_HANDLE = { [DRAG_HANDLE_ATTR]: "" };

export const resolveTheme = (t?: Theme) => t ?? defaultTheme;

/**
 * A function that keeps its identity from one render to the next and always
 * calls the latest `fn`. Dragology redraws a whole visual whenever the
 * renderer's `onDropState` is a new function, so a handler made afresh on
 * each render would redraw every visual on every render of its parent.
 */
export function useLatest<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

/**
 * A key for the drag renderer that changes when any of `inputs` (the props
 * that set what the visual draws, such as the book) changes while `animate`
 * is off, so Dragology starts afresh from the new state instead of animating
 * to it (see `animateChanges`). Changes from inside the visual (a highlight,
 * a picked-up amount) keep the key, so the element with focus stays.
 */
export function useRedrawKey(inputs: readonly unknown[], animate: boolean): number {
  const last = useRef({ inputs, key: 0 });
  const was = last.current;
  if (was.inputs.length !== inputs.length || was.inputs.some((v, i) => !Object.is(v, inputs[i]))) {
    last.current = { inputs, key: animate ? was.key : was.key + 1 };
  }
  return last.current.key;
}

/** Reports a renderer's drags to the shared highlight and to an optional listener. */
export function useDragReporter(store: HighlightStore, onDragStatus?: (s: "idle" | "dragging") => void) {
  const dragging = useRef(false);
  return useCallback(
    (status: "idle" | "dragging") => {
      if (status === "dragging" && !dragging.current) {
        dragging.current = true;
        store.dragStarted();
      } else if (status === "idle" && dragging.current) {
        dragging.current = false;
        store.dragEnded();
      }
      onDragStatus?.(status);
    },
    [store, onDragStatus],
  );
}

/**
 * Marks an element as belonging to an entry (and a line), for the linked
 * highlight. Visuals read these attributes from the container rather than
 * putting handlers on each element, because while Dragology animates a
 * change it keeps the old render's handlers on every element.
 */
export const entryAttrs = (entry: string, line?: number) => ({
  "data-entrypad-entry": entry,
  ...(line !== undefined && { "data-entrypad-line": String(line) }),
});

/**
 * Dragology starts a drag on pointerdown unless the element has a click
 * handler, in which case it waits for a little movement first. Draggable
 * elements carry this no-op so a plain click still counts as a click; the
 * container handles it.
 */
export const KEEP_CLICKS = { onClick: () => {} };

/** The element under an event that carries `data-<name>`, if any. */
export function closestWith(target: EventTarget | null, name: string): Element | null {
  return target instanceof Element ? target.closest(`[data-${name}]`) : null;
}

/** Container handlers that keep the shared highlight on whatever line is under the pointer or focused. */
export function highlightHandlers(store: HighlightStore) {
  const at = (target: EventTarget | null): Highlight | null => {
    const el = closestWith(target, "entrypad-entry");
    if (!el) return null;
    const line = el.getAttribute("data-entrypad-line");
    return { entry: el.getAttribute("data-entrypad-entry")!, ...(line !== null && { line: Number(line) }) };
  };
  // A finger doesn't hover: lighting up an entry as one lands would redraw every linked visual just
  // as a drag starts (the pick-up delay on phones). On touch the highlight comes from a tap instead.
  const hovers = (e: { pointerType?: string }) => e.pointerType !== "touch";
  return {
    onPointerOver: (e: { target: EventTarget | null; pointerType?: string }) => {
      if (hovers(e)) store.set(at(e.target));
    },
    onPointerLeave: (e: { pointerType?: string }) => {
      if (hovers(e)) store.set(null);
    },
    onFocus: (e: { target: EventTarget | null }) => store.set(at(e.target)),
    onBlur: () => store.set(null),
  };
}

type ContainerHandlers = Partial<Pick<HTMLAttributes<HTMLDivElement>, "onClick" | "onKeyDown" | "onPointerOver" | "onPointerLeave" | "onFocus" | "onBlur">>;

interface ShellProps {
  label: string;
  theme: Theme;
  singlePointerDrags: boolean;
  touchScroll: boolean;
  onAbort: () => void;
  handlers?: ContainerHandlers;
  /** The container, for a visual that moves the focus inside it (see useFocusKeeper). */
  containerRef?: RefObject<HTMLDivElement | null>;
  /** Read only by screen readers, after the drawing: a table of the figures, say. */
  screenReader?: ReactNode;
  /** A status message for screen readers, such as a changed balance. Give it (even empty) to have the region at all. */
  announce?: string;
  /** See `InteractionProps.fingerDrags`. */
  fingerDrags?: boolean | undefined;
  /** See `InteractionProps.onSelect`. */
  onSelect?: ((target: TapTarget) => void) | undefined;
  /** Size of the stepper's buttons, in pixels: `targetSize` where one is given. */
  stepSize?: number | undefined;
  children: (epoch: number) => ReactNode;
}

/** How far a pointer may move between pressing and releasing for the release to count as a tap. */
const TAP_SLOP = 10;

/**
 * Marks a handle whose value steps up and down with the arrow keys (an
 * amount, a slider). Clicking or tapping it shows a small stepper with
 * Decrease and Increase buttons, which press those keys for it: the
 * single-pointer alternative to dragging it (WCAG 2.5.7). The handle needs
 * an `id`, so the stepper can find it again after a redraw.
 */
export const STEPS = { "data-entrypad-steps": "" };

/**
 * STEPS with buttons named for what they change. `y` names the Decrease and
 * Increase pair (the down and up arrow keys); `x` adds a pair that presses
 * the left and right arrow keys, for a handle that moves two ways (a date
 * and an amount) or only sideways (`y: false`). The names stay the same
 * for the life of the handle, as Dragology needs of every attribute.
 */
export function namedSteps(names: { x?: readonly [string, string]; y?: readonly [string, string] | false }): Record<string, string> {
  return {
    "data-entrypad-steps": names.y === false ? "x" : "",
    ...(names.x && { "data-entrypad-steps-x": names.x.join("|") }),
    ...(names.y && { "data-entrypad-steps-y": names.y.join("|") }),
  };
}

/** One of the stepper's buttons: its name, its symbol and the arrow key it presses. */
interface StepButton {
  name: string;
  symbol: string;
  key: string;
}

/** Where the stepper sits, under the handle it steps, in the container's coordinates, and its buttons. */
interface StepperAt {
  id: string;
  x: number;
  y: number;
  buttons: StepButton[];
}

/** The buttons a handle's stepper shows, from its attributes (see namedSteps). */
function stepButtons(handle: Element): StepButton[] {
  const pair = (name: string, fallback?: [string, string]) => {
    const value = handle.getAttribute(name)?.split("|");
    return value?.length === 2 ? (value as [string, string]) : fallback;
  };
  const y = handle.getAttribute("data-entrypad-steps") === "x" ? undefined : pair("data-entrypad-steps-y", ["Decrease", "Increase"]);
  const x = pair("data-entrypad-steps-x");
  return [
    ...(x ? [{ name: x[0], symbol: "\u2190", key: "ArrowLeft" }] : []),
    ...(y ? [{ name: y[0], symbol: "\u2212", key: "ArrowDown" }, { name: y[1], symbol: "+", key: "ArrowUp" }] : []),
    ...(x ? [{ name: x[1], symbol: "\u2192", key: "ArrowRight" }] : []),
  ];
}

/** The stepper's look: two small buttons in the visual's own colours. */
const stepperStyle = (theme: Theme, size: number) => ({
  box: {
    position: "absolute" as const,
    display: "flex",
    gap: 4,
    padding: 3,
    border: `1px solid ${theme.border}`,
    borderRadius: 8,
    background: theme.surface,
    boxShadow: "0 2px 8px rgb(31 35 40 / 0.15)",
    zIndex: 2,
  },
  button: {
    width: size,
    height: size,
    padding: 0,
    border: `1px solid ${theme.border}`,
    borderRadius: 6,
    background: theme.surface,
    color: theme.ink,
    font: `600 18px/1 ${theme.font}`,
    cursor: "pointer",
  },
});

/**
 * The wrapper every draggable visual renders inside. It applies what every
 * visual needs with Dragology: the pointer guard on every renderer (a new epoch remounts it to
 * drop a cancelled drag), touch scrolling on the empty parts, and the font
 * set outside the SVG, since Dragology lifts elements out of their groups
 * and nothing inside could inherit it. It also copies the ARIA states
 * Dragology can't blend from their data attributes (see mirroredAria).
 */
export function VisualShell(props: ShellProps) {
  const { label, theme, singlePointerDrags, touchScroll, fingerDrags = true, onSelect, stepSize = 32, onAbort, handlers, containerRef, screenReader, announce, children } = props;
  const own = useRef<HTMLDivElement>(null);
  const container = containerRef ?? own;
  const epoch = usePointerGuard(container, onAbort, singlePointerDrags);
  useTouchScroll(container, touchScroll, fingerDrags);
  useAriaMirror(container);
  const select = useRef(onSelect);
  select.current = onSelect;
  const [stepper, setStepper] = useState<StepperAt | null>(null);

  /** Puts the stepper under a handle, inside the container's width. */
  const place = useCallback(
    (handle: Element): StepperAt | null => {
      const box = container.current?.getBoundingClientRect();
      if (!box || !handle.id) return null;
      const r = handle.getBoundingClientRect();
      const buttons = stepButtons(handle);
      const width = buttons.length * (stepSize + 4) + 4;
      const x = Math.max(0, Math.min(box.width - width, r.left - box.left + r.width / 2 - width / 2));
      return { id: handle.id, x, y: r.bottom - box.top + 4, buttons };
    },
    [container, stepSize],
  );
  /**
   * Puts the shown stepper under its handle again, wherever it now is, or
   * hides it if the handle has gone. After a step, when the visual moved
   * the focus to another steppable handle (a new retirement takes the add
   * marker's change), the stepper goes with it.
   */
  const follow = useCallback(
    (id: string, focus: boolean) => {
      setStepper((was) => {
        if (was?.id !== id) return was;
        const active = document.activeElement;
        const to =
          focus && active && active.id && active.hasAttribute("data-entrypad-steps") && container.current?.contains(active)
            ? active
            : container.current?.querySelector(`[id="${CSS.escape(id)}"]`);
        return to ? place(to) : null;
      });
    },
    [container, place],
  );

  // Both listen in the capture phase on the container, which sits outside
  // Dragology, so they act before the drawing's own handlers.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let down: { x: number; y: number } | undefined;
    // With finger drags off, a touch on a handle never reaches Dragology, so it can't start a drag.
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
      if (!fingerDrags && e.pointerType === "touch" && closestWith(e.target, "entrypad-drag")) e.stopPropagation();
    };
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-entrypad-stepper]")) return;
      // The release at the end of a drag is not a tap.
      if (e.detail !== 0 && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > TAP_SLOP) {
        e.stopPropagation();
        return;
      }
      // A tap on a line goes to onSelect instead of the visual's own click.
      const at = closestWith(e.target, "entrypad-entry");
      if (select.current && at && e.detail !== 0) {
        e.stopPropagation();
        const line = at.getAttribute("data-entrypad-line");
        select.current({ entry: at.getAttribute("data-entrypad-entry")!, ...(line !== null && { line: Number(line) }) });
        return;
      }
      // A tap on a steppable handle shows its stepper, and a second tap hides it; anywhere else hides it.
      const handle = closestWith(e.target, "entrypad-steps");
      setStepper((was) => (handle && was?.id !== handle.id ? place(handle) : null));
      // The click may also change the handle's size (a job card opens); the stepper follows it once it has redrawn.
      if (handle) for (const wait of [0, 300]) setTimeout(() => follow(handle.id, false), wait);
    };
    const opts = { capture: true } as const;
    el.addEventListener("pointerdown", onDown, opts);
    el.addEventListener("click", onClick, opts);
    return () => {
      el.removeEventListener("pointerdown", onDown, opts);
      el.removeEventListener("click", onClick, opts);
    };
  }, [container, fingerDrags, place, follow]);

  /** Presses an arrow key on the handle, so each visual's own keyboard handling (and its focus keeping) makes the change. */
  const step = (key: string) => {
    if (!stepper) return;
    const handle = container.current?.querySelector(`[id="${CSS.escape(stepper.id)}"]`);
    if (!handle) return setStepper(null);
    handle.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    // The handle may move as its value changes (a slider, a card moved a stage); follow it once it has redrawn.
    requestAnimationFrame(() => follow(stepper.id, true));
    setTimeout(() => follow(stepper.id, true), 300);
  };
  const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();
  const st = stepperStyle(theme, stepSize);
  return (
    <div
      ref={container}
      role="group"
      aria-label={label}
      className={touchScroll ? "entrypad-board" : undefined}
      style={{ display: "inline-block", position: "relative", maxWidth: "100%", fontFamily: theme.font }}
      {...handlers}
      onKeyDown={(e) => {
        if (e.key === "Escape") setStepper(null);
        handlers?.onKeyDown?.(e);
      }}
    >
      {touchScroll && <style>{TOUCH_SCROLL_CSS}</style>}
      {children(epoch)}
      {stepper && (
        <div data-entrypad-stepper="" role="group" aria-label="Change the value" style={{ ...st.box, left: stepper.x, top: stepper.y }}>
          {stepper.buttons.map((b) => (
            <button key={b.key} type="button" tabIndex={-1} aria-label={b.name} title={b.name} style={st.button} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => step(b.key)}>
              {b.symbol}
            </button>
          ))}
        </div>
      )}
      {/* Hidden from sight on a wrapper: a table ignores a 1px width and would widen the page. */}
      {screenReader !== undefined && <div style={SR_ONLY}>{screenReader}</div>}
      {announce !== undefined && (
        <p role="status" style={SR_ONLY}>
          {announce}
        </p>
      )}
    </div>
  );
}
