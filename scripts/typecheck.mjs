#!/usr/bin/env node
/* Type-check every project with its own settings (core: no DOM, no Node). */
import { spawnSync } from "node:child_process";

const projects = ["packages/core", "packages/storage", "packages/storage-web", "packages/storage-native", "packages/egress", "packages/egress-web", "packages/providers", "packages/mcp", "packages/ingest", "apps/web", "tsconfig.tests.json"];
let failed = false;
for (const p of projects) {
  const r = spawnSync("npx", ["tsc", "-p", p], { stdio: "inherit", shell: process.platform === "win32" });
  console.log(`${r.status === 0 ? "ok  " : "FAIL"}  ${p}`);
  failed ||= r.status !== 0;
}
process.exit(failed ? 1 : 0);
