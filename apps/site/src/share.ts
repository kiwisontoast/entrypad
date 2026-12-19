import { fileSettingLines } from "@entrypad/core";
import type { EntrypadSettings, ParseResult } from "@entrypad/core";
// The default import, as lz-string is a CommonJS module: the browser tests load this file in Node too.
import lz from "lz-string";

/**
 * Share links carry the whole book in the URL's hash, so nothing is sent to
 * a server: the hash never leaves the browser.
 *
 *     /editor/#v2:<check>.<book>
 *
 * `<book>` is the book's text compressed with lz-string's
 * `compressToEncodedURIComponent`, which writes only the letters A to Z and
 * a to z, the digits, `+`, `-` and `$`. `<check>` is the CRC-32 of the
 * characters of `<book>` (the checksum zip and PNG files use), written as
 * eight lowercase hexadecimal digits. A link that was cut off or changed on
 * its way fails the check, and the page says so rather than opening part of
 * a book.
 *
 * Older links are `#v1:<book>`, with no check. They still open, but one that
 * was cut off can't always be told from a whole one.
 */

/** What a page's hash holds. */
export type SharedBook =
  /** Nothing to open: the hash is empty, or isn't a share link. */
  | { kind: "none" }
  | { kind: "book"; text: string }
  /** A share link that can't be read: cut off, changed on its way, or of a version this page doesn't know. */
  | { kind: "broken" }
  /** A share link whose book is longer than the limit it was read with: its size in characters. Its text is never built. */
  | { kind: "too-large"; size: number };

const VERSION = /^v(\d+)(?::|$)/;

/** The hash part of a share link for this text, without the `#`. */
export function encodeBook(text: string): string {
  const book = lz.compressToEncodedURIComponent(text);
  return `v2:${crc32(book)}.${book}`;
}

/**
 * The book in a share link's hash. Never throws: a link that can't be read
 * is reported as broken. A book longer than `limit` characters is reported
 * as too large, with its size, and its text is never built: lz-string can
 * expand a short link a thousandfold (see `decompressLimited`).
 */
export function decodeBook(hash: string, limit = Infinity): SharedBook {
  const body = hash.replace(/^#/, "");
  const version = VERSION.exec(body);
  if (!version) return { kind: "none" };
  let data = body.slice(version[0].length);
  // lz-string never writes a %, so a link with one was percent-encoded on its way (some apps encode the $).
  if (data.includes("%")) {
    try {
      data = decodeURIComponent(data);
    } catch {
      return { kind: "broken" };
    }
  }
  if (version[1] === "1") {
    const read = decompressLimited(data, limit);
    if (read && "tooLarge" in read) return { kind: "too-large", size: read.tooLarge };
    return read !== undefined && plausible(read.text) ? { kind: "book", text: read.text } : { kind: "broken" };
  }
  if (version[1] === "2") {
    const dot = data.indexOf(".");
    const book = data.slice(dot + 1);
    if (dot !== 8 || data.slice(0, dot) !== crc32(book)) return { kind: "broken" };
    const read = decompressLimited(book, limit);
    if (read && "tooLarge" in read) return { kind: "too-large", size: read.tooLarge };
    return read !== undefined ? { kind: "book", text: read.text } : { kind: "broken" };
  }
  return { kind: "broken" };
}

const URI_SAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$";
const URI_VALUE = new Map([...URI_SAFE].map((ch, i) => [ch, i]));

/** What `decompressLimited` read: the text, or the size of a text over the limit, which it never builds. */
export type Decompressed = { text: string } | { tooLarge: number };

/**
 * lz-string's `decompressFromEncodedURIComponent` (version 1.5.0, MIT
 * licensed), giving the same text, except that a text of more than `limit`
 * characters is never built. lz-string builds the whole text, and every
 * dictionary entry on the way, before anyone can measure it, so a link of
 * 45,000 characters can make it build 200 million. Here the text and the
 * dictionary's entries are kept only while the text is within the limit;
 * past it, only each entry's length and first character are, which is all
 * it takes to read on, so the size can still be given. Undefined for input
 * that isn't a compressed text, or that decompresses to nothing.
 */
export function decompressLimited(input: string, limit: number): Decompressed | undefined {
  if (input === "") return undefined;
  const data = input.replace(/ /g, "+");
  const length = data.length;
  // A character lz-string doesn't write reads as 0, as lz-string reads it.
  const valueAt = (i: number) => URI_VALUE.get(data.charAt(i)) ?? 0;
  let val = valueAt(0);
  let position = 32;
  let index = 1;
  const read = (count: number) => {
    let bits = 0;
    for (let power = 1, max = 2 ** count; power !== max; power *= 2) {
      const bit = val & position;
      position >>= 1;
      if (position === 0) {
        position = 32;
        val = valueAt(index++);
      }
      if (bit > 0) bits += power;
    }
    return bits;
  };

  /** A dictionary entry: its text (only while the text read is within the limit), its length and its first character. */
  interface Entry {
    text: string | undefined;
    length: number;
    first: string;
  }
  const single = (ch: string): Entry => ({ text: ch, length: 1, first: ch });
  const dictionary: Entry[] = [];
  let parts: string[] | undefined = [];
  let total = 0;
  const take = (entry: Entry) => {
    total += entry.length;
    if (parts && total > limit) {
      parts = undefined;
      // Past the limit the entries' text isn't needed: let it go.
      for (const e of dictionary) if (e) e.text = undefined;
    }
    parts?.push(entry.text!);
  };

  let dictSize = 4;
  let numBits = 3;
  let enlargeIn = 4;
  const first = read(2);
  if (first > 1) return undefined;
  let w = single(String.fromCharCode(read(first === 0 ? 8 : 16)));
  dictionary[3] = w;
  take(w);
  for (;;) {
    if (index > length) return undefined;
    let code = read(numBits);
    if (code === 0 || code === 1) {
      const ch = single(String.fromCharCode(read(code === 0 ? 8 : 16)));
      if (!parts) ch.text = undefined;
      dictionary[dictSize++] = ch;
      code = dictSize - 1;
      enlargeIn--;
    } else if (code === 2) {
      if (!parts) return { tooLarge: total };
      const text = parts.join("");
      return text.length > 0 ? { text } : undefined;
    }
    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits;
      numBits++;
    }
    let entry = dictionary[code];
    if (entry === undefined) {
      if (code !== dictSize) return undefined;
      entry = { text: parts && w.text !== undefined ? w.text + w.first : undefined, length: w.length + 1, first: w.first };
    }
    take(entry);
    // Add w + entry[0] to the dictionary.
    dictionary[dictSize++] = { text: parts && w.text !== undefined ? w.text + entry.first : undefined, length: w.length + 1, first: w.first };
    enlargeIn--;
    w = entry;
    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits;
      numBits++;
    }
  }
}

/**
 * Whether decompressed text could be a book. A damaged version 1 link often
 * decompresses to noise: control characters, or halves of characters that
 * need two code units. Books have neither.
 */
function plausible(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) return false;
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return true;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 of a string of ASCII characters, as eight lowercase hexadecimal digits. */
export function crc32(ascii: string): string {
  let c = 0xffffffff;
  for (let i = 0; i < ascii.length; i++) c = CRC_TABLE[(c ^ ascii.charCodeAt(i)) & 0xff]! ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

/**
 * The text to save or share: the book as written, with a `set` line in
 * front for each file setting the reader has changed from its default and
 * the book doesn't set itself, so the book reads the same for everyone.
 */
export function shareableText(text: string, parsed: Pick<ParseResult, "settings">, reader: EntrypadSettings): string {
  const own = new Set(Object.keys(parsed.settings));
  const lines = fileSettingLines(reader).filter((line) => !own.has(line.split(" ")[1]!));
  if (!lines.length) return text;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  return lines.join(newline) + newline + text;
}

/** A full link to a page on this site with the book in its hash. */
export function bookUrl(path: string, text: string, query = ""): string {
  return `${location.origin}${path}${query}#${encodeBook(text)}`;
}
