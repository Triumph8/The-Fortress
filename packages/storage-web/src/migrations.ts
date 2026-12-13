/* Applies contracts/sqlite/migrations in order, recording each version. */

import init0001 from "../../../contracts/sqlite/migrations/0001_init.sql?raw";
import knowledge0002 from "../../../contracts/sqlite/migrations/0002_personality_knowledge.sql?raw";
import type { SqlDriver } from "./driver.ts";

export const MIGRATIONS: { version: number; sql: string }[] = [
  { version: 1, sql: init0001 },
  { version: 2, sql: knowledge0002 },
];

export async function migrate(driver: SqlDriver, nowIso: string): Promise<number> {
  await driver.batch([{ sql: "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)" }]);
  const done = new Set((await driver.query("SELECT version FROM schema_migrations")).map((r) => Number(r.version)));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    await driver.batch([
      { sql: m.sql }, // sqlite exec runs the whole script; the batch makes it atomic
      { sql: "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)", params: [m.version, nowIso] },
    ]);
  }
  return MIGRATIONS[MIGRATIONS.length - 1]!.version;
}
