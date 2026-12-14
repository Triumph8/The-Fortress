/* What this copy of the app is running on, shown in Settings → This build: the JavaScript engine,
   which UTF-8 decoder streamed replies use, the SQLite version, and whether full-text search
   (FTS5, which the library's keyword index needs) works in it. Read from the live database, so it
   is a real check on the device, not a description of what should be there. */
import type { SqlDriver } from "@fortress/storage";

export interface BuildInfo {
  engine: string;
  textDecoding: "engine" | "app" | null;
  sqlite: string;
  fts5: boolean;
}

export async function readBuildInfo(driver: SqlDriver, textDecoding: BuildInfo["textDecoding"]): Promise<BuildInfo> {
  const engine = "HermesInternal" in globalThis ? "Hermes" : "not Hermes";
  const [row] = await driver.query("SELECT sqlite_version() AS v");
  let fts5 = false;
  try {
    // The schema's keyword index is an FTS5 table; reading it fails if FTS5 is missing.
    await driver.query("SELECT count(*) AS n FROM chunks_fts");
    fts5 = true;
  } catch { /* fts5 stays false */ }
  return { engine, textDecoding, sqlite: String(row?.v ?? "unknown"), fts5 };
}
