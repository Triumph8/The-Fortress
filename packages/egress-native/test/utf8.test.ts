/* The fallback UTF-8 decoder agrees with the platform's TextDecoder (Node's, which follows the same
   standard) on valid and invalid input, whole or split into chunks at any point. The rest of
   egress-native needs Expo and is tested in apps/mobile. */
import { describe, expect, it } from "vitest";
import { ensureTextDecoder, Utf8Decoder } from "../src/utf8.ts";

function random(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

const streamed = (bytes: Uint8Array, cuts: number[]) => {
  const d = new Utf8Decoder();
  let out = "";
  let at = 0;
  for (const c of cuts) {
    out += d.decode(bytes.subarray(at, c), { stream: true });
    at = c;
  }
  return out + d.decode(bytes.subarray(at));
};

describe("fallback UTF-8 decoder", () => {
  it("decodes text in every script, split anywhere", () => {
    const text = "Ice ❄ fortress · Κρύσταλλο · 氷の城 · 🏔️🧊 · emoji at the end 👋";
    const bytes = new TextEncoder().encode(text);
    expect(new Utf8Decoder().decode(bytes)).toBe(text);
    for (let cut = 0; cut <= bytes.length; cut++) expect(streamed(bytes, [cut])).toBe(text);
    expect(streamed(bytes, Array.from(bytes.keys()))).toBe(text); // one byte at a time
  });

  it("matches the standard decoder on random bytes, including invalid sequences", () => {
    const rnd = random(7);
    for (let n = 0; n < 400; n++) {
      const bytes = Uint8Array.from({ length: 1 + Math.floor(rnd() * 24) }, () => (rnd() < 0.5 ? 0x80 + Math.floor(rnd() * 0x80) : Math.floor(rnd() * 256)));
      const expected = new TextDecoder().decode(bytes);
      expect(new Utf8Decoder().decode(bytes)).toBe(expected);
      const cuts = [...new Set(Array.from({ length: 3 }, () => Math.floor(rnd() * bytes.length)))].sort((a, b) => a - b);
      expect(streamed(bytes, cuts)).toBe(expected);
    }
  });

  it("is installed only when the engine has no TextDecoder, and says which one is in use", () => {
    const g = globalThis as { TextDecoder?: unknown };
    const native = g.TextDecoder;
    try {
      expect(ensureTextDecoder()).toBe("engine");
      expect(g.TextDecoder).toBe(native);
      delete g.TextDecoder;
      expect(ensureTextDecoder()).toBe("app");
      expect(g.TextDecoder).toBe(Utf8Decoder);
      expect(ensureTextDecoder()).toBe("app");
    } finally {
      g.TextDecoder = native;
    }
  });
});
