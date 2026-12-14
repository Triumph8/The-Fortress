/* The gateway decodes streamed replies with TextDecoder. Expo's runtime relies on the JavaScript
   engine (Hermes) for it; if the engine has none, this UTF-8 decoder is installed instead, so a
   reply is never cut off by a missing API. It follows the WHATWG Encoding Standard's UTF-8 decoder
   (https://encoding.spec.whatwg.org/#utf-8-decoder), including characters split across chunks
   and one U+FFFD per invalid sequence. */

export class Utf8Decoder {
  private codePoint = 0;
  private needed = 0;
  private seen = 0;
  private lower = 0x80;
  private upper = 0xbf;

  decode(input?: Uint8Array, options?: { stream?: boolean }): string {
    const out: number[] = [];
    const bytes = input ?? new Uint8Array();
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!;
      if (this.needed === 0) {
        if (b <= 0x7f) out.push(b);
        else if (b >= 0xc2 && b <= 0xdf) this.start(1, b & 0x1f);
        else if (b >= 0xe0 && b <= 0xef) {
          if (b === 0xe0) this.lower = 0xa0;
          if (b === 0xed) this.upper = 0x9f;
          this.start(2, b & 0xf);
        } else if (b >= 0xf0 && b <= 0xf4) {
          if (b === 0xf0) this.lower = 0x90;
          if (b === 0xf4) this.upper = 0x8f;
          this.start(3, b & 0x7);
        } else out.push(0xfffd);
        continue;
      }
      if (b < this.lower || b > this.upper) {
        this.reset();
        out.push(0xfffd);
        i--; // the byte starts afresh
        continue;
      }
      this.lower = 0x80;
      this.upper = 0xbf;
      this.codePoint = (this.codePoint << 6) | (b & 0x3f);
      if (++this.seen === this.needed) {
        out.push(this.codePoint);
        this.reset();
      }
    }
    if (!options?.stream && this.needed !== 0) {
      this.reset();
      out.push(0xfffd);
    }
    let s = "";
    for (let i = 0; i < out.length; i += 4096) s += String.fromCodePoint(...out.slice(i, i + 4096));
    return s;
  }

  private start(needed: number, bits: number) {
    this.needed = needed;
    this.codePoint = bits;
  }

  private reset() {
    this.codePoint = 0;
    this.needed = 0;
    this.seen = 0;
    this.lower = 0x80;
    this.upper = 0xbf;
  }
}

/* Installs Utf8Decoder as TextDecoder if the engine has none. Says which one is in use. */
export function ensureTextDecoder(): "engine" | "app" {
  const g = globalThis as { TextDecoder?: unknown };
  if (typeof g.TextDecoder === "function" && g.TextDecoder !== Utf8Decoder) return "engine";
  g.TextDecoder = Utf8Decoder;
  return "app";
}
