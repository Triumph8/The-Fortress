/* Web Worker owning the database. Persistent storage uses SQLite's OPFS
   "SAH pool" VFS, which needs no special server headers. If OPFS is unavailable
   (old browser, private mode, or another tab holds the database), the worker
   falls back to an in-memory database and says so. */

import sqlite3InitModule, { type Database } from "@sqlite.org/sqlite-wasm";
import { type EngineRequest, prepareDatabase, runOnDatabase } from "./engine.ts";

type Incoming = { id: number; req: EngineRequest } | { id: number; close: true };
const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((e: { data: Incoming }) => void) | null;
};

let db: Database | null = null;
const queue: Incoming[] = [];

const handle = (msg: Incoming) => {
  try {
    if ("close" in msg) {
      db?.close();
      scope.postMessage({ id: msg.id, ok: true, rows: [] });
      return;
    }
    scope.postMessage({ id: msg.id, ok: true, rows: runOnDatabase(db!, msg.req) });
  } catch (e) {
    scope.postMessage({ id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
};

scope.onmessage = (e) => (db ? handle(e.data) : queue.push(e.data));

(async () => {
  const sqlite3 = await sqlite3InitModule();
  let persistent = false;
  let reason: string | undefined;
  try {
    const pool = await sqlite3.installOpfsSAHPoolVfs({ name: "fortress-pool", preserveOnInitFailure: true });
    db = new pool.OpfsSAHPoolDb("/fortress.sqlite3");
    persistent = true;
  } catch (e) {
    reason = e instanceof Error ? e.message : String(e);
    db = new sqlite3.oo1.DB(":memory:", "c");
  }
  prepareDatabase(db);
  scope.postMessage({ ready: true, persistent, reason });
  queue.splice(0).forEach(handle);
})().catch((e) => scope.postMessage({ ready: false, error: e instanceof Error ? e.message : String(e) }));
