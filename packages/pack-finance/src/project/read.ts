import { parseAmount, tokenize } from "@entrypad/core";
import type { BlockReader, PackLine, SourceRange, Token } from "@entrypad/core";
import { parsePercent, RATE_SCALE } from "@entrypad/core/exact";
import type { Rate } from "@entrypad/core/exact";

/** One year's cash flow in a `project` block. */
export interface ProjectFlow {
  /** The calendar year as written, e.g. 2027. */
  year: number;
  /** Integer cents; negative for an outflow. */
  amount: number;
  /** Where the year and the amount are written, for squiggles and write-back. */
  sources: { year: SourceRange; amount: SourceRange };
}

/**
 * What a `project` block says. The first listed year is time 0; each later
 * year's time is its year less the first year, so gaps are allowed and a
 * missing year has no cash flow.
 */
export interface ProjectInputs {
  /** The discount rate. */
  rate: Rate;
  /** In year order, each year once. */
  flows: ProjectFlow[];
  /** The project line (without trailing spaces or comment) and the rate on it. */
  sources: { header: SourceRange; rate: SourceRange };
}

/** The most years a project can span, first to last. */
export const MAX_PROJECT_YEARS = 100;

const HEADER = 'Write the project line as: project "Name" rate 9%';
const FLOW = "Write each year on its own line as: 2027 14,000 (negative for an outflow)";

/** Reads a `project` block. Returns undefined, after reporting why, when any line can't be read. */
export const projectReader: BlockReader = {
  keyword: "project",
  // So that a posting such as `Project Costs 500` at the first column stays a posting.
  named: true,
  words: ["rate"],
  read(block, context) {
    const { report } = context;
    const lineRange = (line: PackLine): SourceRange => ({ from: line.from + line.start, to: line.from + line.end });
    const at = (line: PackLine, t: Token): SourceRange => ({ from: line.from + t.span.from, to: line.from + t.span.to });
    const fail = (source: SourceRange, message: string, code = "unreadable-line") => report({ code, message, target: { source } });

    const header = block.header;
    const head = tokenize(header.text, { from: header.start + "project".length, to: header.end });
    const name = head?.[0]?.quoted ? head[0].text.trim() : undefined;
    if (!head || !name || head.length !== 3 || head[1]!.quoted || head[1]!.text.toLowerCase() !== "rate" || head[2]!.quoted) {
      fail(lineRange(header), HEADER);
      return undefined;
    }
    let ok = true;
    const rateToken = head[2]!;
    const rate = parsePercent(rateToken.text);
    if (!rate.ok) {
      fail(at(header, rateToken), `"${rateToken.text}" ${rate.problem}`, "invalid-amount");
      ok = false;
    } else if (rate.rate <= -RATE_SCALE) {
      fail(at(header, rateToken), "A discount rate must be above -100%", "invalid-amount");
      ok = false;
    }

    const flows: ProjectFlow[] = [];
    for (const line of block.body) {
      const tokens = tokenize(line.text, { from: line.start, to: line.end });
      if (!tokens || tokens.length !== 2 || tokens.some((t) => t.quoted)) {
        fail(lineRange(line), FLOW);
        ok = false;
        continue;
      }
      const [yearToken, amountToken] = tokens as [Token, Token];
      let year: number | undefined;
      if (!/^\d{4}$/.test(yearToken.text)) {
        fail(at(line, yearToken), `"${yearToken.text}" isn't a year. Write it in full, e.g. 2027.`);
        ok = false;
      } else {
        year = Number(yearToken.text);
        const last = flows[flows.length - 1];
        if (flows.some((f) => f.year === year)) {
          fail(at(line, yearToken), `${year} is listed more than once`);
          ok = false;
          year = undefined;
        } else if (last && year < last.year) {
          fail(at(line, yearToken), `${year} is listed after ${last.year}. List the years in order.`);
          ok = false;
          year = undefined;
        } else if (flows.length && year - flows[0]!.year >= MAX_PROJECT_YEARS) {
          fail(at(line, yearToken), `A project can span at most ${MAX_PROJECT_YEARS} years from its first year`);
          ok = false;
          year = undefined;
        }
      }
      const amount = parseAmount(amountToken.text, context.settings);
      if (!amount.ok) {
        fail(at(line, amountToken), `"${amountToken.text}" ${amount.problem}`, "invalid-amount");
        ok = false;
        continue;
      }
      if (year === undefined) continue;
      flows.push({
        year,
        amount: amount.negative && amount.cents !== 0 ? -amount.cents : amount.cents,
        sources: { year: at(line, yearToken), amount: at(line, amountToken) },
      });
    }
    if (ok && flows.length < 2) {
      fail(lineRange(header), "A project needs at least two years of cash flows below its project line, the first of them the outlay");
      ok = false;
    }
    if (!ok || !rate.ok) return undefined;
    const data: ProjectInputs = { rate: rate.rate, flows, sources: { header: lineRange(header), rate: at(header, rateToken) } };
    return { name, data };
  },
};
