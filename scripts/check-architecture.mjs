#!/usr/bin/env node
/* Architecture rules that the type system cannot express (docs/ARCHITECTURE.md §4):
   1. Only the platform network wiring (packages/egress-web, later packages/egress-native) may use
      network APIs. The shared gateway, packages/egress, receives its transport and names none.
   2. Packages depend only in the allowed direction (core depends on nothing), and every package
      and app has an entry in ALLOWED: a new one cannot slip in unchecked.
   3. core imports only its own files and contracts/, and has no npm dependencies.
   4. Shared packages (used by both the browser and the iPhone app) stay platform-neutral: no DOM
      library in their tsconfig, no React, React Native, Expo, Node or browser-only imports, and no
      bundler-only imports such as Vite's "file.sql?raw" (React Native's bundler cannot load them).
   5. The iPhone app's native modules (apps/mobile/modules, Swift) make no network requests: models
      run on the device, and all network traffic goes through the gateway in JavaScript.
   Runs on source files (src/, and the modules' Swift), not tests. Exit code 1 on any violation. */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const NETWORK = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|RTCPeerConnection|WebTransport)\b/;
const NETWORK_OWNERS = ["packages/egress-web/src/", "packages/egress-native/src/"];
const NATIVE_NETWORK = /\b(URLSession|URLRequest|NSURLConnection|NWConnection|NWListener|NWBrowser|NWPathMonitor|CFStreamCreatePairWithSocket\w*|WKWebView)\b|^\s*(?:@\w+\s+)?import\s+(Network|WebKit)\b/;

/* Which workspace packages each package may import. Platform packages end in -web or -native;
   only the app for that platform may use them. */
const ALLOWED = {
  core: [],
  egress: ["core"],
  providers: ["core"],
  mcp: ["core"],
  ingest: ["core"],
  storage: ["core"],
  "storage-web": ["core", "storage"],
  "egress-web": ["core", "egress"],
  "storage-native": ["core", "storage"],
  "egress-native": ["core", "egress"],
  web: ["core", "storage-web", "egress", "egress-web", "providers", "mcp", "ingest"],
  mobile: ["core", "storage", "storage-native", "egress", "egress-native", "providers", "mcp", "ingest"],
};

/* Shared by both platforms: these must run unchanged in the browser and in React Native. */
const SHARED = ["core", "egress", "providers", "mcp", "ingest", "storage"];
const PLATFORM_IMPORT = /^(react|react-dom|react-native|expo|expo-[\w-]+|@expo\/.*|node:.*|@sqlite\.org\/.*|pdfjs-dist)(\/|$)/;

const stripComments = (code) =>
  code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

function* sourceFiles(dir, ext = /\.(ts|tsx|mts|js|mjs)$/) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sourceFiles(p, ext);
    else if (ext.test(name)) yield p;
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
    if (!(unit.name in ALLOWED)) problems.push(`${unit.name} has no entry in ALLOWED (scripts/check-architecture.mjs): decide what it may depend on`);
    if (SHARED.includes(unit.name)) {
      let lib = [];
      try { lib = JSON.parse(readFileSync(join(unit.dir, "tsconfig.json"), "utf8")).compilerOptions?.lib ?? []; } catch {}
      if (lib.some((l) => /^dom/i.test(l))) problems.push(`${unit.name}/tsconfig.json uses the DOM library: shared packages must not depend on the browser`);
    }
    for (const file of sourceFiles(unit.src)) {
      const rel = relative(root, file).split(sep).join("/");
      const lines = stripComments(readFileSync(file, "utf8")).split("\n");
      lines.forEach((line, i) => {
        const at = `${rel}:${i + 1}`;
        const net = NETWORK.exec(line);
        if (net && !NETWORK_OWNERS.some((o) => rel.startsWith(o))) problems.push(`${at} uses ${net[1]}: only ${NETWORK_OWNERS.join(" or ")} may use the network`);
        for (const m of line.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
          const spec = m[1];
          const ws = /^@fortress\/([\w-]+)/.exec(spec);
          if (ws && !(ALLOWED[unit.name] ?? []).includes(ws[1])) problems.push(`${at} imports @fortress/${ws[1]}, which ${unit.name} may not depend on`);
          if (SHARED.includes(unit.name) && unit.name !== "core" && PLATFORM_IMPORT.test(spec)) problems.push(`${at} ${unit.name} imports "${spec}": shared packages must stay platform-neutral`);
          if (SHARED.includes(unit.name) && spec.includes("?")) problems.push(`${at} ${unit.name} imports "${spec}": a bundler-only import, which React Native cannot load`);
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
  // Rule 5: native modules (Swift) never reach the network. Their tests (Tests/) are not shipped.
  const modules = join(root, "apps", "mobile", "modules");
  let hasModules = false;
  try { hasModules = statSync(modules).isDirectory(); } catch {}
  if (hasModules) {
    for (const file of sourceFiles(modules, /\.swift$/)) {
      const rel = relative(root, file).split(sep).join("/");
      if (rel.includes("/Tests/") || rel.endsWith("/Package.swift")) continue;
      stripComments(readFileSync(file, "utf8")).split("\n").forEach((line, i) => {
        const m = NATIVE_NETWORK.exec(line);
        if (m) problems.push(`${rel}:${i + 1} uses ${m[1] ?? `import ${m[2]}`}: native modules must not use the network`);
      });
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
