import { describe, expect, it } from "vitest";
import { keyboardInset } from "./keyboardInset.js";

const phone = { innerHeight: 844, height: 844, offsetTop: 0, scale: 1 };

describe("keyboardInset", () => {
  it("is zero with no keyboard", () => {
    expect(keyboardInset(phone, 0)).toBe(0);
  });

  it("is the strip the keyboard covers at the bottom of the layout viewport", () => {
    expect(keyboardInset({ ...phone, height: 508 }, 0)).toBe(336);
  });

  it("allows for the visual viewport being scrolled down inside the layout viewport", () => {
    // iOS scrolls the visual viewport to keep a focused field in view.
    expect(keyboardInset({ ...phone, height: 508, offsetTop: 120 }, 0)).toBe(216);
  });

  it("ignores sub-pixel differences and never goes below zero", () => {
    expect(keyboardInset({ ...phone, height: 843.6 }, 0)).toBe(0);
    expect(keyboardInset({ ...phone, height: 844, offsetTop: 3 }, 0)).toBe(0);
  });

  it("rounds to whole pixels", () => {
    expect(keyboardInset({ ...phone, height: 507.5 }, 0)).toBe(337);
  });

  it("holds the last figure while the page is pinch-zoomed", () => {
    expect(keyboardInset({ ...phone, height: 300, offsetTop: 200, scale: 2 }, 336)).toBe(336);
    expect(keyboardInset({ ...phone, height: 422, scale: 2 }, 0)).toBe(0);
  });

  it("follows again once the zoom is back to 1", () => {
    expect(keyboardInset({ ...phone, height: 600, scale: 1 }, 336)).toBe(244);
  });
});
