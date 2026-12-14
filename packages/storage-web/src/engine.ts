/* Runs driver operations against an open sqlite-wasm database. Shared by the
   worker and the in-process driver, so both behave identically. */

import type { Database } from "@sqlite.org/sqlite-wasm";
import type { Row, SqlParam, Statement } from "@fortress/storage";

export type EngineRequest =
  | { kind: "query"; sql: string; params?: SqlParam[] }
  | { kind: "batch"; statements: Statement[] };

export function prepareDatabase(db: Database): void {
  db.exec("PRAGMA foreign_keys = ON;");
}

/* SQLite binds a Uint8Array as a BLOB only if it is one from this JavaScript realm. Byte arrays made
   elsewhere (an iframe, a test DOM, a structured clone) are copied so they bind instead of failing. */
const own = (params: readonly unknown[] | undefined): unknown[] =>
  (params ?? []).map((p) => (p instanceof Uint8Array || !ArrayBuffer.isView(p) ? p : new Uint8Array(new Uint8Array(p.buffer, p.byteOffset, p.byteLength))));

export function runOnDatabase(db: Database, req: EngineRequest): Row[] {
  if (req.kind === "query") {
    return db.selectObjects(req.sql, own(req.params) as never) as Row[];
  }
  db.exec("BEGIN IMMEDIATE;");
  try {
    for (const s of req.statements) db.exec({ sql: s.sql, bind: own(s.params) as never });
    db.exec("COMMIT;");
  } catch (e) {
    db.exec("ROLLBACK;");
    throw e;
  }
  return [];
}
