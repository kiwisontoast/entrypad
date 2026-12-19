import { toRate } from "@entrypad/core/exact";
import { applyChanges, parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { CashFlow, EntryCards, Equation, Schedule, shownPackVisuals, StatementFlow, TAccount, TrialBalance } from "@entrypad/react";
import type { PackFile, PackVisual } from "@entrypad/react";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financePack } from "../index.js";
import type { ProjectInputs } from "../project/read.js";
import type { DcfInputs } from "../dcf/read.js";
import { Dcf } from "./Dcf.js";
import { LoanSchedule } from "./LoanSchedule.js";
import { financeVisuals } from "./visuals.js";

beforeAll(() => registerPack(financePack));
afterAll(() => unregisterPack(financePack.id));

const examples = new URL("../../../../examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, examples), "utf8").replace(/\r\n/g, "\n");
const expected = JSON.parse(read("projects.expected.json")) as { projects: { name: string; npv: string }[] };

const fileOf = (text: string): PackFile => {
  const p = parse(text);
  return { book: p.book, models: p.models, settings: p.resolved };
};

// A DCF model between the projects, so a project's key (its place among all the file's models) isn't its place among projects.
const TWO = `project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv

model "Bakery" years 2027..2031
revenue 1,200,000 growth 8%
operating-margin 15%
tax 25%
d&a 4% of revenue
capex 5% of revenue
working-capital 10% of revenue
wacc 9%
terminal growth 2.5%

project "Pop-up stall" rate 8%
  2026  -1,000
  2027   1,200
show npv
`;

describe("financeVisuals, the finance pack's show names", () => {
  it("hands a dcf drag to Dcf's onChange, the name every block visual uses, and back as the model's new inputs", () => {
    const file = fileOf(TWO);
    const model = file.models.find((m) => m.kind === "model") as Model<DcfInputs>;
    const changed: [Model, unknown][] = [];
    const drawn = financeVisuals.dcf.render({ file, subject: String(file.models.indexOf(model)), onModelChange: (m, next) => changed.push([m, next]) }) as ReactElement<{ onChange?: (next: DcfInputs) => void; onModelChange?: unknown }>;
    expect(drawn.props.onModelChange).toBeUndefined();
    const next = { ...model.data, wacc: toRate(model.data.wacc + 1_000) };
    drawn.props.onChange!(next);
    expect(changed).toEqual([[model, next]]);
  });

  it("names each visual a show line can ask for, and every one is a visual the pack registers", () => {
    expect(Object.keys(financeVisuals)).toEqual(["dcf", "npv", "loan"]);
    for (const name of Object.keys(financeVisuals)) expect(financePack.visuals).toContain(name);
  });

  it("lists a file's projects in text order, keyed by their place among all its models", () => {
    const file = fileOf(TWO);
    expect(file.models.map((m) => m.kind)).toEqual(["project", "model", "project"]);
    expect(financeVisuals.npv.subjects(file)).toEqual([
      { key: "0", label: "Second oven" },
      { key: "2", label: "Pop-up stall" },
    ]);
    expect(financeVisuals.npv.subjects(fileOf('book "Empty"\n'))).toEqual([]);
  });

  it("picks the project a show line names, else the nearest above it, else the first", () => {
    const parsed = parse(`${TWO}show npv: second OVEN\n`);
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const [first, second, named] = parsed.shows;
    expect(financeVisuals.npv.pick(file, first)).toBe("0");
    expect(financeVisuals.npv.pick(file, second)).toBe("2");
    expect(financeVisuals.npv.pick(file, named)).toBe("0");
    expect(financeVisuals.npv.pick(file)).toBe("0");
    // A name that matches nothing falls back to the nearest project above.
    expect(financeVisuals.npv.pick(file, { ...named!, options: ["Nothing like it"] })).toBe("2");
    expect(financeVisuals.npv.pick(fileOf('book "Empty"\n'))).toBeUndefined();
  });

  it("draws the picked project statically with the independent goldens' figures", () => {
    const file = fileOf(read("projects.entrypad"));
    for (const subject of financeVisuals.npv.subjects(file)) {
      const golden = expected.projects.find((p) => p.name === subject.label)!;
      const html = renderToStaticMarkup(financeVisuals.npv.render({ file, subject: subject.key, staticRender: true, maxWidth: 720 }));
      expect(html).toContain(`aria-label="Net present value, ${subject.label}"`);
      // Negative figures are shown in parentheses, as accountants write them.
      expect(html).toContain(`>${golden.npv.startsWith("-") ? `(${golden.npv.slice(1)})` : golden.npv}<`);
      expect(html).not.toMatch(/data-entrypad-handle/);
    }
    // Without a subject it draws the one `pick` gives: the first project.
    expect(renderToStaticMarkup(financeVisuals.npv.render({ file, staticRender: true }))).toContain("Net present value, Second oven");
    // With nothing to draw it draws nothing.
    expect(renderToStaticMarkup(financeVisuals.npv.render({ file: fileOf('book "Empty"\n'), staticRender: true }))).toBe("");
  });

  it("writes a project's new inputs back into the text, changing only that value", () => {
    const parsed = parse(TWO);
    const model = parsed.models[2] as Model<ProjectInputs>;
    const next: ProjectInputs = { ...model.data, flows: model.data.flows.map((f, i) => (i === 1 ? { ...f, amount: 150_000 } : f)) };
    const changes = financeVisuals.npv.modelChanges!(TWO, model, next);
    expect(applyChanges(TWO, changes)).toBe(TWO.replace("  2027   1,200", "  2027   1,500"));
  });

  it("finds the pack visuals a file's show lines name, once each, in the order first named", () => {
    const visuals: Record<string, PackVisual> = financeVisuals;
    expect(shownPackVisuals(parse(`${TWO}show t-accounts\nshow npv: Second oven\n`).shows, visuals)).toEqual(["npv"]);
    expect(shownPackVisuals(parse("show t-accounts\n").shows, visuals)).toEqual([]);
  });
});

describe("financeVisuals.dcf", () => {
  it("lists and picks model blocks the way npv does projects, and draws one as the Dcf visual does", () => {
    const parsed = parse(TWO);
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    expect(financeVisuals.dcf.subjects(file)).toEqual([{ key: "1", label: "Bakery" }]);
    expect(financeVisuals.dcf.pick(file)).toBe("1");
    const model = parsed.models[1] as Model<DcfInputs>;
    const drawn = renderToStaticMarkup(financeVisuals.dcf.render({ file, staticRender: true, maxWidth: 720 }));
    expect(drawn).toBe(renderToStaticMarkup(<Dcf model={model} book={parsed.book} settings={parsed.resolved} staticRender maxWidth={720} />));
  });

  it("writes a model's new WACC back into its line alone", () => {
    const parsed = parse(TWO);
    const model = parsed.models[1] as Model<DcfInputs>;
    const changes = financeVisuals.dcf.modelChanges!(TWO, model, { ...model.data, wacc: toRate(95_000) });
    expect(applyChanges(TWO, changes)).toBe(TWO.replace("wacc 9%", "wacc 9.5%"));
  });
});

describe("financeVisuals.loan", () => {
  it("lists the book's loans, picks the one a show line names, and draws its schedule", () => {
    const parsed = parse(`${read("sunrise-bakery-2026.entrypad")}\nshow loan: bank LOAN\n`);
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    expect(financeVisuals.loan.subjects(file)).toEqual([{ key: "bank-loan", label: "Bank loan" }]);
    expect(financeVisuals.loan.pick(file, parsed.shows.find((s) => s.visual === "loan"))).toBe("bank-loan");
    expect(financeVisuals.loan.pick(file)).toBe("bank-loan");
    const drawn = renderToStaticMarkup(financeVisuals.loan.render({ file, subject: "bank-loan", staticRender: true, maxWidth: 720 }));
    expect(drawn).toBe(renderToStaticMarkup(<LoanSchedule book={parsed.book} loan="bank-loan" staticRender maxWidth={720} />));
    // The year book's golden: what is owed at its end, and the portion due within a year.
    expect(drawn).toContain("balance 4,279.60, current portion 1,987.66");
    expect(financeVisuals.loan.subjects(fileOf('book "Empty"\n'))).toEqual([]);
    expect(renderToStaticMarkup(financeVisuals.loan.render({ file: fileOf('book "Empty"\n'), staticRender: true }))).toBe("");
  });
});

describe("one page of visuals", () => {
  it("never gives two elements the same id, so the editor can draw every visual and each finance visual together", () => {
    const text = `${read("sunrise-bakery-2026.entrypad")}\n${TWO}`;
    const parsed = parse(text);
    const file = { book: parsed.book, models: parsed.models, settings: parsed.resolved };
    const { book } = parsed;
    const page: ReactElement[] = [
      <Equation book={book} maxWidth={720} />,
      <TAccount book={book} maxWidth={720} staticRender />,
      <EntryCards book={book} maxWidth={720} staticRender />,
      <TrialBalance book={book} maxWidth={720} />,
      <StatementFlow book={book} maxWidth={720} staticRender />,
      <CashFlow book={book} settings={parsed.resolved} maxWidth={720} staticRender />,
      <Schedule book={book} settings={parsed.resolved} maxWidth={720} staticRender />,
      ...Object.values(financeVisuals as Record<string, PackVisual>).map((v) => v.render({ file, staticRender: true, maxWidth: 720 })),
    ];
    const ids = page.flatMap((el) => [...renderToStaticMarkup(el).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
    const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(ids.length).toBeGreaterThan(100);
    expect([...new Set(twice)]).toEqual([]);
  });
});
