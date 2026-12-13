/* Runs driver operations against an open sqlite-wasm database. Shared by the
   worker and the in-process driver, so both behave identically. */

import type { Database } from "@sqlite.org/sqlite-wasm";
import type { Row, SqlParam, Statement } from "./driver.ts";

export type EngineRequest =
  | { kind: "query"; sql: string; params?: SqlParam[] }
  | { kind: "batch"; statements: Statement[] };

export function prepareDatabase(db: Database): void {
  db.exec("PRAGMA foreign_keys = ON;");
}

export function runOnDatabase(db: Database, req: EngineRequest): Row[] {
  if (req.kind === "query") {
    return db.selectObjects(req.sql, req.params ?? []) as Row[];
  }
  db.exec("BEGIN IMMEDIATE;");
  try {
    for (const s of req.statements) db.exec({ sql: s.sql, bind: s.params ?? [] });
    db.exec("COMMIT;");
  } catch (e) {
    db.exec("ROLLBACK;");
    throw e;
  }
  return [];
}
