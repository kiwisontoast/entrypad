import { groupThousands } from "../money.js";
import type { EntrypadSettings } from "../settings.js";

export type AmountResult =
  | { ok: true; cents: number; negative: boolean }
  /** `problem` completes the sentence "<amount> ...", for the diagnostic message. */
  | { ok: false; problem: string };

/**
 * The shape of an amount: optional sign or parentheses, optional $, digits
 * with commas and a decimal point, and an optional k. Anything with this
 * shape is read as an amount, so a malformed one is flagged rather than
 * swallowed into the account name.
 */
const SHAPE = /^(\()?(-)?(\$)?(-)?((?:[0-9][0-9,]*)?(?:\.[0-9]*)?)([kK])?(\))?$/;

/** True when a word should be read as an amount, valid or not. */
export function looksLikeAmount(word: string): boolean {
  const m = SHAPE.exec(word);
  return !!m && /[0-9]/.test(m[5]!);
}

/**
 * An amount written in a form the shorthand doesn't read, but whose meaning
 * is plain: what it stands for, and why it can't be read as written.
 */
export interface MisformedAmount {
  /** Integer cents, never negative. */
  cents: number;
  /** Completes the sentence `"<amount as written>" ...`, ending with how to write it. */
  problem: string;
}

/** A comma for the decimal point, as many countries write it: 12,5 or 1.234,56 (with periods grouping thousands). */
const DECIMAL_COMMA = /^(\$?)([0-9]{1,3}(?:\.[0-9]{3})+|[0-9]+),([0-9]{1,2})$/;
/** A plus sign before the amount: +500, +$500 or $+500. */
const PLUS = /^(?:\+\$?|\$\+)([0-9][0-9,]*(?:\.[0-9]+)?)$/;

/**
 * Reads a word that holds an amount written as in another country (`1.234,56`
 * or `12,5`), or with a plus sign (`+500`), into cents, with how to write it.
 * Undefined for anything else, a well-formed amount included.
 */
export function misformedAmount(word: string, settings: Pick<EntrypadSettings, "parsing">): MisformedAmount | undefined {
  const comma = DECIMAL_COMMA.exec(word);
  if (comma) {
    const [, , whole, cents] = comma;
    const grouped = whole!.includes(".");
    const digits = whole!.replace(/\./g, "");
    const read = parseAmount(`${digits}.${cents!.padEnd(2, "0")}`, settings);
    if (!read.ok) return undefined;
    const us = `${groupThousands(Number(digits))}.${cents!.padEnd(2, "0")}`;
    const how = grouped ? "uses periods to group thousands and a comma for cents" : "uses a comma for cents";
    return { cents: read.cents, problem: `${how}. Amounts use commas for thousands and a period for cents, as in ${us}.` };
  }
  const plus = PLUS.exec(word);
  if (plus) {
    const read = parseAmount(plus[1]!, settings);
    if (!read.ok) return undefined;
    return { cents: read.cents, problem: `has a plus sign. Amounts are always positive, and indentation or dr and cr set the side, so write ${plus[1]}.` };
  }
  return undefined;
}

/**
 * Reads an amount into integer cents. The sign is reported separately: the
 * caller decides what a negative amount means (`parsing.negativeAmounts`).
 */
export function parseAmount(word: string, settings: Pick<EntrypadSettings, "parsing">): AmountResult {
  const m = SHAPE.exec(word);
  if (!m || !/[0-9]/.test(m[5]!)) return { ok: false, problem: "isn't a number" };
  const [, open, minus1, , minus2, number, k, close] = m;
  if (!!open !== !!close) return { ok: false, problem: "has an unmatched parenthesis" };
  if (minus1 && minus2) return { ok: false, problem: "has two minus signs" };
  if (open && (minus1 || minus2)) return { ok: false, problem: "is both negative and in parentheses" };
  if (k && !settings.parsing.thousandsSuffix) {
    return { ok: false, problem: "uses k for thousands, which is turned off" };
  }

  const dot = number!.indexOf(".");
  const whole = dot === -1 ? number! : number!.slice(0, dot);
  const fraction = dot === -1 ? "" : number!.slice(dot + 1);
  if (dot !== -1 && fraction === "") return { ok: false, problem: "ends with a decimal point" };
  if (whole.includes(",") && !/^[0-9]{1,3}(,[0-9]{3})+$/.test(whole)) {
    return { ok: false, problem: "has misplaced commas" };
  }

  // With k the value is multiplied by 1,000, so up to five decimal places
  // still leave at most two.
  const places = k ? 5 : 2;
  if (fraction.length > places) {
    return { ok: false, problem: k ? "has more than two decimal places once multiplied by 1,000" : "has more than two decimal places" };
  }
  const digits = whole.replace(/,/g, "") + fraction.padEnd(places, "0");
  const cents = Number(digits || "0");
  if (!Number.isSafeInteger(cents)) return { ok: false, problem: "is too large" };
  return { ok: true, cents, negative: !!(open || minus1 || minus2) };
}
