/* expo-sqlite's SQLiteDatabase must fit ExpoSqliteDatabase. expo-sqlite is not installed in this
   repository yet (it arrives with apps/mobile in M2c, where the compiler checks the real object), so
   this pins the signatures as published in expo/expo packages/expo-sqlite/src (SQLiteDatabase.ts,
   NativeStatement.ts), checked 2026-12-13. The type check (npm run typecheck) is the test. */
import { expect, it } from "vitest";
import type { ExpoSqliteDatabase } from "../src/index.ts";

type SQLiteBindBlobValue = Uint8Array | ArrayBuffer;
type SQLiteBindValue = string | number | null | boolean | SQLiteBindBlobValue;
type SQLiteBindParams = Record<string, SQLiteBindValue> | SQLiteBindValue[];
type SQLiteVariadicBindParams = SQLiteBindValue[];
interface SQLiteRunResult { lastInsertRowId: number; changes: number }

declare class PublishedSQLiteDatabase {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: SQLiteBindParams): Promise<SQLiteRunResult>;
  runAsync(source: string, ...params: SQLiteVariadicBindParams): Promise<SQLiteRunResult>;
  getAllAsync<T>(source: string, params: SQLiteBindParams): Promise<T[]>;
  getAllAsync<T>(source: string, ...params: SQLiteVariadicBindParams): Promise<T[]>;
  closeAsync(): Promise<void>;
}

it("expo-sqlite's published database type is accepted by the driver", () => {
  const accept = (db: PublishedSQLiteDatabase): ExpoSqliteDatabase => db;
  expect(typeof accept).toBe("function");
});
