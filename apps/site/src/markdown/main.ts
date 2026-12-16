import { registerPack } from "@entrypad/core";
import { markdownItEntrypad, registerBlockVisuals } from "@entrypad/markdown";
import { hydrateEntrypad } from "@entrypad/markdown/client";
import { financePack } from "@entrypad/pack-finance";
import { financeVisuals } from "@entrypad/pack-finance/react";
import { intermediatePack } from "@entrypad/pack-intermediate";
import { intermediateVisuals } from "@entrypad/pack-intermediate/react";
import { managerialPack } from "@entrypad/pack-managerial";
import { managerialVisuals } from "@entrypad/pack-managerial/react";
import MarkdownIt from "markdown-it";
import "../typography.js";
import "./markdown.css";

/**
 * A development page: a plain docs page written in Markdown, rendered with
 * markdown-it and the Entrypad plugin, then made live by the client script.
 * `?static` skips the client script, to see what readers without
 * JavaScript get. `?finance` shows a page with the finance pack's visuals
 * instead, registered for both the rendering and the client script, as a
 * docs site would, and `?managerial` one with the managerial pack's.
 */

registerPack(financePack);
registerBlockVisuals(financeVisuals);
registerPack(intermediatePack);
registerBlockVisuals(intermediateVisuals);
registerPack(managerialPack);
registerBlockVisuals(managerialVisuals);

const params = new URLSearchParams(location.search);

const page = `# Recording the purchase of equipment

When a business buys equipment with part cash and part credit, one entry
records the asset at its full cost and splits the payment between cash
and a note payable.

\`\`\`entrypad
book "Sunrise Bakery" period 2026-01-01..2026-01-31

Jan 1  Owner invests cash
  Cash                    25,000
      Common Stock                 25,000

Jan 3  Buy ovens, half cash, half note   [investing]
  Equipment               12,000
      Cash                          6,000
      Notes Payable                 6,000

show t-accounts: Cash, Equipment, Notes Payable, Common Stock
show equation
\`\`\`

Assets rise by 6,000 overall: equipment up 12,000, cash down 6,000. The
note adds 6,000 to liabilities, so the equation still balances.

\`\`\`text
An ordinary code block stays as it is.
\`\`\`
`;

const financePage = `# Should the bakery buy a second oven?

The oven costs 48,000 now and saves between 12,000 and 18,000 a year for
four years. At the bakery's 9% cost of capital:

\`\`\`entrypad
project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv
\`\`\`

The NPV is positive, just: the IRR is a little above the rate.
`;

const managerialPage = `# Where does Ridgeline break even?

Snowshoes sell for 120 and cost 78 a pair to make and sell, so each pair
sold adds 42 toward fixed costs of 210,000 a year:

\`\`\`entrypad
cvp "Ridgeline Snowshoes"
  price 120
  variable-cost 78
  fixed-costs 210,000
  sales 7,000 units
show cvp
\`\`\`

At 7,000 pairs the business is 2,000 pairs above break-even.
`;

const md = new MarkdownIt().use(markdownItEntrypad, { width: 680 });
document.getElementById("doc")!.innerHTML = md.render(params.has("finance") ? financePage : params.has("managerial") ? managerialPage : page);

declare global {
  interface Window {
    __markdown: { live: number };
  }
}

window.__markdown = { live: params.has("static") ? 0 : hydrateEntrypad() };
