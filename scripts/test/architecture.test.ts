/* Acceptance 2 and 3: the architecture lint passes on the repo and fails when a rule is broken. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { check } from "../check-architecture.mjs";

const repo = join(import.meta.dirname, "..", "..");
let tmp: string | null = null;
afterEach(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }); tmp = null; });

function fixture(files: Record<string, string>) {
  tmp = mkdtempSync(join(tmpdir(), "fortress-arch-"));
  const all = { "packages/core/package.json": "{}", ...files };
  for (const [p, content] of Object.entries(all)) {
    mkdirSync(dirname(join(tmp, p)), { recursive: true });
    writeFileSync(join(tmp, p), content);
  }
  return check(tmp) as string[];
}

describe("architecture check", () => {
  it("passes on this repository", () => {
    expect(check(repo)).toEqual([]);
  });

  it.each([
    ["fetch", "const r = await fetch(url);"],
    ["XMLHttpRequest", "const x = new XMLHttpRequest();"],
    ["WebSocket", "new WebSocket('ws://x')"],
    ["EventSource", "new EventSource('/events')"],
  ])("fails when %s is used outside the platform network wiring", (name, code) => {
    const problems = fixture({ "apps/web/src/sneaky.ts": code, "packages/providers/src/p.ts": code, "packages/egress/src/e.ts": code, "apps/mobile/src/m.ts": code });
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain(`uses ${name}`);
  });

  it.each([
    ["URLSession", "let s = URLSession.shared"],
    ["NWConnection", "let c = NWConnection(host: h, port: p, using: .tcp)"],
    ["import Network", "import Network"],
    ["import WebKit", "@preconcurrency import WebKit"],
  ])("fails when a native module uses %s", (name, code) => {
    const problems = fixture({
      "apps/mobile/modules/m/ios/M.swift": `import Foundation\n// URLSession is not used here\n${code}\n`,
      "apps/mobile/modules/m/ios/Tests/T.swift": code,
    });
    expect(problems).toEqual([`apps/mobile/modules/m/ios/M.swift:3 uses ${name}: native modules must not use the network`]);
  });

  it("allows network APIs inside egress-web and egress-native, and ignores comments", () => {
    expect(fixture({
      "packages/egress-web/src/e.ts": "export const go = () => fetch('/x');",
      "packages/egress-native/src/e.ts": "export const go = () => fetch('/x');",
      "apps/web/src/a.ts": "/* fetch is not used here */\n// nor WebSocket\nexport const a = 1;",
    })).toEqual([]);
  });

  it("fails when core imports a package, the DOM layer or anything outside core", () => {
    const problems = fixture({
      "packages/core/src/a.ts": 'import x from "react";\nimport { y } from "@fortress/storage-web";\nimport z from "../../storage-web/src/z.ts";\nimport ok from "./ok.ts";\nimport c from "../../../contracts/personas/default.json";',
    });
    expect(problems).toHaveLength(4);
  });

  it("fails when a package depends against the allowed direction", () => {
    expect(fixture({ "packages/storage-web/src/s.ts": 'import { p } from "@fortress/providers";' })[0]).toContain("may not depend on");
  });

  it("keeps each platform's packages to its own app", () => {
    const problems = fixture({
      "apps/web/src/a.ts": 'import { s } from "@fortress/storage-native";',
      "apps/mobile/src/m.ts": 'import { e } from "@fortress/egress-web";\nimport { g } from "@fortress/egress";',
      "packages/providers/src/p.ts": 'import { e } from "@fortress/egress-web";',
    });
    expect(problems.sort()).toEqual([
      expect.stringContaining("apps/mobile/src/m.ts:1 imports @fortress/egress-web"),
      expect.stringContaining("apps/web/src/a.ts:1 imports @fortress/storage-native"),
      expect.stringContaining("packages/providers/src/p.ts:1 imports @fortress/egress-web"),
    ]);
  });

  it("fails for a package with no dependency rule", () => {
    expect(fixture({ "packages/telemetry/src/t.ts": "export const t = 1;" })).toEqual([
      "telemetry has no entry in ALLOWED (scripts/check-architecture.mjs): decide what it may depend on",
    ]);
  });

  it("keeps shared packages platform-neutral", () => {
    const problems = fixture({
      "packages/providers/src/p.ts": 'import { View } from "react-native";\nimport * as fs from "node:fs";\nimport { z } from "fflate";',
      "packages/egress/tsconfig.json": '{"compilerOptions":{"lib":["ES2022","DOM"]}}',
      "packages/egress/src/e.ts": "export const e = 1;",
      "packages/storage-web/src/s.ts": 'import x from "@sqlite.org/sqlite-wasm";',
      "packages/storage/src/m.ts": 'import sql from "../../../contracts/sqlite/migrations/0001_init.sql?raw";',
    });
    expect(problems).toEqual([
      "egress/tsconfig.json uses the DOM library: shared packages must not depend on the browser",
      expect.stringContaining('packages/providers/src/p.ts:1 providers imports "react-native"'),
      expect.stringContaining('packages/providers/src/p.ts:2 providers imports "node:fs"'),
      expect.stringContaining('packages/storage/src/m.ts:1 storage imports "../../../contracts/sqlite/migrations/0001_init.sql?raw": a bundler-only import'),
    ]);
  });

  it("fails when core declares dependencies", () => {
    expect(fixture({ "packages/core/package.json": '{"dependencies":{"lodash":"1"}}', "packages/core/src/a.ts": "export const a = 1;" })).toEqual(["packages/core/package.json has dependencies: core must have none"]);
  });
});
