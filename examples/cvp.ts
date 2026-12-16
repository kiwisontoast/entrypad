/**
 * Golden figures for the managerial pack's cost-volume-profit blocks: three
 * invented businesses (Ridgeline Snowshoes, Fernwood Candles and Northgate
 * Print Shop), written as shorthand with their figures worked out here with
 * plain BigInt arithmetic. Nothing in this file uses Entrypad's code, and the
 * route differs from the pack's: amounts are integers in ten-thousandths of
 * a dollar, every figure is a numerator and denominator that are never
 * reduced, units are rounded up by integer division, several products are
 * worked over the common denominator of their prices, and footing is done
 * here by its own largest remainder.
 *
 * Mix weights are read by `cvp.mixBasis`, a file setting, so Northgate's
 * sales mix sits in a file of its own, `cvp-sales-mix.entrypad`; the other
 * two are in `cvp.entrypad`. Both files' figures are in `cvp.expected.json`.
 *
 * To cross-check a case in a spreadsheet, each carries the formulas for its
 * break-even point.
 */

/** A product as written: amounts per unit in dollars, and its mix weight. */
interface ProductSpec {
  name: string;
  price: string;
  variableCost: string;
  mix: string;
}

export interface CvpCase {
  name: string;
  /** The file it is written to, without `.entrypad`. */
  file: "cvp" | "cvp-sales-mix";
  note: string;
  /** One product's price and variable cost, or several products. */
  single?: { price: string; variableCost: string };
  products?: ProductSpec[];
  fixedCosts: string;
  /** "7,000 units" or a dollar amount. */
  sales?: string;
  target?: string;
  tax?: string;
  capacity?: string;
}

const CASES: CvpCase[] = [
  {
    name: "Ridgeline Snowshoes",
    file: "cvp",
    note: "One product with an after-tax target: 45,000 after a 25% tax is 60,000 before it.",
    single: { price: "120", variableCost: "78" },
    fixedCosts: "210,000",
    sales: "7,000 units",
    target: "45,000 after-tax",
    tax: "25%",
    capacity: "9,000 units",
  },
  {
    name: "Fernwood Candles",
    file: "cvp",
    note: "Three products in a 4:3:1 units mix. Break-even sales foot to the cent: Pillar and Jar tie for the cent, and Pillar, listed first, gives it back.",
    products: [
      { name: "Pillar", price: "18", variableCost: "7.50", mix: "4" },
      { name: "Jar", price: "24", variableCost: "11", mix: "3" },
      { name: "Tealight set", price: "9", variableCost: "4.25", mix: "1" },
    ],
    fixedCosts: "182,000",
    sales: "20,800 units",
  },
  {
    name: "Northgate Print Shop",
    file: "cvp-sales-mix",
    note: "A sales-dollar mix, below break-even: an operating loss and a negative margin of safety.",
    products: [
      { name: "Posters", price: "25", variableCost: "15", mix: "60%" },
      { name: "Banners", price: "80", variableCost: "36", mix: "40%" },
    ],
    fixedCosts: "92,000",
    sales: "180,000",
  },
];

/** A ratio of two integers, never reduced; the denominator is positive. */
type Ratio = [bigint, bigint];

const abs = (n: bigint) => (n < 0n ? -n : n);
const TEN_THOUSAND = 10_000n;

/** Dollars as written ("7.50", "$0.8425", "182,000") in ten-thousandths of a dollar. */
function tenThousandths(text: string): bigint {
  const [whole, decimals = ""] = text.replace(/[$,]/g, "").split(".");
  return BigInt(whole!) * TEN_THOUSAND + BigInt(decimals.padEnd(4, "0"));
}

/** A percentage as written ("25%") in basis points. */
function basisPoints(text: string): bigint {
  const [whole, decimals = ""] = text.replace("%", "").split(".");
  return BigInt(whole!) * 100n + BigInt(decimals.padEnd(2, "0"));
}

/** num/den rounded to a whole number, half away from zero. */
function roundHalf(num: bigint, den: bigint): bigint {
  const q = (2n * abs(num) + den) / (2n * den);
  return num < 0n ? -q : q;
}

/** The smallest whole number at or above num/den (den > 0). */
function roundUp(num: bigint, den: bigint): bigint {
  const q = num / den;
  return q * den < num ? q + 1n : q;
}

/** Thousands separators. */
const grouped = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Cents as dollars: "-9,200.00". */
function dollars(cents: bigint): string {
  return `${cents < 0n ? "-" : ""}${grouped((abs(cents) / 100n).toString())}.${(abs(cents) % 100n).toString().padStart(2, "0")}`;
}

/** num/den to two decimal places, half away from zero, trailing zeros dropped: 862.5, 1,040, -580. */
function quantity(num: bigint, den: bigint): string {
  const hundredths = roundHalf(num * 100n, den);
  const a = abs(hundredths);
  const decimals = (a % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return `${hundredths < 0n ? "-" : ""}${grouped((a / 100n).toString())}${decimals ? `.${decimals}` : ""}`;
}

/** num/den to a fixed number of places, half away from zero. */
function fixed(num: bigint, den: bigint, places: number): string {
  const scaled = roundHalf(num * 10n ** BigInt(places), den);
  const a = abs(scaled).toString().padStart(places + 1, "0");
  return `${scaled < 0n ? "-" : ""}${places ? `${grouped(a.slice(0, -places))}.${a.slice(-places)}` : grouped(a)}`;
}

/** num/den as a percentage to 0.01%, trailing zeros dropped. */
function percent(num: bigint, den: bigint): string {
  return `${quantity(num * 100n, den)}%`;
}

/** Ten-thousandths of a dollar per unit, to the cent: "42.00". */
const perUnit = (u: bigint) => fixed(u, TEN_THOUSAND, 2);

/**
 * Rounds parts (each num/den, in cents) to whole cents so they add up to
 * `total`: half away from zero first, then a cent at a time to the parts
 * whose rounding went furthest the other way; on a tie the larger part, then
 * the earlier. Remainders are compared by cross-multiplication.
 */
function foot(parts: Ratio[], total: bigint): bigint[] {
  const rounded = parts.map(([n, d]) => roundHalf(n, d));
  let diff = total - rounded.reduce((a, b) => a + b, 0n);
  if (diff === 0n) return rounded;
  const step = diff > 0n ? 1n : -1n;
  // What rounding took away, as num/den: part - rounded.
  const lost: Ratio[] = parts.map(([n, d], i) => [n - rounded[i]! * d, d]);
  const cmp = (a: Ratio, b: Ratio) => {
    const x = a[0] * b[1];
    const y = b[0] * a[1];
    return x < y ? -1 : x > y ? 1 : 0;
  };
  const order = parts
    .map((_, i) => i)
    .sort((i, j) => {
      const byLoss = cmp(lost[j]!, lost[i]!) * Number(step);
      if (byLoss) return byLoss;
      const size = cmp([abs(parts[j]![0]), parts[j]![1]], [abs(parts[i]![0]), parts[i]![1]]);
      return size || i - j;
    });
  for (let k = 0; diff !== 0n; k = (k + 1) % order.length) {
    rounded[order[k]!]! += step;
    diff -= step;
  }
  return rounded;
}

/** A product in ten-thousandths of a dollar, with its weight as a ratio. */
interface Product {
  name: string;
  p: bigint;
  v: bigint;
  w: Ratio;
}

export interface ExpectedPoint {
  units: string;
  sales: string;
  composite: string | null;
  products: { name: string; units: string; sales: string }[];
}

export interface ExpectedCvp {
  name: string;
  file: string;
  note: string;
  basis: "single" | "units" | "sales";
  marginPerUnit: string | null;
  marginRatio: string;
  composite: { price: string; margin: string } | null;
  breakEven: ExpectedPoint;
  target: (ExpectedPoint & { beforeTax: string }) | null;
  level: {
    units: string;
    sales: string;
    variableCosts: string;
    margin: string;
    fixedCosts: string;
    income: string;
    products: { name: string; units: string; sales: string; variableCosts: string; margin: string }[];
  } | null;
  marginOfSafety: { units: string; dollars: string; percent: string } | null;
  leverage: string | null;
  findings: string[];
  spreadsheet: { breakEvenUnits: string; breakEvenSales: string };
}

/** A block's figures, worked out here; exported so a test can check a block after a change. */
export function expectedFor(c: CvpCase): ExpectedCvp {
  const basis: ExpectedCvp["basis"] = c.single ? "single" : c.file === "cvp-sales-mix" ? "sales" : "units";
  const products: Product[] = c.single
    ? [{ name: c.name, p: tenThousandths(c.single.price), v: tenThousandths(c.single.variableCost), w: [1n, 1n] }]
    : c.products!.map((s) => ({
        name: s.name,
        p: tenThousandths(s.price),
        v: tenThousandths(s.variableCost),
        w: s.mix.endsWith("%") ? [basisPoints(s.mix), 10_000n] : [BigInt(s.mix.replace(/,/g, "")), 1n],
      }));
  // Every weight over one denominator.
  const wDen = products.reduce((d, x) => d * x.w[1], 1n);
  const w = products.map((x) => (x.w[0] * wDen) / x.w[1]);
  const wSum = w.reduce((a, b) => a + b, 0n);
  const F = tenThousandths(c.fixedCosts);

  /**
   * The sales level that covers a cost of num/den ten-thousandths: units as
   * a ratio per product, and sales in ten-thousandths per product, each as a
   * ratio. Per basis, by a different route from the pack.
   */
  function cover(num: bigint, den: bigint): { units: Ratio[]; sales: Ratio[]; composite: Ratio | null } {
    if (basis === "single") {
      const [x] = products;
      const cm = x!.p - x!.v;
      return { units: [[num, den * cm]], sales: [[num * x!.p, den * cm]], composite: null };
    }
    if (basis === "units") {
      // The composite unit's contribution margin, with the weights as integers over wDen.
      const C = products.reduce((t, x, i) => t + w[i]! * (x.p - x.v), 0n);
      // K composite units cost num/den: K = num * wDen / (den * C) (C carries the weights' wDen).
      const kNum = num * wDen;
      const kDen = den * C;
      return {
        units: products.map((_, i) => [kNum * w[i]!, kDen * wDen]),
        sales: products.map((x, i) => [kNum * w[i]! * x.p, kDen * wDen]),
        composite: [kNum, kDen],
      };
    }
    // Sales basis over the common denominator of the prices: WCMR = sum(w_i (p_i - v_i) prod_{j != i} p_j) / (sum(w) prod p).
    const prodP = products.reduce((t, x) => t * x.p, 1n);
    const top = products.reduce((t, x, i) => t + w[i]! * (x.p - x.v) * (prodP / x.p), 0n);
    const bottom = wSum * prodP;
    // S = cost / WCMR; product i's sales w_i / sum(w) of it; its units those over p_i.
    const sNum = num * bottom;
    const sDen = den * top;
    return {
      units: products.map((x, i) => [sNum * w[i]!, sDen * wSum * x.p]),
      sales: products.map((_, i) => [sNum * w[i]!, sDen * wSum]),
      composite: null,
    };
  }

  /** Ten-thousandths as cents: a ratio over 100 more. */
  const inCents = ([n, d]: Ratio): Ratio => [n, d * 100n];
  const sumRatios = (rs: Ratio[]): Ratio => rs.reduce<Ratio>(([a, b], [c2, d]) => [a * d + c2 * b, b * d], [0n, 1n]);

  function point(num: bigint, den: bigint): ExpectedPoint & { unitsShown: bigint[]; exactSales: Ratio; salesCents: bigint } {
    const r = cover(num, den);
    // A units mix sells whole composite units: the first whole number of them that covers the cost, times each weight.
    // Otherwise each product's units are rounded up on their own.
    const unitsShown = r.composite
      ? w.map((wi) => (roundUp(r.composite![0], r.composite![1]) * wi) / wDen)
      : r.units.map(([n, d]) => roundUp(n, d));
    const exactSales = inCents(sumRatios(r.sales));
    const sales = roundHalf(exactSales[0], exactSales[1]);
    const footed = foot(r.sales.map(inCents), sales);
    return {
      units: quantity(unitsShown.reduce((a, b) => a + b, 0n), 1n),
      sales: dollars(sales),
      composite: r.composite ? quantity(roundUp(r.composite[0], r.composite[1]), 1n) : null,
      products: basis === "single" ? [] : products.map((x, i) => ({ name: x.name, units: quantity(unitsShown[i]!, 1n), sales: dollars(footed[i]!) })),
      unitsShown,
      exactSales,
      salesCents: sales,
    };
  }

  const cmTotal = products.reduce((t, x, i) => t + w[i]! * (x.p - x.v), 0n);
  const priceTotal = products.reduce((t, x, i) => t + w[i]! * x.p, 0n);
  const breaks = basis === "sales" ? products.reduce((t, x, i) => t + w[i]! * (x.p - x.v) * (products.reduce((q, y) => q * y.p, 1n) / x.p), 0n) > 0n : cmTotal > 0n;
  if (!breaks) throw new Error(`${c.name} doesn't break even; the goldens all do`);

  const be = point(F, 1n);
  let target: ExpectedCvp["target"] = null;
  let targetUnits: bigint | undefined;
  let levelUnits: Ratio | undefined;
  if (c.target) {
    const [amount, afterTax] = c.target.split(" ");
    const A = tenThousandths(amount!);
    // Before tax: A / (1 - t) = A * 10000 / (10000 - bp).
    const tNum = afterTax ? A * 10_000n : A;
    const tDen = afterTax ? 10_000n - basisPoints(c.tax!) : 1n;
    const t = point(F * tDen + tNum, tDen);
    target = { units: t.units, sales: t.sales, composite: t.composite, products: t.products, beforeTax: dollars(roundHalf(tNum, tDen * 100n)) };
    targetUnits = t.unitsShown.reduce((a, b) => a + b, 0n);
  }

  let level: ExpectedCvp["level"] = null;
  let marginOfSafety: ExpectedCvp["marginOfSafety"] = null;
  let leverage: string | null = null;
  const findings: string[] = [];
  if (c.sales) {
    const inUnits = c.sales.endsWith(" units");
    const amount = c.sales.replace(" units", "");
    // Each product's units at the level, as a ratio.
    let units: Ratio[];
    if (basis === "single") {
      units = [inUnits ? [BigInt(amount.replace(/,/g, "")), 1n] : [tenThousandths(amount), products[0]!.p]];
    } else if (basis === "units") {
      const N = inUnits ? BigInt(amount.replace(/,/g, "")) : 0n;
      if (!inUnits) throw new Error("The goldens give a units mix's sales in units");
      units = w.map((wi) => [N * wi, wSum]);
    } else {
      if (inUnits) throw new Error("The goldens give a sales mix's sales in dollars");
      const S = tenThousandths(amount);
      units = products.map((x, i) => [S * w[i]!, wSum * x.p]);
    }
    // Per product in cents: sales, variable costs and margin as ratios.
    const cols = products.map((x, i) => {
      const [n, d] = units[i]!;
      return { sales: [n * x.p, d * 100n] as Ratio, variable: [n * x.v, d * 100n] as Ratio, margin: [n * (x.p - x.v), d * 100n] as Ratio };
    });
    const Fc = F / 100n;
    const exactMargin = sumRatios(cols.map((col) => col.margin));
    const exactSales = sumRatios(cols.map((col) => col.sales));
    const exactIncome: Ratio = [exactMargin[0] - Fc * exactMargin[1], exactMargin[1]];
    let shown: { sales: bigint; variable: bigint; margin: bigint }[];
    let income: bigint;
    if (basis === "single") {
      income = roundHalf(exactIncome[0], exactIncome[1]);
      const margin = income + Fc;
      const [s, lessV] = foot([cols[0]!.sales, [-cols[0]!.variable[0], cols[0]!.variable[1]]], margin) as [bigint, bigint];
      shown = [{ sales: s, variable: -lessV, margin }];
    } else {
      shown = cols.map((col) => {
        const margin = roundHalf(col.margin[0], col.margin[1]);
        const [s, lessV] = foot([col.sales, [-col.variable[0], col.variable[1]]], margin) as [bigint, bigint];
        return { sales: s, variable: -lessV, margin };
      });
      income = shown.reduce((t, x) => t + x.margin, 0n) - Fc;
    }
    const total = (key: "sales" | "variable" | "margin") => shown.reduce((t, x) => t + x[key], 0n);
    const allUnits = sumRatios(units);
    levelUnits = allUnits;
    level = {
      units: quantity(allUnits[0], allUnits[1]),
      sales: dollars(total("sales")),
      variableCosts: dollars(total("variable")),
      margin: dollars(total("margin")),
      fixedCosts: dollars(Fc),
      income: dollars(income),
      products:
        basis === "single"
          ? []
          : products.map((x, i) => ({
              name: x.name,
              units: quantity(units[i]![0], units[i]![1]),
              sales: dollars(shown[i]!.sales),
              variableCosts: dollars(shown[i]!.variable),
              margin: dollars(shown[i]!.margin),
            })),
    };
    // Margin of safety against break-even: dollars rounded once, percent of sales, units less break-even as shown.
    const [sn, sd] = exactSales;
    const [bn, bd] = be.exactSales;
    const overNum = sn * bd - bn * sd;
    const overDen = sd * bd;
    const beUnits = be.unitsShown.reduce((a, b) => a + b, 0n);
    marginOfSafety = {
      units: quantity(allUnits[0] - beUnits * allUnits[1], allUnits[1]),
      // As printed: sales shown less break-even sales shown.
      dollars: dollars(total("sales") - be.salesCents),
      percent: percent(overNum * sd, overDen * sn),
    };
    if (exactIncome[0] > 0n) leverage = fixed(exactMargin[0] * exactIncome[1], exactMargin[1] * exactIncome[0], 2);
    if (exactIncome[0] < 0n) findings.push("cvp-below-break-even");
  }
  if (c.capacity) {
    const cap = BigInt(c.capacity.replace(/,| units/g, ""));
    const beUnits = be.unitsShown.reduce((a, b) => a + b, 0n);
    if (beUnits > cap || (targetUnits ?? 0n) > cap || (levelUnits && levelUnits[0] > cap * levelUnits[1])) findings.push("cvp-over-capacity");
  }

  const single = basis === "single" ? products[0]! : undefined;
  const ratio: Ratio =
    basis === "sales"
      ? (() => {
          const prodP = products.reduce((t, x) => t * x.p, 1n);
          return [products.reduce((t, x, i) => t + w[i]! * (x.p - x.v) * (prodP / x.p), 0n), wSum * prodP];
        })()
      : [cmTotal, priceTotal];
  const amount = (u: bigint) => fixed(u, TEN_THOUSAND, 2);
  const spreadsheet =
    basis === "single"
      ? {
          breakEvenUnits: `=ROUNDUP(${c.fixedCosts.replace(/,/g, "")}/(${c.single!.price}-${c.single!.variableCost}),0)`,
          breakEvenSales: `=ROUND(${c.fixedCosts.replace(/,/g, "")}/((${c.single!.price}-${c.single!.variableCost})/${c.single!.price}),2)`,
        }
      : basis === "units"
        ? {
            breakEvenUnits: `=ROUNDUP(${c.products!.map((x) => `${x.mix}*${c.fixedCosts.replace(/,/g, "")}/(${c.products!.map((y) => `${y.mix}*(${y.price}-${y.variableCost})`).join("+")})`).join(",0)+ROUNDUP(")},0)`,
            breakEvenSales: `=ROUND(${c.fixedCosts.replace(/,/g, "")}/((${c.products!.map((y) => `${y.mix}*(${y.price}-${y.variableCost})`).join("+")})/(${c.products!.map((y) => `${y.mix}*${y.price}`).join("+")})),2)`,
          }
        : {
            breakEvenUnits: `=${c.products!.map((x) => `ROUNDUP(${x.mix}*BE/${x.price},0)`).join("+")} with BE the break-even sales`,
            breakEvenSales: `=ROUND(${c.fixedCosts.replace(/,/g, "")}/(${c.products!.map((y) => `${y.mix}*(${y.price}-${y.variableCost})/${y.price}`).join("+")}),2)`,
          };
  return {
    name: c.name,
    file: c.file,
    note: c.note,
    basis,
    marginPerUnit: single ? perUnit(single.p - single.v) : null,
    marginRatio: percent(ratio[0], ratio[1]),
    composite: basis === "units" ? { price: amount(priceTotal / wDen), margin: amount(cmTotal / wDen) } : null,
    breakEven: { units: be.units, sales: be.sales, composite: be.composite, products: be.products },
    target,
    level,
    marginOfSafety,
    leverage,
    findings,
    spreadsheet,
  };
}

/** A case by its business's name, as `expectedFor` takes it. */
export function cvpCase(name: string): CvpCase {
  const c = CASES.find((x) => x.name === name);
  if (!c) throw new Error(`No cvp case named ${name}`);
  return c;
}

/** One case as shorthand: the block and `show cvp`. */
function caseShorthand(c: CvpCase): string {
  const lines = [`# ${c.note}`, `cvp "${c.name}"`];
  if (c.single) lines.push(`  price ${c.single.price}`, `  variable-cost ${c.single.variableCost}`);
  for (const x of c.products ?? []) lines.push(`  product "${x.name}" price ${x.price} variable-cost ${x.variableCost} mix ${x.mix}`);
  lines.push(`  fixed-costs ${c.fixedCosts}`);
  if (c.sales) lines.push(`  sales ${c.sales}`);
  if (c.target) lines.push(`  target-profit ${c.target}`);
  if (c.tax) lines.push(`  tax ${c.tax}`);
  if (c.capacity) lines.push(`  capacity ${c.capacity}`);
  lines.push("show cvp");
  return lines.join("\n");
}

/** The shorthand of each file: `cvp` (units mix, the defaults) and `cvp-sales-mix` (with its set line). */
export function cvpShorthand(): Record<"cvp" | "cvp-sales-mix", string> {
  const of = (file: CvpCase["file"]) => CASES.filter((c) => c.file === file).map(caseShorthand).join("\n\n");
  return {
    cvp: `# Cost-volume-profit for the managerial pack: break-even, target profit, margin of safety and operating leverage.\n\n${of("cvp")}\n`,
    "cvp-sales-mix": `# Cost-volume-profit with a sales-dollar mix: each product's share of sales weights its contribution margin ratio.\n\nset cvp.mixBasis sales\n\n${of("cvp-sales-mix")}\n`,
  };
}

export interface CvpSample {
  slug: string;
  files: { slug: string; text: string }[];
  expected: { cases: ExpectedCvp[] };
}

/** Every case with its expected figures, and the two files they are written to. */
export function cvpSamples(): CvpSample[] {
  const text = cvpShorthand();
  return [
    {
      slug: "cvp",
      files: [
        { slug: "cvp", text: text.cvp },
        { slug: "cvp-sales-mix", text: text["cvp-sales-mix"] },
      ],
      expected: { cases: CASES.map(expectedFor) },
    },
  ];
}
