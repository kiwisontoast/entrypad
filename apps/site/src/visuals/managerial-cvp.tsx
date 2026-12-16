import { applyChanges, diagnoseModels, parse, registerPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { cvpChanges, managerialPack } from "@entrypad/pack-managerial";
import type { CvpInputs } from "@entrypad/pack-managerial";
import { CvpChart } from "@entrypad/pack-managerial/react";
import { HighlightProvider } from "@entrypad/react";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import salesMixText from "../../../../examples/cvp-sales-mix.entrypad?raw";
import unitsMixText from "../../../../examples/cvp.entrypad?raw";

/**
 * The cost-volume-profit section of the visuals page: the managerial pack's
 * CVP goldens (examples/cvp.entrypad and cvp-sales-mix.entrypad) and a
 * five-product block for the perf check, each drawn by `CvpChart`, which
 * writes drags back into the text. It mounts its own root below the page's
 * other sections, so main.tsx only imports it.
 */

registerPack(managerialPack);

/** Five products, for the perf check: a mix bar with four dividers. */
const FIVE = `cvp "Kestrel Outfitters"
  product "Daypack" price 65 variable-cost 28 mix 5
  product "Tent" price 240 variable-cost 130 mix 2
  product "Sleeping bag" price 120 variable-cost 61 mix 3
  product "Headlamp" price 35 variable-cost 12 mix 6
  product "Stove" price 80 variable-cost 41 mix 2
  fixed-costs 310,000
  sales 12,000 units
show cvp
`;

type FileKey = "units" | "sales" | "five";
const INITIAL: Record<FileKey, string> = {
  units: unitsMixText.replace(/\r\n/g, "\n"),
  sales: salesMixText.replace(/\r\n/g, "\n"),
  five: FIVE,
};

declare global {
  interface Window {
    __cvp: {
      /** Each file's text, which the chart writes back into. */
      text: (file: FileKey) => string;
      setText: (file: FileKey, text: string) => void;
      /** How many states the chart has drawn, previews included. */
      renders: number;
    };
  }
}

const countRender = () => {
  if (window.__cvp) window.__cvp.renders++;
};

function CvpSection() {
  const [texts, setTexts] = useState(INITIAL);
  const [pick, setPick] = useState("units:Ridgeline Snowshoes");
  const [width, setWidth] = useState(() => Math.min(window.innerWidth, 1240));
  const textsRef = useRef(texts);
  textsRef.current = texts;

  useEffect(() => {
    const onResize = () => setWidth(Math.min(window.innerWidth, 1240));
    window.addEventListener("resize", onResize);
    window.__cvp = {
      text: (file) => textsRef.current[file],
      setText: (file, text) => setTexts((t) => ({ ...t, [file]: text })),
      renders: 0,
    };
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const files = (Object.keys(texts) as FileKey[]).map((file) => ({ file, parsed: parse(texts[file]) }));
  const blocks = files.flatMap(({ file, parsed }) =>
    parsed.models.filter((m): m is Model<CvpInputs> => m.kind === "cvp").map((model) => ({ key: `${file}:${model.name}`, file, model, parsed })),
  );
  const chosen = blocks.find((b) => b.key === pick) ?? blocks[0];

  return (
    <section id="cvp">
      <div className="controls">
        <label>
          Cost-volume-profit{" "}
          <select id="cvp-pick" value={chosen?.key} onChange={(e) => setPick(e.target.value)}>
            {blocks.map((b) => (
              <option key={b.key} value={b.key}>
                {b.model.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {chosen && (
        <CvpChart
          model={chosen.model}
          onChange={(next) => setTexts((t) => ({ ...t, [chosen.file]: applyChanges(t[chosen.file], cvpChanges(t[chosen.file], chosen.model, next)) }))}
          settings={chosen.parsed.resolved}
          showDiagnostics
          diagnostics={diagnoseModels(chosen.parsed.models, chosen.parsed.book, chosen.parsed.resolved)}
          maxWidth={width}
          onRenderState={countRender}
        />
      )}
    </section>
  );
}

const host = document.createElement("main");
host.id = "managerial-cvp";
document.body.appendChild(host);
createRoot(host).render(
  <StrictMode>
    <HighlightProvider>
      <CvpSection />
    </HighlightProvider>
  </StrictMode>,
);
