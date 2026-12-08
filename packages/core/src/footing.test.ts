import { describe, expect, it } from "vitest";
import { footColumn, footTree, roundToUnit } from "./footing.js";
import type { FootNode } from "./footing.js";
import { formatCents } from "./money.js";

/** A small seeded generator (mulberry32), so the property tests repeat exactly. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

describe("roundToUnit", () => {
  it("rounds half up on the absolute value, as formatCents does", () => {
    expect(roundToUnit(628666, 0)).toBe(628700);
    expect(roundToUnit(628649, 0)).toBe(628600);
    expect(roundToUnit(5050, 0)).toBe(5100);
    expect(roundToUnit(-5050, 0)).toBe(-5100);
    expect(roundToUnit(-5049, 0)).toBe(-5000);
    expect(roundToUnit(-30, 0)).toBe(0);
    expect(Object.is(roundToUnit(-30, 0), -0)).toBe(false);
    expect(roundToUnit(12345, 2)).toBe(12345);
  });

  it("agrees with formatCents on every remainder, both signs", () => {
    // formatCents writes a negative amount under 50 cents as (0); rounded, it is plain 0.
    for (let cents = -1000; cents <= 1000; cents++) {
      expect(formatCents(roundToUnit(cents, 0), 0)).toBe(formatCents(cents, 0).replace("(0)", "0"));
    }
  });
});

describe("footColumn", () => {
  it("leaves a column alone when its rounded lines already add up", () => {
    expect(footColumn([20000, 41075, -71000], -9925, 0)).toEqual([20000, 41100, -71000]);
  });

  it("puts the difference on a line with cents, never on a line in whole dollars", () => {
    // The bakery's adjustments footed to (540) instead of their own (539):
    // only utilities payable (410.75) has cents, so it shows 410.
    const lines = [20000, -71000, -132000, 85000, 3000, 41075];
    expect(footColumn(lines, -54000, 0)).toEqual([20000, -71000, -132000, 85000, 3000, 41000]);
  });

  it("chooses the line whose rounding went furthest the other way", () => {
    // 1,000.40 and 2,000.30 both round down; the total 3,000.70 rounds up, so the 0.40 line takes the dollar.
    expect(footColumn([100040, 200030], 300070, 0)).toEqual([100100, 200000]);
    // Rounded up by 0.45 and 0.10: to take a dollar off, the 0.45 line gives it back.
    expect(footColumn([10055, 20090, -30100], 45, 0)).toEqual([10000, 20100, -30100]);
  });

  it("moves a line in whole dollars only when no line with cents is free", () => {
    // Two fixed lines of 6,286.50 each show 6,287; the total 15,573.00 needs a dollar back.
    expect(footColumn([2500000, 628650, 628650], 3757300, 0, [false, true, true])).toEqual([2499900, 628700, 628700]);
  });

  it("moves a free line with cents rather than a free whole-dollar line, even beside fixed lines with cents", () => {
    // The same column with 10.40 added: the free 10.40 line gives back the dollar, and 25,000 stays as it is.
    expect(footColumn([2500000, 1040, 628650, 628650], 3758340, 0, [false, false, true, true])).toEqual([2500000, 900, 628700, 628700]);
  });

  it("spreads a larger difference one unit at a time, furthest rounded first", () => {
    // Three lines of 0.50 each round to 1, but their total of 1.50 rounds to 2.
    expect(footColumn([50, 50, 50], 150, 0)).toEqual([0, 100, 100]);
    // 0.40 four times rounds to 0 each; the total of 1.60 rounds to 2.
    expect(footColumn([40, 45, 40, 40], 165, 0)).toEqual([100, 100, 0, 0]);
  });

  it("goes round again when the difference is larger than the number of lines", () => {
    // 1 and 2 dollars footed to 6: three units, the larger line taking two.
    expect(footColumn([100, 200], 600, 0)).toEqual([200, 400]);
  });

  it("passes over fixed lines unless every line is fixed", () => {
    expect(footColumn([628666, -54125], 574741, 0, [true, false])).toEqual([628700, -54000]);
    expect(footColumn([150, 150], 300, 0, [true, true])).toEqual([100, 200]);
  });

  it("changes nothing with two decimals", () => {
    const lines = [398845, 365354, -1, 0];
    expect(footColumn(lines, sum(lines), 2)).toEqual(lines);
  });

  it("returns an empty column for no lines", () => {
    expect(footColumn([], 4900, 0)).toEqual([]);
  });

  it("always adds up to the rounded total, moving each line at most a unit when the difference is small", () => {
    const next = random(20261201);
    for (let run = 0; run < 2000; run++) {
      const n = 1 + Math.floor(next() * 12);
      const values = Array.from({ length: n }, () => {
        // About a third of the lines are in whole dollars.
        const v = next() < 0.35 ? Math.floor(next() * 50_000) * 100 : Math.floor(next() * 5_000_000);
        return next() < 0.3 ? -v : v;
      });
      const total = sum(values);
      const shown = footColumn(values, total, 0);
      expect(sum(shown)).toBe(roundToUnit(total, 0));
      for (const v of shown) expect(Math.abs(v % 100)).toBe(0);
      const own = values.map((v) => roundToUnit(v, 0));
      const diff = Math.abs(roundToUnit(total, 0) - sum(own)) / 100;
      if (diff <= n) {
        for (let i = 0; i < n; i++) expect(Math.abs(shown[i]! - own[i]!)).toBeLessThanOrEqual(100);
      }
      const withCents = values.map((v) => v % 100 !== 0);
      if (withCents.some(Boolean)) {
        // A line in whole dollars never moves while a line with cents can.
        values.forEach((_, i) => {
          if (!withCents[i]) expect(shown[i]).toBe(own[i]);
        });
        // Largest remainder: every line that moved was rounded at least as far the other way as every line with cents that didn't.
        const direction = Math.sign(roundToUnit(total, 0) - sum(own));
        const owed = (i: number) => direction * (values[i]! - own[i]!);
        const moved = values.flatMap((_, i) => (shown[i] !== own[i] ? [owed(i)] : []));
        const still = values.flatMap((_, i) => (withCents[i] && shown[i] === own[i] ? [owed(i)] : []));
        if (moved.length && still.length) expect(Math.min(...moved)).toBeGreaterThanOrEqual(Math.max(...still));
      }
    }
  });
});

describe("footTree", () => {
  /** Checks that every total in the tree shows the sum of its parts as shown. */
  function expectFooted(node: FootNode, shown: Map<string, number>) {
    if (!node.parts?.length) return;
    expect(sum(node.parts.map((p) => (p.sign ?? 1) * shown.get(p.id)!))).toBe(shown.get(node.id));
    for (const p of node.parts) expectFooted(p, shown);
  }

  it("foots the bakery's indirect operating section, keeping net income fixed", () => {
    const tree: FootNode = {
      id: "operating",
      value: 574741,
      parts: [
        { id: "net-income", value: 628666, fixed: true },
        {
          id: "adjustments",
          value: -53925,
          parts: [
            { id: "depreciation", value: 20000 },
            { id: "supplies", value: -71000 },
            { id: "prepaid", value: -132000 },
            { id: "payable", value: 85000 },
            { id: "interest", value: 3000 },
            { id: "utilities", value: 41075 },
          ],
        },
      ],
    };
    const shown = footTree(tree, 0);
    expect(shown.get("operating")).toBe(574700);
    expect(shown.get("net-income")).toBe(628700);
    // Total adjustments would round to (539); it shows (540) so the section adds up,
    // and utilities (410.75, the only line with cents) shows 410.
    expect(shown.get("adjustments")).toBe(-54000);
    expect(shown.get("prepaid")).toBe(-132000);
    expect(shown.get("utilities")).toBe(41000);
    expectFooted(tree, shown);
  });

  it("keeps a whole-dollar line put, sending the unit to another section with cents", () => {
    // A balance sheet shaped like the bakery's: liabilities 7,290.75 and equity 31,286.50 show
    // 7,291 and 31,287, one more than the 38,577 they total. Common stock is exactly 25,000 and
    // retained earnings is carried in, so liabilities take the dollar, on utilities payable (410.75).
    const tree: FootNode = {
      id: "total-le",
      value: 3857725,
      parts: [
        {
          id: "total-liabilities",
          value: 729075,
          parts: [
            { id: "accounts-payable", value: 688000 },
            { id: "utilities-payable", value: 41075 },
          ],
        },
        {
          id: "total-equity",
          value: 3128650,
          parts: [
            { id: "common-stock", value: 2500000 },
            { id: "retained-earnings", value: 628650, fixed: true },
          ],
        },
      ],
    };
    const shown = footTree(tree, 0);
    expect(shown.get("total-le")).toBe(3857700);
    expect(shown.get("common-stock")).toBe(2500000);
    expect(shown.get("retained-earnings")).toBe(628700);
    expect(shown.get("total-equity")).toBe(3128700);
    expect(shown.get("total-liabilities")).toBe(729000);
    expect(shown.get("utilities-payable")).toBe(41000);
    expectFooted(tree, shown);
  });

  it("counts parts with a negative sign as taken away, and shows them unsigned", () => {
    const tree: FootNode = {
      id: "operating-income",
      value: 631666,
      parts: [
        { id: "revenue", value: 1718741, parts: [{ id: "sales", value: 1718741 }] },
        {
          id: "expenses",
          value: 1087075,
          sign: -1,
          parts: [
            { id: "wages", value: 640000 },
            { id: "utilities", value: 41075 },
            { id: "other", value: 406000 },
          ],
        },
      ],
    };
    const shown = footTree(tree, 0);
    expect(shown.get("operating-income")).toBe(631700);
    expect(shown.get("expenses")).toBe(1087100);
    expect(shown.get("revenue")).toBe(1718800);
    expect(shown.get("sales")).toBe(1718800);
    expectFooted(tree, shown);
  });

  it("treats a total whose parts are all fixed as fixed", () => {
    const tree: FootNode = {
      id: "root",
      value: 300,
      parts: [
        { id: "a", value: 150, parts: [{ id: "a1", value: 150, fixed: true }] },
        { id: "b", value: 150 },
      ],
    };
    const shown = footTree(tree, 0);
    expect(shown.get("a1")).toBe(200);
    expect(shown.get("a")).toBe(200);
    expect(shown.get("b")).toBe(100);
  });

  it("shows every figure exactly with two decimals", () => {
    const tree: FootNode = { id: "t", value: 1050, parts: [{ id: "x", value: 525 }, { id: "y", value: 525 }] };
    expect([...footTree(tree, 2)]).toEqual([
      ["t", 1050],
      ["x", 525],
      ["y", 525],
    ]);
  });

  it("keeps the lines beside a fixed figure within a unit of their amounts when the total above pulls the other way", () => {
    // A cash flow statement: net income (1,000.50) keeps its own rounding, 1,001, inside operating
    // activities. Operating (1,100.55) and investing (200.55) both round up, a dollar more than the net
    // change (1,301.10) shows. Operating can't give the dollar back without depreciation (100.05)
    // showing 99, so investing gives it back.
    const tree: FootNode = {
      id: "net-change",
      value: 130110,
      parts: [
        {
          id: "operating",
          value: 110055,
          parts: [
            { id: "net-income", value: 100050, fixed: true },
            { id: "adjustments", value: 10005, parts: [{ id: "depreciation", value: 10005 }] },
          ],
        },
        { id: "investing", value: 20055, parts: [{ id: "sale", value: 20055 }] },
      ],
    };
    const shown = footTree(tree, 0);
    expect(shown.get("net-change")).toBe(130100);
    expect(shown.get("net-income")).toBe(100100);
    expect(shown.get("depreciation")).toBe(10000);
    expect(shown.get("operating")).toBe(110100);
    expect(shown.get("investing")).toBe(20000);
    expectFooted(tree, shown);
  });

  it("lets a total go further than a unit from its amount before a line does", () => {
    // Two fixed figures of 0.50 each show 1, so their 1.00 total has to show 2 for the
    // line of 0.40 beside them to show 0 or 1 and the root (2.40) its own 2.
    const tree: FootNode = {
      id: "root",
      value: 240,
      parts: [
        {
          id: "fixed",
          value: 100,
          parts: [
            { id: "a", value: 50, fixed: true },
            { id: "b", value: 50, fixed: true },
          ],
        },
        { id: "line", value: 40 },
      ],
    };
    const shown = footTree(tree, 0);
    expect([shown.get("a"), shown.get("b"), shown.get("fixed"), shown.get("line"), shown.get("root")]).toEqual([100, 100, 200, 0, 200]);
  });

  it("shows every line as a rounding of its amount whenever the fixed figures allow one", () => {
    // Checked against every way of rounding the lines: when some way shows each line a unit below
    // or above its amount, each fixed figure and the root at their own rounding, footTree finds one.
    const next = random(20261207);
    let n = 0;
    const leaf = (): FootNode => {
      // Small amounts, so that roundings often pull against each other.
      const v = Math.floor(next() * 2_000) - 500;
      return { id: `n${n++}`, value: v, ...(next() < 0.25 && { fixed: true }) };
    };
    const build = (depth: number): FootNode => {
      if (depth === 0 || next() < 0.3) return leaf();
      const parts = Array.from({ length: 1 + Math.floor(next() * 4) }, () => {
        const p = build(depth - 1);
        return next() < 0.25 ? { ...p, sign: -1 as const } : p;
      });
      return { id: `n${n++}`, value: sum(parts.map((p) => (p.sign ?? 1) * p.value)), parts, ...(next() < 0.2 && { fixed: true }) };
    };
    const leaves = (node: FootNode, sign: number, out: { node: FootNode; sign: number }[] = []) => {
      if (!node.parts?.length) out.push({ node, sign });
      else for (const p of node.parts) leaves(p, sign * (p.sign ?? 1), out);
      return out;
    };
    const fixedTotals = (node: FootNode, out: FootNode[] = []): FootNode[] => {
      if (node.parts?.length) {
        if (node.fixed) out.push(node);
        node.parts.forEach((p) => fixedTotals(p, out));
      }
      return out;
    };
    let feasible = 0;
    for (let run = 0; run < 1500; run++) {
      const root = build(3);
      const all = leaves(root, 1);
      if (all.length > 10) continue;
      const choices = all.map(({ node }) =>
        node.fixed ? [roundToUnit(node.value, 0)] : [...new Set([Math.floor(node.value / 100) * 100, Math.ceil(node.value / 100) * 100])],
      );
      // Whether some choice of a figure per line adds up to each fixed total's own rounding and the root's.
      const totalsOf = (node: FootNode, pick: Map<FootNode, number>): number =>
        node.parts?.length ? sum(node.parts.map((p) => (p.sign ?? 1) * totalsOf(p, pick))) : pick.get(node)!;
      const fixed = [root, ...fixedTotals(root)];
      let found = false;
      const pick = new Map<FootNode, number>();
      const search = (i: number): boolean => {
        if (i === all.length) return fixed.every((t) => totalsOf(t, pick) === roundToUnit(t.value, 0));
        for (const c of choices[i]!) {
          pick.set(all[i]!.node, c);
          if (search(i + 1)) return true;
        }
        return false;
      };
      found = search(0);
      const shown = footTree(root, 0);
      expect(shown.get(root.id)).toBe(roundToUnit(root.value, 0));
      expectFooted(root, shown);
      if (!found) continue;
      feasible++;
      all.forEach(({ node }, i) => expect(choices[i], node.id).toContain(shown.get(node.id)));
      for (const t of fixed) expect(shown.get(t.id)).toBe(roundToUnit(t.value, 0));
    }
    expect(feasible).toBeGreaterThan(500);
  });

  it("foots random nested statements at every level, with the root at its own rounding", () => {
    const next = random(1122);
    let n = 0;
    const leaf = (): FootNode => {
      const v = Math.floor(next() * 2_000_000);
      return { id: `n${n++}`, value: next() < 0.2 ? -v : v, ...(next() < 0.1 && { fixed: true }) };
    };
    const build = (depth: number): FootNode => {
      if (depth === 0 || next() < 0.3) return leaf();
      const parts = Array.from({ length: 1 + Math.floor(next() * 5) }, () => {
        const p = build(depth - 1);
        return next() < 0.3 ? { ...p, sign: -1 as const, value: p.value } : p;
      });
      return { id: `n${n++}`, value: sum(parts.map((p) => (p.sign ?? 1) * p.value)), parts };
    };
    for (let run = 0; run < 300; run++) {
      const root = build(3);
      const shown = footTree(root, 0);
      expect(shown.get(root.id)).toBe(roundToUnit(root.value, 0));
      expectFooted(root, shown);
    }
  });
});
