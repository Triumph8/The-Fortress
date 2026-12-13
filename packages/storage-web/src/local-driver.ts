/* In-process SQLite (no worker). Used by tests in Node and as a fallback. */

import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import type { SqlDriver } from "./driver.ts";
import { prepareDatabase, runOnDatabase } from "./engine.ts";

export async function openMemoryDriver(): Promise<SqlDriver> {
  const sqlite3 = await sqlite3InitModule();
  const db = new sqlite3.oo1.DB(":memory:", "c");
  prepareDatabase(db);
  return {
    async query(sql, params) {
      return runOnDatabase(db, { kind: "query", sql, ...(params ? { params } : {}) });
    },
    async batch(statements) {
      runOnDatabase(db, { kind: "batch", statements });
    },
    async close() {
      db.close();
    },
  };
}
