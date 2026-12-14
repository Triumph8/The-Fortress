/* In-process SQLite (no worker). Used by tests in Node and as a fallback. */

import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import type { SqlDriver } from "@fortress/storage";
import { prepareDatabase, runOnDatabase } from "./engine.ts";

export interface MemoryDriver extends SqlDriver {
  /* The whole database as a file image (what would be on disk). */
  image(): Uint8Array;
}

/* Opens an empty in-memory database, or one loaded from a file image (e.g. to simulate a restart). */
export async function openMemoryDriver(image?: Uint8Array): Promise<MemoryDriver> {
  const sqlite3 = await sqlite3InitModule();
  const db = new sqlite3.oo1.DB(":memory:", "c");
  if (image) {
    const { capi, wasm } = sqlite3;
    const p = wasm.allocFromTypedArray(image);
    const rc = capi.sqlite3_deserialize(
      db.pointer!, "main", p, image.byteLength, image.byteLength,
      capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE,
    );
    db.checkRc(rc);
  }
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
    image() {
      return sqlite3.capi.sqlite3_js_db_export(db);
    },
  };
}
