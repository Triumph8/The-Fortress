/* Opt-in check against a real REA on this computer (decision D16). Skipped unless REA_URL is set:
   start REA with `rea mcp --http --host 127.0.0.1 --port 3790`, then
   REA_URL=http://127.0.0.1:3790/mcp npx vitest run packages/mcp/test/real-rea.test.ts
   It only connects and lists tools: it calls none of them. */
import { mcpRisk } from "@fortress/core";
import { createEgress } from "@fortress/egress";
import { describe, expect, it } from "vitest";
import { McpClient } from "../src/index.ts";

const url = process.env.REA_URL;

describe.skipIf(!url)("a real REA (opt-in)", () => {
  it("connects and lists its tools, each with a risk class", async () => {
    const egress = createEgress({ transport: fetch, settings: async () => ({ "network.local_network.enabled": true }), audit: async () => {} });
    const c = new McpClient(egress, url!, { name: "The Fortress", version: "check" });
    const info = await c.connect();
    const tools = await c.listTools();
    const byRisk: Record<string, string[]> = {};
    for (const t of tools) (byRisk[mcpRisk(t, undefined)] ??= []).push(t.name);
    console.log(JSON.stringify({ info, count: tools.length, byRisk }, null, 1));
    expect(tools.length).toBeGreaterThan(0);
  }, 60_000);
});
