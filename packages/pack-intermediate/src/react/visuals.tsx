import type { Model, Show } from "@entrypad/core";
import type { PackFile, PackSubject, PackVisual, PackVisualProps } from "@entrypad/react";
import { bondsOf } from "../bond/read.js";
import { leasesOf } from "../lease/read.js";
import { fitsLease } from "../lease/schedule.js";
import { contractChanges } from "../revenue/edit.js";
import type { ContractInputs } from "../revenue/read.js";
import { deferredTaxChanges } from "../tax/edit.js";
import type { DeferredTaxInputs } from "../tax/read.js";
import { BondSchedule } from "./BondSchedule.js";
import { ContractRevenue } from "./ContractRevenue.js";
import { DeferredTax } from "./DeferredTax.js";
import { LeaseSchedule } from "./LeaseSchedule.js";

/**
 * The intermediate pack's visuals by the names `show` lines use, for the
 * editor, the embed player, `@entrypad/markdown` and the Obsidian plugin.
 * Register `intermediatePack` with core first, so the lines and blocks they
 * draw are read.
 *
 *     import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
 *     intermediateVisuals.lease.render({ file: { book, models, settings }, maxWidth: 720, staticRender: true });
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

/** The book item a `show` line picks: the one its option names, by name (without regard to case) or id, else the first. */
function itemPick(items: readonly { id: string; name: string }[], show?: Show): string | undefined {
  const named = show?.options[0]?.trim().toLowerCase();
  return ((named && items.find((l) => l.name.toLowerCase() === named || l.id === named)) || items[0])?.id;
}

/** The props every intermediate visual passes straight on. */
function shared(props: PackVisualProps) {
  const { staticPartsAsComponents, singlePointerDrags, touchScroll, fingerDrags, targetSize, onDragStatus, onRenderState, staticRender, showDiagnostics, diagnostics, theme, maxWidth } = props;
  return {
    ...(fingerDrags !== undefined && { fingerDrags }),
    ...(targetSize !== undefined && { targetSize }),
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

/**
 * `show lease`: a lease's schedule (`LeaseSchedule`), from the book's
 * `lease` lines. It has its own menu for a book with several leases; a show
 * line's option (`show lease: Delivery van`) picks the one it starts on. A
 * lease too large to show is left out, as the visual leaves it out.
 */
const lease: PackVisual = {
  label: "Lease schedule",
  stepsThrough: true,
  picksItself: true,
  subjects: (file) => leasesOf(file.book).filter(fitsLease).map((l) => ({ key: l.id, label: l.name })),
  pick: (file, show) => itemPick(leasesOf(file.book).filter(fitsLease), show),
  render(props) {
    const { file, subject, onBookChange, at, controls } = props;
    if (!leasesOf(file.book).some(fitsLease)) return <></>;
    return (
      <LeaseSchedule
        book={file.book}
        settings={file.settings}
        {...(subject !== undefined && { lease: subject })}
        {...(onBookChange && { onBookChange })}
        {...(at !== undefined && { at })}
        {...(controls !== undefined && { controls })}
        {...shared(props)}
      />
    );
  },
};

/**
 * `show bond`: a bond's schedule (`BondSchedule`), from the book's `bond`
 * lines, with its own menu for a book with several bonds; a show line's
 * option (`show bond: Series A notes`) picks the one it starts on.
 */
const bond: PackVisual = {
  label: "Bond schedule",
  stepsThrough: true,
  picksItself: true,
  subjects: (file) => bondsOf(file.book).map((b) => ({ key: b.id, label: b.name })),
  pick: (file, show) => itemPick(bondsOf(file.book), show),
  render(props) {
    const { file, subject, onBookChange, at, controls } = props;
    if (!bondsOf(file.book).length) return <></>;
    return (
      <BondSchedule
        book={file.book}
        settings={file.settings}
        {...(subject !== undefined && { bond: subject })}
        {...(onBookChange && { onBookChange })}
        {...(at !== undefined && { at })}
        {...(controls !== undefined && { controls })}
        {...shared(props)}
      />
    );
  },
};

/** `show deferred-tax`: a `deferred-tax` block (`DeferredTax`), with the book for `book` pretax income and linked assets. */
const deferredTax: PackVisual = {
  label: "Deferred tax",
  stepsThrough: false,
  subjects: modelSubjects("deferred-tax", "Deferred tax"),
  pick: modelPick("deferred-tax"),
  modelChanges: (text, model, next) => deferredTaxChanges(text, model as Model<DeferredTaxInputs>, next as DeferredTaxInputs),
  render(props) {
    const model = modelFor<DeferredTaxInputs>(deferredTax, "deferred-tax", props);
    if (!model) return <></>;
    const { onModelChange, controls } = props;
    return (
      <DeferredTax
        model={model}
        book={props.file.book}
        settings={props.file.settings}
        {...(onModelChange && { onChange: (next: DeferredTaxInputs) => onModelChange(model, next) })}
        {...(controls !== undefined && { controls })}
        {...shared(props)}
      />
    );
  },
};

/**
 * `show contract`: a `contract` block as the five steps (`ContractRevenue`).
 * In a book with a period, it also shows the contract's position at the
 * period's end.
 */
const contract: PackVisual = {
  label: "Contract revenue",
  stepsThrough: false,
  subjects: modelSubjects("contract", "Contract"),
  pick: modelPick("contract"),
  modelChanges: (text, model, next) => contractChanges(text, model as Model<ContractInputs>, next as ContractInputs),
  render(props) {
    const model = modelFor<ContractInputs>(contract, "contract", props);
    if (!model) return <></>;
    const { onModelChange } = props;
    const end = props.file.book.period?.end;
    return (
      <ContractRevenue
        model={model}
        settings={props.file.settings}
        {...(end !== undefined && { asOf: end })}
        {...(onModelChange && { onChange: (next: ContractInputs) => onModelChange(model, next) })}
        {...shared(props)}
      />
    );
  },
};

export const intermediateVisuals = { lease, bond, "deferred-tax": deferredTax, contract } satisfies Record<string, PackVisual>;
