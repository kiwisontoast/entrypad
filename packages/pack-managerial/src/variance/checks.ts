/**
 * The variance checks, as model rules: `variance-large` flags a variance
 * larger than `variance.flagShare` of the standard cost allowed for its
 * cost element (management by exception), and `variance-missing-actual` a
 * standard line with no actual line, whose variances therefore aren't shown.
 */
import type { Model, ModelSubject, Rule, RuleFinding, SourceRange } from "@entrypad/core";
import { formatCents } from "@entrypad/core";
import { formatPercent, fraction, neg, roundHalfUp, sign } from "../exact.js";
import type { Fraction } from "../exact.js";
import { formatPercentOf } from "../quantity.js";
import type { StandardCostInputs } from "./read.js";
import { varianceSettings } from "./settings.js";
import { exceedsShare, formatVariance, VARIANCE_LABELS, variances, wholeDollars } from "./variances.js";
import type { Variance, VarianceFigures } from "./variances.js";

export const isStandardCost = (m: Model): m is Model<StandardCostInputs> => m.kind === "standard-cost";

/** What a variance is measured against: the standard cost allowed, or for the fixed overhead budget variance the budget itself. */
export type FlagBasis = "standard cost allowed" | "budgeted fixed overhead";

/** Each variance shown, with the amount it is measured against, what it is about and where its squiggle goes. */
export function flaggable(
  figures: VarianceFigures,
  inputs: StandardCostInputs,
): { variance: Variance; of?: string; standardCost: Fraction; basis: FlagBasis; source: SourceRange }[] {
  const out: { variance: Variance; of?: string; standardCost: Fraction; basis: FlagBasis; source: SourceRange }[] = [];
  const allowed = "standard cost allowed" as const;
  for (const m of figures.materials) {
    for (const v of [m.price, m.quantity]) if (v) out.push({ variance: v, of: m.standard.name, standardCost: m.standardCost, basis: allowed, source: m.actual.sources.line });
  }
  for (const l of figures.labor) {
    for (const v of [l.rate, l.efficiency]) out.push({ variance: v, of: l.standard.name, standardCost: l.standardCost, basis: allowed, source: l.actual.sources.line });
  }
  const o = figures.overhead;
  if (o) {
    const variableLine = inputs.actual.variableOverhead?.sources.line;
    const fixedLine = inputs.actual.fixedOverhead?.sources.line;
    for (const v of o.shown) {
      if (v.kind.startsWith("variable-overhead")) out.push({ variance: v, standardCost: o.variable!.standardCost, basis: allowed, source: variableLine! });
      // A spending variance against the budget it departs from.
      else if (v.kind === "fixed-overhead-budget") out.push({ variance: v, standardCost: fraction(o.fixed!.standard.budget), basis: "budgeted fixed overhead", source: fixedLine! });
      else if (v.kind === "fixed-overhead-volume") out.push({ variance: v, standardCost: o.fixed!.applied, basis: allowed, source: inputs.fixedOverhead!.sources.line });
      // A combined variance is measured against all of overhead.
      else out.push({ variance: v, standardCost: o.standardCost, basis: allowed, source: (v.kind === "overhead-volume" ? inputs.fixedOverhead?.sources.line : (variableLine ?? fixedLine))! });
    }
  }
  return out;
}

const abs = (f: Fraction) => (sign(f) < 0 ? neg(f) : f);
/** A shown variance as a share of a standard cost, to 0.01%. */
const percentOf = (cents: number, standardCost: Fraction) => formatPercentOf(fraction(BigInt(Math.abs(cents)) * standardCost.den, abs(standardCost).num));

/** What a missing actual line keeps from being shown, and how to write it. */
function missingMessage(line: VarianceFigures["missing"][number], inputs: StandardCostInputs): string {
  const overheadOn = (base: string) => inputs.variableOverhead?.base === base;
  switch (line.line) {
    case "materials":
      return `"${line.name}" has no actual line, so its variances aren't shown. Add one, e.g. actual materials "${line.name}" bought 1,000 for 6,400 used 950`;
    case "labor":
      return `"${line.name}" has no actual line, so its variances${overheadOn("labor-hours") ? " and the overhead variances" : ""} aren't shown. Add one, e.g. actual labor "${line.name}" 1,000 hours for 22,000`;
    case "machine":
      return "There are no actual machine hours, so the overhead variances aren't shown. Add them, e.g. actual machine 1,470 hours";
    case "variable-overhead":
      return "There is no actual variable overhead, so the overhead variances aren't shown. Add it, e.g. actual variable-overhead 59,740";
    case "fixed-overhead":
      return "There is no actual fixed overhead, so the overhead variances aren't shown. Add it, e.g. actual fixed-overhead 61,200";
  }
}

export const varianceRules: readonly Rule<ModelSubject>[] = [
  {
    code: "variance-large",
    severity: "hint",
    check: ({ model }, { settings }) => {
      if (!isStandardCost(model)) return [];
      const s = varianceSettings(settings);
      const figures = variances(model.data, s);
      const decimals: 0 | 2 = wholeDollars(figures) ? 0 : 2;
      const share = formatPercent(s.flagShare);
      const out: RuleFinding[] = [];
      for (const f of flaggable(figures, model.data)) {
        if (!exceedsShare(f.variance.cents, s.flagShare, f.standardCost)) continue;
        const label = VARIANCE_LABELS[f.variance.kind];
        const allowed = formatCents(roundHalfUp(abs(f.standardCost)), decimals);
        out.push({
          message: `The ${label.toLowerCase()}${f.of ? ` for ${f.of}` : ""}, ${formatVariance(f.variance, s.style, decimals)}, is ${percentOf(f.variance.cents, f.standardCost)} of the ${f.basis} (${allowed}), more than ${share}`,
          target: { source: f.source },
        });
      }
      return out;
    },
  },
  {
    code: "variance-missing-actual",
    severity: "hint",
    check: ({ model }, { settings }) => {
      if (!isStandardCost(model)) return [];
      const figures = variances(model.data, varianceSettings(settings));
      return figures.missing.map((m) => ({ message: missingMessage(m, model.data), target: { source: m.source } }));
    },
  },
];
