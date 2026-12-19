import { parse, registerPack } from "@entrypad/core";
import type { Book, Model } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import { managerialPack } from "@entrypad/pack-managerial";
import type { BudgetInputs } from "@entrypad/pack-managerial";
import { managerialVisuals, MasterBudget } from "@entrypad/pack-managerial/react";
import { HighlightProvider } from "@entrypad/react";
import type { PackFile, PackVisual } from "@entrypad/react";
import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import bakeryYear from "../../../../examples/sunrise-bakery-2026.entrypad?raw";
import copperline from "../../../../examples/copperline-fabrication-2027.entrypad?raw";
import cedar from "../../../../examples/cedar-and-pine-cabinetry.entrypad?raw";
import { HILLTOP, RIDGELINE, SECOND_OVEN, SUMMIT } from "../samples.js";
import { bookUrl } from "../share.js";
import { GalleryCard } from "./parts.js";

/**
 * The landing page's galleries for the finance, intermediate and managerial
 * packs. The page loads this module, and the packs with it, only as these
 * galleries come near. Each gallery reads its file once and keeps it as state, so a
 * drag on one card moves every card drawn from the same file; nothing is
 * written anywhere.
 */

registerPack(financePack);
registerPack(intermediatePack);
registerPack(managerialPack);

const VISUALS: Readonly<Record<string, PackVisual>> = { ...financeVisuals, ...intermediateVisuals, ...managerialVisuals };

/** The finance reference's first model, standing on its own; the reference also links one to a year of books. */
const DCF = `model "Sunrise Bakery DCF" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
d&a 4% of revenue
capex 5% of revenue
working-capital 10% of revenue
wacc 9%
terminal growth 2.5%
net-debt 300,000
shares 100,000

show dcf
`;

/** A file read for the cards, kept as state while they are dragged. */
function useFile(text: string): [PackFile, Dispatch<SetStateAction<PackFile>>] {
  const [file, setFile] = useState<PackFile>(() => {
    const read = parse(text);
    return { book: read.book, models: read.models, settings: read.resolved };
  });
  return [file, setFile];
}

/** A model's new inputs written into the file kept as state. */
const withInputs = (setFile: Dispatch<SetStateAction<PackFile>>) => (model: Model, next: unknown) =>
  setFile((f) => ({ ...f, models: f.models.map((m) => (m === model ? { ...m, data: next } : m)) }));

/** Whether the device asks for reduced motion: the visuals then draw each change at once. Read as each card draws. */
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Draws one pack visual from the file: the subject its name picks, live, with no squiggles. `controls: false` leaves out the visual's own buttons. */
function draw(name: string, file: PackFile, setFile: Dispatch<SetStateAction<PackFile>>, width: number, options: { subject?: string; controls?: boolean } = {}) {
  const visual = VISUALS[name]!;
  const picked = options.subject ?? visual.pick(file);
  return visual.render({
    file,
    ...(picked !== undefined && { subject: picked }),
    ...(options.controls !== undefined && { controls: options.controls }),
    onBookChange: (book: Book) => setFile((f) => ({ ...f, book })),
    onModelChange: withInputs(setFile),
    showDiagnostics: false,
    maxWidth: width,
    animateChanges: !reducedMotion(),
  });
}

/** The file's first master budget, its key figures and two charts only, so the card stays short; the editor has the schedules and statements. */
function masterBudget(file: PackFile, setFile: Dispatch<SetStateAction<PackFile>>, width: number) {
  const model = file.models.find((m) => m.kind === "budget" && m.pack === "managerial") as Model<BudgetInputs> | undefined;
  if (!model) return null;
  return <MasterBudget model={model} settings={file.settings} onChange={(next) => withInputs(setFile)(model, next)} parts="charts" showDiagnostics={false} maxWidth={width} animateChanges={!reducedMotion()} />;
}

export function FinanceGallery() {
  const [link] = useState(() => bookUrl("/editor/", DCF));
  const [model, setModel] = useFile(DCF);
  const [year, setYear] = useFile(bakeryYear);
  const [oven, setOven] = useFile(SECOND_OVEN);
  return (
    <HighlightProvider>
      <GalleryCard
        wide
        card="dcf"
        href={link}
        title="Discounted cash flow"
        note="Five years of free cash flow, discounted to a value per share. Drag the WACC, terminal growth or one year's revenue growth, and every figure moves with it. The finance reference also links a model to a full year of books."
      >
        {(width) => draw("dcf", model, setModel, width)}
      </GalleryCard>
      <GalleryCard card="npv" href="/editor/?example=second-oven" title="Project NPV and IRR" note="A project's cash flows by year, with NPV, every IRR, payback and discounted payback. Drag a year's bar or the discount rate.">
        {(width) => draw("npv", oven, setOven, width)}
      </GalleryCard>
      <GalleryCard card="loan" href="/editor/?example=bakery-2026" title="Loan schedule" note="Level payments to the cent, the balance owed over the term and the part due within a year. Drag the principal, the rate or the term.">
        {(width) => draw("loan", year, setYear, width)}
      </GalleryCard>
    </HighlightProvider>
  );
}

export function IntermediateGallery() {
  const [file, setFile] = useFile(copperline);
  const href = "/editor/?example=copperline-2027";
  return (
    <HighlightProvider>
      <GalleryCard wide card="lease" href={href} title="Lease schedule" note="The classification tests, then the lease liability and the right-of-use asset over the term. Drag the payment, the rate or the term.">
        {(width) => draw("lease", file, setFile, width)}
      </GalleryCard>
      <GalleryCard wide card="bond" href={href} title="Bond schedule" note="The issue price at the market yield, then interest by the effective interest method up to face value. Drag the yield, the coupon or the term.">
        {(width) => draw("bond", file, setFile, width)}
      </GalleryCard>
      <GalleryCard wide card="deferred-tax" href={href} title="Deferred tax" note="Book and tax depreciation year by year, the temporary differences and how they reverse. Drag a tax rate or a year's projected pretax income.">
        {(width) => draw("deferred-tax", file, setFile, width)}
      </GalleryCard>
      <GalleryCard wide card="contract" href={href} title="Contract revenue" note="A customer contract in five steps, from the transaction price and its allocation to revenue recognized over time. Drag a selling price or a date.">
        {(width) => draw("contract", file, setFile, width)}
      </GalleryCard>
    </HighlightProvider>
  );
}

export function ManagerialGallery() {
  const [cvp, setCvp] = useFile(RIDGELINE);
  const [budgets, setBudgets] = useFile(HILLTOP);
  const [jobs, setJobs] = useFile(cedar);
  const [standard, setStandard] = useFile(SUMMIT);
  const [links] = useState(() => ({ budgets: bookUrl("/editor/", HILLTOP), jobs: bookUrl("/editor/", cedar), standard: bookUrl("/editor/", SUMMIT) }));
  return (
    <HighlightProvider>
      <GalleryCard
        wide
        card="cvp"
        href="/editor/?example=ridgeline"
        title="Cost-volume-profit"
        note="Break-even, target profit, margin of safety and operating leverage on one chart. Drag the price, the variable cost, fixed costs or the sales level."
      >
        {(width) => draw("cvp", cvp, setCvp, width)}
      </GalleryCard>
      <GalleryCard
        wide
        card="budget"
        href={links.budgets}
        title="Master budget"
        note="Units sold and ending cash by quarter, with the line of credit drawn and repaid. Drag a quarter's sales or the minimum cash line. The editor shows every schedule and the budgeted statements."
      >
        {(width) => masterBudget(budgets, setBudgets, width)}
      </GalleryCard>
      <GalleryCard
        wide
        card="flexible-budget"
        href={links.budgets}
        title="Flexible budget"
        note="The budget at each level of activity, and a performance report with activity and spending variances. Drag the actual activity."
      >
        {(width) => draw("flexible-budget", budgets, setBudgets, width)}
      </GalleryCard>
      <GalleryCard
        wide
        card="job-costs"
        href={links.jobs}
        title="Job costs"
        note="Job cost sheets beside the book's Work in Process, Finished Goods and Cost of Goods Sold, with applied overhead against actual. Drag a job to its next stage or change the overhead rate."
      >
        {(width) => draw("job-costs", jobs, setJobs, width)}
      </GalleryCard>
      <GalleryCard
        wide
        card="variances"
        href={links.standard}
        title="Standard cost variances"
        note="Price and quantity variances for materials and labor, a four-way overhead analysis and the standard cost card. Drag the corner of the actual rectangle."
      >
        {(width) => draw("variances", standard, setStandard, width, { controls: false })}
      </GalleryCard>
    </HighlightProvider>
  );
}
