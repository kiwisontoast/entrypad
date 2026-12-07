// Stands in for react-dom/server in the plugin's bundle. @entrypad/markdown
// imports it for renderBlock, which the plugin never calls: it draws blocks
// live in the note. Leaving the real module out saves about 500 kB.
export function renderToStaticMarkup(): never {
  throw new Error("react-dom/server is not bundled in the Entrypad plugin");
}
