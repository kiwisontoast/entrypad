import { describe, expect, it } from "vitest";
import { renderReference, siteLink } from "./plugin.js";

describe("links between the reference pages", () => {
  it("go to each document's page on the site, keeping the section", () => {
    expect(siteLink("shorthand.md")).toBe("/docs/");
    expect(siteLink("shorthand.md#settings")).toBe("/docs/#settings");
    expect(siteLink("components.md")).toBe("/docs/components/");
    expect(siteLink("./finance.md#loans")).toBe("/docs/finance/#loans");
    expect(siteLink("intermediate.md")).toBe("/docs/intermediate/");
    expect(siteLink("managerial.md#job-costing")).toBe("/docs/managerial/#job-costing");
  });

  it("leave every other link as written", () => {
    for (const href of ["#settings", "https://hledger.org", "https://github.com/kiwisontoast/entrypad/blob/main/packages/export/README.md", "README.md", "other.md"]) {
      expect(siteLink(href)).toBe(href);
    }
  });

  it("are rewritten when a page is rendered", () => {
    const { body } = renderReference("# Title\n\nSee the [shorthand reference](shorthand.md) and [its settings](shorthand.md#settings).\n");
    expect(body).toContain('<a href="/docs/">shorthand reference</a>');
    expect(body).toContain('<a href="/docs/#settings">its settings</a>');
  });
});
