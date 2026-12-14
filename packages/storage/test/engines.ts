/* The shared storage tests run once per SQLite driver (vitest.config.ts sets FORTRESS_SQL_ENGINE):
   - "sqlite-wasm": the browser's driver (packages/storage-web), in memory.
   - "expo-sqlite": the iPhone's driver (packages/storage-native) over an expo-sqlite stand-in on
     Node's built-in SQLite, with the database in a file, as on the phone. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SqlDriver } from "../src/index.ts";
import { openMemoryDriver } from "../../storage-web/src/local-driver.ts";
import { openNativeDriver } from "../../storage-native/src/index.ts";
import { openNodeExpoSqlite } from "../../storage-native/test/node-expo-sqlite.ts";

export interface TestDriver extends SqlDriver {
  /* Close the database and open it again from what was saved: what an app restart does. */
  reopen(): Promise<TestDriver>;
}

async function openWasm(image?: Uint8Array): Promise<TestDriver> {
  const d = await openMemoryDriver(image);
  return Object.assign(d, {
    async reopen() {
      const saved = d.image();
      await d.close();
      return openWasm(saved);
    },
  });
}

let dir: string | undefined;
let n = 0;
process.on("exit", () => {
  if (dir) try { rmSync(dir, { recursive: true, force: true }); } catch {}
});

async function openNative(path?: string): Promise<TestDriver> {
  dir ??= mkdtempSync(join(tmpdir(), "fortress-native-"));
  const file = path ?? join(dir, `db-${++n}.sqlite3`);
  const d = await openNativeDriver(openNodeExpoSqlite(file));
  return Object.assign(d, {
    async reopen() {
      await d.close();
      return openNative(file);
    },
  });
}

export const ENGINE = process.env.FORTRESS_SQL_ENGINE === "expo-sqlite" ? "expo-sqlite" : "sqlite-wasm";
export const openTestDriver = (): Promise<TestDriver> => (ENGINE === "expo-sqlite" ? openNative() : openWasm());
