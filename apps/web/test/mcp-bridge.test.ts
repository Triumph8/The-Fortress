// @vitest-environment node
/* The browser app's passage to MCP servers on this computer (apps/web/dev/mcp-bridge.ts): the page's
   own requests reach the server; anything else is refused. */
import { createEgress } from "@fortress/egress";
import { McpClient } from "@fortress/mcp";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { startMcpStub } from "../../../packages/mcp/test/stub-mcp.ts";
import { bridge } from "../dev/mcp-bridge.ts";
import { viaLocalBridge } from "../src/local-bridge.ts";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

async function appServer(): Promise<string> {
  let port = 0;
  const server: Server = createServer((req, res) => bridge(req, res, () => res.writeHead(404).end(), () => port));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }));
  return `http://127.0.0.1:${port}`;
}

describe("local MCP passage", () => {
  it("routes only servers on this computer, and only when the app is served from it", () => {
    const page = { protocol: "http:", hostname: "localhost", origin: "http://localhost:5173" };
    expect(viaLocalBridge("http://127.0.0.1:3790/mcp", page)).toBe("http://localhost:5173/local-mcp/3790/mcp");
    expect(viaLocalBridge("http://localhost:3790/mcp?x=1", page)).toBe("http://localhost:5173/local-mcp/3790/mcp?x=1");
    expect(viaLocalBridge("http://192.168.1.20:3790/mcp", page)).toBe("http://192.168.1.20:3790/mcp");
    expect(viaLocalBridge("http://localhost:5173/mcp", page)).toBe("http://localhost:5173/mcp");
    expect(viaLocalBridge("http://127.0.0.1:3790/mcp", { protocol: "https:", hostname: "fortress.example", origin: "https://fortress.example" })).toBe("http://127.0.0.1:3790/mcp");
    expect(viaLocalBridge("http://127.0.0.1:3790/mcp", undefined)).toBe("http://127.0.0.1:3790/mcp");
  });

  it("the page's own requests reach the MCP server, session and all", async () => {
    const mcp = await startMcpStub({ tools: [{ name: "list_files", answer: () => ({ content: [{ type: "text", text: "a.txt" }] }) }], stream: true });
    closers.push(mcp.close);
    const app = await appServer();
    const port = new URL(mcp.endpoint).port;
    // As the browser would send them: marked same-origin.
    const transport: typeof fetch = (url, init) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), "sec-fetch-site": "same-origin" } });
    const egress = createEgress({ transport: transport as never, settings: async () => ({ "network.local_network.enabled": true }), audit: async () => {} });
    const c = new McpClient(egress, `${app}/local-mcp/${port}/mcp`, { name: "t", version: "1" });
    expect((await c.listTools()).map((t) => t.name)).toEqual(["list_files"]);
    expect(await c.callTool("list_files", {})).toEqual({ isError: false, text: "a.txt" });
    expect(mcp.log.at(-1)!.headers).toMatchObject({ "mcp-session-id": "s-1", host: `127.0.0.1:${port}` });
    expect(mcp.log.at(-1)!.headers.origin).toBeUndefined();
  });

  it("refuses other sites, other methods, its own port and bad paths; says when nothing answers", async () => {
    const app = await appServer();
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    const post = (path: string, site?: string, method = "POST") =>
      fetch(`${app}${path}`, { method, headers: { "content-type": "application/json", ...(site ? { "sec-fetch-site": site } : {}) }, ...(method === "POST" ? { body } : {}) });
    expect((await post("/local-mcp/3790/mcp")).status).toBe(403);
    expect((await post("/local-mcp/3790/mcp", "cross-site")).status).toBe(403);
    expect((await post("/local-mcp/3790/mcp", "same-site")).status).toBe(403);
    expect((await post("/local-mcp/3790/mcp", "same-origin", "PUT")).status).toBe(405);
    expect((await post(`/local-mcp/${new URL(app).port}/mcp`, "same-origin")).status).toBe(400);
    expect((await post("/local-mcp/abc/mcp", "same-origin")).status).toBe(400);
    const none = await post("/local-mcp/1/mcp", "same-origin");
    expect(none.status).toBe(502);
    expect(await none.text()).toMatch(/Nothing answered on port 1/);
    expect((await post("/elsewhere", "same-origin")).status).toBe(404);
  });
});
