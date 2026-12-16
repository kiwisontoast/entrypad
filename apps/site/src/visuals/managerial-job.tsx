import { applyChanges, parse, registerPack } from "@entrypad/core";
import { jobChanges, jobSetOf, managerialPack } from "@entrypad/pack-managerial";
import type { JobSet } from "@entrypad/pack-managerial";
import { JobCostFlow } from "@entrypad/pack-managerial/react";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import brightwater from "../../../../examples/brightwater-signs.entrypad?raw";
import cedar from "../../../../examples/cedar-and-pine-cabinetry.entrypad?raw";
import millrace from "../../../../examples/millrace-machine-works.entrypad?raw";

/**
 * The job costing section of the visuals page: `JobCostFlow` on the three
 * job shops in `examples/`, writing its drags back into the shop's text.
 * `?jobs=30` adds a shop with thirty jobs, for the drag performance test.
 * It mounts itself below the page's own sections, so the page needs only
 * an import line.
 */

registerPack(managerialPack);

const params = new URLSearchParams(location.search);

/** Thirty jobs across the three stages, for the drag performance test. */
function thirtyJobs(): string {
  const jobs = Array.from({ length: 30 }, (_, i) => {
    const lines = [`job "J-${i + 1}"`, `  Mar ${(i % 25) + 1}  materials 1,000`, "  Mar 27  labor 500 hours 20"];
    if (i % 3) lines.push("  Mar 28  finished");
    if (i % 3 === 2) lines.push("  Mar 29  sold");
    return lines.join("\n");
  });
  return ['book "Thirty Jobs" period 2027-03-01..2027-03-31', "", 'overhead-rate "Plant" 30 per labor-hour', "", ...jobs.map((j) => `${j}\n`), "show job-costs", ""].join("\n");
}

const SHOPS: Record<string, string> = {
  "Cedar & Pine Cabinetry": cedar,
  "Brightwater Signs": brightwater,
  "Millrace Machine Works": millrace,
  ...(params.get("jobs") === "30" && { "Thirty Jobs": thirtyJobs() }),
};

declare global {
  interface Window {
    __jobs: {
      /** The chosen shop's text, which the visual writes back into. */
      text: () => string;
      setText: (text: string) => void;
      /** How many states the visual has drawn, previews included. */
      renders: number;
      status: () => "idle" | "dragging";
    };
  }
}

function JobSection() {
  const first = params.get("jobs") === "30" ? "Thirty Jobs" : "Cedar & Pine Cabinetry";
  const [shop, setShop] = useState(first);
  const [text, setText] = useState(() => SHOPS[first]!.replace(/\r\n/g, "\n"));
  const [width, setWidth] = useState(() => Math.min(window.innerWidth, 1240));
  const textRef = useRef(text);
  textRef.current = text;
  const status = useRef<"idle" | "dragging">("idle");

  useEffect(() => {
    const onResize = () => setWidth(Math.min(window.innerWidth, 1240));
    window.addEventListener("resize", onResize);
    window.__jobs = { text: () => textRef.current, setText, renders: 0, status: () => status.current };
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const r = parse(text);
  const onChange = (next: JobSet) =>
    setText((t) => {
      const was = parse(t);
      return applyChanges(t, jobChanges(t, jobSetOf(was.models), next, was.book, was.resolved));
    });

  return (
    <main>
      <section id="job-costs">
        <div className="controls">
          <label>
            Job shop{" "}
            <select
              id="job-pick"
              value={shop}
              onChange={(e) => {
                setShop(e.target.value);
                setText(SHOPS[e.target.value]!.replace(/\r\n/g, "\n"));
              }}
            >
              {Object.keys(SHOPS).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <JobCostFlow
          book={r.book}
          models={r.models}
          settings={r.resolved}
          onChange={onChange}
          showDiagnostics
          maxWidth={width}
          onDragStatus={(s) => (status.current = s)}
          onRenderState={() => {
            if (window.__jobs) window.__jobs.renders++;
          }}
        />
      </section>
    </main>
  );
}

const host = document.createElement("div");
host.id = "managerial-job";
document.body.append(host);
createRoot(host).render(
  <StrictMode>
    <JobSection />
  </StrictMode>,
);
