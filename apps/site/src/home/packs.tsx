import { parse, registerPack } from "@entrypad/core";
import type { Book, Model } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import { HighlightProvider } from "@entrypad/react";
import type { PackFile, PackVisual } from "@entrypad/react";
import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import bakeryYear from "../../../../examples/sunrise-bakery-2026.entrypad?raw";
import copperline from "../../../../examples/copperline-fabrication-2027.entrypad?raw";
import { SECOND_OVEN } from "../samples.js";
import { bookUrl } from "../share.js";
import { GalleryCard } from "./parts.js";

/**
 * The landing page's galleries for the finance and intermediate packs. The
 * page loads this module, and the packs with it, only as these galleries
 * come near. Each gallery reads its file once and keeps it as state, so a
 * drag on one card moves every card drawn from the same file; nothing is
 * written anywhere.
 */

registerPack(financePack);
registerPack(intermediatePack);

const VISUALS: Readonly<Record<string, PackVisual>> = { ...financeVisuals, ...intermediateVisuals };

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

/** Draws one pack visual from the file: the subject its name picks, live, with no squiggles. */
function draw(name: string, file: PackFile, setFile: Dispatch<SetStateAction<PackFile>>, width: number, subject?: string) {
  const visual = VISUALS[name]!;
  const picked = subject ?? visual.pick(file);
  return visual.render({
    file,
    ...(picked !== undefined && { subject: picked }),
    onBookChange: (book: Book) => setFile((f) => ({ ...f, book })),
    onModelChange: (model: Model, next: unknown) => setFile((f) => ({ ...f, models: f.models.map((m) => (m === model ? { ...m, data: next } : m)) })),
    showDiagnostics: false,
    maxWidth: width,
  });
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
