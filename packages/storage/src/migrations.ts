/* Applies contracts/sqlite/migrations in order, recording each version. */

import type { SqlDriver } from "./driver.ts";
import { MIGRATIONS } from "./schema.ts";

export { MIGRATIONS };

export async function migrate(driver: SqlDriver, nowIso: string): Promise<number> {
  await driver.batch([{ sql: "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)" }]);
  const done = new Set((await driver.query("SELECT version FROM schema_migrations")).map((r) => Number(r.version)));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    await driver.batch([
      { sql: m.sql }, // a statement without parameters runs as a whole script; the batch makes it atomic
      { sql: "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)", params: [m.version, nowIso] },
    ]);
  }
  return MIGRATIONS[MIGRATIONS.length - 1]!.version;
}
