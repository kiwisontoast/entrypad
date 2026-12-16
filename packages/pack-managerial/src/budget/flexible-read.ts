import { tokenize } from "@entrypad/core";
import type { BlockReader, PackBlock, ReadContext, SourceRange } from "@entrypad/core";
import type { Fraction } from "../exact.js";
import { options, readerTools } from "./read.js";

/** One cost line of a flexible budget: an amount per unit, a fixed amount, or both, and its actual amount if given. */
export interface FlexibleCost {
  name: string;
  /** Cents per unit of activity, exact. */
  perUnit?: Fraction;
  /** Integer cents for the period. */
  fixed?: number;
  /** The actual amount, integer cents, from an `actual "<Name>"` line. */
  actual?: number;
}

/**
 * What a `flexible-budget` block says (decision 135): revenue and cost
 * formulas, the activity levels to show, and optionally the planned and
 * actual activity with actual amounts, for a performance report.
 */
export interface FlexibleInputs {
  /** Activity levels in units, in the order written. */
  levels: number[];
  /** Revenue per unit in cents, exact. */
  price: Fraction;
  costs: FlexibleCost[];
  planned?: number;
  actual?: { units: number; revenue?: number };
  /** Where things are written: `header`, `levels.0` and on, `planned`, `actual.units`, and `line:<keyword>` for whole lines. */
  sources: Record<string, SourceRange>;
}

/** The most activity levels a flexible budget shows. */
export const MAX_LEVELS = 6;

const HEADER = 'Write the flexible budget line as: flexible-budget "Hilltop assembly, March 2027"';
const FORMS: Record<string, string> = {
  levels: "levels 9,000 10,000 11,000, up to six activity levels in units",
  revenue: "revenue 70 per unit",
  cost: 'cost "Direct materials" 18 per unit, cost "Rent" fixed 6,000, or cost "Utilities" 0.10 per unit fixed 1,200',
  planned: "planned 10,000",
  actual: 'actual 10,400 revenue 724,880 for the actual activity, or actual "Direct materials" 189,000 for a cost',
};
const LINE_WORDS = Object.keys(FORMS);

/** Reads a `flexible-budget` block. */
export const flexibleBudgetReader: BlockReader = {
  keyword: "flexible-budget",
  // So that a posting such as `Flexible-Budget Reserve 500` at the first column stays a posting.
  named: true,
  read: readFlexible,
};

function readFlexible(block: PackBlock, context: ReadContext) {
  const { state, lineRange, at, fail, amount, unitAmount, whole, isWord } = readerTools(context);
  const header = block.header;
  const head = tokenize(header.text, { from: header.start + "flexible-budget".length, to: header.end });
  const name = head?.[0]?.quoted ? head[0].text.trim() : undefined;
  if (!head || !name || head.length !== 1) {
    fail(lineRange(header), HEADER);
    return undefined;
  }
  const sources: Record<string, SourceRange> = { header: lineRange(header) };
  const costs: (FlexibleCost & { source: SourceRange })[] = [];
  const actuals: { name: string; amount: number; source: SourceRange; nameAt: SourceRange }[] = [];
  let levels: number[] = [];
  let price: Fraction | undefined;
  let planned: number | undefined;
  let actual: FlexibleInputs["actual"];
  const seen = new Set<string>();

  for (const line of block.body) {
    const tokens = tokenize(line.text, { from: line.start, to: line.end });
    const word = tokens?.[0] && !tokens[0].quoted ? tokens[0].text.toLowerCase() : undefined;
    if (!tokens || word === undefined || !LINE_WORDS.includes(word)) {
      fail(lineRange(line), `This line isn't part of a flexible budget. Its lines are ${LINE_WORDS.join(", ")}.`);
      continue;
    }
    const rest = tokens.slice(1);
    const shape = () => fail(lineRange(line), `Write it as: ${FORMS[word]}`);
    // A cost line, and an actual line for a cost, can repeat; an actual line for the activity can't.
    const once = word !== "cost" && !(word === "actual" && rest[0]?.quoted);
    if (once && seen.has(word)) {
      fail(lineRange(line), `The flexible budget already has ${word === "actual" ? "an actual activity" : `a ${word}`} line above`);
      continue;
    }
    if (once) {
      seen.add(word);
      sources[`line:${word}`] = lineRange(line);
    }

    switch (word) {
      case "levels": {
        if (!rest.length) {
          shape();
          break;
        }
        if (rest.length > MAX_LEVELS) {
          fail(at(line, rest[MAX_LEVELS]!), `A flexible budget shows at most ${MAX_LEVELS} activity levels`);
          break;
        }
        const values = rest.map((t) => whole(line, t));
        if (values.every((v) => v !== undefined)) {
          levels = values as number[];
          rest.forEach((t, i) => (sources[`levels.${i}`] = at(line, t)));
        }
        break;
      }
      case "revenue": {
        if (rest.length !== 3 || !isWord(rest[1], "per") || !isWord(rest[2], "unit")) {
          shape();
          break;
        }
        price = unitAmount(line, rest[0]!);
        break;
      }
      case "cost": {
        const o = options(rest.slice(1), ["fixed"]);
        const costName = rest[0]?.quoted ? rest[0].text.trim() : undefined;
        const variablePart = o.lead.length === 3 && isWord(o.lead[1], "per") && isWord(o.lead[2], "unit");
        const fixedPart = o.opts.get("fixed");
        if (!costName || o.repeated || (o.lead.length && !variablePart) || (!variablePart && !fixedPart) || (fixedPart && fixedPart.values.length !== 1)) {
          shape();
          break;
        }
        if (costs.some((c) => c.name.toLowerCase() === costName.toLowerCase())) {
          fail(at(line, rest[0]!), `The flexible budget already has a cost named "${costName}"`);
          break;
        }
        const perUnit = variablePart ? unitAmount(line, o.lead[0]!) : undefined;
        const fixed = fixedPart ? amount(line, fixedPart.values[0]!) : undefined;
        if ((variablePart && !perUnit) || (fixedPart && fixed === undefined)) break;
        costs.push({ name: costName, ...(perUnit && { perUnit }), ...(fixed !== undefined && { fixed }), source: lineRange(line) });
        break;
      }
      case "planned": {
        if (rest.length !== 1) {
          shape();
          break;
        }
        planned = whole(line, rest[0]!);
        if (planned !== undefined) sources.planned = at(line, rest[0]!);
        break;
      }
      case "actual": {
        if (rest[0]?.quoted) {
          if (rest.length !== 2) {
            shape();
            break;
          }
          const value = amount(line, rest[1]!);
          if (value !== undefined) actuals.push({ name: rest[0].text.trim(), amount: value, source: lineRange(line), nameAt: at(line, rest[0]) });
          break;
        }
        const o = options(rest, ["revenue"]);
        if (o.repeated || o.lead.length !== 1 || (o.opts.has("revenue") && o.opts.get("revenue")!.values.length !== 1)) {
          shape();
          break;
        }
        const units = whole(line, o.lead[0]!);
        const revenueToken = o.opts.get("revenue")?.values[0];
        const revenue = revenueToken ? amount(line, revenueToken) : undefined;
        if (units !== undefined && (!revenueToken || revenue !== undefined)) {
          actual = { units, ...(revenue !== undefined && { revenue }) };
          sources["actual.units"] = at(line, o.lead[0]!);
        }
        break;
      }
    }
  }

  for (const a of actuals) {
    const cost = costs.find((c) => c.name.toLowerCase() === a.name.toLowerCase());
    if (!cost) {
      fail(a.nameAt, `"${a.name}" isn't one of this flexible budget's costs. An actual line names a cost line, such as actual "${costs[0]?.name ?? "Direct materials"}" 189,000.`);
    } else if (cost.actual !== undefined) {
      fail(a.source, `"${cost.name}" already has an actual amount above`);
    } else if (cost.perUnit && cost.fixed !== undefined) {
      fail(a.source, `"${cost.name}" has a per-unit part and a fixed part, so its actual can't be set against either. Write it as two cost lines, one per unit and one fixed, each with its own actual.`);
    } else cost.actual = a.amount;
  }
  if (!seen.has("revenue")) fail(lineRange(header), "A flexible budget needs a revenue line, such as revenue 70 per unit");
  if (!levels.length && !(seen.has("planned") && seen.has("actual")) && state.ok) {
    fail(lineRange(header), "A flexible budget needs a levels line, or planned and actual lines for a performance report");
  }
  if (seen.has("planned") !== seen.has("actual") && state.ok) {
    fail(sources[seen.has("planned") ? "line:planned" : "line:actual"]!, "A performance report needs both a planned line and an actual line, such as planned 10,000 and actual 10,400 revenue 724,880");
  }
  if (!state.ok || !price) return undefined;
  const data: FlexibleInputs = {
    levels,
    price,
    costs: costs.map(({ source: _, ...c }) => c),
    ...(planned !== undefined && { planned }),
    ...(actual && { actual }),
    sources,
  };
  return { name, data };
}
