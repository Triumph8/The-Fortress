/* Start-up wiring: expo-sqlite opens the database file, the schema is brought up to date, the
   default personality exists, and data is still there after the app is closed and opened again.
   The library starts with its initial collections, and files are hashed with SHA-256.
   expo-sqlite, expo-crypto, expo-file-system and expo-sharing are native modules, so here they
   are Node stand-ins (the last two are never called during start-up). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, jest } from "@jest/globals";
import { DEFAULT_PERSONALITY_ID, MIGRATIONS_LATEST } from "./boot-helpers.ts";

const mockDir = mkdtempSync(join(tmpdir(), "fortress-boot-"));
afterAll(() => {
  try {
    rmSync(mockDir, { recursive: true, force: true });
  } catch {
    // Windows keeps the file locked until the test process exits; the system cleans its temp folder
  }
});

jest.mock("expo-sqlite", () => {
  const { openNodeExpoSqlite } = jest.requireActual<typeof import("../../../packages/storage-native/test/node-expo-sqlite.ts")>("../../../packages/storage-native/test/node-expo-sqlite.ts");
  return { openDatabaseAsync: async (name: string) => openNodeExpoSqlite(require("node:path").join(mockDir, name)) };
});
jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  getRandomValues: <T extends Uint8Array>(a: T) => require("node:crypto").randomFillSync(a),
  digest: async (alg: string, data: Uint8Array) => {
    if (alg !== "SHA-256") throw new Error(`unexpected algorithm ${alg}`);
    const out = require("node:crypto").createHash("sha256").update(data).digest();
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
  },
}));
jest.mock("expo-file-system", () => ({ File: class {}, Paths: {} }));
jest.mock("expo-sharing", () => ({ isAvailableAsync: async () => false, shareAsync: async () => undefined }));
jest.mock("expo/fetch", () => ({ fetch: jest.fn(async () => { throw new Error("no network in tests"); }) }));

describe("start-up on the iPhone", () => {
  it("opens the database file, migrates it and keeps data across restarts", async () => {
    const { bootNative } = (require("../src/boot.ts") as typeof import("../src/boot.ts"));
    const first = await bootNative();
    expect((await first.store.getPersonality(DEFAULT_PERSONALITY_ID))?.kind).toBe("core");
    const c = await first.conversations.create();
    await first.conversations.rename(c.id, "Kept");

    const again = await bootNative(); // a second launch on the same file
    expect((await again.store.listConversations()).map((x) => x.title)).toEqual(["Kept"]);
    expect(MIGRATIONS_LATEST).toBeGreaterThanOrEqual(2);
    expect(first.storage.persistent).toBe(true);
  });

  it("starts the library and hashes files with SHA-256", async () => {
    const { bootNative, nativeHash } = (require("../src/boot.ts") as typeof import("../src/boot.ts"));
    const runtime = await bootNative();
    expect((await runtime.store.listCollections()).length).toBeGreaterThan(0);
    expect(await nativeHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await nativeHash(new TextEncoder().encode("abc"))).toBe(await nativeHash("abc"));
    expect(runtime.files).not.toBeNull();
  });
});
