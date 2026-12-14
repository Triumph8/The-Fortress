/* Test stand-in for expo-sqlite's SQLiteDatabase, on Node's built-in SQLite (node:sqlite), so the
   shared storage tests run the native driver without a phone, Expo or React Native.
   It follows expo-sqlite's documented behaviour where the driver depends on it: execAsync runs every
   statement in the string, runAsync/getAllAsync run one prepared statement, rows come back as plain
   objects, BLOBs as Uint8Array, and foreign keys are off until turned on.
   What it cannot show: that the iPhone's SQLite build behaves the same (e.g. that FTS5 is compiled
   in). That is checked on the device (docs/MIGRATION-RN-EXPO.md, M2c/M2d). */

import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { SqlParam } from "@fortress/storage";
import type { ExpoSqliteDatabase } from "../src/index.ts";

export function openNodeExpoSqlite(path = ":memory:"): ExpoSqliteDatabase & { calls: string[] } {
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  const calls: string[] = [];
  const bind = (params: SqlParam[]) => params as SQLInputValue[];
  return {
    calls,
    async execAsync(source) {
      calls.push(`exec ${source.slice(0, 40)}`);
      db.exec(source);
    },
    async runAsync(source, params) {
      calls.push(`run ${source.slice(0, 40)}`);
      const r = db.prepare(source).run(...bind(params));
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    async getAllAsync<T>(source: string, params: SqlParam[]) {
      calls.push(`all ${source.slice(0, 40)}`);
      return db.prepare(source).all(...bind(params)).map((row) => ({ ...row }) as T);
    },
    async closeAsync() {
      calls.push("close");
      db.close();
    },
  };
}
