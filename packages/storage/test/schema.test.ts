/* The generated schema module matches contracts/sqlite/migrations (run `npm run schema` after editing them). */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MIGRATIONS } from "../src/index.ts";

const dir = join(import.meta.dirname, "..", "..", "..", "contracts", "sqlite", "migrations");

describe("schema module", () => {
  it("carries every migration file, in order, unchanged", () => {
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    expect(MIGRATIONS.map((m) => m.file)).toEqual(files);
    expect(MIGRATIONS.map((m) => m.version)).toEqual(files.map((f) => Number(f.slice(0, 4))));
    for (const m of MIGRATIONS) expect(m.sql).toBe(readFileSync(join(dir, m.file), "utf8").replace(/\r\n/g, "\n"));
  });
});
