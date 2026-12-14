/* SqlDriver on expo-sqlite, for the iPhone app. apps/mobile opens the database with expo-sqlite's
   openDatabaseAsync() and passes it here; this package does not import expo-sqlite itself, so the
   shared storage tests can run it in Node against the same API (test/node-expo-sqlite.ts).

   Behaviour matches the browser driver (packages/storage-web/src/engine.ts):
   - Foreign keys are on, and checked: opening fails if SQLite does not confirm it.
   - One request at a time, in the order made, like the browser's database worker. expo-sqlite's
     withTransactionAsync lets other queries run inside an open transaction, and
     withExclusiveTransactionAsync opens a second connection without our foreign-key setting, so
     batches use BEGIN IMMEDIATE / COMMIT on this one connection behind the queue instead.
   - A statement without parameters runs as a whole script (execAsync), so a migration file can run
     in one batch step; a statement with parameters runs alone (runAsync). */

import type { Row, SqlDriver, SqlParam, Statement } from "@fortress/storage";

/* The part of expo-sqlite's SQLiteDatabase (SDK 51 and later) this driver uses. */
export interface ExpoSqliteDatabase {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: SqlParam[]): Promise<unknown>;
  getAllAsync<T>(source: string, params: SqlParam[]): Promise<T[]>;
  closeAsync(): Promise<void>;
}

export class NativeDatabaseError extends Error {}

export async function openNativeDriver(db: ExpoSqliteDatabase): Promise<SqlDriver> {
  let tail: Promise<unknown> = Promise.resolve();
  let closed = false;
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(() => {
      if (closed) throw new NativeDatabaseError("The database is closed.");
      return work();
    });
    tail = run.catch(() => {});
    return run;
  };

  await db.execAsync("PRAGMA foreign_keys = ON;");
  const [fk] = await db.getAllAsync<{ foreign_keys: unknown }>("PRAGMA foreign_keys", []);
  if (Number(fk?.foreign_keys) !== 1) {
    throw new NativeDatabaseError("SQLite did not turn on foreign keys, so the database cannot protect its links between records.");
  }

  const run = async (s: Statement) => {
    if (s.params && s.params.length > 0) await db.runAsync(s.sql, s.params);
    else await db.execAsync(s.sql);
  };

  return {
    query: (sql, params) => serial(() => db.getAllAsync<Row>(sql, params ?? [])),
    batch: (statements) =>
      serial(async () => {
        await db.execAsync("BEGIN IMMEDIATE;");
        try {
          for (const s of statements) await run(s);
          await db.execAsync("COMMIT;");
        } catch (e) {
          await db.execAsync("ROLLBACK;").catch(() => {}); // SQLite may already have rolled back
          throw e;
        }
      }),
    close: () =>
      serial(async () => {
        closed = true;
        await db.closeAsync();
      }),
  };
}
