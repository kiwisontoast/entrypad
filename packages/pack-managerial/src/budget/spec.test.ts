import { readFileSync } from "node:fs";
import { diagnoseModels, parse, registerPack, resolveSettings } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { describe, expect, it } from "vitest";
import { managerialPack } from "../index.js";
import { formatMoney } from "../quantity.js";
import { flexibleBudget } from "./flexible.js";
import type { FlexibleInputs } from "./flexible-read.js";
import { budgetLines, masterBudget, shownLine } from "./master.js";
import type { BudgetInputs } from "./read.js";
import { budgetSettings } from "./settings.js";

const doc = readFileSync(new URL("../../../../docs/managerial.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const section = doc.slice(doc.indexOf("## Budgets"), doc.indexOf("\n## ", doc.indexOf("## Budgets") + 3));
const blocks = [...section.matchAll(/^```(\w*)\n([\s\S]*?)^```/gm)].map((m) => m[2]!);

// Registered as the file loads, since the describe blocks read the examples as they are collected.
registerPack(managerialPack);

/** The rows of the Markdown table whose header starts with `first`, as cells by row label. */
function table(first: string): Map<string, string[]> {
  const at = section.indexOf(`| ${first} |`);
  const lines = section.slice(at).split("\n");
  const rows = new Map<string, string[]>();
  for (const line of lines.slice(2)) {
    if (!line.startsWith("|")) break;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    rows.set(cells[0]!, cells.slice(1));
  }
  return rows;
}

const budgetOf = (text: string, sets: Record<string, Record<string, string>> = {}) => {
  const r = parse(text, resolveSettings(sets).settings);
  const model = r.models.find((m): m is Model<BudgetInputs> => m.kind === "budget")!;
  return { r, model, b: masterBudget(model.data, budgetSettings(r.resolved), model.name) };
};

describe("docs/managerial.md: budgets", () => {
  it("has the examples these tests expect", () => expect(blocks).toHaveLength(3));

  describe("the master budget example", () => {
    const { r, model, b } = budgetOf(blocks[0]!);
    const lines = budgetLines(b);
    const row = (id: string) => shownLine(lines.get(id)!, b.decimals).slice(0, 4);
    const figure = (id: string) => formatMoney(b.statements.figures[id]!, b.decimals);

    it("reads cleanly and draws no findings", () => {
      expect(r.diagnostics).toEqual([]);
      expect(diagnoseModels(r.models, r.book, r.resolved)).toEqual([]);
      expect(r.shows.map((s) => s.visual)).toEqual(["budget"]);
      expect(model.name).toBe("Hilltop Trainers 2027");
    });

    it("has the cash budget the text shows", () => {
      const cash = table("Hilltop Trainers 2027");
      const ids: Record<string, string> = {
        "Opening cash": "cash.opening",
        Collections: "cash.collections",
        Disbursements: "cash.disbursements",
        "Excess (deficiency) of cash": "cash.excess",
        Borrowing: "cash.borrowing",
        Repayment: "cash.repayment",
        Interest: "cash.interest",
        "Ending cash": "cash.ending",
      };
      expect([...cash.keys()]).toEqual(Object.keys(ids));
      for (const [label, id] of Object.entries(ids)) expect(row(id), label).toEqual(cash.get(label));
    });

    it("has the balance sheet the text shows", () => {
      const sheet = table("Assets");
      const pairs: [string, string][] = [
        ["Cash", "cash"],
        ["Accounts receivable", "receivables"],
        ["Raw materials", "rawMaterials"],
        ["Finished goods", "finishedGoods"],
        ["Property and equipment, net", "equipment"],
        ["Total assets", "totalAssets"],
      ];
      for (const [label, id] of pairs) expect(sheet.get(label)![0], label).toBe(figure(id));
      const right = new Map([...sheet.values()].map((cells) => [cells[1]!, cells[2]!]));
      expect(right.get("Accounts payable")).toBe(figure("payables"));
      expect(right.get("Line of credit")).toBe(figure("lineOfCredit"));
      expect(right.get("Income tax payable")).toBe(figure("taxPayable"));
      expect(right.get("Stockholders' equity")).toBe(figure("equity"));
      expect(right.get("Total liabilities and stockholders' equity")).toBe(figure("totalLiabilitiesAndEquity"));
    });

    it("works out the figures the text quotes", () => {
      expect([figure("sales"), figure("cogs.opening"), figure("cogs.manufactured"), figure("cogs.closing"), figure("cogs"), figure("grossMargin")]).toEqual([
        "432,000",
        "7,214",
        "195,500",
        "7,935",
        "194,779",
        "237,221",
      ]);
      expect([figure("selling"), figure("interest"), figure("incomeBeforeTax"), figure("tax"), figure("netIncome")]).toEqual(["64,200", "480", "172,541", "43,135", "129,406"]);
      expect(row("production.units")).toEqual(["1,040", "1,320", "1,720", "1,340"]);
      expect(shownLine(lines.get("material.0.purchases")!, 0)[4]).toBe("21,700");
      expect(shownLine(lines.get("overhead.cash")!, 0)[4]).toBe("60,260");
      for (const t of ["432,000", "21,700 lb of steel for 54,250", "2,710 hours cost 65,040", "76,260, of which 60,260", "28.14 an hour", "14.07 a unit", "36.07", "129,406", "balances at 371,460"]) {
        expect(section).toContain(t);
      }
    });

    it("works out the variable costing and with-repayment figures the text quotes", () => {
      const variable = budgetOf(blocks[0]!, { budget: { costing: "variable" } }).b;
      expect(formatMoney(variable.statements.figures.contributionMargin!, 0)).toBe("280,800");
      expect(formatMoney(variable.statements.figures.operatingIncome!, 0)).toBe("172,800");
      expect(variable.variableUnitCost.shown.total).toBe(2_500);
      const repaid = budgetOf(blocks[0]!, { budget: { interest: "with-repayment" } }).b;
      const repaidLines = budgetLines(repaid);
      expect(shownLine(repaidLines.get("cash.borrowing")!, 0)[1]).toBe("7,000");
      expect(shownLine(repaidLines.get("cash.interest")!, 0).slice(0, 4)).toEqual(["0", "0", "420", "0"]);
    });
  });

  it("flags the outlet store's collections, which add up to 95%", () => {
    const r = parse(blocks[1]!);
    expect(r.diagnostics).toEqual([]);
    expect(diagnoseModels(r.models, r.book, r.resolved).map((d) => [d.code, d.severity, d.message])).toEqual([
      ["budget-collections-total", "warning", "Collections add up to 95%, not 100%, so 5% of each quarter's sales is never collected and stays in receivables"],
    ]);
  });

  describe("the flexible budget example", () => {
    const r = parse(blocks[2]!);
    const model = r.models.find((m): m is Model<FlexibleInputs> => m.kind === "flexible-budget")!;
    const f = flexibleBudget(model.data, budgetSettings(r.resolved), model.name);
    const money = (c: number | undefined) => formatMoney(c!, 0);
    const idOf = (label: string) => f.report!.rows.find((row) => row.label === label)?.id;

    it("reads cleanly", () => {
      expect(r.diagnostics).toEqual([]);
      expect(r.shows.map((s) => s.visual)).toEqual(["flexible-budget"]);
    });

    it("has the levels the text shows", () => {
      const levels = table("Hilltop assembly");
      const ids: Record<string, string> = { Revenue: "revenue", "Variable costs": "variableTotal", "Contribution margin": "contributionMargin", "Fixed costs": "fixedTotal", "Operating income": "operatingIncome" };
      for (const [label, id] of Object.entries(ids)) expect(f.levels.map((c) => money(c.figures[id])), label).toEqual(levels.get(label));
    });

    it("has the performance report the text shows", () => {
      const at = section.indexOf("| Hilltop assembly | Planning budget");
      const lines = section.slice(at).split("\n").slice(2);
      const rep = f.report!;
      const variance = (v: { amount: number; label: string } | undefined) => `${money(v!.amount)}${v!.label ? ` ${v!.label}` : ""}`;
      for (const line of lines) {
        if (!line.startsWith("|")) break;
        const [label, ...cells] = line.split("|").slice(1, -1).map((c) => c.trim());
        const id = idOf(label!)!;
        expect([money(rep.planning.figures[id]), variance(rep.activity[id]), money(rep.flexible.figures[id]), variance(rep.spending[id]), money(rep.actual.figures[id])], label).toEqual(cells);
      }
      expect(section).toContain("earns 243,200, against an actual 238,580");
    });
  });
});
