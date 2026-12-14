/* What the native driver adds on top of expo-sqlite. The full storage suite also runs on it
   (packages/storage/test, project "storage (expo-sqlite)"). */
import { describe, expect, it } from "vitest";
import type { SqlParam } from "@fortress/storage";
import { type ExpoSqliteDatabase, NativeDatabaseError, openNativeDriver } from "../src/index.ts";
import { openNodeExpoSqlite } from "./node-expo-sqlite.ts";

describe("native SQLite driver (expo-sqlite)", () => {
  it("turns foreign keys on and refuses to open if SQLite does not confirm it", async () => {
    const driver = await openNativeDriver(openNodeExpoSqlite());
    expect(await driver.query("PRAGMA foreign_keys")).toEqual([{ foreign_keys: 1 }]);

    const ignoring: ExpoSqliteDatabase = {
      execAsync: async () => {},
      runAsync: async () => ({}),
      getAllAsync: async <T,>() => [{ foreign_keys: 0 }] as T[],
      closeAsync: async () => {},
    };
    await expect(openNativeDriver(ignoring)).rejects.toThrow(NativeDatabaseError);
  });

  it("runs a script without parameters whole, and a statement with parameters on its own", async () => {
    const db = openNodeExpoSqlite();
    const driver = await openNativeDriver(db);
    await driver.batch([
      { sql: "CREATE TABLE a (x INTEGER); CREATE TABLE b (y BLOB);" },
      { sql: "INSERT INTO a VALUES (?)", params: [7] },
      { sql: "INSERT INTO b VALUES (?)", params: [new Uint8Array([1, 2, 3])] },
    ]);
    expect(await driver.query("SELECT x FROM a")).toEqual([{ x: 7 }]);
    expect(await driver.query("SELECT y FROM b")).toEqual([{ y: new Uint8Array([1, 2, 3]) }]);
    expect(db.calls.filter((c) => c.startsWith("run"))).toEqual(["run INSERT INTO a VALUES (?)", "run INSERT INTO b VALUES (?)"]);
  });

  it("keeps a batch all-or-nothing", async () => {
    const driver = await openNativeDriver(openNodeExpoSqlite());
    await driver.batch([{ sql: "CREATE TABLE p (id TEXT PRIMARY KEY)" }]);
    await expect(driver.batch([
      { sql: "INSERT INTO p VALUES (?)", params: ["one"] },
      { sql: "INSERT INTO p VALUES (?)", params: ["one"] },
    ])).rejects.toThrow(/UNIQUE/);
    expect(await driver.query("SELECT * FROM p")).toEqual([]);
    await driver.batch([{ sql: "INSERT INTO p VALUES (?)", params: ["two"] }]); // usable afterwards
    expect(await driver.query("SELECT id FROM p")).toEqual([{ id: "two" }]);
  });

  it("answers one request at a time, so nothing runs inside another request's transaction", async () => {
    const log: string[] = [];
    let open = 0;
    const tick = () => new Promise((r) => setTimeout(r, 2));
    const slow: ExpoSqliteDatabase = {
      async execAsync(sql) {
        log.push(`exec ${sql}`);
        await tick();
      },
      async runAsync(sql: string, _p: SqlParam[]) {
        open++;
        log.push(`run ${sql}`);
        await tick();
        open--;
        return {};
      },
      async getAllAsync<T>(sql: string) {
        if (sql === "PRAGMA foreign_keys") return [{ foreign_keys: 1 }] as T[];
        log.push(`all ${sql} (statements running: ${open})`);
        return [] as T[];
      },
      async closeAsync() {},
    };
    const driver = await openNativeDriver(slow);
    log.length = 0;
    await Promise.all([
      driver.batch([{ sql: "W1", params: [1] }, { sql: "W2", params: [2] }]),
      driver.query("R"),
    ]);
    expect(log).toEqual(["exec BEGIN IMMEDIATE;", "run W1", "run W2", "exec COMMIT;", "all R (statements running: 0)"]);
  });

  it("refuses requests after it is closed", async () => {
    const driver = await openNativeDriver(openNodeExpoSqlite());
    await driver.close();
    await expect(driver.query("SELECT 1")).rejects.toThrow("The database is closed.");
  });
});
