import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultSettings, formatSettingText, getSetting, settingsSpec } from "./settings.js";

const doc = readFileSync(new URL("../../../docs/shorthand.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** The editor's own settings have a table of their own, after the one for settings a book file can carry. */
const EDITOR = "### Editor settings";
const fileTable = doc.slice(0, doc.indexOf(EDITOR));
const editorTable = doc.slice(doc.indexOf(EDITOR), doc.indexOf("\n## ", doc.indexOf(EDITOR)));
const rows = (text: string) => [...text.matchAll(/^\| `([a-z][A-Za-z]*\.[A-Za-z]+)` \|/gm)].map((m) => m[1]!);
/** The app settings documented in the editor table, by group or by key: every setting they cover is listed there. */
const EDITOR_GROUPS = ["autofix.suggest", "touch.", "entryForm.", "display.motion"];

describe("docs/shorthand.md", () => {
  it("documents every setting a book file can carry", () => {
    const fileKeys = settingsSpec
      .filter((s) => s.scope === "file" && !s.key.startsWith("diagnostics."))
      .map((s) => s.key);
    for (const key of fileKeys) expect(doc, key).toContain(`\`${key}\``);
    expect(doc).toContain("`diagnostics.<code>`");
  });

  it("documents no settings that don't exist or can't go in a file", () => {
    const fileKeys = new Set(settingsSpec.filter((s) => s.scope === "file").map((s) => s.key));
    for (const key of rows(fileTable)) expect(fileKeys.has(key), key).toBe(true);
  });

  it("documents the editor's own settings (animation, autofix suggestions, touch and the entry form) in a table of their own, with their defaults", () => {
    const appKeys = settingsSpec.filter((s) => s.scope === "app" && EDITOR_GROUPS.some((g) => s.key.startsWith(g))).map((s) => s.key);
    expect(appKeys.length).toBeGreaterThan(0);
    expect(rows(editorTable).sort()).toEqual([...appKeys].sort());
    const defaults = defaultSettings();
    for (const key of appKeys) {
      const value = getSetting(defaults, key)!;
      expect(editorTable, key).toContain(`| \`${key}\` | \`${formatSettingText(value)}\` |`);
    }
  });

  it("lists every check's code", () => {
    for (const s of settingsSpec.filter((s) => s.key.startsWith("diagnostics."))) {
      expect(doc).toContain(`\`${s.key.slice("diagnostics.".length)}\``);
    }
  });

  it("gives every setting a book file can carry the default it has", () => {
    const defaults = defaultSettings();
    const fileKeys = settingsSpec.filter((s) => s.scope === "file" && !s.key.startsWith("diagnostics.")).map((s) => s.key);
    for (const key of fileKeys) {
      expect(doc, key).toContain(`| \`${key}\` | \`${formatSettingText(getSetting(defaults, key)!)}\` |`);
    }
  });

  it("gives every check the severity it has by default, in a table under Errors", () => {
    const defaults = defaultSettings();
    for (const s of settingsSpec.filter((s) => s.key.startsWith("diagnostics."))) {
      const code = s.key.slice("diagnostics.".length);
      expect(doc, code).toContain(`| \`${code}\` | ${getSetting(defaults, s.key)} |`);
    }
  });
});
