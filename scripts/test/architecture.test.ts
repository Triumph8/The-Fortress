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
  ])("fails when %s is used outside egress-web", (name, code) => {
    const problems = fixture({ "apps/web/src/sneaky.ts": code, "packages/providers-web/src/p.ts": code });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain(`uses ${name}`);
  });

  it("allows network APIs inside egress-web and ignores comments", () => {
    expect(fixture({
      "packages/egress-web/src/e.ts": "export const go = () => fetch('/x');",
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
    expect(fixture({ "packages/storage-web/src/s.ts": 'import { p } from "@fortress/providers-web";' })[0]).toContain("may not depend on");
  });

  it("fails when core declares dependencies", () => {
    expect(fixture({ "packages/core/package.json": '{"dependencies":{"lodash":"1"}}', "packages/core/src/a.ts": "export const a = 1;" })).toEqual(["packages/core/package.json has dependencies: core must have none"]);
  });
});
