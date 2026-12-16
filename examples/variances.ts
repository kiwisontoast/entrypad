/**
 * Writes the managerial pack's variance goldens: `variances.entrypad`
 * (Summit Trail Packs and Lakeview Pottery, default settings),
 * `variances-signed.entrypad` (Ashbrook Kettles, with the price variance at
 * use and signed variances) and `variances.expected.json`, every figure
 * worked out here with plain BigInt arithmetic.
 *
 * Nothing in this file uses Entrypad's code, and the route differs from the
 * pack's: every value is read here from the case's own decimal strings, and
 * each variance is the difference between two columns of the classic
 * layout (actual quantity at actual price, actual quantity at standard
 * price, standard quantity at standard price; for overhead, actual, the
 * flexible budget at the actual base, at the standard base, and applied)
 * rather than a formula of its own. Every amount the standard cost entries
 * post (what was paid, materials at standard, the standard cost allowed,
 * overhead applied) is rounded once, and each variance is worked from
 * those postings: a difference of two postings, or for an element whose
 * two variances make one total, its share of the actual posting less the
 * standard posting, footed. Rounding is half up on the absolute value, and
 * footing by largest remainder (on a tie, the larger part, then the
 * earlier), written out again here.
 *
 * Each case carries what it exercises; case 1 was also worked by hand.
 */

import { writeFileSync } from "node:fs";

type Base = "labor-hours" | "machine-hours" | "units";

export interface CaseSpec {
  name: string;
  file: "variances.entrypad" | "variances-signed.entrypad";
  note: string;
  settings: { materialsPrice: "purchase" | "use"; style: "letters" | "signed" };
  output: string;
  materials: { name: string; quantity: string; unit: string; price: string; bought?: { quantity: string; at?: string; for?: string }; used: string; usedAt?: string }[];
  labor: { name: string; hours: string; rate: string; actualHours: string; at?: string; for?: string }[];
  machine?: { hours: string; actual: string };
  variable?: { rate: string; per: "labor-hour" | "machine-hour" | "unit"; actual: string };
  fixed?: { budget: string; over: string; base: Base; actual: string };
}

const CASES: CaseSpec[] = [
  {
    name: "Summit Trail Packs, May 2027",
    file: "variances.entrypad",
    note: "Every variance, materials price at purchase on a different quantity from the quantity used, and four-way overhead on labor hours.",
    settings: { materialsPrice: "purchase", style: "letters" },
    output: "9,500",
    materials: [{ name: "Nylon", quantity: "2.5", unit: "yards", price: "6.40", bought: { quantity: "25,000", for: "158,750" }, used: "24,100" }],
    labor: [{ name: "Sewing", hours: "1.2", rate: "22", actualHours: "11,600", for: "257,520" }],
    variable: { rate: "5", per: "labor-hour", actual: "59,740" },
    fixed: { budget: "60,000", over: "12,000", base: "labor-hours", actual: "61,200" },
  },
  {
    name: "Lakeview Pottery, mugs",
    file: "variances.entrypad",
    note: "Overhead on machine hours, half-hour quantities, and a half-cent variance (variable overhead efficiency, 40.625) footed to its element's total.",
    settings: { materialsPrice: "purchase", style: "letters" },
    output: "5,830",
    materials: [{ name: "Clay", quantity: "1.75", unit: "lb", price: "0.84", bought: { quantity: "11,000", for: "8,800" }, used: "10,350" }],
    labor: [{ name: "Throwing", hours: "0.4", rate: "18.50", actualHours: "2,390", for: "43,515" }],
    machine: { hours: "0.25", actual: "1,470" },
    variable: { rate: "3.25", per: "machine-hour", actual: "4,869.30" },
    fixed: { budget: "18,000", over: "1,500", base: "machine-hours", actual: "17,640" },
  },
  {
    name: "Ashbrook Kettles",
    file: "variances-signed.entrypad",
    note: "The materials price variance at use and signed variances: two variances of zero, favorable labor efficiency and fixed overhead volume (output above the denominator).",
    settings: { materialsPrice: "use", style: "signed" },
    output: "4,200",
    materials: [{ name: "Steel", quantity: "4", unit: "kg", price: "2.50", bought: { quantity: "18,000", for: "46,800" }, used: "16,800" }],
    labor: [{ name: "Assembly", hours: "0.5", rate: "30", actualHours: "2,050", for: "61,500" }],
    variable: { rate: "6", per: "labor-hour", actual: "12,710" },
    fixed: { budget: "24,000", over: "2,000", base: "labor-hours", actual: "24,500" },
  },
];

// Exact rationals, n / d with d > 0; money is in cents.
interface R {
  n: bigint;
  d: bigint;
}
const abs = (x: bigint) => (x < 0n ? -x : x);
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? abs(a) : gcd(b, a % b));
const r = (n: bigint, d = 1n): R => {
  const g = gcd(n, d) || 1n;
  return d < 0n ? { n: -n / g, d: -d / g } : { n: n / g, d: d / g };
};
const plus = (a: R, b: R) => r(a.n * b.d + b.n * a.d, a.d * b.d);
const minus = (a: R, b: R) => r(a.n * b.d - b.n * a.d, a.d * b.d);
const times = (a: R, b: R) => r(a.n * b.n, a.d * b.d);
const over = (a: R, b: R) => r(a.n * b.d, a.d * b.n);
const ZERO: R = { n: 0n, d: 1n };

/** A written decimal, such as "24,100", "0.84" or "4,869.30", exactly. */
function decimal(text: string): R {
  const [whole, frac = ""] = text.replace(/[$,]/g, "").split(".");
  return r(BigInt(whole! + frac), 10n ** BigInt(frac.length));
}
/** A written dollar figure, in cents. */
const dollarsOf = (text: string) => times(decimal(text), r(100n));

/** Half up on the absolute value, to whole cents. */
function round(x: R): bigint {
  const q = (2n * abs(x.n) + x.d) / (2n * x.d);
  return x.n < 0n ? -q : q;
}

/** Parts rounded and footed to the total by largest remainder; ties go to the larger part, then the earlier. */
function foot(parts: R[], total: bigint): bigint[] {
  const out = parts.map(round);
  let diff = total - out.reduce((a, b) => a + b, 0n);
  const step = diff > 0n ? 1n : -1n;
  const left = parts.map((p, i) => minus(p, r(out[i]!)));
  const cmp = (a: R, b: R) => Number(a.n * b.d - b.n * a.d > 0n) - Number(a.n * b.d - b.n * a.d < 0n);
  const order = parts
    .map((_, i) => i)
    .sort((i, j) => cmp(left[j]!, left[i]!) * Number(step) || cmp(r(abs(parts[j]!.n), parts[j]!.d), r(abs(parts[i]!.n), parts[i]!.d)) || i - j);
  for (let k = 0; diff !== 0n; k = (k + 1) % order.length) {
    out[order[k]!]! += step;
    diff -= step;
  }
  return out;
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
/** Cents as dollars with cents: "1,250.00", negatives with a minus sign. */
function dollars(cents: bigint): string {
  const a = abs(cents);
  return `${cents < 0n ? "-" : ""}${group((a / 100n).toString())}.${(a % 100n).toString().padStart(2, "0")}`;
}
/** An exact value to two places, half up, trailing zeros dropped: "23,750", "10,202.5". */
function quantity(x: R): string {
  const hundredths = round(times(x, r(100n)));
  const a = abs(hundredths);
  const frac = (a % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return `${hundredths < 0n ? "-" : ""}${group((a / 100n).toString())}${frac ? `.${frac}` : ""}`;
}

/** A variance as cost less standard (positive unfavorable) shown both ways. */
function shown(cents: bigint, style: "letters" | "signed"): string {
  if (style === "signed") {
    const effect = -cents;
    const a = dollars(abs(effect));
    return effect < 0n ? `(${a})` : a;
  }
  return cents === 0n ? "0.00" : `${dollars(abs(cents))} ${cents > 0n ? "U" : "F"}`;
}

interface ExpectedVariance {
  /** Cost less standard, in dollars: positive is unfavorable. */
  amount: string;
  /** As the case's style shows it, with cents. */
  shown: string;
}
const v = (cents: bigint, style: "letters" | "signed"): ExpectedVariance => ({ amount: dollars(cents), shown: shown(cents, style) });

export interface ExpectedCase {
  name: string;
  file: string;
  settings: Record<string, string>;
  card: { lines: { name: string; perUnit: string }[]; perUnit: string; output: string };
  materials: {
    name: string;
    allowed: string;
    atPurchase: { price: ExpectedVariance; quantity: ExpectedVariance; columns: { purchase: [string, string]; usage: [string, string] } };
    atUse: { price: ExpectedVariance; quantity: ExpectedVariance; total: ExpectedVariance; columns: [string, string, string] };
  }[];
  labor: { name: string; allowed: string; rate: ExpectedVariance; efficiency: ExpectedVariance; total: ExpectedVariance; columns: [string, string, string] }[];
  overhead: {
    allowedBase: { variable: string; fixed: string };
    fourWay: { variableSpending: ExpectedVariance; variableEfficiency: ExpectedVariance; fixedBudget: ExpectedVariance; fixedVolume: ExpectedVariance };
    threeWay: { spending: ExpectedVariance; efficiency: ExpectedVariance; volume: ExpectedVariance };
    twoWay: { controllable: ExpectedVariance; volume: ExpectedVariance };
    columns: { actual: string; flexibleActual: string; flexibleAllowed: string; applied: string };
    /** Actual less applied: positive is underapplied. */
    total: string;
  };
  /** The sum of every variance shown with the four-way analysis, under each basis for the materials price variance. */
  net: { atPurchase: ExpectedVariance; atUse: ExpectedVariance };
  /** The standard cost entries under the case's own settings, with the overhead variances closed four-way. */
  entries: { memo: string; lines: { account: string; debit?: string; credit?: string }[] }[];
  note: string;
}

/** A block's figures, worked out here; exported so a test can check a block after a change. */
export function expectedFor(spec: CaseSpec): ExpectedCase {
  const style = spec.settings.style;
  const Q = decimal(spec.output);

  // The card: each line's cost per unit, the total rounded once and the lines footed to it.
  const laborHoursPerUnit = spec.labor.reduce((s, l) => plus(s, decimal(l.hours)), ZERO);
  const perUnitBase = (base: Base) => (base === "units" ? r(1n) : base === "machine-hours" ? decimal(spec.machine!.hours) : laborHoursPerUnit);
  const variableBase: Base | undefined = spec.variable && (spec.variable.per === "unit" ? "units" : spec.variable.per === "machine-hour" ? "machine-hours" : "labor-hours");
  const fixedRate = spec.fixed && over(dollarsOf(spec.fixed.budget), decimal(spec.fixed.over));
  const cardParts: { name: string; value: R }[] = [
    ...spec.materials.map((m) => ({ name: m.name, value: times(decimal(m.quantity), dollarsOf(m.price)) })),
    ...spec.labor.map((l) => ({ name: l.name, value: times(decimal(l.hours), dollarsOf(l.rate)) })),
    ...(spec.variable ? [{ name: "Variable overhead", value: times(perUnitBase(variableBase!), dollarsOf(spec.variable.rate)) }] : []),
    ...(spec.fixed ? [{ name: "Fixed overhead", value: times(perUnitBase(spec.fixed.base), fixedRate!) }] : []),
  ];
  const perUnit = cardParts.reduce((s, p) => plus(s, p.value), ZERO);
  const perUnitCents = round(perUnit);
  const cardLines = foot(
    cardParts.map((p) => p.value),
    perUnitCents,
  );

  // Materials, both ways.
  const materials = spec.materials.map((m) => {
    const SP = dollarsOf(m.price);
    const SQ = times(Q, decimal(m.quantity));
    const AQu = decimal(m.used);
    const b = m.bought!;
    const AQb = decimal(b.quantity);
    const purchaseCost = b.for !== undefined ? dollarsOf(b.for) : times(AQb, dollarsOf(b.at!));
    const AP = m.usedAt !== undefined ? dollarsOf(m.usedAt) : over(purchaseCost, AQb);
    // The postings, each rounded once: Accounts Payable (AQb at AP), Raw Materials at standard (AQb at SP when bought,
    // AQu at SP when issued), Work in Process (SQ at SP), and at use Raw Materials at actual cost (AQu at AP).
    const pCol1 = purchaseCost;
    const pCol2 = times(AQb, SP);
    const uCol1 = times(AQu, SP);
    const uCol2 = times(SQ, SP);
    const col1 = times(AQu, AP);
    const purchaseShown = round(pCol1);
    const purchaseStandard = round(pCol2);
    const usedStandardShown = round(uCol1);
    const wip = round(uCol2);
    const col1Shown = round(col1);
    // At purchase each variance is the difference of its two postings.
    const pPrice = purchaseShown - purchaseStandard;
    const pQuantity = usedStandardShown - wip;
    // At use the two make one total, the actual cost posted less the standard cost posted, and are footed to it.
    const total = col1Shown - wip;
    const [uPrice, uQuantity] = foot([minus(col1, uCol1), minus(uCol1, uCol2)], total) as [bigint, bigint];
    return {
      name: m.name,
      allowed: quantity(SQ),
      atPurchase: {
        price: v(pPrice, style),
        quantity: v(pQuantity, style),
        columns: {
          purchase: [dollars(purchaseShown), dollars(purchaseStandard)] as [string, string],
          usage: [dollars(usedStandardShown), dollars(wip)] as [string, string],
        },
      },
      atUse: {
        price: v(uPrice, style),
        quantity: v(uQuantity, style),
        total: v(total, style),
        columns: [dollars(col1Shown), dollars(col1Shown - uPrice), dollars(wip)] as [string, string, string],
      },
      cents: { pPrice, pQuantity, uPrice, uQuantity, purchaseShown, purchaseStandard, usedStandardShown, wip, col1Shown },
    };
  });

  // Labor: actual pay, AH at SR, SH at SR.
  const labor = spec.labor.map((l) => {
    const SR = dollarsOf(l.rate);
    const SH = times(Q, decimal(l.hours));
    const AH = decimal(l.actualHours);
    const col1 = l.for !== undefined ? dollarsOf(l.for) : times(AH, dollarsOf(l.at!));
    const col2 = times(AH, SR);
    const col3 = times(SH, SR);
    // Wages Payable gets the pay and Work in Process SH at SR, each rounded once; the two variances foot to the difference.
    const pay = round(col1);
    const wip = round(col3);
    const totalCents = pay - wip;
    const [rate, efficiency] = foot([minus(col1, col2), minus(col2, col3)], totalCents) as [bigint, bigint];
    return {
      name: l.name,
      allowed: quantity(SH),
      rate: v(rate, style),
      efficiency: v(efficiency, style),
      total: v(totalCents, style),
      columns: [dollars(pay), dollars(pay - rate), dollars(wip)] as [string, string, string],
      cents: { rate, efficiency, pay, wip },
      AH,
    };
  });

  // Overhead: actual, flexible budget at the actual base, at the standard base allowed, and applied.
  const actualBase = (base: Base): R =>
    base === "units" ? Q : base === "machine-hours" ? decimal(spec.machine!.actual) : labor.reduce((s, l) => plus(s, l.AH), ZERO);
  const allowedBase = (base: Base): R => times(Q, perUnitBase(base));
  const VR = dollarsOf(spec.variable!.rate);
  const vActual = dollarsOf(spec.variable!.actual);
  const vCol2 = times(actualBase(variableBase!), VR);
  const vCol3 = times(allowedBase(variableBase!), VR);
  const fActual = dollarsOf(spec.fixed!.actual);
  const fBudget = dollarsOf(spec.fixed!.budget);
  const fApplied = times(allowedBase(spec.fixed!.base), fixedRate!);
  // Overhead applied is one posting, rounded once, and shared between variable and fixed overhead by largest remainder.
  const applied = round(plus(vCol3, fApplied));
  const [vShare, fShare] = foot([vCol3, fApplied], applied) as [bigint, bigint];
  const [vSpending, vEfficiency] = foot([minus(vActual, vCol2), minus(vCol2, vCol3)], round(vActual) - vShare) as [bigint, bigint];
  const [fBudgetVar, fVolume] = foot([minus(fActual, fBudget), minus(fBudget, fApplied)], round(fActual) - fShare) as [bigint, bigint];
  const ohActual = round(plus(vActual, fActual));
  const flexibleActual = ohActual - vSpending - fBudgetVar;
  const flexibleAllowed = flexibleActual - vEfficiency;
  if (flexibleAllowed - fVolume !== applied) throw new Error(`${spec.name}: the overhead columns don't reach overhead applied`);

  const fourWay = [vSpending, vEfficiency, fBudgetVar, fVolume];
  const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
  const laborCents = labor.flatMap((l) => [l.cents.rate, l.cents.efficiency]);
  const netAtPurchase = sum([...materials.flatMap((m) => [m.cents.pPrice, m.cents.pQuantity]), ...laborCents, ...fourWay]);
  const netAtUse = sum([...materials.flatMap((m) => [m.cents.uPrice, m.cents.uQuantity]), ...laborCents, ...fourWay]);

  // The standard cost entries, with each variance in its own account: unfavorable a debit, favorable a credit.
  type Posting = { account: string; debit?: string; credit?: string };
  const post = (account: string, cents: bigint, side: "debit" | "credit"): Posting[] => {
    if (cents === 0n) return [];
    const flipped = cents < 0n ? (side === "debit" ? "credit" : "debit") : side;
    return [{ account, [flipped]: dollars(abs(cents)) }];
  };
  const ordered = (lines: Posting[]) => [...lines.filter((l) => l.debit), ...lines.filter((l) => l.credit)];
  const entries: ExpectedCase["entries"] = [];
  const atUse = spec.settings.materialsPrice === "use";
  materials.forEach((m, i) => {
    const c = m.cents;
    if (atUse) {
      entries.push({ memo: `Buy ${m.name} at actual cost`, lines: ordered([...post("Raw Materials", c.purchaseShown, "debit"), ...post("Accounts Payable", c.purchaseShown, "credit")]) });
      entries.push({
        memo: `Issue ${m.name} to production`,
        lines: ordered([
          ...post("Work in Process", c.wip, "debit"),
          ...post("Materials Price Variance", c.uPrice, "debit"),
          ...post("Materials Quantity Variance", c.uQuantity, "debit"),
          ...post("Raw Materials", c.col1Shown, "credit"),
        ]),
      });
    } else {
      entries.push({
        memo: `Buy ${m.name} at standard price`,
        lines: ordered([
          ...post("Raw Materials", c.purchaseStandard, "debit"),
          ...post("Materials Price Variance", c.pPrice, "debit"),
          ...post("Accounts Payable", c.purchaseShown, "credit"),
        ]),
      });
      entries.push({
        memo: `Issue ${m.name} to production`,
        lines: ordered([
          ...post("Work in Process", c.wip, "debit"),
          ...post("Materials Quantity Variance", c.pQuantity, "debit"),
          ...post("Raw Materials", c.usedStandardShown, "credit"),
        ]),
      });
    }
    void i;
  });
  for (const l of labor) {
    entries.push({
      memo: `Record ${l.name} labor`,
      lines: ordered([
        ...post("Work in Process", l.cents.wip, "debit"),
        ...post("Labor Rate Variance", l.cents.rate, "debit"),
        ...post("Labor Efficiency Variance", l.cents.efficiency, "debit"),
        ...post("Wages Payable", l.cents.pay, "credit"),
      ]),
    });
  }
  entries.push({ memo: "Apply overhead at standard", lines: ordered([...post("Work in Process", applied, "debit"), ...post("Manufacturing Overhead", applied, "credit")]) });
  entries.push({
    memo: "Close overhead to its variances",
    lines: ordered([
      ...post("Variable Overhead Spending Variance", vSpending, "debit"),
      ...post("Variable Overhead Efficiency Variance", vEfficiency, "debit"),
      ...post("Fixed Overhead Budget Variance", fBudgetVar, "debit"),
      ...post("Fixed Overhead Volume Variance", fVolume, "debit"),
      ...post("Manufacturing Overhead", ohActual - applied, "credit"),
    ]),
  });

  const settings: Record<string, string> = {};
  if (spec.settings.materialsPrice !== "purchase") settings["variance.materialsPrice"] = spec.settings.materialsPrice;
  if (spec.settings.style !== "letters") settings["variance.style"] = spec.settings.style;
  return {
    name: spec.name,
    file: spec.file,
    settings,
    card: {
      lines: cardParts.map((p, i) => ({ name: p.name, perUnit: dollars(cardLines[i]!) })),
      perUnit: dollars(perUnitCents),
      output: dollars(round(times(Q, perUnit))),
    },
    materials: materials.map(({ cents: _c, ...m }) => m),
    labor: labor.map(({ cents: _c, AH: _a, ...l }) => l),
    overhead: {
      allowedBase: { variable: quantity(allowedBase(variableBase!)), fixed: quantity(allowedBase(spec.fixed!.base)) },
      fourWay: { variableSpending: v(vSpending, style), variableEfficiency: v(vEfficiency, style), fixedBudget: v(fBudgetVar, style), fixedVolume: v(fVolume, style) },
      threeWay: { spending: v(vSpending + fBudgetVar, style), efficiency: v(vEfficiency, style), volume: v(fVolume, style) },
      twoWay: { controllable: v(vSpending + vEfficiency + fBudgetVar, style), volume: v(fVolume, style) },
      columns: { actual: dollars(ohActual), flexibleActual: dollars(flexibleActual), flexibleAllowed: dollars(flexibleAllowed), applied: dollars(applied) },
      total: dollars(ohActual - applied),
    },
    net: { atPurchase: v(netAtPurchase, style), atUse: v(netAtUse, style) },
    entries,
    note: spec.note,
  };
}

/** One case as shorthand: the block and its `show` line. */
function shorthand(spec: CaseSpec): string {
  const lines = [`# ${spec.note}`, `standard-cost "${spec.name}" output ${spec.output}`];
  for (const m of spec.materials) lines.push(`  materials "${m.name}" ${m.quantity} ${m.unit} at ${m.price}`);
  for (const l of spec.labor) lines.push(`  labor "${l.name}" ${l.hours} hours at ${l.rate}`);
  if (spec.machine) lines.push(`  machine ${spec.machine.hours} hours`);
  if (spec.variable) lines.push(`  variable-overhead ${spec.variable.rate} per ${spec.variable.per}`);
  if (spec.fixed) lines.push(`  fixed-overhead ${spec.fixed.budget} over ${spec.fixed.over} ${spec.fixed.base}`);
  for (const m of spec.materials) {
    const b = m.bought ? ` bought ${m.bought.quantity} ${m.bought.for !== undefined ? `for ${m.bought.for}` : `at ${m.bought.at}`}` : "";
    lines.push(`  actual materials "${m.name}"${b} used ${m.used}${m.usedAt !== undefined ? ` at ${m.usedAt}` : ""}`);
  }
  for (const l of spec.labor) lines.push(`  actual labor "${l.name}" ${l.actualHours} hours ${l.for !== undefined ? `for ${l.for}` : `at ${l.at}`}`);
  if (spec.machine) lines.push(`  actual machine ${spec.machine.actual} hours`);
  if (spec.variable) lines.push(`  actual variable-overhead ${spec.variable.actual}`);
  if (spec.fixed) lines.push(`  actual fixed-overhead ${spec.fixed.actual}`);
  lines.push("show variances");
  return lines.join("\n");
}

/** The text of one golden file: its cases' blocks, after the `set` lines they share. */
export function varianceShorthand(file: CaseSpec["file"]): string {
  const cases = CASES.filter((c) => c.file === file);
  const head =
    file === "variances.entrypad"
      ? "# Standard costs and variances for the managerial pack, with the default settings."
      : "# Standard costs and variances with the materials price variance at use and signed variances.\nset variance.materialsPrice use\nset variance.style signed";
  return `${head}\n\n${cases.map(shorthand).join("\n\n")}\n`;
}

/** A case by its block's name, as `expectedFor` takes it. */
export function varianceCase(name: string): CaseSpec {
  const c = CASES.find((x) => x.name === name);
  if (!c) throw new Error(`No standard cost case named ${name}`);
  return c;
}

export interface VarianceSample {
  slug: string;
  text: string;
}

/** The golden files, and the expected figures for every case. */
export function varianceSamples(): { files: VarianceSample[]; expected: { cases: ExpectedCase[] } } {
  return {
    files: [
      { slug: "variances", text: varianceShorthand("variances.entrypad") },
      { slug: "variances-signed", text: varianceShorthand("variances-signed.entrypad") },
    ],
    expected: { cases: CASES.map(expectedFor) },
  };
}

/** Writes the golden files and their expected figures into `dir`. */
export function writeVarianceSamples(dir: URL): void {
  const { files, expected } = varianceSamples();
  for (const f of files) writeFileSync(new URL(`${f.slug}.entrypad`, dir), f.text);
  writeFileSync(new URL("variances.expected.json", dir), JSON.stringify(expected, null, 2) + "\n");
  console.log(`Wrote variances: ${expected.cases.length} cases`);
}
