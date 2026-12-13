/* UUIDv7 (RFC 9562): 48-bit Unix-ms timestamp, then random bits.
   Monotonic within one generator: IDs made in the same millisecond still sort in
   creation order (a 12-bit counter in `rand_a`). */

export type RandomBytes = (length: number) => Uint8Array;

export interface IdGenerator {
  next(): string;
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export function createUuidV7(nowMs: () => number, random: RandomBytes): IdGenerator {
  let lastMs = -1;
  let counter = 0;
  return {
    next() {
      let ms = Math.floor(nowMs());
      if (ms <= lastMs) {
        counter += 1;
        if (counter > 0xfff) {
          lastMs += 1;
          counter = 0;
        }
        ms = lastMs;
      } else {
        lastMs = ms;
        counter = random(2).reduce((a, b) => (a << 8) | b, 0) & 0x7ff; // leave headroom to count up
      }
      const b = new Uint8Array(16);
      const r = random(16);
      // timestamp, big-endian, 6 bytes (ms fits in 48 bits until year 10889)
      let t = ms;
      for (let i = 5; i >= 0; i--) {
        b[i] = t % 256;
        t = Math.floor(t / 256);
      }
      b[6] = 0x70 | ((counter >> 8) & 0x0f);
      b[7] = counter & 0xff;
      b[8] = 0x80 | ((r[8] ?? 0) & 0x3f);
      for (let i = 9; i < 16; i++) b[i] = r[i] ?? 0;
      const s = hex(b);
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    },
  };
}

export const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/* Deterministic generator for tests and conformance vectors. */
export function sequentialIds(ids: string[]): IdGenerator {
  let i = 0;
  return {
    next() {
      const id = ids[i++];
      if (id === undefined) throw new Error("sequentialIds: out of ids");
      return id;
    },
  };
}
