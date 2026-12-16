/**
 * Reading a `standard-cost` block: a standard cost card (materials and
 * labor lines, machine hours, variable and fixed overhead) and, when the
 * header gives the period's output, the actual quantities and costs the
 * variances are worked out from.
 *
 *     standard-cost "Summit Trail Packs, May 2027" output 9,500
 *       materials "Nylon" 2.5 yards at 6.40
 *       labor "Sewing" 1.2 hours at 22
 *       variable-overhead 5 per labor-hour
 *       fixed-overhead 60,000 over 12,000 labor-hours
 *       actual materials "Nylon" bought 25,000 for 158,750 used 24,100
 *       actual labor "Sewing" 11,600 hours for 257,520
 *       actual variable-overhead 59,740
 *       actual fixed-overhead 61,200
 *
 * Quantities and amounts per unit are exact fractions (amounts per unit in
 * cents, so 6.40 is 640); money totals are integer cents, read by core's
 * `parseAmount`. A block with any line that can't be read gives no model,
 * after each problem is reported, as the finance pack's readers do.
 */
import { parseAmount, tokenize } from "@entrypad/core";
import type { BlockReader, PackLine, ReadContext, SourceRange, Token } from "@entrypad/core";
import { sign } from "../exact.js";
import type { Fraction } from "../exact.js";
import { parseQuantity, parseUnitAmount } from "../quantity.js";

/** What an overhead rate is charged on: labor hours (all labor lines together), machine hours, or units of output. */
export type OverheadBase = "labor-hours" | "machine-hours" | "units";

/** A `materials` line: the standard quantity of one material per unit of output and its standard price. */
export interface MaterialStandard {
  name: string;
  /** Standard quantity per unit of output. */
  quantity: Fraction;
  /** The unit the quantity is measured in, as written: "yards", "lb". */
  unit: string;
  /** Standard price per unit of quantity, in cents: 6.40 is 640. */
  price: Fraction;
  /** The quantity and price as written, for showing them back unchanged. */
  text: { quantity: string; price: string };
  sources: { line: SourceRange; name: SourceRange; quantity: SourceRange; price: SourceRange };
}

/** A `labor` line: standard hours per unit of output and the standard rate per hour. */
export interface LaborStandard {
  name: string;
  hours: Fraction;
  /** Cents per hour. */
  rate: Fraction;
  text: { hours: string; rate: string };
  sources: { line: SourceRange; name: SourceRange; hours: SourceRange; rate: SourceRange };
}

/** The `machine` line: standard machine hours per unit of output. */
export interface MachineStandard {
  hours: Fraction;
  text: string;
  sources: { line: SourceRange; hours: SourceRange };
}

/** The `variable-overhead` line: the standard rate per hour of its base, or per unit. */
export interface VariableOverheadStandard {
  /** Cents per labor hour, machine hour or unit. */
  rate: Fraction;
  base: OverheadBase;
  text: { rate: string };
  sources: { line: SourceRange; rate: SourceRange };
}

/** The `fixed-overhead` line: budgeted fixed overhead over the denominator activity. */
export interface FixedOverheadStandard {
  /** Integer cents. */
  budget: number;
  /** The denominator activity, in hours or units of the base. */
  denominator: Fraction;
  base: OverheadBase;
  text: { denominator: string };
  sources: { line: SourceRange; budget: SourceRange; denominator: SourceRange };
}

/** What was bought of a material in the period: the quantity and either its price or what it cost. */
export interface MaterialPurchase {
  quantity: Fraction;
  /** Cents per unit, when written as `at <price>`. */
  price?: Fraction;
  /** Integer cents, when written as `for <amount>`. */
  amount?: number;
}

/** An `actual materials` line. */
export interface MaterialActual {
  name: string;
  bought?: MaterialPurchase;
  used: Fraction;
  /** Cents per unit of what was used, from `used ... at <price>`. */
  usedPrice?: Fraction;
  sources: {
    line: SourceRange;
    bought?: SourceRange;
    boughtPrice?: SourceRange;
    boughtAmount?: SourceRange;
    used: SourceRange;
    usedPrice?: SourceRange;
  };
}

/** An `actual labor` line: hours worked and either the rate paid or the total pay. */
export interface LaborActual {
  name: string;
  hours: Fraction;
  /** Cents per hour, from `at <rate>`. */
  rate?: Fraction;
  /** Integer cents, from `for <amount>`. */
  amount?: number;
  sources: { line: SourceRange; hours: SourceRange; rate?: SourceRange; amount?: SourceRange };
}

/** An `actual` amount: machine hours, or an overhead cost. */
export interface ActualAmount<T> {
  value: T;
  sources: { line: SourceRange; value: SourceRange };
}

/** What a `standard-cost` block says. Lists keep the order the lines are written in. */
export interface StandardCostInputs {
  /** The period's actual output in units, from `output` on the header. Without it only the card is shown. */
  output?: Fraction;
  materials: MaterialStandard[];
  labor: LaborStandard[];
  machine?: MachineStandard;
  variableOverhead?: VariableOverheadStandard;
  fixedOverhead?: FixedOverheadStandard;
  actual: {
    materials: MaterialActual[];
    labor: LaborActual[];
    /** Actual machine hours. */
    machine?: ActualAmount<Fraction>;
    /** Actual variable overhead, integer cents. */
    variableOverhead?: ActualAmount<number>;
    /** Actual fixed overhead, integer cents. */
    fixedOverhead?: ActualAmount<number>;
  };
  sources: { header: SourceRange; output?: SourceRange };
}

const HEADER = 'Write the standard-cost line as: standard-cost "Name" output 9,500 (output is optional)';

/** How each line is written, for messages. */
const FORMS: Record<string, string> = {
  materials: 'materials "Nylon" 2.5 yards at 6.40',
  labor: 'labor "Sewing" 1.2 hours at 22',
  machine: "machine 0.25 hours",
  "variable-overhead": "variable-overhead 5 per labor-hour (or per machine-hour, or per unit)",
  "fixed-overhead": "fixed-overhead 60,000 over 12,000 labor-hours (or machine-hours, or units)",
  "actual materials": 'actual materials "Nylon" bought 25,000 for 158,750 used 24,100 (or bought 25,000 at 6.35; or used 24,100 at 6.35 when nothing was bought)',
  "actual labor": 'actual labor "Sewing" 11,600 hours for 257,520 (or at 22.20)',
  "actual machine": "actual machine 1,470 hours",
  "actual variable-overhead": "actual variable-overhead 59,740",
  "actual fixed-overhead": "actual fixed-overhead 61,200",
};

const LINES = "materials, labor, machine, variable-overhead, fixed-overhead and actual";

/** The words naming a rate's base after `per`, singular or plural. */
const PER_BASE: Record<string, OverheadBase> = {
  "labor-hour": "labor-hours",
  "labor-hours": "labor-hours",
  "machine-hour": "machine-hours",
  "machine-hours": "machine-hours",
  unit: "units",
  units: "units",
};

const isWord = (t: Token | undefined, ...words: string[]) => t !== undefined && !t.quoted && words.includes(t.text.toLowerCase());
const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Reads a `standard-cost` block. Returns undefined, after reporting why, when any line can't be read. */
export const standardCostReader: BlockReader = {
  keyword: "standard-cost",
  // So that a posting such as `Standard-Cost Adjustment 50` at the first column stays a posting.
  named: true,
  words: ["output"],
  read(block, context) {
    return readStandardCost(block.header, block.body, context);
  },
};

function readStandardCost(header: PackLine, body: readonly PackLine[], context: ReadContext): { name: string; data: StandardCostInputs } | undefined {
  const { report } = context;
  const lineRange = (line: PackLine): SourceRange => ({ from: line.from + line.start, to: line.from + line.end });
  const at = (line: PackLine, t: Token): SourceRange => ({ from: line.from + t.span.from, to: line.from + t.span.to });
  let ok = true;
  /** How many problems have been reported, so a line can tell whether it added one. */
  let failures = 0;
  const fail = (source: SourceRange, message: string, code = "unreadable-line") => {
    report({ code, message, target: { source } });
    ok = false;
    failures++;
  };

  const head = tokenize(header.text, { from: header.start + "standard-cost".length, to: header.end });
  const name = head?.[0]?.quoted ? head[0].text.trim() : undefined;
  const headerOk = head && name && (head.length === 1 || (head.length === 3 && isWord(head[1], "output") && !head[2]!.quoted));
  if (!headerOk) {
    fail(lineRange(header), HEADER);
    return undefined;
  }

  /** Reads a quantity token; zero is allowed unless `positive`. */
  const quantity = (line: PackLine, t: Token | undefined, what: string, positive = false): Fraction | undefined => {
    if (!t || t.quoted) return undefined;
    const read = parseQuantity(t.text);
    if (!read.ok) {
      fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
      return undefined;
    }
    if (positive && sign(read.value) <= 0) {
      fail(at(line, t), `${what} must be more than 0`, "invalid-amount");
      return undefined;
    }
    return read.value;
  };
  /** Reads an amount per unit (a price or rate) into cents. */
  const unitAmount = (line: PackLine, t: Token | undefined): Fraction | undefined => {
    if (!t || t.quoted) return undefined;
    const read = parseUnitAmount(t.text);
    if (!read.ok) {
      fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
      return undefined;
    }
    return read.value;
  };
  /** Reads a money total into integer cents; never negative here. */
  const amount = (line: PackLine, t: Token | undefined): number | undefined => {
    if (!t || t.quoted) return undefined;
    const read = parseAmount(t.text, context.settings);
    if (!read.ok) {
      fail(at(line, t), `"${t.text}" ${read.problem}`, "invalid-amount");
      return undefined;
    }
    if (read.negative && read.cents !== 0) {
      fail(at(line, t), `"${t.text}" can't be negative here`, "invalid-amount");
      return undefined;
    }
    return read.cents;
  };

  const sources: StandardCostInputs["sources"] = { header: lineRange(header) };
  let output: Fraction | undefined;
  if (head.length === 3) {
    output = quantity(header, head[2], "Output");
    if (output !== undefined) sources.output = at(header, head[2]!);
  }

  const materials: MaterialStandard[] = [];
  const labor: LaborStandard[] = [];
  let machine: MachineStandard | undefined;
  let variableOverhead: VariableOverheadStandard | undefined;
  let fixedOverhead: FixedOverheadStandard | undefined;
  const actual: StandardCostInputs["actual"] = { materials: [], labor: [] };
  const seen = new Set<string>();
  /** Where each base is first needed, so a missing standard for it can be flagged there. */
  const needs: { base: OverheadBase; source: SourceRange }[] = [];
  const actualLines: { kind: "materials" | "labor" | "machine"; name?: string; source: SourceRange; nameSource?: SourceRange }[] = [];

  for (const line of body) {
    const tokens = tokenize(line.text, { from: line.start, to: line.end });
    const first = tokens?.[0];
    const word = first && !first.quoted ? first.text.toLowerCase() : undefined;
    const isActual = word === "actual";
    const kind = isActual ? (tokens?.[1] && !tokens[1].quoted ? `actual ${tokens[1].text.toLowerCase()}` : "actual") : word;
    const form = kind !== undefined ? FORMS[kind] : undefined;
    if (!tokens || !form) {
      const missingQuote = tokens === undefined && line.text.slice(line.start, line.end).includes('"');
      fail(
        lineRange(line),
        missingQuote
          ? "This line has a name with no closing double quote"
          : isActual
            ? `Write an actual line as one of: ${Object.keys(FORMS)
                .filter((k) => k.startsWith("actual "))
                .join(", ")}, followed by its figures`
            : `This line isn't part of a standard-cost block. The lines are ${LINES}.`,
      );
      continue;
    }
    const rest = tokens.slice(isActual ? 2 : 1);
    const bad = () => fail(lineRange(line), `Write it as: ${form}`);
    // Named lines may repeat, once per name; the others once each.
    const named = kind === "materials" || kind === "labor" || kind === "actual materials" || kind === "actual labor";
    const quotedName = rest[0]?.quoted ? rest[0].text.trim() : undefined;
    if (!named || quotedName !== undefined) {
      const id = named ? `${kind} ${key(quotedName!)}` : kind!;
      if (seen.has(id)) {
        const a = /^[aeiou]/.test(kind!) ? "an" : "a";
        fail(lineRange(line), named ? `The block already has ${a} ${kind} line for "${quotedName}" above` : `The block already has ${a} ${kind} line above`);
        continue;
      }
      seen.add(id);
    }

    switch (kind) {
      case "materials": {
        // materials "Nylon" 2.5 yards at 6.40
        if (rest.length !== 5 || !quotedName || rest[2]!.quoted || /^[\d$.,]/.test(rest[2]!.text) || isWord(rest[2], "at") || !isWord(rest[3], "at")) {
          bad();
          break;
        }
        const q = quantity(line, rest[1], "A standard quantity", true);
        const p = unitAmount(line, rest[4]);
        if (q === undefined || p === undefined) break;
        materials.push({
          name: quotedName,
          quantity: q,
          unit: rest[2]!.text,
          price: p,
          text: { quantity: rest[1]!.text, price: rest[4]!.text },
          sources: { line: lineRange(line), name: at(line, rest[0]!), quantity: at(line, rest[1]!), price: at(line, rest[4]!) },
        });
        break;
      }
      case "labor": {
        // labor "Sewing" 1.2 hours at 22
        if (rest.length !== 5 || !quotedName || !isWord(rest[2], "hours", "hour") || !isWord(rest[3], "at")) {
          bad();
          break;
        }
        const h = quantity(line, rest[1], "Standard hours", true);
        const r = unitAmount(line, rest[4]);
        if (h === undefined || r === undefined) break;
        labor.push({
          name: quotedName,
          hours: h,
          rate: r,
          text: { hours: rest[1]!.text, rate: rest[4]!.text },
          sources: { line: lineRange(line), name: at(line, rest[0]!), hours: at(line, rest[1]!), rate: at(line, rest[4]!) },
        });
        break;
      }
      case "machine": {
        if (rest.length !== 2 || !isWord(rest[1], "hours", "hour")) {
          bad();
          break;
        }
        const h = quantity(line, rest[0], "Standard machine hours", true);
        if (h !== undefined) machine = { hours: h, text: rest[0]!.text, sources: { line: lineRange(line), hours: at(line, rest[0]!) } };
        break;
      }
      case "variable-overhead": {
        // variable-overhead 5 per labor-hour
        const base = rest.length === 3 && isWord(rest[1], "per") && !rest[2]!.quoted ? PER_BASE[rest[2]!.text.toLowerCase()] : undefined;
        if (!base) {
          bad();
          break;
        }
        const r = unitAmount(line, rest[0]);
        if (r === undefined) break;
        variableOverhead = { rate: r, base, text: { rate: rest[0]!.text }, sources: { line: lineRange(line), rate: at(line, rest[0]!) } };
        needs.push({ base, source: lineRange(line) });
        break;
      }
      case "fixed-overhead": {
        // fixed-overhead 60,000 over 12,000 labor-hours
        const base = rest.length === 4 && isWord(rest[1], "over") && !rest[3]!.quoted ? PER_BASE[rest[3]!.text.toLowerCase()] : undefined;
        if (!base) {
          bad();
          break;
        }
        const b = amount(line, rest[0]);
        const d = quantity(line, rest[2], "The denominator activity", true);
        if (b === undefined || d === undefined) break;
        fixedOverhead = {
          budget: b,
          denominator: d,
          base,
          text: { denominator: rest[2]!.text },
          sources: { line: lineRange(line), budget: at(line, rest[0]!), denominator: at(line, rest[2]!) },
        };
        needs.push({ base, source: lineRange(line) });
        break;
      }
      case "actual materials": {
        const read = readActualMaterials(line, rest, quotedName);
        if (read) {
          actual.materials.push(read);
          actualLines.push({ kind: "materials", name: read.name, source: read.sources.line, nameSource: at(line, rest[0]!) });
        }
        break;
      }
      case "actual labor": {
        // actual labor "Sewing" 11,600 hours for 257,520
        const pay = rest[3];
        if (rest.length !== 5 || !quotedName || !isWord(rest[2], "hours", "hour") || !isWord(pay, "at", "for")) {
          bad();
          break;
        }
        const isFor = isWord(pay, "for");
        const h = quantity(line, rest[1], "Actual hours", isFor);
        const value = isFor ? amount(line, rest[4]) : unitAmount(line, rest[4]);
        if (h === undefined || value === undefined) break;
        const read: LaborActual = {
          name: quotedName,
          hours: h,
          ...(isFor ? { amount: value as number } : { rate: value as Fraction }),
          sources: { line: lineRange(line), hours: at(line, rest[1]!), ...(isFor ? { amount: at(line, rest[4]!) } : { rate: at(line, rest[4]!) }) },
        };
        actual.labor.push(read);
        actualLines.push({ kind: "labor", name: quotedName, source: read.sources.line, nameSource: at(line, rest[0]!) });
        break;
      }
      case "actual machine": {
        if (rest.length !== 2 || !isWord(rest[1], "hours", "hour")) {
          bad();
          break;
        }
        const h = quantity(line, rest[0], "Actual machine hours");
        if (h === undefined) break;
        actual.machine = { value: h, sources: { line: lineRange(line), value: at(line, rest[0]!) } };
        actualLines.push({ kind: "machine", source: lineRange(line) });
        break;
      }
      case "actual variable-overhead":
      case "actual fixed-overhead": {
        if (rest.length !== 1) {
          bad();
          break;
        }
        const a = amount(line, rest[0]);
        if (a === undefined) break;
        const read = { value: a, sources: { line: lineRange(line), value: at(line, rest[0]!) } };
        if (kind === "actual variable-overhead") actual.variableOverhead = read;
        else actual.fixedOverhead = read;
        break;
      }
    }
  }

  /** Reads `bought <qty> (at <price> | for <amount>)` and `used <qty> [at <price>]`, in either order. */
  function readActualMaterials(line: PackLine, rest: Token[], quotedName: string | undefined): MaterialActual | undefined {
    const form = FORMS["actual materials"]!;
    const before = failures;
    const shape = () => {
      if (failures === before) fail(lineRange(line), `Write it as: ${form}`);
      return undefined;
    };
    if (!quotedName) return shape();
    const src: MaterialActual["sources"] = { line: lineRange(line), used: lineRange(line) };
    let bought: MaterialPurchase | undefined;
    let used: Fraction | undefined;
    let usedPrice: Fraction | undefined;
    let hasUsed = false;
    let hasBought = false;
    let i = 1;
    while (i < rest.length) {
      const t = rest[i]!;
      const value = rest[i + 1] && !rest[i + 1]!.quoted ? rest[i + 1]! : undefined;
      if (isWord(t, "bought") && !hasBought && value) {
        hasBought = true;
        const q = quantity(line, value, "The quantity bought", true);
        const how = rest[i + 2];
        const price = rest[i + 3];
        if (!isWord(how, "at", "for") || !price || price.quoted) {
          fail(at(line, t), `Give the price of what was bought, e.g. bought ${value.text} at 6.35, or what it cost, e.g. bought ${value.text} for 158,750`);
          return undefined;
        }
        const isFor = isWord(how, "for");
        const read = isFor ? amount(line, price) : unitAmount(line, price);
        if (q !== undefined && read !== undefined) {
          bought = { quantity: q, ...(isFor ? { amount: read as number } : { price: read as Fraction }) };
          src.bought = at(line, value);
          if (isFor) src.boughtAmount = at(line, price);
          else src.boughtPrice = at(line, price);
        }
        i += 4;
      } else if (isWord(t, "used") && !hasUsed && value) {
        hasUsed = true;
        used = quantity(line, value, "The quantity used");
        src.used = at(line, value);
        i += 2;
        if (isWord(rest[i], "at")) {
          const price = rest[i + 1];
          if (!price || price.quoted) return shape();
          usedPrice = unitAmount(line, price);
          src.usedPrice = at(line, price);
          i += 2;
        }
      } else return shape();
    }
    if (!hasUsed) return shape();
    if (failures > before) return undefined;
    if (!hasBought && usedPrice === undefined) {
      fail(lineRange(line), `Nothing was bought, so give the price of what was used, e.g. used ${line.text.slice(src.used.from - line.from, src.used.to - line.from)} at 6.35`);
      return undefined;
    }
    return { name: quotedName, ...(bought && { bought }), used: used!, ...(usedPrice !== undefined && { usedPrice }), sources: src };
  }

  // Every actual line must belong to a standard above or below it, and every base an overhead line uses must be there.
  for (const a of actualLines) {
    if (a.kind === "materials" && !materials.some((m) => key(m.name) === key(a.name!))) {
      fail(a.nameSource!, `There is no materials line for "${a.name}". Check the name, or add its standard, e.g. materials "${a.name}" 2 yards at 4.50`);
    } else if (a.kind === "labor" && !labor.some((l) => key(l.name) === key(a.name!))) {
      fail(a.nameSource!, `There is no labor line for "${a.name}". Check the name, or add its standard, e.g. labor "${a.name}" 1.5 hours at 20`);
    } else if (a.kind === "machine" && !machine) {
      fail(a.source, "There is no machine line with the standard machine hours per unit, e.g. machine 0.25 hours");
    }
  }
  for (const n of needs) {
    if (n.base === "labor-hours" && !labor.length) fail(n.source, "Overhead on labor hours needs at least one labor line with the standard hours per unit");
    if (n.base === "machine-hours" && !machine) fail(n.source, "Overhead on machine hours needs a machine line with the standard machine hours per unit, e.g. machine 0.25 hours");
  }
  if (ok && !materials.length && !labor.length) fail(lineRange(header), "A standard-cost block needs at least one materials or labor line below it");
  const hasActuals =
    actual.materials.length > 0 || actual.labor.length > 0 || !!actual.machine || !!actual.variableOverhead || !!actual.fixedOverhead;
  if (ok && hasActuals && output === undefined && head.length === 1) {
    fail(lineRange(header), "The block has actual lines, so give the period's actual output on this line, e.g. standard-cost \"Name\" output 9,500");
  }
  if (!ok) return undefined;

  const data: StandardCostInputs = {
    ...(output !== undefined && { output }),
    materials,
    labor,
    ...(machine && { machine }),
    ...(variableOverhead && { variableOverhead }),
    ...(fixedOverhead && { fixedOverhead }),
    actual,
    sources,
  };
  return { name: name!, data };
}

/** The actual line for a standard, matched by name without regard to case or runs of spaces. */
export function actualFor<T extends { name: string }>(list: readonly T[], name: string): T | undefined {
  return list.find((a) => key(a.name) === key(name));
}
