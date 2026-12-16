import type { Model, ModelSubject, Rule } from "@entrypad/core";
import { compare, fraction, ZERO } from "../exact.js";
import { formatMoney, formatPercentOf, formatQuantity, formatUnitAmount } from "../quantity.js";
import { cvpFigures, unitPlaces } from "./cvp.js";
import type { CvpInputs } from "./read.js";

const isCvp = (m: Model): m is Model<CvpInputs> => m.kind === "cvp";

/** Integer cents as dollars: whole dollars when there are no cents, as figures are written. */
const dollars = (cents: number) => formatMoney(cents, cents % 100 === 0 ? 0 : 2);
/** An amount per unit to the cent, or to as many places as it has, up to four. */
const perUnit = (cents: { num: bigint; den: bigint }) => formatUnitAmount(cents, unitPlaces(cents));
const figuresOf = (model: Model<CvpInputs>, settings: Parameters<typeof cvpFigures>[1]) => cvpFigures(model.data, settings);

/** The parts too large to show, as a finding names them. */
const PART_NAMES = { "break-even": "Break-even", target: "the target", statement: "the statement at the sales level" } as const;

export const cvpRules: readonly Rule<ModelSubject>[] = [
  {
    code: "cvp-too-large",
    severity: "error",
    check: ({ model }, { settings }) => {
      if (!isCvp(model)) return [];
      const parts = figuresOf(model, settings).tooLarge.map((p) => PART_NAMES[p]);
      if (!parts.length) return [];
      const list = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
      return [
        {
          message: `${list[0]!.toUpperCase()}${list.slice(1)} ${parts.length === 1 ? "is" : "are"} too large to work out to the cent (beyond $90,071,992,547,409.91), so ${parts.length === 1 ? "it isn't" : "they aren't"} shown. Check the prices, variable costs, fixed costs and sales.`,
          target: { source: model.data.sources.header },
        },
      ];
    },
  },
  {
    code: "cvp-no-break-even",
    severity: "error",
    check: ({ model }, { settings }) => {
      if (!isCvp(model)) return [];
      const f = figuresOf(model, settings);
      if (f.breaksEven) return [];
      const data = model.data;
      if (f.basis === "single") {
        const p = f.products[0]!;
        return [
          {
            message: `The price (${perUnit(p.price)}) is at or below the variable cost (${perUnit(p.variableCost)}), so there is no contribution margin and no sales level breaks even`,
            target: { source: data.products[0]!.sources.line },
          },
        ];
      }
      const message =
        f.basis === "units"
          ? `The composite unit's contribution margin (${formatUnitAmount(f.composite!.margin)}) is zero or negative, so no sales level breaks even`
          : `The weighted contribution margin ratio (${formatPercentOf(f.marginRatio)}) is zero or negative, so no sales level breaks even`;
      return [{ message, target: { source: data.sources.header } }];
    },
  },
  {
    code: "cvp-negative-margin",
    severity: "warning",
    check: ({ model }, { settings }) => {
      // One product with no margin is cvp-no-break-even's finding; this one is for a product of several.
      if (!isCvp(model) || model.data.single) return [];
      const f = figuresOf(model, settings);
      return f.products.flatMap((p, i) =>
        compare(p.margin, ZERO) > 0
          ? []
          : [
              {
                message: `${p.name} sells at ${perUnit(p.price)}, at or below its variable cost of ${perUnit(p.variableCost)}, so each unit sold adds nothing toward fixed costs`,
                target: { source: model.data.products[i]!.sources.line },
              },
            ],
      );
    },
  },
  {
    code: "cvp-below-break-even",
    severity: "hint",
    check: ({ model }, { settings }) => {
      if (!isCvp(model)) return [];
      const f = figuresOf(model, settings);
      const data = model.data;
      if (!f.breakEven || !f.level || !data.sales || compare(f.level.exactIncome, ZERO) >= 0) return [];
      const at =
        data.sales.kind === "units"
          ? `Sales of ${formatQuantity(f.level.units)} units are below break-even of ${formatQuantity(f.breakEven.units)} units`
          : `Sales of ${dollars(data.sales.cents)} are below break-even sales of ${dollars(f.breakEven.sales)}`;
      return [
        {
          message: `${at}: an operating loss of ${dollars(-f.level.statement.income)} and a negative margin of safety`,
          target: { source: data.sources.salesLine! },
        },
      ];
    },
  },
  {
    code: "cvp-over-capacity",
    severity: "warning",
    check: ({ model }, { settings }) => {
      if (!isCvp(model) || model.data.capacity === undefined) return [];
      const f = figuresOf(model, settings);
      const capacity = fraction(model.data.capacity);
      const over: string[] = [];
      const above = (units: { num: bigint; den: bigint } | undefined, what: string) => {
        if (units && compare(units, capacity) > 0) over.push(`${what} (${formatQuantity(units)} units)`);
      };
      above(f.breakEven?.units, "break-even");
      above(f.target?.units, "the target");
      above(f.level?.units, "sales");
      if (!over.length) return [];
      const list = over.length === 1 ? over[0]! : `${over.slice(0, -1).join(", ")} and ${over[over.length - 1]}`;
      return [
        {
          message: `${list[0]!.toUpperCase()}${list.slice(1)} ${over.length === 1 ? "is" : "are"} above capacity of ${formatQuantity(capacity)} units`,
          target: { source: model.data.sources.capacityLine! },
        },
      ];
    },
  },
];
