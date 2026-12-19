/**
 * The `contract` block: one contract with a customer, read
 * from lines such as
 *
 *     contract "Boat and mooring" price 32,500 from 2026-03-01
 *     obligation "Boat" ssp 30,000 at 2026-03-01
 *     obligation "Mooring" ssp 5,000 over 2026-03-01..2027-02-28
 *     bill 32,500 on 2026-03-01
 *
 * Identifying the contract and its distinct performance obligations (steps
 * 1 and 2 of ASC 606) is the user's judgement, written as the block's
 * lines; the pack does steps 3 to 5 (price.ts, allocate.ts, recognize.ts)
 * and the contract balances (balances.ts). It posts nothing.
 */
import { formatCents, isRealDate, matchAccount, parseAmount, readFullDate, tokenize } from "@entrypad/core";
import { MAX_CENTS, withinMaxCents } from "@entrypad/core/exact";
import type { Account, BlockReader, PackLine, ReadContext, SourceRange, Span, Token } from "@entrypad/core";
import { isoDate } from "../dates.js";
import { parsePercent } from "../rates.js";
import { revenueKeyword } from "./keyword.js";
import { residualSsp } from "./allocate.js";
import { contractFigures } from "./balances.js";
import { revenueSettings } from "./settings.js";
import type { RevenueOptions } from "./settings.js";
import { transactionPrice } from "./price.js";

/** When an obligation is satisfied: at a point in time, evenly over a range, or by measured progress. */
export type Satisfaction =
  | { kind: "at"; date: string }
  | { kind: "over"; start: string; end: string }
  | { kind: "progress"; points: ProgressPoint[] };

export interface ProgressPoint {
  /** Progress measured, in basis points of the whole: 3000 is 30%. */
  bp: number;
  date: string;
  sources: { bp: SourceRange; date: SourceRange };
}

/** A performance obligation, from an `obligation` line. */
export interface Obligation {
  name: string;
  /** The standalone selling price in cents, or `residual` for the residual approach. */
  ssp: number | "residual";
  satisfied: Satisfaction;
  /** The revenue account: its id when it matched the chart, otherwise the name as written. Sales Revenue by default. */
  account: string;
  /** True when the line names its own revenue account (`account ...`). */
  ownAccount: boolean;
  sources: {
    line: SourceRange;
    name: SourceRange;
    /** The SSP's value (the amount, or the word `residual`). */
    ssp: SourceRange;
    /** `at <date>`: the date. */
    at?: SourceRange;
    /** `over a..b`: each end. */
    start?: SourceRange;
    end?: SourceRange;
  };
}

/** One possible amount of variable consideration and its likelihood. */
export interface Outcome {
  /** Integer cents, zero or more. */
  amount: number;
  /** Basis points: 8000 is 80%. */
  bp: number;
  sources: { amount: SourceRange; bp: SourceRange };
}

export type VariableMethod = "expected-value" | "most-likely";

/** Variable consideration, from a `variable` line. */
export interface Variable {
  name: string;
  outcomes: Outcome[];
  /** The line's own `method`, overriding `revenue.variableMethod`. */
  method?: VariableMethod;
  /** The most that is included (the constraint, as the user judges it), in cents. */
  constrain?: number;
  /** The obligations it is allocated to, as the obligation lines spell them, when the line says `to`. */
  to?: string[];
  sources: { line: SourceRange; name: SourceRange; method?: SourceRange; constrain?: SourceRange };
}

/** A `bill` or `collect` line: an amount on a date. */
export interface Movement {
  /** Integer cents, above zero. */
  amount: number;
  date: string;
  sources: { line: SourceRange; amount: SourceRange; date: SourceRange };
}

/** What a `contract` block says. Amounts are integer cents. */
export interface ContractInputs {
  /** The fixed consideration. */
  price: number;
  /** The contract's inception: its `from` date, or else the earliest date in the block. */
  inception: string;
  obligations: Obligation[];
  variables: Variable[];
  bills: Movement[];
  collections: Movement[];
  /** Account ids, or names as written when they don't match the chart. */
  accounts: { contractAsset: string; contractLiability: string; receivable: string };
  sources: { header: SourceRange; price: SourceRange; from?: SourceRange };
}

/** The words that start each kind of line in a contract block. */
export const contractLineWords = ["obligation", "variable", "bill", "collect", "contract-asset", "contract-liability", "receivable"] as const;

const HEADER = 'Write the contract line as: contract "Boat and mooring" price 32,500 from 2026-03-01';
const OBLIGATION = 'Write it as: obligation "Mooring" ssp 5,000 over 2026-03-01..2027-02-28 (or at <date>, or progress 30% at <date>, 80% at <date>)';
const VARIABLE = 'Write it as: variable "Bonus" 5,000 80%, or list outcomes that add up to 100%: variable "Bonus" 50,000 60% 45,000 30% 40,000 10%';
const LINE_KINDS = `A contract block's lines start with ${contractLineWords.slice(0, -1).join(", ")} or ${contractLineWords[contractLineWords.length - 1]}`;

const OBLIGATION_WORDS = ["ssp", "at", "over", "progress", "account"] as const;
const VARIABLE_WORDS = ["method", "constrain", "to"] as const;
const PERCENT = /^[+-]?\d+(?:\.\d+)?%,?$/;

const lower = (t: Token) => t.text.toLowerCase();

/** Reads the block. Returns undefined, after reporting why, when any line can't be read. */
export function readContract(
  header: PackLine,
  body: readonly PackLine[],
  { book, settings, report }: ReadContext,
): { name: string; data: ContractInputs } | undefined {
  let ok = true;
  const at = (line: PackLine, span: Span): SourceRange => ({ from: line.from + span.from, to: line.from + span.to });
  const whole = (line: PackLine): SourceRange => ({ from: line.from + line.start, to: line.from + line.end });
  const flag = (source: SourceRange, message: string, code = "unreadable-line") => {
    ok = false;
    report({ code, message, target: { source } });
  };
  const spanOf = (tokens: readonly Token[]): Span => ({ from: tokens[0]!.span.from, to: tokens[tokens.length - 1]!.span.to });
  const textOf = (line: PackLine, tokens: readonly Token[]) => line.text.slice(spanOf(tokens).from, spanOf(tokens).to);

  /** A positive or zero amount in cents, or undefined after flagging it. */
  const amountOf = (line: PackLine, tokens: readonly Token[], what: string, { zero = false } = {}): number | undefined => {
    const one = tokens.length === 1 && !tokens[0]!.quoted ? tokens[0]!.text : undefined;
    const r = one === undefined ? undefined : parseAmount(one, settings);
    if (!r || !r.ok || (r.negative && r.cents !== 0) || (!zero && r.cents === 0)) {
      const problem = !r ? "isn't a single amount" : !r.ok ? r.problem : r.cents === 0 ? "is zero" : "is negative";
      flag(tokens.length ? at(line, spanOf(tokens)) : whole(line), `The ${what} "${tokens.length ? textOf(line, tokens) : ""}" ${problem}`, "invalid-amount");
      return undefined;
    }
    return r.cents;
  };

  /** A complete date as an ISO string, or undefined after flagging it. */
  const dateOf = (line: PackLine, tokens: readonly Token[], what: string): string | undefined => {
    if (!tokens.length) {
      flag(whole(line), `Write a date after ${what}, e.g. ${what} 2026-03-01`);
      return undefined;
    }
    const text = textOf(line, tokens).replace(/,$/, "");
    const d = readFullDate(text, settings);
    if (!d || !isRealDate(d.year, d.month, d.day)) {
      flag(at(line, spanOf(tokens)), `"${text}" isn't a real date with a year, e.g. 2026-03-01`, "invalid-date");
      return undefined;
    }
    return isoDate(d.year, d.month, d.day);
  };

  /** An account named on a line, matched against the chart: its id, or the name as written (flagged as unknown). */
  const accountOf = (line: PackLine, tokens: readonly Token[], what: string, type: Account["type"], example: string, role: string): string | undefined => {
    if (!tokens.length) {
      flag(whole(line), `Write an account after ${what}, e.g. ${what} ${example}`);
      return undefined;
    }
    if (tokens[0]!.quoted && tokens.length > 1) {
      flag(at(line, spanOf(tokens)), `Only one account name can follow ${what}`);
      return undefined;
    }
    const name = tokens[0]!.quoted ? tokens[0]!.text.trim() : textOf(line, tokens);
    const source = at(line, spanOf(tokens));
    const found = matchAccount(name, book.chart, settings);
    if (found && found.type !== type) {
      const article = (t: string) => (t === "asset" || t === "expense" || t === "equity" ? "an" : "a");
      flag(source, `${found.name} is ${article(found.type)} ${found.type} account. ${role} needs ${article(type)} ${type} account, such as ${example}.`);
      return undefined;
    }
    if (!found) report({ code: "unknown-account", message: `"${name}" isn't in the chart`, target: { account: name, source } });
    return found?.id ?? name;
  };

  // The contract line.
  const head = tokenize(header.text, { from: header.start + revenueKeyword.keyword.length, to: header.end });
  const name = head?.[0]?.quoted ? head[0].text.trim() : undefined;
  if (!head || !name) {
    flag(whole(header), HEADER);
    return undefined;
  }
  let price: number | undefined;
  let priceSource: SourceRange | undefined;
  let from: string | undefined;
  let fromSource: SourceRange | undefined;
  {
    const parts = splitParts(head.slice(1), ["price", "from"]);
    if (parts.stray) {
      flag(at(header, parts.stray.span), `"${parts.stray.text}" isn't part of a contract line. ${HEADER}`);
      return undefined;
    }
    const seen = new Set<string>();
    for (const part of parts.parts) {
      if (seen.has(part.key)) flag(at(header, part.keyToken.span), `This contract line gives ${part.key} more than once`);
      seen.add(part.key);
      if (part.key === "price") {
        price = amountOf(header, part.values, "price", { zero: true });
        if (part.values.length) priceSource = at(header, spanOf(part.values));
      } else {
        from = dateOf(header, part.values, "from");
        if (part.values.length) fromSource = at(header, spanOf(part.values));
      }
    }
    if (!seen.has("price")) flag(whole(header), `This contract line has no price. ${HEADER}`);
  }

  const obligations: Obligation[] = [];
  const variables: Variable[] = [];
  const bills: Movement[] = [];
  const collections: Movement[] = [];
  const accounts = { contractAsset: "contract-asset", contractLiability: "contract-liability", receivable: "accounts-receivable" };
  const accountSeen = new Set<string>();
  /** Each variable's `to` names as written, with where they are, checked once every obligation is known. */
  const targets: { variable: Variable; names: { name: string; source: SourceRange }[] }[] = [];

  for (const line of body) {
    const tokens = tokenize(line.text, { from: line.start, to: line.end });
    if (!tokens?.length) {
      flag(whole(line), "This line has a double quote that isn't closed");
      continue;
    }
    const word = tokens[0]!.quoted ? "" : lower(tokens[0]!);
    const rest = tokens.slice(1);
    switch (word) {
      case "obligation": {
        const o = readObligation(line, rest);
        if (o) obligations.push(o);
        break;
      }
      case "variable": {
        const v = readVariable(line, rest);
        if (v) {
          variables.push(v.variable);
          if (v.to) targets.push({ variable: v.variable, names: v.to });
        }
        break;
      }
      case "bill":
      case "collect": {
        const m = readMovement(line, rest, word);
        if (m) (word === "bill" ? bills : collections).push(m);
        break;
      }
      case "contract-asset":
      case "contract-liability":
      case "receivable": {
        if (accountSeen.has(word)) {
          flag(whole(line), `This contract block names its ${word} account more than once`);
          break;
        }
        accountSeen.add(word);
        const [type, example, key] =
          word === "contract-asset"
            ? (["asset", "Contract Asset", "contractAsset"] as const)
            : word === "contract-liability"
              ? (["liability", "Contract Liability", "contractLiability"] as const)
              : (["asset", "Accounts Receivable", "receivable"] as const);
        const id = accountOf(line, rest, word, type, example, `The ${word} line`);
        if (id !== undefined) accounts[key] = id;
        break;
      }
      default:
        flag(at(line, tokens[0]!.span), `"${tokens[0]!.text}" doesn't start a line of a contract block. ${LINE_KINDS}.`);
    }
  }

  function readObligation(line: PackLine, tokens: readonly Token[]): Obligation | undefined {
    const nameToken = tokens[0];
    if (!nameToken?.quoted || !nameToken.text.trim()) {
      flag(whole(line), OBLIGATION);
      return undefined;
    }
    const { parts, stray } = splitParts(tokens.slice(1), OBLIGATION_WORDS, { inside: { progress: ["at"] } });
    if (stray) {
      flag(at(line, stray.span), `"${stray.text}" isn't part of an obligation line. ${OBLIGATION}`);
      return undefined;
    }
    const before = ok;
    ok = true;
    const seen = new Set<string>();
    let ssp: number | "residual" | undefined;
    let sspSource: SourceRange | undefined;
    let satisfied: Satisfaction | undefined;
    const sources: Partial<Obligation["sources"]> = {};
    let account = "sales-revenue";
    let ownAccount = false;
    for (const part of parts) {
      const partSpan = at(line, { from: part.keyToken.span.from, to: part.values[part.values.length - 1]?.span.to ?? part.keyToken.span.to });
      if (seen.has(part.key)) {
        flag(partSpan, `This obligation line gives ${part.key} more than once`);
        continue;
      }
      seen.add(part.key);
      switch (part.key) {
        case "ssp": {
          if (part.values.length === 1 && lower(part.values[0]!) === "residual" && !part.values[0]!.quoted) ssp = "residual";
          else ssp = amountOf(line, part.values, "standalone selling price");
          if (part.values.length) sspSource = at(line, spanOf(part.values));
          break;
        }
        case "at": {
          if (satisfied) {
            flag(partSpan, "An obligation is satisfied at a date, over a range or by progress, so give just one of at, over and progress");
            break;
          }
          const date = dateOf(line, part.values, "at");
          if (date) {
            satisfied = { kind: "at", date };
            sources.at = at(line, spanOf(part.values));
          }
          break;
        }
        case "over": {
          if (satisfied) {
            flag(partSpan, "An obligation is satisfied at a date, over a range or by progress, so give just one of at, over and progress");
            break;
          }
          const range = readRange(line, part.values);
          if (range) {
            satisfied = { kind: "over", start: range.start, end: range.end };
            sources.start = range.sources.start;
            sources.end = range.sources.end;
          }
          break;
        }
        case "progress": {
          if (satisfied) {
            flag(partSpan, "An obligation is satisfied at a date, over a range or by progress, so give just one of at, over and progress");
            break;
          }
          const points = readProgress(line, part.values, partSpan);
          if (points) satisfied = { kind: "progress", points };
          break;
        }
        case "account": {
          const id = accountOf(line, part.values, "account", "revenue", "Sales Revenue", "An obligation's account");
          if (id !== undefined) {
            account = id;
            ownAccount = true;
          }
          break;
        }
      }
    }
    if (ok && (ssp === undefined || !sspSource)) flag(whole(line), `This obligation has no standalone selling price. ${OBLIGATION}`);
    else if (ok && !satisfied) flag(whole(line), `This obligation doesn't say when it is satisfied. ${OBLIGATION}`);
    const read = ok;
    ok = before && ok;
    if (!read) return undefined;
    return {
      name: nameToken.text.trim(),
      ssp: ssp!,
      satisfied: satisfied!,
      account,
      ownAccount,
      sources: { line: whole(line), name: at(line, nameToken.span), ssp: sspSource!, ...sources },
    };
  }

  function readRange(line: PackLine, tokens: readonly Token[]): { start: string; end: string; sources: { start: SourceRange; end: SourceRange } } | undefined {
    const form = "Write the range as over 2026-03-01..2027-02-28";
    if (!tokens.length) {
      flag(whole(line), form);
      return undefined;
    }
    const span = spanOf(tokens);
    const text = line.text.slice(span.from, span.to);
    const dots = text.indexOf("..");
    if (dots === -1 || text.indexOf("..", dots + 2) !== -1) {
      flag(at(line, span), form);
      return undefined;
    }
    const left = text.slice(0, dots);
    const right = text.slice(dots + 2);
    const startSpan: Span = { from: span.from + (left.length - left.trimStart().length), to: span.from + left.trimEnd().length };
    const endSpan: Span = { from: span.from + dots + 2 + (right.length - right.trimStart().length), to: span.from + dots + 2 + right.trimEnd().length };
    const read = (s: Span) => {
      const d = readFullDate(line.text.slice(s.from, s.to), settings);
      return d && isRealDate(d.year, d.month, d.day) ? isoDate(d.year, d.month, d.day) : undefined;
    };
    const start = read(startSpan);
    const end = read(endSpan);
    if (!start || !end) {
      const bad = !start ? startSpan : endSpan;
      flag(at(line, bad), `"${line.text.slice(bad.from, bad.to)}" isn't a real date with a year. ${form}`, "invalid-date");
      return undefined;
    }
    if (end < start) {
      flag(at(line, span), `The range ends before it starts. ${form}`);
      return undefined;
    }
    return { start, end, sources: { start: at(line, startSpan), end: at(line, endSpan) } };
  }

  function readProgress(line: PackLine, tokens: readonly Token[], partSpan: SourceRange): ProgressPoint[] | undefined {
    const form = "Write progress as progress 30% at 2026-12-31, 80% at 2027-06-30, 100% at 2027-09-30";
    const items = tokens.filter((t) => t.quoted || t.text !== ",");
    const points: ProgressPoint[] = [];
    let i = 0;
    while (i < items.length) {
      const pctToken = items[i]!;
      const atToken = items[i + 1];
      if (pctToken.quoted || !PERCENT.test(pctToken.text) || !atToken || atToken.quoted || lower(atToken) !== "at") {
        flag(at(line, pctToken.span), form);
        return undefined;
      }
      let j = i + 2;
      const dateTokens: Token[] = [];
      while (j < items.length && !(PERCENT.test(items[j]!.text) && !items[j]!.quoted)) dateTokens.push(items[j++]!);
      const pctText = pctToken.text.replace(/,$/, "");
      const p = parsePercent(pctText);
      if (!p.ok) {
        flag(at(line, pctToken.span), `"${pctText}" ${p.problem}`, "invalid-amount");
        return undefined;
      }
      const date = dateOf(line, dateTokens, "at");
      if (!date) return undefined;
      const dateSpan = spanOf(dateTokens);
      const trimmed = line.text.slice(dateSpan.from, dateSpan.to).endsWith(",") ? { ...dateSpan, to: dateSpan.to - 1 } : dateSpan;
      const pctSpan = pctToken.text.endsWith(",") ? { ...pctToken.span, to: pctToken.span.to - 1 } : pctToken.span;
      const last = points[points.length - 1];
      if (p.bp < 0 || p.bp > 10_000) {
        flag(at(line, pctSpan), `Progress of ${pctText} is outside 0% to 100%`);
        return undefined;
      }
      if (last && p.bp < last.bp) {
        flag(at(line, pctSpan), `Progress falls from ${formatBp(last.bp)} to ${pctText}. Measured progress can only stay level or rise.`);
        return undefined;
      }
      if (last && date <= last.date) {
        flag(at(line, trimmed), "List progress in date order, one measurement per date");
        return undefined;
      }
      points.push({ bp: p.bp, date, sources: { bp: at(line, pctSpan), date: at(line, trimmed) } });
      i = j;
    }
    if (!points.length) {
      flag(partSpan, form);
      return undefined;
    }
    return points;
  }

  function readVariable(line: PackLine, tokens: readonly Token[]): { variable: Variable; to?: { name: string; source: SourceRange }[] } | undefined {
    const nameToken = tokens[0];
    if (!nameToken?.quoted || !nameToken.text.trim()) {
      flag(whole(line), VARIABLE);
      return undefined;
    }
    const before = ok;
    ok = true;
    const outcomes: Outcome[] = [];
    let i = 1;
    while (i < tokens.length && !(VARIABLE_WORDS as readonly string[]).includes(lower(tokens[i]!))) {
      const amountToken = tokens[i]!;
      const pctToken = tokens[i + 1];
      if (!pctToken || pctToken.quoted || (VARIABLE_WORDS as readonly string[]).includes(lower(pctToken)) || !pctToken.text.endsWith("%")) {
        flag(at(line, amountToken.span), `Each outcome is an amount and its likelihood, e.g. 5,000 80%. ${VARIABLE}`);
        ok = false;
        return undefined;
      }
      const amount = amountOf(line, [amountToken], "amount", { zero: true });
      const p = parsePercent(pctToken.text);
      if (!p.ok) flag(at(line, pctToken.span), `"${pctToken.text}" ${p.problem}`, "invalid-amount");
      else if (p.bp <= 0 || p.bp > 10_000) flag(at(line, pctToken.span), `A likelihood of ${pctToken.text} is outside 0% to 100%`);
      if (amount !== undefined && p.ok) outcomes.push({ amount, bp: p.bp, sources: { amount: at(line, amountToken.span), bp: at(line, pctToken.span) } });
      i += 2;
    }
    if (ok && !outcomes.length) flag(whole(line), VARIABLE);
    if (ok) {
      const total = outcomes.reduce((t, o) => t + o.bp, 0);
      const span = at(line, { from: tokens[1]!.span.from, to: tokens[i - 1]!.span.to });
      if (outcomes.length === 1 && total >= 10_000) {
        flag(span, "A single outcome at 100% isn't variable. Add it to the price, or list the other outcomes.");
      } else if (outcomes.length > 1 && total !== 10_000) {
        flag(span, `The likelihoods add up to ${formatBp(total)}, not 100%. List every outcome, including any of nothing, e.g. 0 20%.`);
      }
    }
    const { parts, stray } = splitParts(tokens.slice(i), VARIABLE_WORDS);
    if (stray) flag(at(line, stray.span), `"${stray.text}" isn't part of a variable line. ${VARIABLE}`);
    const seen = new Set<string>();
    let method: VariableMethod | undefined;
    let methodSource: SourceRange | undefined;
    let constrain: number | undefined;
    let constrainSource: SourceRange | undefined;
    let to: { name: string; source: SourceRange }[] | undefined;
    for (const part of parts) {
      const partSpan = at(line, { from: part.keyToken.span.from, to: part.values[part.values.length - 1]?.span.to ?? part.keyToken.span.to });
      if (seen.has(part.key)) {
        flag(partSpan, `This variable line gives ${part.key} more than once`);
        continue;
      }
      seen.add(part.key);
      if (part.key === "method") {
        const m = part.values.length === 1 && !part.values[0]!.quoted ? lower(part.values[0]!) : "";
        if (m !== "expected-value" && m !== "most-likely") flag(partSpan, "Write the method as method expected-value or method most-likely");
        else {
          method = m;
          methodSource = at(line, part.values[0]!.span);
        }
      } else if (part.key === "constrain") {
        constrain = amountOf(line, part.values, "constraint", { zero: true });
        if (part.values.length) constrainSource = at(line, spanOf(part.values));
      } else {
        const names = part.values.filter((t) => t.quoted || t.text !== ",");
        const unquoted = names.find((t) => !t.quoted || !t.text.trim());
        if (!names.length || unquoted) {
          flag(unquoted ? at(line, unquoted.span) : partSpan, 'Name each obligation after to in double quotes, separated by commas: to "Installation", "Support"');
        } else to = names.map((t) => ({ name: t.text.trim(), source: at(line, t.span) }));
      }
    }
    const read = ok;
    ok = before && ok;
    if (!read) return undefined;
    return {
      variable: {
        name: nameToken.text.trim(),
        outcomes,
        ...(method && { method }),
        ...(constrain !== undefined && { constrain }),
        sources: {
          line: whole(line),
          name: at(line, nameToken.span),
          ...(methodSource && { method: methodSource }),
          ...(constrainSource && { constrain: constrainSource }),
        },
      },
      ...(to && { to }),
    };
  }

  function readMovement(line: PackLine, tokens: readonly Token[], word: "bill" | "collect"): Movement | undefined {
    const form = `Write it as: ${word} 32,500 on 2026-03-01`;
    const on = tokens.findIndex((t) => !t.quoted && lower(t) === "on");
    if (on !== 1) {
      flag(whole(line), form);
      return undefined;
    }
    const amount = amountOf(line, tokens.slice(0, 1), word === "bill" ? "amount billed" : "amount collected");
    const date = dateOf(line, tokens.slice(2), "on");
    if (amount === undefined || !date) return undefined;
    return { amount, date, sources: { line: whole(line), amount: at(line, tokens[0]!.span), date: at(line, spanOf(tokens.slice(2))) } };
  }

  if (!ok) return undefined;

  if (!obligations.length) {
    flag(whole(header), `A contract needs at least one obligation line below it. ${OBLIGATION}`);
    return undefined;
  }
  const seenNames = new Map<string, Obligation>();
  for (const o of obligations) {
    const key = o.name.toLowerCase();
    if (seenNames.has(key)) flag(o.sources.name, `"${o.name}" is listed more than once`);
    seenNames.set(key, o);
  }
  const residuals = obligations.filter((o) => o.ssp === "residual");
  for (const o of residuals.slice(1)) flag(o.sources.ssp, "Only one obligation can take the residual standalone selling price");
  for (const { variable, names } of targets) {
    const found: string[] = [];
    for (const n of names) {
      const o = seenNames.get(n.name.toLowerCase());
      if (!o) flag(n.source, `"${n.name}" isn't an obligation of this contract`);
      else if (!found.includes(o.name)) found.push(o.name);
    }
    variable.to = found;
  }
  if (!ok) return undefined;

  const dates = [
    ...obligations.flatMap((o) =>
      o.satisfied.kind === "at" ? [o.satisfied.date] : o.satisfied.kind === "over" ? [o.satisfied.start] : o.satisfied.points.map((p) => p.date),
    ),
    ...bills.map((b) => b.date),
    ...collections.map((c) => c.date),
  ].sort();
  const data: ContractInputs = {
    price: price!,
    inception: from ?? dates[0]!,
    obligations,
    variables,
    bills,
    collections,
    accounts,
    sources: { header: whole(header), price: priceSource!, ...(fromSource && { from: fromSource }) },
  };

  if (residuals.length) {
    const residual = residualSsp(data, transactionPrice(data, revenueSettings(settings)));
    if (residual <= 0) {
      flag(
        residuals[0]!.sources.ssp,
        `The residual standalone selling price would be ${residual < 0 ? "negative" : "zero"}: the other obligations' selling prices add up to the transaction price or more`,
      );
      return undefined;
    }
  }
  // Every figure must be one Entrypad can show exactly; otherwise nothing is worked out from the block.
  if (!fitsContract(data, revenueSettings(settings))) {
    flag(whole(header), `This contract's figures come to more than $${formatCents(MAX_CENTS, 2)}, the most Entrypad can show, so they aren't worked out`, "contract-too-large");
    return undefined;
  }
  return { name, data };
}

/** True when the contract's figures work out with every one Entrypad can show exactly. */
export function fitsContract(data: ContractInputs, options: RevenueOptions): boolean {
  try {
    return withinMaxCents(contractFigures(data, options));
  } catch (e) {
    if (e instanceof RangeError) return false;
    throw e;
  }
}

/** A percentage in basis points as text, e.g. "92.5%". */
function formatBp(bp: number): string {
  const frac = String(bp % 100).padStart(2, "0").replace(/0+$/, "");
  return `${Math.floor(bp / 100)}${frac ? `.${frac}` : ""}%`;
}

interface Part<K extends string> {
  key: K;
  keyToken: Token;
  values: Token[];
}

/**
 * Splits tokens into parts, each a keyword and the words up to the next
 * one. `inside` lists words that start a part only outside the named part,
 * as `at` does inside `progress 30% at 2026-12-31`.
 */
function splitParts<K extends string>(
  tokens: readonly Token[],
  words: readonly K[],
  { inside = {} }: { inside?: Partial<Record<K, readonly string[]>> } = {},
): { parts: Part<K>[]; stray?: Token } {
  const parts: Part<K>[] = [];
  for (const t of tokens) {
    const current = parts[parts.length - 1];
    const key = t.quoted ? undefined : (t.text.toLowerCase() as K);
    const isWord = key !== undefined && words.includes(key) && !(current && inside[current.key]?.includes(key));
    if (isWord) parts.push({ key: key!, keyToken: t, values: [] });
    else if (current) current.values.push(t);
    else return { parts, stray: t };
  }
  return { parts };
}

/** Reads a `contract` block. */
export const contractReader: BlockReader = {
  ...revenueKeyword,
  read: (block, context) => readContract(block.header, block.body, context),
};
