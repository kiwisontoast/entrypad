import type { Model, Show } from "@entrypad/core";
import type { PackFile, PackSubject, PackVisual, PackVisualProps } from "@entrypad/react";
import { projectChanges } from "../project/edit.js";
import type { ProjectInputs } from "../project/read.js";
import { ProjectCashFlows } from "./ProjectCashFlows.js";

/**
 * The finance pack's visuals by the names `show` lines use, for the
 * editor, the embed player, `@entrypad/markdown` and the Obsidian plugin.
 * Register `financePack` with core first, so the blocks they draw are read.
 *
 *     import { financeVisuals } from "@entrypad/pack-finance/react";
 *     financeVisuals.npv.render({ file: { book, models, settings }, maxWidth: 720, staticRender: true });
 */

/** The model blocks of one kind in a file, each keyed by its place among all the file's models. */
function modelSubjects(kind: string, unnamed: string) {
  return (file: PackFile): PackSubject[] => {
    let n = 0;
    return file.models.flatMap((m, i) => (m.kind === kind ? [{ key: String(i), label: m.name ?? `${unnamed} ${++n}` }] : []));
  };
}

/**
 * The model block a `show` line picks: the one its option names (without
 * regard to case), else the nearest one above the line, else the first.
 */
function modelPick(kind: string) {
  return (file: PackFile, show?: Show): string | undefined => {
    const own = file.models.map((m, i) => ({ m, key: String(i) })).filter(({ m }) => m.kind === kind);
    const named = show?.options[0]?.trim().toLowerCase();
    const byName = named ? own.find(({ m }) => m.name?.toLowerCase() === named) : undefined;
    const above = show ? own.filter(({ m }) => m.source.to <= show.source.from).pop() : undefined;
    return (byName ?? above ?? own[0])?.key;
  };
}

/** The model a visual is asked to draw: its subject, or the one `pick` gives. */
function modelFor<T>(visual: PackVisual, kind: string, props: PackVisualProps): Model<T> | undefined {
  const key = props.subject ?? visual.pick(props.file);
  const model = key === undefined ? undefined : props.file.models[Number(key)];
  return model?.kind === kind ? (model as Model<T>) : undefined;
}

/** The props every finance visual passes straight on. */
function shared(props: PackVisualProps) {
  const { staticPartsAsComponents, singlePointerDrags, touchScroll, onDragStatus, onRenderState, staticRender, showDiagnostics, diagnostics, theme, maxWidth } = props;
  return {
    ...(staticPartsAsComponents !== undefined && { staticPartsAsComponents }),
    ...(singlePointerDrags !== undefined && { singlePointerDrags }),
    ...(touchScroll !== undefined && { touchScroll }),
    ...(onDragStatus && { onDragStatus }),
    ...(onRenderState && { onRenderState }),
    ...(staticRender !== undefined && { staticRender }),
    ...(showDiagnostics !== undefined && { showDiagnostics }),
    ...(diagnostics && { diagnostics }),
    ...(theme && { theme }),
    ...(maxWidth !== undefined && { maxWidth }),
  };
}

/** `show npv`: a `project` block's cash flows, NPV, IRR and payback (`ProjectCashFlows`). */
const npv: PackVisual = {
  label: "Net present value",
  stepsThrough: false,
  subjects: modelSubjects("project", "Project"),
  pick: modelPick("project"),
  modelChanges: (text, model, next) => projectChanges(text, model as Model<ProjectInputs>, next as ProjectInputs),
  render(props) {
    const model = modelFor<ProjectInputs>(npv, "project", props);
    if (!model) return <></>;
    const { onModelChange } = props;
    return (
      <ProjectCashFlows
        model={model}
        settings={props.file.settings}
        {...(onModelChange && { onChange: (next: ProjectInputs) => onModelChange(model, next) })}
        {...shared(props)}
      />
    );
  },
};

export const financeVisuals = { npv } satisfies Record<string, PackVisual>;
