# @entrypad/export

Saves [Entrypad](https://entrypad.devshroff.com) visuals, or any SVG drawn in the browser, as files for slides and reports: standalone SVG with its web fonts embedded, PNG at any pixel density, a PNG on the clipboard, and animated GIF.

```sh
npm install @entrypad/export
```

`npm install entrypad` includes it.

## Usage

```ts
import { copyPng, encodeGif, gifBlob, serializeSvgWithFonts, svgToPng } from "@entrypad/export";

const svg = document.querySelector("#t-accounts svg") as SVGSVGElement;

// A standalone .svg with the fonts it draws with embedded, so PowerPoint
// and Keynote show the same lettering.
const text = await serializeSvgWithFonts(svg);

// A PNG at twice the size, for sharp slides.
const png = await svgToPng(text, { scale: 2 });

// Straight onto the clipboard, to paste into a slide. Pass the promise so
// Safari still counts the write as part of the click.
await copyPng(svgToPng(text, { scale: 2 }));
```

Squiggles, the editor's underlines for mistakes, are left out of every export unless you pass `includeDiagnostics: true`. Only the font weights and character sets a visual uses are embedded.

`encodeGif(frames)` turns RGBA frames (an `ImageData` works as is) into an animated GIF, each with its own delay, using [gifenc](https://github.com/mattdesl/gifenc). Draw each step to a canvas with `svgToCanvas` and pass its pixels.

## Licence

MIT
