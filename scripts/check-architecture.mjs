#!/usr/bin/env node
/* Architecture rules that the type system cannot express (docs/ARCHITECTURE.md §4):
   1. Only packages/egress-web may use network APIs.
   2. Packages depend only in the allowed direction (core depends on nothing).
   3. core imports only its own files and contracts/, and has no npm dependencies.
   Runs on source files (src/), not tests. Exit code 1 on any violation. */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const NETWORK = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|RTCPeerConnection|WebTransport)\b/;
const NETWORK_OWNER = "packages/egress-web/src/";

/* Which workspace packages each package may import. */
const ALLOWED = {
  core: [],
  "storage-web": ["core"],
  "egress-web": ["core"],
  "providers-web": ["core"],
  ingest: ["core"],
  web: ["core", "storage-web", "egress-web", "providers-web", "ingest"],
};

const stripComments = (code) =>
  code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

function* sourceFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sourceFiles(p);
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name)) yield p;
  }
}

export function check(root) {
  const problems = [];
  const units = [];
  for (const group of ["packages", "apps"]) {
    let names = [];
    try { names = readdirSync(join(root, group)); } catch { continue; }
    for (const name of names) {
      const src = join(root, group, name, "src");
      try { statSync(src); } catch { continue; }
      units.push({ name, dir: join(root, group, name), src });
    }
  }
  for (const unit of units) {
    for (const file of sourceFiles(unit.src)) {
      const rel = relative(root, file).split(sep).join("/");
      const lines = stripComments(readFileSync(file, "utf8")).split("\n");
      lines.forEach((line, i) => {
        const at = `${rel}:${i + 1}`;
        const net = NETWORK.exec(line);
        if (net && !rel.startsWith(NETWORK_OWNER)) problems.push(`${at} uses ${net[1]}: only ${NETWORK_OWNER} may use the network`);
        for (const m of line.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
          const spec = m[1];
          const ws = /^@fortress\/([\w-]+)/.exec(spec);
          if (ws && !(ALLOWED[unit.name] ?? []).includes(ws[1])) problems.push(`${at} imports @fortress/${ws[1]}, which ${unit.name} may not depend on`);
          if (unit.name === "core" && !spec.startsWith(".")) problems.push(`${at} core imports "${spec}": core may import only its own files and contracts/`);
          if (unit.name === "core" && spec.startsWith(".") && !spec.startsWith("./") && !spec.includes("/contracts/")) {
            problems.push(`${at} core imports "${spec}" from outside core`);
          }
        }
      });
    }
    if (unit.name === "core") {
      const pkg = JSON.parse(readFileSync(join(unit.dir, "package.json"), "utf8"));
      if (Object.keys(pkg.dependencies ?? {}).length || Object.keys(pkg.peerDependencies ?? {}).length) {
        problems.push("packages/core/package.json has dependencies: core must have none");
      }
    }
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(fileURLToPath(import.meta.url), "..", "..");
  const problems = check(root);
  if (problems.length) {
    console.error(`Architecture check failed (${problems.length}):\n` + problems.map((p) => `  - ${p}`).join("\n"));
    process.exit(1);
  }
  console.log("Architecture check passed.");
}
