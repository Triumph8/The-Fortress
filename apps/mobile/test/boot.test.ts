/* Start-up wiring: expo-sqlite opens the database file, the schema is brought up to date, the
   default personality exists, and data is still there after the app is closed and opened again.
   expo-sqlite and expo-crypto are native modules, so here they are the Node stand-ins. */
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
jest.mock("expo-crypto", () => ({ getRandomValues: <T extends Uint8Array>(a: T) => require("node:crypto").randomFillSync(a) }));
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
});
