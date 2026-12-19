// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hydrateEntrypad } from "./client.js";
import { renderBlock } from "./render.js";

// The live equation fails to draw; everything else, including the static renders, is untouched.
vi.mock("./render.js", async (original) => {
  const actual = await original<typeof import("./render.js")>();
  return {
    ...actual,
    blockVisual: (...args: Parameters<typeof actual.blockVisual>) => {
      const live = args[4] !== undefined;
      if (live && args[0] === "equation") throw new Error("A failure the test asked for");
      return actual.blockVisual(...args);
    },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const block = `Jan 1  Owner invests cash
  Cash                    10,000
      Common Stock                 10,000

show t-accounts: Cash, Common Stock
show equation
`;

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("hydrateEntrypad", () => {
  it("keeps a visual's plain SVG when it fails to come alive, and makes the others live", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    document.body.innerHTML = renderBlock(block);
    const before = document.querySelector('[data-visual="equation"]')!.innerHTML;
    const svg = document.querySelector('[data-visual="equation"] svg');
    await act(async () => {
      expect(hydrateEntrypad()).toBe(1);
    });
    const figure = document.querySelector("figure.entrypad")!;
    expect(figure.querySelectorAll(".entrypad-visual")).toHaveLength(2);
    expect(figure.querySelector('[data-visual="equation"]')!.innerHTML).toBe(before);
    // The same nodes, moved back: nothing was read out as markup and parsed again.
    expect(figure.querySelector('[data-visual="equation"] svg')).toBe(svg);
    // The T-accounts came alive: they have parts to drag, which the static render never draws.
    expect(figure.querySelector('[data-visual="t-accounts"]')!.textContent).toContain("10,000");
    expect(figure.querySelector('[data-visual="t-accounts"] [data-entrypad-drag]')).not.toBeNull();
    expect(logged).toHaveBeenCalled();
  });

  it("takes over only the figures renderBlock marked, never one written by hand", async () => {
    const forged = '<figure class="entrypad" data-entrypad-source="Jan 1 Forged: Cash 1 / Common Stock 1"><div class="entrypad-visual" data-visual="t-accounts"><p>As written</p></div></figure>';
    document.body.innerHTML = forged + renderBlock("Jan 1 Owner invests: Cash 100 / Common Stock 100\n");
    await act(async () => {
      expect(hydrateEntrypad()).toBe(1);
    });
    const [hand, rendered] = Array.from(document.querySelectorAll<HTMLElement>("figure.entrypad"));
    expect(hand!.outerHTML).toBe(forged);
    expect(hand!.dataset.entrypadLive).toBeUndefined();
    expect(rendered!.dataset.entrypadLive).toBe("true");
  });
});
