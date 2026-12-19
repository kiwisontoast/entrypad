// @vitest-environment happy-dom
import { parse, registerPack, unregisterPack } from "@entrypad/core";
import type { Book } from "@entrypad/core";
import { financePack } from "@entrypad/pack-finance";
import { LoanSchedule } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { BondSchedule, LeaseSchedule } from "@entrypad/pack-intermediate/react";
import { act, createElement } from "react";
import type { ComponentType } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// A page that keeps a schedule on screen while its book changes, as any app using the packs can,
// must get the schedule's note once the book's last line of that kind is gone. React stops a
// component whose hooks run in a different order from one draw to the next, so every hook in these
// visuals has to come before their early return.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const head = 'book "Notes" period 2026-01-01..2026-12-31\n';
const cases: { name: string; visual: ComponentType<{ book: Book }>; line: string; note: string }[] = [
  {
    name: "loan",
    visual: LoanSchedule as ComponentType<{ book: Book }>,
    line: 'loan "Bank loan" account Notes Payable principal 6,000 rate 6% term 3 years payments monthly from 2026-01-03',
    note: "No loans in this book",
  },
  {
    name: "lease",
    visual: LeaseSchedule as ComponentType<{ book: Book }>,
    line: 'lease "Flatbed truck" payment 1,450 monthly in arrears term 48 months rate 7% from 2026-03-01 fair-value 62,000 life 6 years',
    note: "No leases in this book",
  },
  {
    name: "bond",
    visual: BondSchedule as ComponentType<{ book: Book }>,
    line: 'bond "Series A notes" face 200,000 coupon 6% yield 7% term 5 years payments semiannually from 2026-01-01',
    note: "No bonds in this book",
  },
];

beforeAll(() => {
  registerPack(financePack);
  registerPack(intermediatePack);
});
afterAll(() => {
  unregisterPack(intermediatePack.id);
  unregisterPack(financePack.id);
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("schedules kept on screen while the book changes", () => {
  for (const c of cases) {
    it(`a ${c.name} schedule shows its note when the last ${c.name} line goes, and draws again when it comes back`, () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      const draw = (text: string) => act(() => root!.render(createElement(c.visual, { book: parse(text).book })));

      draw(`${head}${c.line}\n`);
      expect(host.textContent).not.toContain(c.note);
      expect(host.querySelector("svg")).not.toBeNull();

      expect(() => draw(head)).not.toThrow();
      expect(host.textContent).toContain(c.note);

      expect(() => draw(`${head}${c.line}\n`)).not.toThrow();
      expect(host.textContent).not.toContain(c.note);
      expect(logged).not.toHaveBeenCalled();
    });
  }
});
