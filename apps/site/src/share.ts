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
  | { kind: "broken" };

const VERSION = /^v(\d+)(?::|$)/;

/** The hash part of a share link for this text, without the `#`. */
export function encodeBook(text: string): string {
  const book = lz.compressToEncodedURIComponent(text);
  return `v2:${crc32(book)}.${book}`;
}

/** The book in a share link's hash. Never throws: a link that can't be read is reported as broken. */
export function decodeBook(hash: string): SharedBook {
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
    const text = decompress(data);
    return text !== undefined && plausible(text) ? { kind: "book", text } : { kind: "broken" };
  }
  if (version[1] === "2") {
    const dot = data.indexOf(".");
    const book = data.slice(dot + 1);
    if (dot !== 8 || data.slice(0, dot) !== crc32(book)) return { kind: "broken" };
    const text = decompress(book);
    return text !== undefined ? { kind: "book", text } : { kind: "broken" };
  }
  return { kind: "broken" };
}

function decompress(data: string): string | undefined {
  try {
    const text = lz.decompressFromEncodedURIComponent(data);
    return typeof text === "string" && text.length > 0 ? text : undefined;
  } catch {
    // lz-string throws on some malformed input instead of returning null.
    return undefined;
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
