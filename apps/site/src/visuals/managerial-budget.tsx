import { applyChanges, diagnoseModels, parse, registerPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { budgetChanges, flexibleBudgetChanges, managerialPack } from "@entrypad/pack-managerial";
import type { BudgetInputs, FlexibleInputs } from "@entrypad/pack-managerial";
import { FlexibleBudget, MasterBudget } from "@entrypad/pack-managerial/react";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import budgetsText from "../../../../examples/budgets.entrypad?raw";

/**
 * The budgets section of the visuals page, mounted on its own below the
 * page's other sections: the master and flexible budgets in
 * examples/budgets.entrypad, with drags written back into that text.
 * `?budget=Hilltop Trainers 2028` picks the monthly budget.
 */

registerPack(managerialPack);

declare global {
  interface Window {
    __budgets: {
      /** The budgets' text, which the visuals write back into. */
      text: () => string;
      setText: (text: string) => void;
    };
  }
}

const params = new URLSearchParams(location.search);

function Budgets() {
  const [text, setText] = useState(() => budgetsText.replace(/\r\n/g, "\n"));
  const [name, setName] = useState(params.get("budget") ?? "Hilltop Trainers 2027");
  const [width, setWidth] = useState(() => Math.min(window.innerWidth, 1240));
  const textRef = useRef(text);
  textRef.current = text;

  useEffect(() => {
    const onResize = () => setWidth(Math.min(window.innerWidth, 1240));
    window.addEventListener("resize", onResize);
    window.__budgets = { text: () => textRef.current, setText };
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const parsed = parse(text);
  const diagnostics = diagnoseModels(parsed.models, parsed.book, parsed.resolved);
  const budgets = parsed.models.filter((m): m is Model<BudgetInputs> => m.kind === "budget");
  const budget = budgets.find((b) => b.name === name) ?? budgets[0];
  const flexibles = parsed.models.filter((m): m is Model<FlexibleInputs> => m.kind === "flexible-budget");

  return (
    <main>
      <section id="budget">
        <h2>Master budget</h2>
        <div className="controls">
          <label>
            Budget{" "}
            <select id="budget-pick" value={budget?.name} onChange={(e) => setName(e.target.value)}>
              {budgets.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {budget && (
          <MasterBudget
            key={budget.name}
            model={budget}
            onChange={(next) => setText((t) => applyChanges(t, budgetChanges(t, budget, next)))}
            settings={parsed.resolved}
            showDiagnostics
            diagnostics={diagnostics}
            maxWidth={width}
          />
        )}
      </section>
      <section id="flexible-budget">
        <h2>Flexible budgets</h2>
        {flexibles.map((f) => (
          <FlexibleBudget
            key={f.name}
            model={f}
            onChange={(next) => setText((t) => applyChanges(t, flexibleBudgetChanges(t, f, next)))}
            settings={parsed.resolved}
            maxWidth={width}
          />
        ))}
      </section>
    </main>
  );
}

const host = document.createElement("div");
host.id = "budgets-root";
document.body.appendChild(host);
createRoot(host).render(
  <StrictMode>
    <Budgets />
  </StrictMode>,
);
