/**
 * Building blocks for packs' visuals: `@entrypad/react/pack-kit`. Entrypad's
 * own visuals are made from them, so a pack's visuals that use them follow
 * the same rules for drags, focus and screen readers.
 *
 * They are for pack authors, and they may change in any 0.x release. The
 * Dragology parts a visual needs come from here too, so a pack draws with the
 * same copy of Dragology as `@entrypad/react` and needs no dependency of its
 * own on it.
 */
export {
  amountStep,
  closestWith,
  DRAG_HANDLE,
  handleArea,
  hitArea,
  KEEP_CLICKS,
  mirroredAria,
  money,
  namedSteps,
  outOfTabOrder,
  resolveTheme,
  spokenMoney,
  squiggle,
  STEPS,
  useDragReporter,
  useFindings,
  useFocusKeeper,
  useLatest,
  useRedrawKey,
  viewBook,
  VisualShell,
} from "./visual.js";
export { SR_ONLY } from "./statementParts.js";
export { fixedLines, textWidth, wrapLines } from "./text.js";
export { DraggableRenderer, renderStateReadOnly, translate } from "dragology";
export type { Draggable, DragSpec, DragSpecBuilder, LayeredSvgx, Svgx } from "dragology";
