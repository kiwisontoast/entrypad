import lz from "lz-string";
import { describe, expect, it } from "vitest";
import { crc32, decodeBook, decompressLimited, encodeBook } from "./share.js";

const KEY = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$";

/**
 * A link body that lz-string decompresses to "a" written over and over: m
 * dictionary codes, each one character longer than the last, so the text is
 * about m * m / 2 characters long. Written bit by bit as lz-string 1.5.0's
 * compressor would, without running it.
 */
function bomb(m: number): { payload: string; size: number } {
  const out: string[] = [];
  let val = 0;
  let pos = 0;
  const bit = (b: number) => {
    val = (val << 1) | b;
    if (pos === 5) {
      pos = 0;
      out.push(KEY.charAt(val));
      val = 0;
    } else pos++;
  };
  const write = (value: number, bits: number) => {
    for (let i = 0; i < bits; i++) {
      bit(value & 1);
      value >>= 1;
    }
  };
  let numBits = 2;
  let enlargeIn = 2;
  const tick = () => {
    enlargeIn--;
    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits;
      numBits++;
    }
  };
  write(0, numBits);
  write(97, 8);
  tick();
  tick();
  for (let j = 1; j <= m; j++) {
    write(3 + j, numBits);
    tick();
  }
  write(3, numBits);
  tick();
  write(2, numBits);
  for (;;) {
    val <<= 1;
    if (pos === 5) {
      out.push(KEY.charAt(val));
      break;
    }
    pos++;
  }
  return { payload: out.join(""), size: 1 + (m * (m + 1)) / 2 + m + 1 };
}

/** A seeded generator, so a failure can be reproduced. */
function random(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}

describe("decompressLimited", () => {
  it("gives what lz-string gives, on books and on random text", () => {
    const next = random(20261218);
    const pieces = ["Jan 3 Sale\n", "  Cash 1,200\n", "      Service Revenue 1,200\n", "é", "😀", "\r\n", "a", "aa", "\u0000", " ", "book \"X\" period 2026-01-01..2026-12-31\n"];
    for (let n = 0; n < 2_000; n++) {
      let text = "";
      const count = Math.floor(next() * 60);
      for (let i = 0; i < count; i++) text += pieces[Math.floor(next() * pieces.length)];
      const packed = lz.compressToEncodedURIComponent(text);
      const read = decompressLimited(packed, Infinity);
      const want = lz.decompressFromEncodedURIComponent(packed);
      expect(read, JSON.stringify(text)).toEqual(want ? { text: want } : undefined);
      if (text.length > 1) expect(decompressLimited(packed, text.length - 1)).toEqual({ tooLarge: text.length });
      expect(decompressLimited(packed, text.length)).toEqual(text ? { text } : undefined);
    }
  });

  it("reads damaged input as lz-string does, giving nothing rather than throwing", () => {
    const next = random(7);
    for (let n = 0; n < 2_000; n++) {
      const length = 1 + Math.floor(next() * 40);
      let body = "";
      for (let i = 0; i < length; i++) body += KEY.charAt(Math.floor(next() * KEY.length));
      // A first code of 3 is no code at all: lz-string reads on and gives text with "undefined" in it, where this gives nothing.
      const v = KEY.indexOf(body[0]!);
      if ((v & 32 ? 1 : 0) + (v & 16 ? 2 : 0) === 3) {
        expect(decompressLimited(body, Infinity), body).toBeUndefined();
        continue;
      }
      let want: string | null | undefined;
      try {
        want = lz.decompressFromEncodedURIComponent(body);
      } catch {
        want = undefined;
      }
      const read = decompressLimited(body, Infinity);
      if (typeof want === "string" && want.length > 0) expect(read, body).toEqual({ text: want });
      else expect(read, body).toBeUndefined();
    }
    expect(decompressLimited("", 10)).toBeUndefined();
  });

  it("matches the size of a crafted link that expands a thousandfold, without building the text", () => {
    for (const m of [1, 2, 5, 50]) {
      const { payload, size } = bomb(m);
      expect(lz.decompressFromEncodedURIComponent(payload)).toBe("a".repeat(size));
      expect(decompressLimited(payload, Infinity)).toEqual({ text: "a".repeat(size) });
    }
    // 20,000 codes in a link of about 44,000 characters: 200 million characters of text.
    const { payload, size } = bomb(20_000);
    expect(payload.length).toBeLessThan(45_000);
    expect(size).toBeGreaterThan(200_000_000);
    const started = performance.now();
    expect(decompressLimited(payload, 2_000_000)).toEqual({ tooLarge: size });
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("decodeBook with a size limit", () => {
  it("refuses a crafted link over the limit, with the book's size, for links of either version", () => {
    const { payload, size } = bomb(20_000);
    expect(decodeBook(`#v2:${crc32(payload)}.${payload}`, 2_000_000)).toEqual({ kind: "too-large", size });
    expect(decodeBook(`#v1:${payload}`, 2_000_000)).toEqual({ kind: "too-large", size });
  });

  it("opens a book within the limit, and refuses one a character over it", () => {
    const text = 'book "Shop" period 2026-01-01..2026-12-31\n\nJan 3 Sale\n  Cash 1,200\n      Service Revenue 1,200\n';
    const hash = `#${encodeBook(text)}`;
    expect(decodeBook(hash, text.length)).toEqual({ kind: "book", text });
    expect(decodeBook(hash, text.length - 1)).toEqual({ kind: "too-large", size: text.length });
    expect(decodeBook(hash)).toEqual({ kind: "book", text });
  });
});
