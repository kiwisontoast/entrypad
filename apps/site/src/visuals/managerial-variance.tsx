/**
 * The variance section of the visuals page: the standard cost blocks in
 * examples/variances.entrypad and examples/variances-signed.entrypad, drawn
 * with VarianceAnalysis, writing every drag back into that file's text. It
 * mounts itself below the page's other sections, so the page imports it
 * with one line. `window.__variances` gives the browser tests the text.
 */
import { applyChanges, diagnoseModels, parse, registerPack } from "@entrypad/core";
import type { Model } from "@entrypad/core";
import { managerialPack, standardCostChanges } from "@entrypad/pack-managerial";
import type { StandardCostInputs } from "@entrypad/pack-managerial";
import { VarianceAnalysis } from "@entrypad/pack-managerial/react";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import defaultText from "../../../../examples/variances.entrypad?raw";
import signedText from "../../../../examples/variances-signed.entrypad?raw";

registerPack(managerialPack);

type File = "variances" | "signed";

declare global {
  interface Window {
    __variances: {
      /** The text of the file the shown block is in. */
      text: () => string;
      setText: (text: string) => void;
    };
  }
}

const blocksOf = (text: string) => parse(text).models.filter((m): m is Model<StandardCostInputs> => m.kind === "standard-cost");

function Variances() {
  const [texts, setTexts] = useState<Record<File, string>>(() => ({ variances: defaultText.replace(/\r\n/g, "\n"), signed: signedText.replace(/\r\n/g, "\n") }));
  const [name, setName] = useState("Summit Trail Packs, May 2027");
  const [width, setWidth] = useState(() => Math.min(window.innerWidth, 1240));
  const file: File = blocksOf(texts.signed).some((b) => b.name === name) ? "signed" : "variances";
  const text = texts[file];
  const textRef = useRef(text);
  textRef.current = text;
  const fileRef = useRef(file);
  fileRef.current = file;

  useEffect(() => {
    const onResize = () => setWidth(Math.min(window.innerWidth, 1240));
    window.addEventListener("resize", onResize);
    window.__variances = { text: () => textRef.current, setText: (t) => setTexts((all) => ({ ...all, [fileRef.current]: t })) };
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const parsed = parse(text);
  const blocks = parsed.models.filter((m): m is Model<StandardCostInputs> => m.kind === "standard-cost");
  const model = blocks.find((b) => b.name === name) ?? blocks[0];
  const names = [...blocksOf(texts.variances), ...blocksOf(texts.signed)].map((b) => b.name!);

  return (
    <section id="variances">
      <div className="controls" style={{ padding: "0 16px" }}>
        <label>
          Standard costs{" "}
          <select id="variance-pick" value={name} onChange={(e) => setName(e.target.value)}>
            {names.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      {model && (
        <VarianceAnalysis
          model={model}
          onChange={(next) => setTexts((all) => ({ ...all, [file]: applyChanges(all[file], standardCostChanges(all[file], model, next)) }))}
          settings={parsed.resolved}
          showDiagnostics
          diagnostics={diagnoseModels(parsed.models, parsed.book, parsed.resolved)}
          maxWidth={width}
        />
      )}
    </section>
  );
}

// A plain block under the page's own <main>, laid out like it.
const host = document.createElement("div");
host.id = "managerial-variance";
host.style.cssText = "max-width: 1240px; margin: 0 auto 24px;";
document.body.appendChild(host);
createRoot(host).render(
  <StrictMode>
    <Variances />
  </StrictMode>,
);
