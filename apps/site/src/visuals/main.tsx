import { applyChanges, bookChanges, diagnose, diagnoseModels, parse, registerPack, resolveSettings } from "@entrypad/core";
import type { Book, Model } from "@entrypad/core";
import { financePack, projectChanges } from "@entrypad/pack-finance";
import type { ProjectInputs } from "@entrypad/pack-finance";
import { LoanSchedule, ProjectCashFlows } from "@entrypad/pack-finance/react";
import { contractChanges, deferredTaxChanges, intermediatePack } from "@entrypad/pack-intermediate";
import type { ContractInputs, DeferredTaxInputs } from "@entrypad/pack-intermediate";
import { BondSchedule, ContractRevenue, DeferredTax, LeaseSchedule } from "@entrypad/pack-intermediate/react";
import { CashFlow, EntryCards, Equation, HighlightProvider, Schedule, StatementFlow, TAccount, TrialBalance } from "@entrypad/react";
import { Profiler, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import bakery from "../../../../examples/sunrise-bakery.entrypad?raw";
import taxText from "../../../../examples/deferred-tax.entrypad?raw";
import projectsText from "../../../../examples/projects.entrypad?raw";
import contractsText from "../../../../examples/contracts.entrypad?raw";
import bondsText from "../../../../examples/bonds.entrypad?raw";
import bakeryYear from "../../../../examples/sunrise-bakery-2026.entrypad?raw";
import leasesText from "../../../../examples/leases.entrypad?raw";
import { createPerf } from "../spike/perf.js";
import { DcfSection } from "./dcf.js";
import { thirtyAccounts } from "../spike/sample.js";
import "../typography.js";
import "./visuals.css";
import "./managerial-cvp.js";
import "./managerial-budget.js";
import "./managerial-job.js";
import "./managerial-variance.js";

/**
 * A development page for the core visuals, with the bakery sample book.
 * `?accounts=30` draws the same 30 T-accounts as the spike, for the perf tests.
 * `?foot=off` turns off footing (`display.footColumns`), so each figure is rounded on its own.
 * The finance pack is registered for two sections: the project section draws
 * the projects in examples/projects.entrypad and writes drags back into that
 * text, and the loan schedule draws the full-year bakery, whose note is a loan.
 * The intermediate pack is registered for the lease schedule, which draws the
 * leases in examples/leases.entrypad (in a book for 2026, so the liability
 * splits at its end) and writes drags back into that text through
 * `bookChanges`, as the editor does; for the bond schedule, which draws the
 * bonds in examples/bonds.entrypad and writes drags back the same way; for
 * the deferred tax section, which draws the blocks in
 * examples/deferred-tax.entrypad and writes drags back into that text; and
 * for the contract section, which draws the contracts in
 * examples/contracts.entrypad and writes drags back into that text.
 */

registerPack(financePack);
registerPack(intermediatePack);

const params = new URLSearchParams(location.search);
const footColumns = params.get("foot") !== "off";
const settings = resolveSettings({ display: { footColumns } }).settings;
const initial = (): Book => parse(bakery).book;
const initialYear = (): Book => parse(bakeryYear).book;
const accounts = params.get("accounts") === "30" ? thirtyAccounts : undefined;
const initialLeases = () => `book "Copperline Fabrication" period 2026-01-01..2026-12-31\n\n${leasesText.replace(/\r\n/g, "\n")}`;
const perf = createPerf();
const countRender = () => {
  if (window.__visuals) window.__visuals.renders++;
};

declare global {
  interface Window {
    __visuals: {
      book: () => Book;
      setBook: (book: Book) => void;
      /** The full-year bakery, which the loan schedule draws. */
      yearBook: () => Book;
      at: () => number | undefined;
      status: () => "idle" | "dragging";
      perf: typeof perf.log;
      /** How many states the T-accounts have drawn, previews included. */
      renders: number;
      /** The projects' text, which the project visual writes back into. */
      projectText: () => string;
      setProjectText: (text: string) => void;
      /** The leases' text, which the lease schedule writes back into. */
      leaseText: () => string;
      setLeaseText: (text: string) => void;
      /** The bonds' text, which the bond schedule writes back into. */
      bondText: () => string;
      setBondText: (text: string) => void;
      /** The deferred tax blocks' text, which the deferred tax visual writes back into. */
      taxText: () => string;
      setTaxText: (text: string) => void;
      /** The contracts' text, which the contract visual writes back into. */
      contractText: () => string;
      setContractText: (text: string) => void;
    };
  }
}

function App() {
  const [book, setBook] = useState<Book>(initial);
  const [yearBook, setYearBook] = useState<Book>(initialYear);
  const yearRef = useRef(yearBook);
  yearRef.current = yearBook;
  const [at, setAt] = useState<number | undefined>(() => (params.has("at") ? Number(params.get("at")) : undefined));
  const [width, setWidth] = useState(() => Math.min(window.innerWidth, 1240));
  const [projectText, setProjectText] = useState(() => projectsText.replace(/\r\n/g, "\n"));
  const [projectName, setProjectName] = useState("Second oven");
  const projectRef = useRef(projectText);
  projectRef.current = projectText;
  const [leaseText, setLeaseText] = useState(initialLeases);
  const leaseRef = useRef(leaseText);
  leaseRef.current = leaseText;
  const [bondText, setBondText] = useState(() => bondsText.replace(/\r\n/g, "\n"));
  const bondRef = useRef(bondText);
  bondRef.current = bondText;
  const [taxSource, setTaxText] = useState(() => taxText.replace(/\r\n/g, "\n"));
  const [taxName, setTaxName] = useState("Copperline Fabrication");
  const taxRef = useRef(taxSource);
  taxRef.current = taxSource;
  const [contractText, setContractText] = useState(() => contractsText.replace(/\r\n/g, "\n"));
  const [contractName, setContractName] = useState("Boat and mooring");
  const contractRef = useRef(contractText);
  contractRef.current = contractText;
  const bookRef = useRef(book);
  bookRef.current = book;
  const atRef = useRef(at);
  atRef.current = at;

  useEffect(() => {
    const onResize = () => setWidth(Math.min(window.innerWidth, 1240));
    window.addEventListener("resize", onResize);
    window.__visuals = {
      book: () => bookRef.current,
      setBook,
      yearBook: () => yearRef.current,
      at: () => atRef.current,
      status: () => perf.status,
      perf: perf.log,
      renders: 0,
      projectText: () => projectRef.current,
      setProjectText,
      leaseText: () => leaseRef.current,
      setLeaseText,
      bondText: () => bondRef.current,
      setBondText,
      taxText: () => taxRef.current,
      setTaxText,
      contractText: () => contractRef.current,
      setContractText,
    };
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const count = book.entries.length;
  const step = (by: number) => setAt((a) => Math.max(0, Math.min(count, (a ?? count) + by)));
  const diagnostics = diagnose(book);
  const parsedProjects = parse(projectText);
  const projects = parsedProjects.models.filter((m): m is Model<ProjectInputs> => m.kind === "project");
  const project = projects.find((p) => p.name === projectName) ?? projects[0];
  const parsedLeases = parse(leaseText);
  // A drag hands back a new book; its change goes into the text the way the editor writes it.
  const writeLeases = (next: Book) =>
    setLeaseText((text) => {
      const before = parse(text);
      return applyChanges(text, bookChanges(text, before.book, next, before.resolved));
    });
  const parsedBonds = parse(bondText);
  const parsedTax = parse(taxSource);
  const taxBlocks = parsedTax.models.filter((m): m is Model<DeferredTaxInputs> => m.kind === "deferred-tax");
  const taxBlock = taxBlocks.find((b) => b.name === taxName) ?? taxBlocks[0];
  const parsedContracts = parse(contractText);
  const contracts = parsedContracts.models.filter((m): m is Model<ContractInputs> => m.kind === "contract");
  const contract = contracts.find((c) => c.name === contractName) ?? contracts[0];

  return (
    <HighlightProvider>
      <main>
        <header>
          <h1>Visuals</h1>
          <p>
            {book.name}: {count} entries. Hover a line to light up its entry everywhere. Drag a card line to the other column
            to flip its side, or a T-account amount onto another account to reclassify it. Drag a revenue or expense
            figure on the income statement up or down to change it.
          </p>
          <div className="controls">
            <button type="button" id="prev" onClick={() => step(-1)}>
              Previous entry
            </button>
            <button type="button" id="next" onClick={() => step(1)}>
              Next entry
            </button>
            <button type="button" id="all" onClick={() => setAt(undefined)}>
              Show all
            </button>
            <span id="position">{at === undefined ? `All ${count} entries` : `After ${at} of ${count}`}</span>
            <button
              type="button"
              id="reset"
              onClick={() => {
                setBook(initial());
                setYearBook(initialYear());
                setLeaseText(initialLeases());
              }}
            >
              Reset
            </button>
          </div>
        </header>
        <section id="equation">
          <Equation book={book} {...(at !== undefined && { at })} showDiagnostics maxWidth={width} />
        </section>
        <section id="t-accounts">
          <Profiler id="t-accounts" onRender={(_id, _phase, actual) => perf.onCommit(actual)}>
            <TAccount
              book={book}
              onBookChange={setBook}
              {...(at !== undefined && { at })}
              {...(accounts && { accounts })}
              showDiagnostics
              diagnostics={diagnostics}
              maxWidth={width}
              onDragStatus={perf.onStatus}
              onRenderState={countRender}
            />
          </Profiler>
        </section>
        <section id="cards">
          <EntryCards book={book} onBookChange={setBook} {...(at !== undefined && { at })} showDiagnostics diagnostics={diagnostics} maxWidth={width} />
        </section>
        <section id="trial-balance">
          <TrialBalance book={book} {...(at !== undefined && { at })} showDiagnostics footColumns={footColumns} maxWidth={width} />
        </section>
        <section id="statement-flow">
          <StatementFlow
            book={book}
            onBookChange={setBook}
            {...(at !== undefined && { at })}
            showDiagnostics
            footColumns={footColumns}
            maxWidth={width}
            onDragStatus={perf.onStatus}
          />
        </section>
        <section id="cash-flow">
          <CashFlow book={book} onBookChange={setBook} {...(at !== undefined && { at })} settings={settings} showDiagnostics diagnostics={diagnostics} maxWidth={width} />
        </section>
        <section id="schedule">
          <Schedule book={book} onBookChange={setBook} {...(at !== undefined && { at })} settings={settings} showDiagnostics diagnostics={diagnostics} maxWidth={width} />
        </section>
        <section id="project">
          <div className="controls">
            <label>
              Project{" "}
              <select id="project-pick" value={project?.name} onChange={(e) => setProjectName(e.target.value)}>
                {projects.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {project && (
            <ProjectCashFlows
              model={project}
              onChange={(next) => setProjectText((text) => applyChanges(text, projectChanges(text, project, next)))}
              settings={parsedProjects.resolved}
              showDiagnostics
              diagnostics={diagnoseModels(parsedProjects.models, parsedProjects.book, parsedProjects.resolved)}
              maxWidth={width}
              onDragStatus={perf.onStatus}
            />
          )}
        </section>
        <section id="loan">
          <LoanSchedule book={yearBook} onBookChange={setYearBook} showDiagnostics maxWidth={width} />
        </section>
        <section id="lease">
          <LeaseSchedule
            book={parsedLeases.book}
            onBookChange={writeLeases}
            settings={parsedLeases.resolved}
            showDiagnostics
            diagnostics={diagnose(parsedLeases.book, parsedLeases.resolved)}
            maxWidth={width}
            onDragStatus={perf.onStatus}
          />
        </section>
        <section id="bond">
          <BondSchedule
            book={parsedBonds.book}
            onBookChange={(next) =>
              setBondText((text) => {
                const before = parse(text);
                return applyChanges(text, bookChanges(text, before.book, next, before.resolved));
              })
            }
            settings={parsedBonds.resolved}
            showDiagnostics
            diagnostics={diagnose(parsedBonds.book, parsedBonds.resolved)}
            maxWidth={width}
            onDragStatus={perf.onStatus}
          />
        </section>
        <section id="deferred-tax">
          <div className="controls">
            <label>
              Deferred tax{" "}
              <select id="tax-pick" value={taxBlock?.name} onChange={(e) => setTaxName(e.target.value)}>
                {taxBlocks.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {taxBlock && (
            <DeferredTax
              key={taxBlock.name}
              model={taxBlock}
              book={parsedTax.book}
              onChange={(next) => setTaxText((text) => applyChanges(text, deferredTaxChanges(text, taxBlock, next)))}
              settings={parsedTax.resolved}
              showDiagnostics
              diagnostics={diagnoseModels(parsedTax.models, parsedTax.book, parsedTax.resolved)}
              maxWidth={width}
              onDragStatus={perf.onStatus}
            />
          )}
        </section>
        <section id="contract">
          <div className="controls">
            <label>
              Contract{" "}
              <select id="contract-pick" value={contract?.name} onChange={(e) => setContractName(e.target.value)}>
                {contracts.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {contract && (
            <ContractRevenue
              model={contract}
              onChange={(next) => setContractText((text) => applyChanges(text, contractChanges(text, contract, next)))}
              settings={parsedContracts.resolved}
              showDiagnostics
              diagnostics={diagnoseModels(parsedContracts.models, parsedContracts.book, parsedContracts.resolved)}
              maxWidth={width}
              onDragStatus={perf.onStatus}
            />
          )}
        </section>
      </main>
    </HighlightProvider>
  );
}

/** The DCF has its own book (the full year) and highlight, below the January visuals. */
/**
 * `?view=dcf` shows the DCF section on its own: it draws a second cash flow
 * statement, whose element ids would clash with the January one's.
 */
function Page() {
  const [width, setWidth] = useState(() => Math.min(window.innerWidth, 1240));
  useEffect(() => {
    const onResize = () => setWidth(Math.min(window.innerWidth, 1240));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  if (params.get("view") !== "dcf") return <App />;
  return (
    <>
      <main>
        <section id="dcf-section">
          <h2>Discounted cash flow</h2>
          <p>
            The full-year bakery with a model linked to it. Drag an assumption or a year's growth or margin point, click a free cash
            flow bar for its build-up, and point to its D&amp;A, capex or working capital line to find it on the cash flow statement.
          </p>
          <DcfSection width={width} />
        </section>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
